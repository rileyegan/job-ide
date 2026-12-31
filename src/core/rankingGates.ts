import type { Snapshot } from "./types";

/** Applied roles needed before apply-outcome ranking is even eligible. */
export const APPLIED_RANK_FLOOR = 25;

/**
 * Current Interested / Not for me labels on roles with no apply row.
 * Interest is a weaker signal than a send, so this floor sits above the applied floor.
 */
export const INTEREST_ONLY_RANK_FLOOR = 50;

/**
 * This app records decisions. It does not ship a ranker that consumes them.
 * P3.5 documents that future offline consumer as out of band.
 */
export const RANKING_CONSUMER_PRESENT = false;

export interface RankingGateState {
  appliedCount: number;
  interestOnlyCount: number;
  appliedFloor: number;
  interestOnlyFloor: number;
  appliedFloorMet: boolean;
  interestOnlyFloorMet: boolean;
  enoughToRank: boolean;
  consumerPresent: boolean;
  mayRankOrHide: boolean;
  note: string;
}

function appliedRoleIds(snapshot: Snapshot): Set<string> {
  return new Set(snapshot.ledger.map((entry) => entry.requisitionId));
}

export function countAppliedRoles(snapshot: Snapshot): number {
  const appliedIds = appliedRoleIds(snapshot);
  return snapshot.requisitions.filter((role) => appliedIds.has(role.id)).length;
}

export function countInterestOnlyLabels(snapshot: Snapshot): number {
  const appliedIds = appliedRoleIds(snapshot);
  const seen = new Set<string>();
  let count = 0;
  for (const event of snapshot.interests) {
    if (seen.has(event.requisitionId)) continue;
    seen.add(event.requisitionId);
    if (appliedIds.has(event.requisitionId)) continue;
    if (event.decision === "interested" || event.decision === "passed") count += 1;
  }
  return count;
}

function roleWord(count: number): string {
  return count === 1 ? "role" : "roles";
}

function labelWord(count: number): string {
  return count === 1 ? "label" : "labels";
}

export function rankingGateNote(state: Omit<RankingGateState, "note">): string {
  if (!state.enoughToRank) {
    return `You have ${state.appliedCount} applied ${roleWord(state.appliedCount)} and ${state.interestOnlyCount} interest-only ${labelWord(state.interestOnlyCount)} (Interested or Not for me). Ranking needs ${state.appliedFloor} applied roles or ${state.interestOnlyFloor} interest-only labels. That is too few to rank other roles. Job IDE leaves each role unranked and does not hide roles.`;
  }
  if (!state.consumerPresent) {
    const met: string[] = [];
    if (state.appliedFloorMet) {
      met.push(`${state.appliedCount} applied ${roleWord(state.appliedCount)}`);
    }
    if (state.interestOnlyFloorMet) {
      met.push(`${state.interestOnlyCount} interest-only ${labelWord(state.interestOnlyCount)}`);
    }
    return `These rates are your own record. You have ${met.join(" and ")}, which meets a ranking floor. This version leaves each role unranked and does not hide roles.`;
  }
  return "These rates are your own record.";
}

export function evaluateRankingGates(snapshot: Snapshot): RankingGateState {
  const appliedCount = countAppliedRoles(snapshot);
  const interestOnlyCount = countInterestOnlyLabels(snapshot);
  const appliedFloorMet = appliedCount >= APPLIED_RANK_FLOOR;
  const interestOnlyFloorMet = interestOnlyCount >= INTEREST_ONLY_RANK_FLOOR;
  const enoughToRank = appliedFloorMet || interestOnlyFloorMet;
  const consumerPresent = RANKING_CONSUMER_PRESENT;
  const mayRankOrHide = enoughToRank && consumerPresent;
  const withoutNote = {
    appliedCount,
    interestOnlyCount,
    appliedFloor: APPLIED_RANK_FLOOR,
    interestOnlyFloor: INTEREST_ONLY_RANK_FLOOR,
    appliedFloorMet,
    interestOnlyFloorMet,
    enoughToRank,
    consumerPresent,
    mayRankOrHide,
  };
  return { ...withoutNote, note: rankingGateNote(withoutNote) };
}
