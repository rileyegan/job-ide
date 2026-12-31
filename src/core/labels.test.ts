import { describe, expect, it } from "vitest";
import readme from "../../README.md?raw";
import {
  DELAYED_MATCH_LABELS,
  IMMEDIATE_MATCH_LABELS,
  INTEREST_LABEL_MAP,
  MATCH_LABELS,
  STAGE_DELAYED_LABEL_MAP,
  delayedMatchLabelForStage,
  matchLabelForDecisionKind,
} from "./labels";
import {
  addLedgerEntry,
  addManual,
  addStageEvent,
  emptySnapshot,
  parseSnapshot,
  recordInterest,
  removeRequisition,
} from "./ledger";
import type { JourneyStatus, Snapshot, Stage } from "./types";
import { SNAPSHOT_VERSION } from "./types";

const NOW = "2026-12-31T18:00:00.000Z";
const LATER = "2026-12-31T19:00:00.000Z";

function ids() {
  let n = 0;
  return () => `id-${++n}`;
}

function addRole(snapshot = emptySnapshot()) {
  return addManual(snapshot, {
    company: "Acme",
    title: "Staff Engineer",
    url: "https://example.com/jobs/1",
    location: "Remote",
    department: "Risk",
    remote: "remote",
    postedAt: NOW,
    compMin: 180000,
    compText: "$180,000–$210,000",
    visa: "listed",
    notes: "",
    ids: ids(),
    now: NOW,
  });
}

