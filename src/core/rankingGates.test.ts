import { describe, expect, it } from "vitest";
import readme from "../../README.md?raw";
import {
  addLedgerEntry,
  addManual,
  emptySnapshot,
  recordInterest,
  search,
} from "./ledger";
import { EMPTY_FILTERS } from "./plan";
import {
  APPLIED_RANK_FLOOR,
  INTEREST_ONLY_RANK_FLOOR,
  RANKING_CONSUMER_PRESENT,
  countAppliedRoles,
  countInterestOnlyLabels,
  evaluateRankingGates,
} from "./rankingGates";
import type { JourneyStatus, Snapshot } from "./types";

const NOW = "2026-12-31T18:00:00.000Z";

function ids() {
  let n = 0;
  return () => `id-${++n}`;
}

const nextId = ids();

function addRole(snapshot: Snapshot, company: string) {
  return addManual(snapshot, {
    company,
    title: "Analyst",
    url: "",
    location: "Chicago",
    department: "",
    remote: "onsite",
    postedAt: NOW,
    compMin: null,
    compText: "",
    visa: "unknown",
    notes: "",
    ids: nextId,
    now: NOW,
  });
}

function addInterestRoles(count: number, decision: JourneyStatus, snapshot = emptySnapshot()): Snapshot {
  let next = snapshot;
  for (let i = 0; i < count; i += 1) {
    const added = addRole(next, `Interest ${decision} ${i + 1}`);
    next = recordInterest(added.snapshot, {
      requisitionId: added.requisitionId,
      decidedAt: NOW,
      decision,
      ids: nextId,
    });
  }
  return next;
}

function addAppliedRoles(count: number, snapshot = emptySnapshot()): Snapshot {
  let next = snapshot;
  for (let i = 0; i < count; i += 1) {
    const added = addRole(next, `Applied ${i + 1}`);
    next = addLedgerEntry(added.snapshot, {
      requisitionId: added.requisitionId,
      appliedAt: NOW,
      channel: "cold",
      resumeVersion: "v1",
      answersNote: "",
      ids: nextId,
      now: NOW,
    });
  }
  return next;
}

