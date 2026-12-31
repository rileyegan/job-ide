import { describe, expect, it } from "vitest";
import { addLedgerEntry, addManual, addStageEvent, emptySnapshot } from "./ledger";
import { summarizeOutcomes } from "./outcomes";

const NOW = "2026-11-27T18:00:00.000Z";

function ids() {
  let n = 0;
  return () => `id-${++n}`;
}

function apply(company: string, channel: "cold" | "referral", stage?: "reply" | "ghosted" | "rejected") {
  return { company, channel, stage };
}

describe("outcomes", () => {
  it("counts answers from your own stages and refuses to rank a short record", () => {
    let snapshot = emptySnapshot();
    const nextId = ids();
    const rows = [
      apply("One", "referral", "reply"),
      apply("Two", "cold", "ghosted"),
      apply("Three", "cold", "rejected"),
    ];
    for (const row of rows) {
      const added = addManual(snapshot, {
        company: row.company,
        title: "Analyst",
        url: "",
        location: "Chicago",
        department: "",
        remote: "onsite",
        postedAt: null,
        compMin: null,
        compText: "",
        visa: "unknown",
        notes: "",
        ids: nextId,
        now: NOW,
      });
      snapshot = addLedgerEntry(added.snapshot, {
        requisitionId: added.requisitionId,
        appliedAt: NOW,
        channel: row.channel,
        resumeVersion: "v1",
        answersNote: "",
        ids: nextId,
        now: NOW,
      });
      if (row.stage) {
        snapshot = addStageEvent(snapshot, {
          requisitionId: added.requisitionId,
          stage: row.stage,
          happenedAt: NOW,
          note: "",
          ids: nextId,
        });
      }
    }
    const summary = summarizeOutcomes(snapshot);
    expect(summary.rolesApplied).toBe(3);
    expect(summary.rolesAnswered).toBe(2);
    expect(summary.byChannel.find((item) => item.channel === "referral")).toMatchObject({
      rolesApplied: 1,
      rolesAnswered: 1,
    });
    expect(summary.byChannel.find((item) => item.channel === "cold")).toMatchObject({
      rolesApplied: 2,
      rolesAnswered: 1,
    });
    expect(summary.enoughToRank).toBe(false);
    expect(summary.note).toContain("too few");
    expect(summary.note).toContain("interest-only");
  });

  it("treats a referral on any send as the channel for that role", () => {
    const added = addManual(emptySnapshot(), {
      company: "Example",
      title: "Analyst",
      url: "",
      location: "",
      department: "",
      remote: "unknown",
      postedAt: null,
      compMin: null,
      compText: "",
      visa: "unknown",
      notes: "",
      ids: ids(),
      now: NOW,
    });
    let snapshot = addLedgerEntry(added.snapshot, {
      requisitionId: added.requisitionId,
      appliedAt: NOW,
      channel: "cold",
      resumeVersion: "v1",
      answersNote: "",
      ids: ids(),
      now: NOW,
    });
    snapshot = addLedgerEntry(snapshot, {
      requisitionId: added.requisitionId,
      appliedAt: NOW,
      channel: "referral",
      resumeVersion: "v2",
      answersNote: "",
      ids: ids(),
      now: NOW,
    });
    const summary = summarizeOutcomes(snapshot);
    expect(summary.rolesApplied).toBe(1);
    expect(summary.byChannel.find((item) => item.channel === "referral")?.rolesApplied).toBe(1);
  });
});
