import { summarizeJourney } from "../core/summary";
import type { Snapshot } from "../core/types";

export function BootSplash({
  loading,
  error,
  snapshot,
  onContinue,
}: {
  loading: boolean;
  error: string | null;
  snapshot: Snapshot | null;
  onContinue: () => void;
}) {
  const summary = snapshot ? summarizeJourney(snapshot) : null;
  const roles = snapshot?.requisitions.length ?? 0;
  const showCounts = !loading && !error && snapshot != null && summary != null;

  return (
    <div className="boot">
      <h1>Job IDE</h1>
      {loading ? <p>Opening the ledger…</p> : null}
      {error ? <p className="error">{error}</p> : null}
      {showCounts && summary ? (
        <dl className="boot-counts">
          <div>
            <dt>Roles</dt>
            <dd>{roles}</dd>
          </div>
          <div>
            <dt>Interested</dt>
            <dd>{summary.interested}</dd>
          </div>
          <div>
            <dt>Applied</dt>
            <dd>{summary.applied}</dd>
          </div>
        </dl>
      ) : null}
      {!loading && !error && snapshot == null ? <p>No saved ledger on this machine yet.</p> : null}
      {!loading && !error ? <p>Continue to filter, fetch, and triage roles.</p> : null}
      {!loading && !error ? (
        <button type="button" onClick={onContinue}>
          Continue
        </button>
      ) : null}
    </div>
  );
}