describe("ranking gates", () => {
  it("keeps the applied floor at 25 and a separate interest-only floor", () => {
    expect(APPLIED_RANK_FLOOR).toBe(25);
    expect(INTEREST_ONLY_RANK_FLOOR).toBe(50);
    expect(INTEREST_ONLY_RANK_FLOOR).toBeGreaterThan(APPLIED_RANK_FLOOR);
    expect(RANKING_CONSUMER_PRESENT).toBe(false);
  });

  it("documents recording-only ranking and an out-of-band consumer in README", () => {
    expect(readme).toContain("## Ranking consumer");
    expect(readme).toContain("records decisions only until N labels");
    expect(readme).toContain("25 applied roles");
    expect(readme).toContain("50 interest-only labels");
    expect(readme).toContain("`jobdesk match`");
    expect(readme).toContain("out of band");
  });

  it("refuses ranking on an empty ledger and leaves search order unchanged", () => {
    const snapshot = emptySnapshot();
    const gates = evaluateRankingGates(snapshot);
    expect(gates.appliedCount).toBe(0);
    expect(gates.interestOnlyCount).toBe(0);
    expect(gates.appliedFloorMet).toBe(false);
    expect(gates.interestOnlyFloorMet).toBe(false);
    expect(gates.enoughToRank).toBe(false);
    expect(gates.mayRankOrHide).toBe(false);
    expect(gates.note).toContain("too few to rank");
    expect(gates.note).toContain("does not hide roles");
    expect(search(snapshot, EMPTY_FILTERS, NOW).hits).toEqual([]);
  });

  it("does not treat 24 applied roles as enough to rank", () => {
    const snapshot = addAppliedRoles(24);
    expect(snapshot.requisitions).toHaveLength(24);
    const gates = evaluateRankingGates(snapshot);
    expect(countAppliedRoles(snapshot)).toBe(24);
    expect(gates.appliedFloorMet).toBe(false);
    expect(gates.enoughToRank).toBe(false);
    expect(gates.mayRankOrHide).toBe(false);
    expect(gates.note).toContain("too few to rank");
  });

  it("meets the applied floor at 25 roles and still does not rank or hide", () => {
    const snapshot = addAppliedRoles(25);
    expect(snapshot.requisitions).toHaveLength(25);
    const gates = evaluateRankingGates(snapshot);
    expect(gates.appliedCount).toBe(25);
    expect(gates.appliedFloorMet).toBe(true);
    expect(gates.interestOnlyFloorMet).toBe(false);
    expect(gates.enoughToRank).toBe(true);
    expect(gates.consumerPresent).toBe(false);
    expect(gates.mayRankOrHide).toBe(false);
    expect(gates.note).toContain("unranked");
    expect(gates.note).toContain("does not hide roles");
    expect(gates.note).not.toContain("too few to rank");

    const listed = addRole(snapshot, "Still listed");
    const result = search(listed.snapshot, EMPTY_FILTERS, NOW);
    expect(result.hits.map((hit) => hit.company.name)).toContain("Still listed");
    expect(result.hits).toHaveLength(26);
  });

  it("counts Interested and Not for me as interest-only labels and ignores Maybe later", () => {
    let snapshot = addInterestRoles(2, "interested");
    snapshot = addInterestRoles(1, "passed", snapshot);
    snapshot = addInterestRoles(3, "parked", snapshot);
    expect(countInterestOnlyLabels(snapshot)).toBe(3);
    const gates = evaluateRankingGates(snapshot);
    expect(gates.interestOnlyCount).toBe(3);
    expect(gates.interestOnlyFloorMet).toBe(false);
    expect(gates.enoughToRank).toBe(false);
    expect(gates.note).toContain("too few to rank");
  });

  it("does not treat 49 interest-only labels as enough to rank", () => {
    const snapshot = addInterestRoles(49, "interested");
    expect(snapshot.requisitions).toHaveLength(49);
    const gates = evaluateRankingGates(snapshot);
    expect(gates.appliedCount).toBe(0);
    expect(gates.interestOnlyCount).toBe(49);
    expect(gates.interestOnlyFloorMet).toBe(false);
    expect(gates.enoughToRank).toBe(false);
    expect(gates.mayRankOrHide).toBe(false);
    expect(gates.note).toContain("too few to rank");
  });

  it("meets the interest-only floor at 50 labels with no applications and still does not rank", () => {
    let snapshot = addInterestRoles(30, "interested");
    snapshot = addInterestRoles(20, "passed", snapshot);
    const gates = evaluateRankingGates(snapshot);
    expect(gates.appliedCount).toBe(0);
    expect(gates.interestOnlyCount).toBe(50);
    expect(gates.appliedFloorMet).toBe(false);
    expect(gates.interestOnlyFloorMet).toBe(true);
    expect(gates.enoughToRank).toBe(true);
    expect(gates.mayRankOrHide).toBe(false);
    expect(gates.note).toContain("unranked");
    expect(gates.note).toContain("does not hide roles");
  });

  it("moves a role out of the interest-only count after an apply row is recorded", () => {
    const interested = addInterestRoles(1, "interested");
    const roleId = interested.requisitions[0]?.id ?? "";
    expect(countInterestOnlyLabels(interested)).toBe(1);
    const applied = addLedgerEntry(interested, {
      requisitionId: roleId,
      appliedAt: NOW,
      channel: "cold",
      resumeVersion: "v1",
      answersNote: "",
      ids: nextId,
      now: NOW,
    });
    expect(countInterestOnlyLabels(applied)).toBe(0);
    expect(countAppliedRoles(applied)).toBe(1);
  });

  it("drops an interest-only label when the current decision becomes Maybe later", () => {
    const added = addRole(emptySnapshot(), "Park later");
    const interested = recordInterest(added.snapshot, {
      requisitionId: added.requisitionId,
      decidedAt: NOW,
      decision: "interested",
      ids: nextId,
    });
    expect(countInterestOnlyLabels(interested)).toBe(1);
    const parked = recordInterest(interested, {
      requisitionId: added.requisitionId,
      decidedAt: NOW,
      decision: "parked",
      ids: nextId,
    });
    expect(countInterestOnlyLabels(parked)).toBe(0);
  });
});
