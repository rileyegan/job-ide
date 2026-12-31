import type { ReqStatus, Snapshot } from "./types";

const APPLIED_STATUSES = new Set<ReqStatus>([
  "applied",
  "replied",
  "interviewing",
  "offer",
  "rejected",
  "ghosted",
  "closed",
  "withdrawn",
]);

export interface JourneySummary {
  undecided: number;
  interested: number;
  passedOrParked: number;
  parked: number;
  applied: number;
  discoveryDone: boolean;
}

export function summarizeJourney(snapshot: Snapshot): JourneySummary {
  const appliedIds = new Set(snapshot.ledger.map((entry) => entry.requisitionId));
  let undecided = 0;
  let interested = 0;
  let passedOrParked = 0;
  let parked = 0;
  let applied = 0;

  for (const role of snapshot.requisitions) {
    if (appliedIds.has(role.id) || APPLIED_STATUSES.has(role.status)) {
      applied += 1;
      continue;
    }
    if (role.status === "open") {
      undecided += 1;
      continue;
    }
    if (role.status === "interested") {
      interested += 1;
      continue;
    }
    if (role.status === "passed" || role.status === "parked") {
      passedOrParked += 1;
      if (role.status === "parked") parked += 1;
    }
  }

  return {
    undecided,
    interested,
    passedOrParked,
    parked,
    applied,
    discoveryDone: undecided === 0,
  };
}
