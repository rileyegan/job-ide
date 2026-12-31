import { describe, expect, it } from "vitest";
import {
  addLedgerEntry,
  addManual,
  addStageEvent,
  emptySnapshot,
  parseSnapshot,
  setJourneyStatus,
} from "./ledger";
import type { JourneyStatus, Snapshot } from "./types";
import { SNAPSHOT_VERSION } from "./types";

const NOW = "2026-11-27T18:00:00.000Z";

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

describe("journey statuses", () => {
  it.each([
    ["interested", "interested"],
    ["passed", "passed"],
    ["parked", "parked"],
  ] as const)("moves an open role to %s", (_label, status: JourneyStatus) => {
    const added = addRole();
    expect(added.snapshot.requisitions[0].status).toBe("open");
    const next = setJourneyStatus(added.snapshot, added.requisitionId, status);
    expect(next.requisitions[0].status).toBe(status);
    expect(next.ledger).toHaveLength(0);
  });

  it("lets a later interest decision replace an earlier one", () => {
    const added = addRole();
    const interested = setJourneyStatus(added.snapshot, added.requisitionId, "interested");
    const parked = setJourneyStatus(interested, added.requisitionId, "parked");
    const passed = setJourneyStatus(parked, added.requisitionId, "passed");
    expect(passed.requisitions[0].status).toBe("passed");
  });

  it("keeps the apply pipeline after a journey decision", () => {
    const added = addRole();
    const interested = setJourneyStatus(added.snapshot, added.requisitionId, "interested");
    const applied = addLedgerEntry(interested, {
      requisitionId: added.requisitionId,
      appliedAt: NOW,
      channel: "cold",
      resumeVersion: "risk-v3",
      answersNote: "",
      ids: ids(),
      now: NOW,
    });
    expect(applied.requisitions[0].status).toBe("applied");
    const replied = addStageEvent(applied, {
      requisitionId: added.requisitionId,
      stage: "reply",
      happenedAt: NOW,
      note: "Recruiter wrote back.",
      ids: ids(),
    });
    expect(replied.requisitions[0].status).toBe("replied");
    expect(() => setJourneyStatus(replied, added.requisitionId, "passed")).toThrow(
      "Interest can be set only before an application is recorded.",
    );
    expect(replied.requisitions[0].status).toBe("replied");
  });

  it("still parses a snapshot v1 ledger that only uses the old statuses", () => {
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
    const raw = JSON.parse(JSON.stringify(applied)) as Snapshot;
    expect(raw.version).toBe(SNAPSHOT_VERSION);
    expect(raw.requisitions[0].status).toBe("applied");
    const parsed = parseSnapshot(raw);
    expect(parsed).not.toBeNull();
    expect(parsed?.version).toBe(1);
    expect(parsed?.requisitions[0].status).toBe("applied");
    expect(parsed?.ledger).toHaveLength(1);
  });
});