describe("matching label set", () => {
  it("keeps the label enum aligned with README mapping", () => {
    expect([...MATCH_LABELS]).toEqual([
      "passed",
      "interested",
      "applied",
      "replied",
      "interviewing",
      "offer",
      "rejected",
      "ghosted",
      "closed",
      "withdrawn",
    ]);
    expect([...IMMEDIATE_MATCH_LABELS]).toEqual(["passed", "interested", "applied"]);
    expect([...DELAYED_MATCH_LABELS]).toEqual([
      "replied",
      "interviewing",
      "offer",
      "rejected",
      "ghosted",
      "closed",
      "withdrawn",
    ]);

    expect(readme).toContain("## Decision labels");
    expect(readme).toContain("`passed`, `interested`, `applied`");
    expect(readme).toContain("delayed labels");
    for (const label of MATCH_LABELS) {
      expect(readme).toContain(`\`${label}\``);
    }

    expect(INTEREST_LABEL_MAP).toEqual({
      passed: "passed",
      interested: "interested",
      parked: null,
    });
    expect(readme).toContain("Not for me (`passed`)");
    expect(readme).toContain("Interested (`interested`)");
    expect(readme).toContain("Apply send");
    expect(readme).toContain("Maybe later (`parked`)");
    expect(readme).toContain("not a matching label");

    expect(STAGE_DELAYED_LABEL_MAP).toEqual({
      applied: null,
      reply: "replied",
      screen: "interviewing",
      loop: "interviewing",
      offer: "offer",
      rejected: "rejected",
      ghosted: "ghosted",
      closed: "closed",
      withdrawn: "withdrawn",
    });
    expect(readme).toContain("Stage Reply");
    expect(readme).toContain("Stage Screen or Loop");
    expect(readme).toContain("Stage Offer");
    expect(readme).toContain("Stage Rejected");
    expect(readme).toContain("Stage Ghosted");
    expect(readme).toContain("Stage Closed");
    expect(readme).toContain("Stage Withdrawn");
  });

  it("writes immediate labels for passed, interested, and applied, and none for parked", () => {
    const added = addRole();
    const roleId = added.requisitionId;

    const interested = recordInterest(added.snapshot, {
      requisitionId: roleId,
      decidedAt: NOW,
      decision: "interested",
      now: NOW,
      ids: ids(),
    });
    expect(interested.decisions[0]?.kind).toBe("interested");
    expect(interested.decisions[0]?.label).toBe("interested");
    expect(matchLabelForDecisionKind("interested")).toBe("interested");

    const passed = recordInterest(interested, {
      requisitionId: roleId,
      decidedAt: LATER,
      decision: "passed",
      now: LATER,
      ids: ids(),
    });
    expect(passed.decisions[1]?.kind).toBe("passed");
    expect(passed.decisions[1]?.label).toBe("passed");

    const parkedRole = addRole();
    const parked = recordInterest(parkedRole.snapshot, {
      requisitionId: parkedRole.requisitionId,
      decidedAt: NOW,
      decision: "parked" satisfies JourneyStatus,
      now: NOW,
      ids: ids(),
    });
    expect(parked.decisions[0]?.kind).toBe("parked");
    expect(parked.decisions[0]?.label).toBeNull();
    expect(matchLabelForDecisionKind("parked")).toBeNull();

    const applied = addLedgerEntry(passed, {
      requisitionId: roleId,
      appliedAt: LATER,
      channel: "cold",
      resumeVersion: "risk-v3",
      answersNote: "",
      ids: ids(),
      now: LATER,
    });
    expect(applied.decisions[2]?.kind).toBe("applied");
    expect(applied.decisions[2]?.label).toBe("applied");
    expect(applied.delayedLabels).toEqual([]);
  });

  it("writes later stage outcomes as delayed labels on the applied decision", () => {
    const added = addRole();
    const applied = addLedgerEntry(added.snapshot, {
      requisitionId: added.requisitionId,
      appliedAt: NOW,
      channel: "cold",
      resumeVersion: "risk-v3",
      answersNote: "",
      ids: ids(),
      now: NOW,
    });
    const appliedDecisionId = applied.decisions[0]?.id ?? "";

    const stages: { stage: Stage; label: string }[] = [
      { stage: "reply", label: "replied" },
      { stage: "screen", label: "interviewing" },
      { stage: "loop", label: "interviewing" },
      { stage: "offer", label: "offer" },
      { stage: "rejected", label: "rejected" },
      { stage: "ghosted", label: "ghosted" },
      { stage: "closed", label: "closed" },
      { stage: "withdrawn", label: "withdrawn" },
    ];

    let snapshot = applied;
    for (const [index, row] of stages.entries()) {
      snapshot = addStageEvent(snapshot, {
        requisitionId: added.requisitionId,
        stage: row.stage,
        happenedAt: `2027-01-0${index + 1}T12:00:00.000Z`,
        note: "",
        ids: ids(),
      });
      expect(delayedMatchLabelForStage(row.stage)).toBe(row.label);
    }

    expect(snapshot.delayedLabels).toHaveLength(stages.length);
    expect(snapshot.delayedLabels.map((item) => item.label)).toEqual(stages.map((row) => row.label));
    expect(snapshot.delayedLabels.every((item) => item.decisionId === appliedDecisionId)).toBe(true);
    expect(snapshot.decisions).toHaveLength(1);
    expect(snapshot.decisions[0]?.label).toBe("applied");

    const removed = removeRequisition(snapshot, added.requisitionId);
    expect(removed.delayedLabels).toHaveLength(0);
  });

  it("derives missing labels on parse and backfills delayed labels from older stages", () => {
    const added = addRole();
    const decided = recordInterest(added.snapshot, {
      requisitionId: added.requisitionId,
      decidedAt: NOW,
      decision: "interested",
      now: NOW,
      ids: ids(),
    });
    const applied = addLedgerEntry(decided, {
      requisitionId: added.requisitionId,
      appliedAt: LATER,
      channel: "referral",
      resumeVersion: "risk-v3",
      answersNote: "",
      ids: ids(),
      now: LATER,
    });
    const staged = addStageEvent(applied, {
      requisitionId: added.requisitionId,
      stage: "reply",
      happenedAt: LATER,
      note: "Recruiter wrote back.",
      ids: ids(),
    });

    const raw = JSON.parse(JSON.stringify(staged)) as Record<string, unknown>;
    expect(raw.version).toBe(SNAPSHOT_VERSION);
    const decisions = raw.decisions as Array<Record<string, unknown>>;
    for (const decision of decisions) delete decision.label;
    delete raw.delayedLabels;

    const parsed = parseSnapshot(raw);
    expect(parsed).not.toBeNull();
    expect(parsed?.decisions[0]?.label).toBe("interested");
    expect(parsed?.decisions[1]?.label).toBe("applied");
    expect(parsed?.delayedLabels).toHaveLength(1);
    expect(parsed?.delayedLabels[0]?.label).toBe("replied");
    expect(parsed?.delayedLabels[0]?.stage).toBe("reply");
    expect(parsed?.delayedLabels[0]?.decisionId).toBe(parsed?.decisions[1]?.id);

    const empty = parseSnapshot(JSON.parse(JSON.stringify(emptySnapshot())) as Snapshot);
    expect(empty?.delayedLabels).toEqual([]);
  });
});
