import { useEffect, useRef, useState, type FormEvent } from "react";
import { buildAnalyzeMatchInput } from "../core/analyzeInput";
import { dateInputToIso } from "../core/dates";
import { canSetJourneyStatus, currentInterest, fieldSourceFor, freshnessFor, isJourneyStatus } from "../core/ledger";
import type { MatchAnalysisRecordInput, RoleFactsInput, StageInput } from "../core/ledger";
import type {
  Channel,
  JourneyStatus,
  LedgerEntry,
  MatchAnalysis,
  Snapshot,
  Stage,
  StoredMatchAnalysis,
  VisaStatus,
} from "../core/types";
import { analyzeMatch } from "../host/ollamaChat";
import { readActiveResume } from "../host/resumeRead";
import { formatWhen, freshnessLabel, money, statusLabel, todayInputValue } from "./format";

interface DetailColumnProps {
  snapshot: Snapshot;
  selectedId: string | null;
  now: string;
  onSaveFacts: (input: RoleFactsInput) => void;
  onAddLedger: (input: {
    requisitionId: string;
    appliedAt: string;
    channel: Channel;
    resumeVersion: string;
    answersNote: string;
  }) => void;
  onAddStage: (input: Omit<StageInput, "ids">) => void;
  onSetJourneyStatus: (requisitionId: string, status: JourneyStatus) => void;
  onStoreMatchAnalysis: (input: MatchAnalysisRecordInput) => void;
  onRemove: (id: string) => void;
}

const STAGES: { value: Stage; label: string }[] = [
  { value: "reply", label: "Reply" },
  { value: "screen", label: "Screen" },
  { value: "loop", label: "Loop" },
  { value: "offer", label: "Offer" },
  { value: "rejected", label: "Rejected" },
  { value: "ghosted", label: "Ghosted" },
  { value: "withdrawn", label: "Withdrawn" },
  { value: "closed", label: "Closed" },
];

const RESOLUTION_ACTIONS: { value: JourneyStatus; label: string }[] = [
  { value: "interested", label: "Interested" },
  { value: "passed", label: "Not for me" },
  { value: "parked", label: "Maybe later" },
];

const RESOLUTION_LABEL: Record<JourneyStatus, string> = {
  interested: "Interested",
  passed: "Not for me",
  parked: "Maybe later",
};

function applyHint(status: Snapshot["requisitions"][number]["status"]): string {
  if (status === "interested") {
    return "You marked this role Interested. Record what you sent when you apply. Job IDE does not submit to an ATS or detect an application.";
  }
  if (canSetJourneyStatus(status)) {
    return "Prefer deciding interest first. You can still record what you sent without that decision. Apply is self-reported; Job IDE does not detect ATS submissions.";
  }
  return "Each send is a new ledger row. Apply is self-reported; Job IDE does not detect ATS submissions.";
}

