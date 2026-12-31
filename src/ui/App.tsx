import { useEffect, useMemo, useState } from "react";
import { fetchGreenhouseBoard } from "../host/greenhouseClient";
import { checkOllamaHealth, type OllamaHealth } from "../host/ollamaHealth";
import { loadLedger, saveLedger } from "../host/persistence";
import { EMPTY_FILTERS } from "../core/plan";
import { evaluateRankingGates } from "../core/rankingGates";
import {
  addBoard,
  addLedgerEntry,
  addManual,
  addStageEvent,
  emptySnapshot,
  importGreenhouse,
  parseSnapshot,
  recordInterest,
  recordMatchAnalysis,
  removeBoard,
  removeRequisition,
  search,
  setBoardEnabled,
  setConnectorEnabled,
  setResumeSource,
  updateRoleFacts,
} from "../core/ledger";
import type { ConnectorId, Filters, Snapshot } from "../core/types";
import { BootSplash } from "./BootSplash";
import { ConnectorsColumn } from "./ConnectorsColumn";
import { DetailColumn } from "./DetailColumn";
import { OllamaStatus } from "./OllamaStatus";
import { QueryColumn } from "./QueryColumn";
import { SummaryStrip } from "./SummaryStrip";

function newId(): string {
  return crypto.randomUUID();
}

