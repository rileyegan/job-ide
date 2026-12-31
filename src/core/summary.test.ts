import { describe, expect, it } from "vitest";
import { addLedgerEntry, addManual, addStageEvent, emptySnapshot, setJourneyStatus } from "./ledger";
import { summarizeJourney } from "./summary";
import type { JourneyStatus, Snapshot } from "./types";

const NOW = "2026-11-27T18:00:00.000Z";

function ids() {
  let n = 0;
  return () => `id-${++n}`;
}

function addRole(snapshot: Snapshot, title: string, nextId: () => string) {
  return addManual(snapshot, {
    company: "Example",
    title,
    url: `https://example.com/jobs/${title}`,
    location: "Chicago",
    department: "Risk",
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

describe("journey summary", () => {
  it("counts an empty snapshot as zeros and treats discovery as done", () => {
    expect(summarizeJourney(emptySnapshot())).toEqual({
      undecided: 0,
      interested: 0,
      passedOrParked: 0,
      parked: 0,
      applied: 0,
      discoveryDone: true,
    });
  });

  it("derives each bucket from requisition status and the apply ledger", () => {
    const nextId = ids();
    let snapshot = emptySnapshot();
    const open = addRole(snapshot, "Open role", nextId);
    snapshot = open.snapshot;
    const interested = addRole(snapshot, "Interested role", nextId);
    snapshot = setJourneyStatus(interested.snapshot, interested.requisitionId, "interested");
    const passed = addRole(snapshot, "Passed role", nextId);
    snapshot = setJourneyStatus(passed.snapshot, passed.requisitionId, "passed");
    const parked = addRole(snapshot, "Parked role", nextId);
    snapshot = setJourneyStatus(parked.snapshot, parked.requisitionId, "parked");
    const applied = addRole(snapshot, "Applied role", nextId);
    snapshot = addLedgerEntry(applied.snapshot, {
      requisitionId: applied.requisitionId,
      appliedAt: NOW,
      channel: "cold",
      resumeVersion: "v1",
      answersNote: "",
      ids: nextId,
      now: NOW,
    });
    const later = addRole(snapshot, "Replied role", nextId);
    snapshot = addLedgerEntry(later.snapshot, {
      requisitionId: later.requisitionId,
      appliedAt: NOW,
      channel: "referral",
      resumeVersion: "v2",
      answersNote: "",
      ids: nextId,
      now: NOW,
    });
    snapshot = addStageEvent(snapshot, {
      requisitionId: later.requisitionId,
      stage: "reply",
      happenedAt: NOW,
      note: "",
      ids: nextId,
    });

    expect(summarizeJourney(snapshot)).toEqual({
      undecided: 1,
      interested: 1,
      passedOrParked: 2,
      parked: 1,
      applied: 2,
      discoveryDone: false,
    });
  });

  it("changes counts when the snapshot changes rather than using fixed numbers", () => {
    const first = addRole(emptySnapshot(), "First", ids());
    const before = summarizeJourney(first.snapshot);
    const afterInterest = summarizeJourney(setJourneyStatus(first.snapshot, first.requisitionId, "interested"));
    expect(before.undecided).toBe(1);
    expect(before.interested).toBe(0);
    expect(afterInterest.undecided).toBe(0);
    expect(afterInterest.interested).toBe(1);
    expect(afterInterest.discoveryDone).toBe(true);
  });

  it.each(["interested", "passed", "parked"] as const)(
    "moves a role out of undecided after a %s decision",
    (status: JourneyStatus) => {
      const added = addRole(emptySnapshot(), "Analyst", ids());
      const next = setJourneyStatus(added.snapshot, added.requisitionId, status);
      const summary = summarizeJourney(next);
      expect(summary.undecided).toBe(0);
      expect(summary.discoveryDone).toBe(true);
      if (status === "interested") expect(summary.interested).toBe(1);
      else expect(summary.passedOrParked).toBe(1);
    },
  );

  it("treats discovery as done when only parked roles remain", () => {
    const added = addRole(emptySnapshot(), "Later", ids());
    const parked = setJourneyStatus(added.snapshot, added.requisitionId, "parked");
    const summary = summarizeJourney(parked);
    expect(summary.undecided).toBe(0);
    expect(summary.parked).toBe(1);
    expect(summary.passedOrParked).toBe(1);
    expect(summary.discoveryDone).toBe(true);
  });
});
