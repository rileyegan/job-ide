import { describe, expect, it } from "vitest";
import {
  addLedgerEntry,
  addManual,
  currentInterest,
  emptySnapshot,
  parseSnapshot,
  recordInterest,
  removeRequisition,
  setJourneyStatus,
} from "./ledger";
import type { JourneyStatus, Snapshot } from "./types";
import { SNAPSHOT_VERSION } from "./types";

const NOW = "2026-11-27T18:00:00.000Z";
const LATER = "2026-11-28T18:00:00.000Z";

function ids() {
  let n = 0;
  return () => `id-${++n}`;
}

function addRole(snapshot = emptySnapshot()) {
  return addManual(snapshot, {
    company: "Example",
    title: "Analyst",
    url: "https://example.com/jobs/1",
    location: "Chicago",
    department: "Risk",
    remote: "onsite",
    postedAt: NOW,
    compMin: null,
    compText: "",
    visa: "unknown",
    notes: "",
    ids: ids(),
    now: NOW,
  });
}

describe("interest event store", () => {
  it("writes a durable interest event without an apply ledger row", () => {
    const added = addRole();
    const nextId = ids();
    const recorded = recordInterest(added.snapshot, {
      requisitionId: added.requisitionId,
      decidedAt: NOW,
      decision: "interested",
      note: "Strong match on payments.",
      resumeVersion: "risk-v3",
      ids: nextId,
    });
    expect(recorded.ledger).toHaveLength(0);
    expect(recorded.interests).toHaveLength(1);
    expect(recorded.interests[0]).toMatchObject({
      requisitionId: added.requisitionId,
      decidedAt: NOW,
      decision: "interested",
      note: "Strong match on payments.",
      resumeVersion: "risk-v3",
    });
    expect(currentInterest(recorded, added.requisitionId)?.decision).toBe("interested");
    expect(recorded.requisitions[0].status).toBe("interested");
  });

  it("records a detail-style interest decision with no apply ledger row and keeps it after parse", () => {
    const added = addRole();
    expect(added.snapshot.ledger).toHaveLength(0);
    const decided = recordInterest(added.snapshot, {
      requisitionId: added.requisitionId,
      decidedAt: NOW,
      decision: "parked",
      ids: ids(),
    });
    expect(decided.ledger).toHaveLength(0);
    expect(decided.requisitions[0].status).toBe("parked");
    expect(currentInterest(decided, added.requisitionId)).toMatchObject({
      requisitionId: added.requisitionId,
      decidedAt: NOW,
      decision: "parked",
    });
    const parsed = parseSnapshot(JSON.parse(JSON.stringify(decided)));
    expect(parsed?.ledger).toHaveLength(0);
    expect(parsed?.requisitions[0].status).toBe("parked");
    expect(parsed?.interests).toHaveLength(1);
    expect(parsed?.interests[0].decision).toBe("parked");
  });

  it("overwrites the current decision for a role instead of keeping history", () => {
    const added = addRole();
    const nextId = ids();
    const interested = recordInterest(added.snapshot, {
      requisitionId: added.requisitionId,
      decidedAt: NOW,
      decision: "interested",
      note: "First look.",
      resumeVersion: "v1",
      ids: nextId,
    });
    const firstId = interested.interests[0].id;
    const parked = recordInterest(interested, {
      requisitionId: added.requisitionId,
      decidedAt: LATER,
      decision: "parked",
      ids: nextId,
    });
    const passed = recordInterest(parked, {
      requisitionId: added.requisitionId,
      decidedAt: "2026-11-29T18:00:00.000Z",
      decision: "passed",
      note: "Pay is too low.",
      ids: nextId,
    });
    expect(passed.interests).toHaveLength(1);
    expect(passed.interests[0].id).toBe(firstId);
    expect(currentInterest(passed, added.requisitionId)).toMatchObject({
      decidedAt: "2026-11-29T18:00:00.000Z",
      decision: "passed",
      note: "Pay is too low.",
      resumeVersion: null,
    });
    expect(passed.requisitions[0].status).toBe("passed");
    expect(passed.ledger).toHaveLength(0);
  });

  it("keeps one current decision per role when two roles are decided", () => {
    const nextRoleId = ids();
    const first = addManual(emptySnapshot(), {
      company: "Example",
      title: "Analyst",
      url: "https://example.com/jobs/1",
      location: "Chicago",
      department: "Risk",
      remote: "onsite",
      postedAt: NOW,
      compMin: null,
      compText: "",
      visa: "unknown",
      notes: "",
      ids: nextRoleId,
      now: NOW,
    });
    const second = addManual(first.snapshot, {
      company: "Example",
      title: "Engineer",
      url: "https://example.com/jobs/2",
      location: "Remote",
      department: "Risk",
      remote: "remote",
      postedAt: NOW,
      compMin: null,
      compText: "",
      visa: "unknown",
      notes: "",
      ids: nextRoleId,
      now: NOW,
    });
    const nextId = ids();
    let snapshot = recordInterest(second.snapshot, {
      requisitionId: first.requisitionId,
      decidedAt: NOW,
      decision: "interested",
      ids: nextId,
    });
    snapshot = recordInterest(snapshot, {
      requisitionId: second.requisitionId,
      decidedAt: NOW,
      decision: "passed",
      ids: nextId,
    });
    snapshot = recordInterest(snapshot, {
      requisitionId: first.requisitionId,
      decidedAt: LATER,
      decision: "parked",
      ids: nextId,
    });
    expect(snapshot.interests).toHaveLength(2);
    expect(currentInterest(snapshot, first.requisitionId)?.decision).toBe("parked");
    expect(currentInterest(snapshot, second.requisitionId)?.decision).toBe("passed");
  });

  it("parses an older snapshot v1 ledger that has no interests field", () => {
    const added = addRole();
    const applied = addLedgerEntry(added.snapshot, {
      requisitionId: added.requisitionId,
      appliedAt: NOW,
      channel: "referral",
      resumeVersion: "v1",
      answersNote: "",
      ids: ids(),
      now: NOW,
    });
    const raw = JSON.parse(JSON.stringify(applied)) as Record<string, unknown>;
    delete raw.interests;
    expect(raw.version).toBe(SNAPSHOT_VERSION);
    expect(raw.interests).toBeUndefined();
    const parsed = parseSnapshot(raw);
    expect(parsed).not.toBeNull();
    expect(parsed?.version).toBe(1);
    expect(parsed?.interests).toEqual([]);
    expect(parsed?.requisitions[0].status).toBe("applied");
    expect(parsed?.ledger).toHaveLength(1);
  });

  it("backfills one current interest event from a saved journey status", () => {
    const added = addRole();
    const interested = setJourneyStatus(added.snapshot, added.requisitionId, "interested");
    const raw = JSON.parse(JSON.stringify(interested)) as Record<string, unknown>;
    delete raw.interests;
    const parsed = parseSnapshot(raw);
    expect(parsed?.interests).toHaveLength(1);
    expect(parsed?.interests[0]).toMatchObject({
      requisitionId: added.requisitionId,
      decision: "interested",
      decidedAt: NOW,
      note: "",
      resumeVersion: null,
    });
  });

  it("collapses duplicate stored events to the latest decision per role", () => {
    const added = addRole();
    const raw = JSON.parse(JSON.stringify(added.snapshot)) as Snapshot;
    raw.interests = [
      {
        id: "old",
        requisitionId: added.requisitionId,
        decidedAt: NOW,
        decision: "interested",
        note: "",
        resumeVersion: null,
      },
      {
        id: "new",
        requisitionId: added.requisitionId,
        decidedAt: LATER,
        decision: "parked",
        note: "Wait.",
        resumeVersion: "v2",
      },
    ];
    const parsed = parseSnapshot(raw);
    expect(parsed?.interests).toHaveLength(1);
    expect(parsed?.interests[0]).toMatchObject({
      id: "new",
      decision: "parked",
      note: "Wait.",
      resumeVersion: "v2",
    });
  });

  it("refuses a new interest event after an application is recorded", () => {
    const added = addRole();
    const applied = addLedgerEntry(added.snapshot, {
      requisitionId: added.requisitionId,
      appliedAt: NOW,
      channel: "cold",
      resumeVersion: "v1",
      answersNote: "",
      ids: ids(),
      now: NOW,
    });
    expect(() =>
      recordInterest(applied, {
        requisitionId: added.requisitionId,
        decidedAt: LATER,
        decision: "passed" as JourneyStatus,
        ids: ids(),
      }),
    ).toThrow("Interest can be set only before an application is recorded.");
    expect(applied.interests).toHaveLength(0);
  });

  it("drops the interest event when the role is removed", () => {
    const added = addRole();
    const recorded = recordInterest(added.snapshot, {
      requisitionId: added.requisitionId,
      decidedAt: NOW,
      decision: "interested",
      ids: ids(),
    });
    const removed = removeRequisition(recorded, added.requisitionId);
    expect(removed.interests).toHaveLength(0);
    expect(removed.requisitions).toHaveLength(0);
  });
});