export function DetailColumn(props: DetailColumnProps) {
  const panelRef = useRef<HTMLElement>(null);
  useEffect(() => {
    panelRef.current?.scrollTo({ top: 0 });
  }, [props.selectedId]);

  const role = props.snapshot.requisitions.find((item) => item.id === props.selectedId) ?? null;
  if (!role) {
    return (
      <aside className="detail empty" ref={panelRef}>
        <h2>Role</h2>
        <p>Select a role from the results. Decide interest first.</p>
      </aside>
    );
  }
  const company = props.snapshot.companies.find((item) => item.id === role.companyId);
  const postings = props.snapshot.postings.filter((item) => item.requisitionId === role.id);
  const ledger = props.snapshot.ledger
    .filter((item) => item.requisitionId === role.id)
    .sort((a, b) => b.appliedAt.localeCompare(a.appliedAt));
  const stages = props.snapshot.stages
    .filter((item) => item.requisitionId === role.id)
    .sort((a, b) => b.happenedAt.localeCompare(a.happenedAt));
  const freshness = freshnessFor(postings, props.now);
  const source = fieldSourceFor(postings);
  const interest = currentInterest(props.snapshot, role.id);

  return (
    <aside className="detail" ref={panelRef}>
      <p className="eyebrow">{company?.name ?? "Unknown company"}</p>
      <h2>{role.title}</h2>
      <p className="role-meta">
        <span>{role.location || "No location"}</span>
        <span>{freshnessLabel(freshness)}</span>
        <span>{statusLabel(role.status)}</span>
      </p>
      <p className="hint">
        {source === "Company board"
          ? "Title, location, and link come from the company board."
          : "Title, location, and link come from the manual record."}
      </p>
      {role.canonicalUrl ? (
        <p>
          <a href={role.canonicalUrl} target="_blank" rel="noreferrer">
            Open the posting
          </a>
        </p>
      ) : null}

      <ResolutionActions
        roleId={role.id}
        status={role.status}
        decidedAt={interest?.decidedAt ?? null}
        onResolve={(next) => props.onSetJourneyStatus(role.id, next)}
      />

      <AnalyzeMatchPanel
        key={`analyze-${role.id}`}
        snapshot={props.snapshot}
        roleId={role.id}
        stored={role.lastAnalysis ?? null}
        onStore={props.onStoreMatchAnalysis}
      />

      <section>
        <h3>Sources</h3>
        <ul className="source-list">
          {postings.map((posting) => (
            <li key={posting.id}>
              <span>
                {posting.connectorId === "ashby"
                  ? "Ashby"
                  : posting.connectorId === "greenhouse"
                    ? "Greenhouse"
                    : "Manual"}
              </span>
              <span>{posting.stillListed ? "Still listed" : "Missing on last fetch"}</span>
              <span>{formatWhen(posting.postedAt)}</span>
              {posting.sourceReqId ? <span className="mono">{posting.sourceReqId}</span> : null}
              {posting.url ? (
                <a href={posting.url} target="_blank" rel="noreferrer">
                  Link
                </a>
              ) : null}
            </li>
          ))}
        </ul>
      </section>

      <FactsForm key={`facts-${role.id}`} roleId={role.id} role={role} onSave={props.onSaveFacts} />

      <section className={role.status === "interested" ? "apply-record preferred" : "apply-record"}>
        <h3>What you sent</h3>
        <p className="hint">{applyHint(role.status)}</p>
        <LedgerForm requisitionId={role.id} onAdd={props.onAddLedger} />
        <ul className="sent-list">
          {ledger.map((entry) => (
            <LedgerRow key={entry.id} entry={entry} />
          ))}
        </ul>
      </section>

      <section>
        <h3>What happened</h3>
        <StageForm requisitionId={role.id} onAdd={props.onAddStage} />
        <ul className="sent-list">
          {stages.map((event) => (
            <li key={event.id}>
              <span>{STAGES.find((item) => item.value === event.stage)?.label ?? event.stage}</span>
              <span>{formatWhen(event.happenedAt)}</span>
              {event.note ? <span>{event.note}</span> : null}
            </li>
          ))}
        </ul>
      </section>

      <RemoveRole id={role.id} title={role.title} onRemove={props.onRemove} />
    </aside>
  );
}

function ResolutionActions({
  roleId,
  status,
  decidedAt,
  onResolve,
}: {
  roleId: string;
  status: Snapshot["requisitions"][number]["status"];
  decidedAt: string | null;
  onResolve: (next: JourneyStatus) => void;
}) {
  const resolution = isJourneyStatus(status) ? status : null;
  const locked = !canSetJourneyStatus(status);
  return (
    <section className="resolution" aria-labelledby={`resolution-${roleId}`}>
      <h3 id={`resolution-${roleId}`}>Decide interest</h3>
      <p className="hint">
        {locked
          ? "Application stages take over after you record what you sent."
          : "Resolve this role without recording an application. The decision is saved on this machine."}
      </p>
      <div className="resolution-actions" role="group" aria-label="Interest resolution">
        {RESOLUTION_ACTIONS.map((action) => (
          <button
            key={action.value}
            type="button"
            className={resolution === action.value ? "resolution-action selected" : "resolution-action"}
            aria-pressed={resolution === action.value}
            disabled={locked}
            onClick={() => onResolve(action.value)}
          >
            {action.label}
          </button>
        ))}
      </div>
      <p className="resolution-current">
        {locked
          ? `Status: ${statusLabel(status)}.`
          : resolution
            ? `Current decision: ${RESOLUTION_LABEL[resolution]}${decidedAt ? ` · saved ${formatWhen(decidedAt)}` : ""}.`
            : "No interest decision yet."}
      </p>
    </section>
  );
}

