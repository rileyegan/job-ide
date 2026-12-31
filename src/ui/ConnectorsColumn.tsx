import { useState, type FormEvent } from "react";
import { dateInputToIso } from "../core/dates";
import type { ManualInput } from "../core/ledger";
import { summarizeOutcomes } from "../core/outcomes";
import { evaluateRankingGates } from "../core/rankingGates";
import type { ConnectorId, RemotePolicy, Snapshot, VisaStatus } from "../core/types";
import { exportDecisionsLocally } from "../host/decisionExport";
import { todayInputValue } from "./format";

interface ConnectorsColumnProps {
  snapshot: Snapshot;
  onToggleConnector: (id: ConnectorId, enabled: boolean) => void;
  onAddBoard: (token: string) => void;
  onToggleBoard: (token: string, enabled: boolean) => void;
  onRemoveBoard: (token: string) => void;
  onSetResumeSource: (input: { path: string; version: string }) => void;
  onAddManual: (input: Omit<ManualInput, "ids" | "now">) => void;
}

function optionalPay(value: string): number | null {
  const trimmed = value.trim().replace(/[$,]/g, "");
  if (!trimmed) return null;
  const parsed = Number(trimmed);
  if (!Number.isFinite(parsed) || parsed <= 0) return null;
  return Math.round(parsed);
}

