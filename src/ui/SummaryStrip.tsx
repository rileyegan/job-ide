import { summarizeJourney } from "../core/summary";
import type { Snapshot } from "../core/types";

export function SummaryStrip({ snapshot }: { snapshot: Snapshot }) {
  const summary = summarizeJourney(snapshot);
  const statusCopy = summary.discoveryDone
    ? summary.parked > 0
      ? "This pass is done. Only Maybe later roles remain."
      : "This pass is done. No new or undecided roles remain."
    : "This pass is still open.";

  return (
    <section className="summary-strip" aria-label="Journey summary">
      <dl className="summary-counts">
        <div>
          <dt>New / undecided</dt>
          <dd>{summary.undecided}</dd>
        </div>
        <div>
          <dt>Interested</dt>
          <dd>{summary.interested}</dd>
        </div>
        <div>
          <dt>Passed / parked</dt>
          <dd>{summary.passedOrParked}</dd>
        </div>
        <div>
          <dt>Applied</dt>
          <dd>{summary.applied}</dd>
        </div>
      </dl>
      <p className="summary-rule">
        Discovery is done when no new or undecided roles remain, or when only Maybe later roles are left. {statusCopy}
      </p>
    </section>
  );
}