function AnalyzeMatchPanel({
  snapshot,
  roleId,
  stored,
  onStore,
}: {
  snapshot: Snapshot;
  roleId: string;
  stored: StoredMatchAnalysis | null;
  onStore: (input: MatchAnalysisRecordInput) => void;
}) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const shown = stored;
  const resumeSource = snapshot.resumeSource;

  async function runAnalyze() {
    setBusy(true);
    setError(null);
    try {
      const resume = await readActiveResume(resumeSource.path);
      if (!resume.ok) {
        setError(resume.error);
        return;
      }
      const result = await analyzeMatch(
        buildAnalyzeMatchInput(snapshot, roleId, resume.text, resumeSource.version || null),
      );
      if (!result.ok) {
        setError(result.error);
        return;
      }
      onStore({
        requisitionId: roleId,
        analyzedAt: new Date().toISOString(),
        model: result.model,
        analysis: result.analysis,
        resumeVersion: resumeSource.version || null,
        resumePath: resumeSource.path,
      });
    } catch (caught: unknown) {
      setError(caught instanceof Error ? caught.message : "Match analysis failed.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <section className="advisory" aria-labelledby={`analyze-${roleId}`}>
      <h3 id={`analyze-${roleId}`}>Match analysis</h3>
      <p className="hint">
        Advisory only. Analyze match does not set Interested, Not for me, Maybe later, or Applied.
      </p>
      <p className="hint">
        Active resume: <span className="mono">{resumeSource.path}</span>
        {resumeSource.version ? ` · version ${resumeSource.version}` : " · version unset"}. Change the path
        and version in Setup.
      </p>
      <button type="button" disabled={busy} onClick={() => void runAnalyze()}>
        {busy ? "Analyzing…" : "Analyze match"}
      </button>
      {error ? <p className="error">{error}</p> : null}
      {shown ? <AdvisoryResult stored={shown} /> : <p className="hint">No match analysis stored for this role yet.</p>}
    </section>
  );
}

function AdvisoryResult({ stored }: { stored: StoredMatchAnalysis }) {
  const analysis: MatchAnalysis = stored.analysis;
  return (
    <div className="advisory-panel">
      <p className="advisory-meta">
        {stored.model} · {formatWhen(stored.analyzedAt)} · confidence {analysis.confidence}
        {stored.resumeVersion ? ` · resume ${stored.resumeVersion}` : ""}
      </p>
      <p>{analysis.summary}</p>
      <p>
        Stretch: {analysis.stretch.isStretch ? "yes" : "no"}. {analysis.stretch.sentence}
      </p>
      <h4>Must-haves</h4>
      {analysis.mustHaves.length === 0 ? (
        <p className="hint">No must-haves were returned.</p>
      ) : (
        <ul className="advisory-list">
          {analysis.mustHaves.map((item) => (
            <li key={`${item.requirement}:${item.status}:${item.quote}`}>
              <span className={item.status === "met" ? "must-have met" : "must-have unmet"}>{item.status}</span>
              <span>{item.requirement}</span>
              {item.quote ? <span className="hint">“{item.quote}”</span> : null}
            </li>
          ))}
        </ul>
      )}
      <h4>Gaps</h4>
      {analysis.gaps.length === 0 ? (
        <p className="hint">No gaps listed.</p>
      ) : (
        <ul className="advisory-list">
          {analysis.gaps.map((gap) => (
            <li key={gap}>{gap}</li>
          ))}
        </ul>
      )}
    </div>
  );
}

function FactsForm({
  roleId,
  role,
  onSave,
}: {
  roleId: string;
  role: Snapshot["requisitions"][number];
  onSave: (input: RoleFactsInput) => void;
}) {
  const [compMin, setCompMin] = useState(role.compMin?.toString() ?? "");
  const [compText, setCompText] = useState(role.compText);
  const [visa, setVisa] = useState<VisaStatus>(role.visa);
  const [department, setDepartment] = useState(role.department);
  const [notes, setNotes] = useState(role.notes);
  const [saved, setSaved] = useState(false);

  function submit(event: FormEvent) {
    event.preventDefault();
    const parsed = compMin.trim() ? Number(compMin.replace(/[$,]/g, "")) : null;
    onSave({
      requisitionId: roleId,
      compMin: parsed != null && Number.isFinite(parsed) && parsed > 0 ? Math.round(parsed) : null,
      compText,
      visa,
      department,
      notes,
    });
    setSaved(true);
  }

  return (
    <form onSubmit={submit} className="stack">
      <h3>Pay, visa, notes</h3>
      <p className="hint">A board fetch does not overwrite these. Current pay on file: {money(role.compMin)}.</p>
      <label>
        Yearly pay floor
        <input value={compMin} inputMode="numeric" onChange={(event) => { setCompMin(event.target.value); setSaved(false); }} />
      </label>
      <label>
        Pay note
        <input value={compText} onChange={(event) => { setCompText(event.target.value); setSaved(false); }} />
      </label>
      <label>
        Department
        <input value={department} onChange={(event) => { setDepartment(event.target.value); setSaved(false); }} />
      </label>
      <label>
        Visa sponsorship
        <select value={visa} onChange={(event) => { setVisa(event.target.value as VisaStatus); setSaved(false); }}>
          <option value="unknown">Unknown</option>
          <option value="listed">Listed</option>
          <option value="not_listed">Not listed</option>
        </select>
      </label>
      <label>
        Notes
        <textarea rows={3} value={notes} onChange={(event) => { setNotes(event.target.value); setSaved(false); }} />
      </label>
      <button type="submit">{saved ? "Saved" : "Save pay and notes"}</button>
    </form>
  );
}

function LedgerForm({
  requisitionId,
  onAdd,
}: {
  requisitionId: string;
  onAdd: DetailColumnProps["onAddLedger"];
}) {
  const [resumeVersion, setResumeVersion] = useState("");
  const [channel, setChannel] = useState<Channel>("cold");
  const [appliedOn, setAppliedOn] = useState(todayInputValue());
  const [answersNote, setAnswersNote] = useState("");
  const [error, setError] = useState<string | null>(null);

  function submit(event: FormEvent) {
    event.preventDefault();
    const appliedAt = dateInputToIso(appliedOn);
    if (!resumeVersion.trim() || !appliedAt) {
      setError("Name the resume version and the date you sent it.");
      return;
    }
    setError(null);
    onAdd({ requisitionId, appliedAt, channel, resumeVersion, answersNote });
    setResumeVersion("");
    setAnswersNote("");
  }

  return (
    <form onSubmit={submit} className="stack">
      <label>
        Resume version
        <input value={resumeVersion} onChange={(event) => setResumeVersion(event.target.value)} placeholder="risk-v3" />
      </label>
      <label>
        Channel
        <select value={channel} onChange={(event) => setChannel(event.target.value as Channel)}>
          <option value="cold">Cold</option>
          <option value="referral">Referral</option>
        </select>
      </label>
      <label>
        Date sent
        <input type="date" value={appliedOn} onChange={(event) => setAppliedOn(event.target.value)} />
      </label>
      <label>
        Answers you sent
        <textarea rows={3} value={answersNote} onChange={(event) => setAnswersNote(event.target.value)} />
      </label>
      <button type="submit">Record what I sent</button>
      {error ? <p className="error">{error}</p> : null}
    </form>
  );
}

function LedgerRow({ entry }: { entry: LedgerEntry }) {
  return (
    <li>
      <span>{entry.resumeVersion}</span>
      <span>{entry.channel === "referral" ? "Referral" : "Cold"}</span>
      <span>{formatWhen(entry.appliedAt)}</span>
      {entry.answersNote ? <span>{entry.answersNote}</span> : null}
    </li>
  );
}

function StageForm({
  requisitionId,
  onAdd,
}: {
  requisitionId: string;
  onAdd: DetailColumnProps["onAddStage"];
}) {
  const [stage, setStage] = useState<Stage>("reply");
  const [happenedOn, setHappenedOn] = useState(todayInputValue());
  const [note, setNote] = useState("");
  const [error, setError] = useState<string | null>(null);

  function submit(event: FormEvent) {
    event.preventDefault();
    const happenedAt = dateInputToIso(happenedOn);
    if (!happenedAt) {
      setError("Pick the date this happened.");
      return;
    }
    setError(null);
    onAdd({ requisitionId, stage, happenedAt, note });
    setNote("");
  }

  return (
    <form onSubmit={submit} className="stack">
      <label>
        Stage
        <select value={stage} onChange={(event) => setStage(event.target.value as Stage)}>
          {STAGES.map((item) => (
            <option key={item.value} value={item.value}>
              {item.label}
            </option>
          ))}
        </select>
      </label>
      <label>
        Date
        <input type="date" value={happenedOn} onChange={(event) => setHappenedOn(event.target.value)} />
      </label>
      <label>
        Note
        <input value={note} onChange={(event) => setNote(event.target.value)} />
      </label>
      <button type="submit">Add stage</button>
      {error ? <p className="error">{error}</p> : null}
    </form>
  );
}

function RemoveRole({ id, title, onRemove }: { id: string; title: string; onRemove: (id: string) => void }) {
  const [armed, setArmed] = useState(false);
  if (!armed) {
    return (
      <button type="button" className="text-button danger" onClick={() => setArmed(true)}>
        Remove this role
      </button>
    );
  }
  return (
    <div className="confirm">
      <p>Remove {title} from the ledger on this machine?</p>
      <button type="button" className="danger" onClick={() => onRemove(id)}>
        Remove
      </button>
      <button type="button" onClick={() => setArmed(false)}>
        Keep
      </button>
    </div>
  );
}
