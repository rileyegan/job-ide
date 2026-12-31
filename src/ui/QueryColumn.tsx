import type { FormEvent } from "react";
import { STALE_AFTER_DAYS } from "../core/ledger";
import type { Filters, SearchResult } from "../core/types";
import { freshnessLabel, parityLabel, statusLabel } from "./format";

interface QueryColumnProps {
  filters: Filters;
  onChange: (filters: Filters) => void;
  result: SearchResult;
  busy: boolean;
  runNote: string | null;
  onRun: () => void;
  selectedId: string | null;
  onSelect: (id: string) => void;
  rankingNote: string;
}

function numberOrNull(value: string): number | null {
  const trimmed = value.trim();
  if (!trimmed) return null;
  const parsed = Number(trimmed);
  if (!Number.isFinite(parsed) || parsed <= 0) return null;
  return Math.round(parsed);
}

export function QueryColumn({
  filters,
  onChange,
  result,
  busy,
  runNote,
  onRun,
  selectedId,
  onSelect,
  rankingNote,
}: QueryColumnProps) {
  function submit(event: FormEvent) {
    event.preventDefault();
    onRun();
  }

  return (
    <main className="query">
      <header className="session-lead">
        <h2>Discover roles</h2>
        <p>Filter saved roles, fetch boards, then open a result to triage it. Connector setup is optional after the first session.</p>
      </header>
      <form onSubmit={submit} className="filters">
        <label>
          Title
          <input
            value={filters.title}
            onChange={(event) => onChange({ ...filters, title: event.target.value })}
          />
        </label>
        <label>
          Location
          <input
            value={filters.location}
            onChange={(event) => onChange({ ...filters, location: event.target.value })}
          />
        </label>
        <label>
          Posted within days
          <input
            inputMode="numeric"
            value={filters.postedWithinDays ?? ""}
            onChange={(event) => onChange({ ...filters, postedWithinDays: numberOrNull(event.target.value) })}
          />
        </label>
        <label>
          Remote
          <select
            value={filters.remote}
            onChange={(event) =>
              onChange({ ...filters, remote: event.target.value as Filters["remote"] })
            }
          >
            <option value="any">Any</option>
            <option value="remote">Remote</option>
            <option value="hybrid">Hybrid</option>
            <option value="onsite">Onsite</option>
          </select>
        </label>
        <label>
          Department
          <input
            value={filters.department}
            placeholder="Full name"
            onChange={(event) => onChange({ ...filters, department: event.target.value })}
          />
        </label>
        <label>
          Pay floor
          <input
            inputMode="numeric"
            value={filters.compFloor ?? ""}
            onChange={(event) => onChange({ ...filters, compFloor: numberOrNull(event.target.value) })}
          />
        </label>
        <label>
          Visa sponsorship
          <select
            value={filters.visa}
            onChange={(event) => onChange({ ...filters, visa: event.target.value as Filters["visa"] })}
          >
            <option value="any">Any</option>
            <option value="listed">Listed</option>
            <option value="not_listed">Not listed</option>
          </select>
        </label>
        <button type="submit" disabled={busy}>
          {busy ? "Fetching boards…" : "Run fetch"}
        </button>
      </form>
      {runNote ? <p className="run-note">{runNote}</p> : null}

      <section className="plan" aria-label="Query plan">
        <h2>Query plan</h2>
        {result.plan.map((connector) => (
          <article key={connector.connectorId} className={connector.enabled ? "plan-card" : "plan-card off"}>
            <header>
              <h3>{connector.label}</h3>
              <span>{connector.enabled ? "On" : "Off"}</span>
            </header>
            <p>{connector.note}</p>
            {connector.clauses.length > 0 ? (
              <ul>
                {connector.clauses.map((clause) => (
                  <li key={clause.filter}>
                    <span className="clause-head">
                      <span className={`parity ${clause.parity}`}>{parityLabel(clause.parity)}</span>
                      <strong>{clause.label}</strong>
                    </span>
                    <span>{clause.detail}</span>
                  </li>
                ))}
              </ul>
            ) : null}
          </article>
        ))}
      </section>

      <section className="results" aria-label="Roles">
        <header className="results-head">
          <h2>
            {result.hits.length} {result.hits.length === 1 ? "role" : "roles"}
          </h2>
          <p>
            Aging means the company board first published the role more than {STALE_AFTER_DAYS} days ago and it is
            still listed.
          </p>
        </header>
        {result.hiddenBecauseDisabled > 0 ? (
          <p className="hint">
            {result.hiddenBecauseDisabled}{" "}
            {result.hiddenBecauseDisabled === 1 ? "role is" : "roles are"} hidden because that connector is off.
          </p>
        ) : null}
        {result.hits.length === 0 ? (
          <p className="hint">No roles match these filters. Adjust the query or run a fetch. Open Setup only if a board slug is missing.</p>
        ) : null}
        <p className="hint">{rankingNote}</p>
        <ul className="role-list">
          {result.hits.map((hit) => (
            <li key={hit.requisition.id}>
              <button
                type="button"
                className={hit.requisition.id === selectedId ? "role selected" : "role"}
                onClick={() => onSelect(hit.requisition.id)}
              >
                <span className="role-company">{hit.company.name}</span>
                <span className="role-title">{hit.requisition.title}</span>
                <span className="role-meta">
                  <span>{hit.requisition.location || "No location"}</span>
                  <span>{freshnessLabel(hit.freshness)}</span>
                  <span>{statusLabel(hit.requisition.status)}</span>
                  {hit.compUnverified ? <span>Pay unchecked</span> : null}
                  {hit.visaUnverified ? <span>Visa unchecked</span> : null}
                </span>
              </button>
            </li>
          ))}
        </ul>
      </section>
    </main>
  );
}