export function App() {
  const [snapshot, setSnapshot] = useState<Snapshot>(emptySnapshot);
  const [ready, setReady] = useState(false);
  const [entered, setEntered] = useState(false);
  const [hadSnapshot, setHadSnapshot] = useState(false);
  const [allowSave, setAllowSave] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [where, setWhere] = useState("On this machine");
  const [filters, setFilters] = useState<Filters>(EMPTY_FILTERS);
  const [now, setNow] = useState(() => new Date().toISOString());
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [runNote, setRunNote] = useState<string | null>(null);
  const [setupOpen, setSetupOpen] = useState(false);
  const [ollamaHealth, setOllamaHealth] = useState<OllamaHealth | null>(null);

  useEffect(() => {
    let cancelled = false;
    loadLedger()
      .then((loaded) => {
        if (cancelled) return;
        setWhere(loaded.where);
        if (loaded.error) {
          setLoadError(loaded.error);
          setAllowSave(false);
          return;
        }
        if (loaded.snapshot == null) {
          setSnapshot(emptySnapshot());
          setAllowSave(true);
          return;
        }
        const parsed = parseSnapshot(loaded.snapshot);
        if (!parsed) {
          setLoadError("This ledger is not version 1. Job IDE did not change it.");
          setAllowSave(false);
          return;
        }
        setSnapshot(parsed);
        setHadSnapshot(true);
        setAllowSave(true);
      })
      .catch((error: unknown) => {
        if (cancelled) return;
        setLoadError(error instanceof Error ? error.message : "The ledger could not be opened.");
        setAllowSave(false);
      })
      .finally(() => {
        if (!cancelled) setReady(true);
      });
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    if (!ready || !allowSave) return;
    const timer = window.setTimeout(() => {
      saveLedger(snapshot).then(
        () => setSaveError(null),
        (error: unknown) => {
          setSaveError(error instanceof Error ? error.message : "The ledger could not be saved.");
        },
      );
    }, 400);
    const flush = () => {
      void saveLedger(snapshot);
    };
    window.addEventListener("beforeunload", flush);
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener("beforeunload", flush);
    };
  }, [snapshot, ready, allowSave]);

  useEffect(() => {
    let cancelled = false;
    checkOllamaHealth().then(
      (health) => {
        if (!cancelled) setOllamaHealth(health);
      },
      () => {
        if (!cancelled) {
          setOllamaHealth({
            reachable: false,
            modelPresent: false,
            models: [],
            error: "Ollama is not reachable at 127.0.0.1:11434.",
          });
        }
      },
    );
    return () => {
      cancelled = true;
    };
  }, []);

  const result = useMemo(() => search(snapshot, filters, now), [snapshot, filters, now]);
  const rankingGates = useMemo(() => evaluateRankingGates(snapshot), [snapshot]);

  async function runFetch() {
    setBusy(true);
    setRunNote(null);
    const greenhouseOn = snapshot.connectors.find((item) => item.id === "greenhouse")?.enabled ?? false;
    const boards = snapshot.boards.filter((board) => board.enabled);
    if (!greenhouseOn || boards.length === 0) {
      setNow(new Date().toISOString());
      setRunNote(
        greenhouseOn
          ? "Greenhouse is on and no board slug is saved."
          : "Greenhouse is off, so this run only refreshes the clock on roles already saved.",
      );
      setBusy(false);
      return;
    }
    let next = snapshot;
    const notes: string[] = [];
    const fetchedAt = new Date().toISOString();
    for (const board of boards) {
      try {
        const fetched = await fetchGreenhouseBoard(board.token);
        const imported = importGreenhouse(next, {
          token: fetched.token,
          companyName: fetched.companyName,
          jobs: fetched.jobs,
          fetchedAt,
          ids: newId,
        });
        next = imported.snapshot;
        const { result: summary } = imported;
        notes.push(
          `${fetched.companyName}: ${summary.fetched} on the board, ${summary.added} new, ${summary.updated} updated, ${summary.missing} no longer listed.`,
        );
      } catch (error) {
        notes.push(`${board.token}: ${error instanceof Error ? error.message : "The fetch failed."}`);
      }
    }
    setSnapshot(next);
    setNow(fetchedAt);
    setRunNote(notes.join(" "));
    setBusy(false);
  }

  if (!ready || loadError || !entered) {
    return (
      <BootSplash
        loading={!ready}
        error={loadError}
        snapshot={ready && !loadError && hadSnapshot ? snapshot : null}
        onContinue={() => setEntered(true)}
      />
    );
  }

  return (
    <div className="app">
      <header className="topbar">
        <div>
          <p className="wordmark">Job IDE</p>
          <p className="where">{where}</p>
        </div>
        <div className="topbar-actions">
          <p className="counts">
            {snapshot.requisitions.length} saved
            {saveError ? <span className="error"> {saveError}</span> : null}
          </p>
          <button
            type="button"
            className={setupOpen ? "setup-toggle open" : "setup-toggle"}
            aria-pressed={setupOpen}
            aria-controls="connector-setup"
            onClick={() => setSetupOpen((open) => !open)}
          >
            {setupOpen ? "Close setup" : "Setup"}
          </button>
        </div>
      </header>
      <SummaryStrip snapshot={snapshot} />
      <OllamaStatus health={ollamaHealth} />
      <div className={setupOpen ? "workspace setup-open" : "workspace"}>
        {setupOpen ? (
          <ConnectorsColumn
            snapshot={snapshot}
            onToggleConnector={(id: ConnectorId, enabled) => setSnapshot((current) => setConnectorEnabled(current, id, enabled))}
            onAddBoard={(token) => setSnapshot((current) => addBoard(current, token))}
            onToggleBoard={(token, enabled) => setSnapshot((current) => setBoardEnabled(current, token, enabled))}
            onRemoveBoard={(token) => setSnapshot((current) => removeBoard(current, token))}
            onSetResumeSource={(input) => setSnapshot((current) => setResumeSource(current, input))}
            onAddManual={(input) => {
              let selected = "";
              const stamped = new Date().toISOString();
              setSnapshot((current) => {
                const added = addManual(current, { ...input, ids: newId, now: stamped });
                selected = added.requisitionId;
                return added.snapshot;
              });
              setSelectedId(selected);
              setNow(stamped);
            }}
          />
        ) : null}
        <QueryColumn
          filters={filters}
          onChange={setFilters}
          result={result}
          busy={busy}
          runNote={runNote}
          onRun={() => void runFetch()}
          selectedId={selectedId}
          onSelect={setSelectedId}
          rankingNote={rankingGates.note}
        />
        <DetailColumn
          snapshot={snapshot}
          selectedId={selectedId}
          now={now}
          onSaveFacts={(input) => setSnapshot((current) => updateRoleFacts(current, input))}
          onAddLedger={(input) =>
            setSnapshot((current) =>
              addLedgerEntry(current, {
                ...input,
                filters,
                ids: newId,
                now: new Date().toISOString(),
              }),
            )
          }
          onAddStage={(input) => setSnapshot((current) => addStageEvent(current, { ...input, ids: newId }))}
          onSetJourneyStatus={(requisitionId, status) =>
            setSnapshot((current) =>
              recordInterest(current, {
                requisitionId,
                decidedAt: new Date().toISOString(),
                decision: status,
                filters,
                now,
                ids: newId,
              }),
            )
          }
          onStoreMatchAnalysis={(input) => setSnapshot((current) => recordMatchAnalysis(current, input))}
          onRemove={(id) => {
            setSnapshot((current) => removeRequisition(current, id));
            setSelectedId(null);
          }}
        />
      </div>
    </div>
  );
}