export function ConnectorsColumn({
  snapshot,
  onToggleConnector,
  onAddBoard,
  onToggleBoard,
  onRemoveBoard,
  onSetResumeSource,
  onAddManual,
}: ConnectorsColumnProps) {
  const outcomes = summarizeOutcomes(snapshot);
  const rankingGates = evaluateRankingGates(snapshot);
  const [token, setToken] = useState("");
  const [boardError, setBoardError] = useState<string | null>(null);
  const [manualError, setManualError] = useState<string | null>(null);
  const [resumePath, setResumePath] = useState(snapshot.resumeSource.path);
  const [resumeVersion, setResumeVersion] = useState(snapshot.resumeSource.version);
  const [resumeError, setResumeError] = useState<string | null>(null);
  const [resumeSaved, setResumeSaved] = useState(false);
  const [exportBusy, setExportBusy] = useState(false);
  const [exportError, setExportError] = useState<string | null>(null);
  const [exportNote, setExportNote] = useState<string | null>(null);

  function addBoard(event: FormEvent) {
    event.preventDefault();
    setBoardError(null);
    try {
      onAddBoard(token);
      setToken("");
    } catch (error) {
      setBoardError(error instanceof Error ? error.message : "That slug could not be saved.");
    }
  }

  function addManual(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const posted = String(form.get("posted") ?? "");
    setManualError(null);
    try {
      onAddManual({
        company: String(form.get("company") ?? ""),
        title: String(form.get("title") ?? ""),
        url: String(form.get("url") ?? ""),
        location: String(form.get("location") ?? ""),
        department: String(form.get("department") ?? ""),
        remote: String(form.get("remote") ?? "unknown") as RemotePolicy,
        postedAt: posted ? dateInputToIso(posted) : null,
        compMin: optionalPay(String(form.get("comp") ?? "")),
        compText: String(form.get("compText") ?? ""),
        visa: String(form.get("visa") ?? "unknown") as VisaStatus,
        notes: String(form.get("notes") ?? ""),
      });
      event.currentTarget.reset();
    } catch (error) {
      setManualError(error instanceof Error ? error.message : "That role could not be saved.");
    }
  }

  return (
    <aside className="rail" id="connector-setup">
      <section>
        <h2>Setup</h2>
        <p className="hint">Connectors and board slugs live here. The session starts on query, fetch, and triage.</p>
      </section>
      <section>
        <h2>Active resume</h2>
        <form
          className="stack"
          onSubmit={(event) => {
            event.preventDefault();
            setResumeError(null);
            try {
              onSetResumeSource({ path: resumePath, version: resumeVersion });
              setResumeSaved(true);
            } catch (error) {
              setResumeSaved(false);
              setResumeError(error instanceof Error ? error.message : "That resume source could not be saved.");
            }
          }}
        >
          <label>
            Resume path
            <input
              value={resumePath}
              onChange={(event) => {
                setResumePath(event.target.value);
                setResumeSaved(false);
              }}
              placeholder="~/Documents/resume.txt"
              autoCapitalize="off"
              autoCorrect="off"
              spellCheck={false}
            />
          </label>
          <label>
            Resume version
            <input
              value={resumeVersion}
              onChange={(event) => {
                setResumeVersion(event.target.value);
                setResumeSaved(false);
              }}
              placeholder="optional version name"
              autoCapitalize="off"
              autoCorrect="off"
              spellCheck={false}
            />
          </label>
          <button type="submit">{resumeSaved ? "Saved" : "Save resume source"}</button>
          {resumeError ? <p className="error">{resumeError}</p> : null}
          <p className="hint">
            Analyze match reads this plain-text file. The default path is ~/Documents/resume.txt. The version
            string is stored with the last analysis.
          </p>
        </form>
      </section>
      <section>
        <h2>Connectors</h2>
        <ul className="toggle-list">
          {snapshot.connectors.map((connector) => (
            <li key={connector.id}>
              <label>
                <input
                  type="checkbox"
                  checked={connector.enabled}
                  onChange={(event) => onToggleConnector(connector.id, event.target.checked)}
                />
                <span>
                  {connector.id === "manual" ? "Manual" : connector.id === "ashby" ? "Ashby" : "Greenhouse"}
                </span>
              </label>
              <p className="hint">
                {connector.id === "manual"
                  ? "Roles you type in. Nothing is fetched."
                  : connector.id === "ashby"
                    ? "Private and public companies that publish an Ashby board. The slug is the short name."
                    : "Public company boards. A run downloads each saved slug."}
              </p>
            </li>
          ))}
        </ul>
      </section>

      <section>
        <h2>Greenhouse boards</h2>
        <form onSubmit={addBoard} className="stack">
          <label>
            Board slug
            <input
              value={token}
              onChange={(event) => setToken(event.target.value)}
              placeholder="gitlab"
              autoCapitalize="off"
              autoCorrect="off"
              spellCheck={false}
            />
          </label>
          <button type="submit">Save board</button>
          {boardError ? <p className="error">{boardError}</p> : null}
          <p className="hint">The slug is the last piece of boards.greenhouse.io/slug. A run does not fetch until you ask.</p>
        </form>
        <ul className="board-list">
          {snapshot.boards.map((board) => (
            <li key={board.token}>
              <label>
                <input
                  type="checkbox"
                  checked={board.enabled}
                  onChange={(event) => onToggleBoard(board.token, event.target.checked)}
                />
                <span>{board.companyName || board.token}</span>
              </label>
              <span className="mono">{board.token}</span>
              <button type="button" className="text-button" onClick={() => onRemoveBoard(board.token)}>
                Remove slug
              </button>
              <p className="hint">
                {board.lastImportedAt
                  ? `Last fetch ${new Date(board.lastImportedAt).toLocaleString()}`
                  : "Not fetched yet"}
                . Removing the slug leaves saved roles in the ledger.
              </p>
            </li>
          ))}
        </ul>
      </section>

      <section>
        <h2>Decision export</h2>
        <p className="hint">
          Export writes frozen decisions as JSONL on this machine. Decision export is local-only. Job IDE does
          not upload decisions for cloud training.
        </p>
        <button
          type="button"
          disabled={exportBusy}
          onClick={() => {
            setExportBusy(true);
            setExportError(null);
            setExportNote(null);
            void exportDecisionsLocally(snapshot).then(
              (result) => {
                setExportBusy(false);
                if (!result.ok) {
                  setExportError(result.error);
                  return;
                }
                const noun = result.rows === 1 ? "row" : "rows";
                setExportNote(`Wrote ${result.rows} ${noun} to ${result.path}`);
              },
              (error: unknown) => {
                setExportBusy(false);
                setExportError(error instanceof Error ? error.message : "Decision export failed.");
              },
            );
          }}
        >
          {exportBusy ? "Exporting…" : "Export decisions"}
        </button>
        {exportNote ? <p className="hint">{exportNote}</p> : null}
        {exportError ? <p className="error">{exportError}</p> : null}
      </section>

      <section>
        <h2>Your record</h2>
        <p className="record">
          {outcomes.rolesAnswered} of {outcomes.rolesApplied} answered
        </p>
        <p className="hint">
          Ranking floors: {rankingGates.appliedCount} of {rankingGates.appliedFloor} applied roles,{" "}
          {rankingGates.interestOnlyCount} of {rankingGates.interestOnlyFloor} interest-only labels.
        </p>
        <ul className="channel-list">
          {outcomes.byChannel.map((row) => (
            <li key={row.channel}>
              <span>{row.channel === "referral" ? "Referral" : "Cold"}</span>
              <span>
                {row.rolesAnswered} of {row.rolesApplied}
              </span>
            </li>
          ))}
        </ul>
        <p className="hint">{outcomes.note}</p>
      </section>

      <details>
        <summary>Add a role by hand</summary>
        <form onSubmit={addManual} className="stack">
          <label>
            Company
            <input name="company" required />
          </label>
          <label>
            Title
            <input name="title" required />
          </label>
          <label>
            Location
            <input name="location" />
          </label>
          <label>
            Link
            <input name="url" type="url" placeholder="https://" />
          </label>
          <label>
            Department
            <input name="department" />
          </label>
          <label>
            Remote
            <select name="remote" defaultValue="unknown">
              <option value="unknown">Unknown</option>
              <option value="remote">Remote</option>
              <option value="hybrid">Hybrid</option>
              <option value="onsite">Onsite</option>
            </select>
          </label>
          <label>
            Posted
            <input name="posted" type="date" defaultValue={todayInputValue()} />
          </label>
          <label>
            Yearly pay floor
            <input name="comp" inputMode="numeric" />
          </label>
          <label>
            Pay note
            <input name="compText" />
          </label>
          <label>
            Visa sponsorship
            <select name="visa" defaultValue="unknown">
              <option value="unknown">Unknown</option>
              <option value="listed">Listed</option>
              <option value="not_listed">Not listed</option>
            </select>
          </label>
          <label>
            Notes
            <textarea name="notes" rows={3} />
          </label>
          <button type="submit">Save role</button>
          {manualError ? <p className="error">{manualError}</p> : null}
        </form>
      </details>
    </aside>
  );
}
