import { describe, expect, it } from "vitest";
import readme from "../../README.md?raw";
import { EMPTY_FILTERS } from "./plan";
import {
  addLedgerEntry,
  addManual,
  addStageEvent,
  emptySnapshot,
  recordInterest,
  setResumeSource,
} from "./ledger";
import { exportDecisionRows, serializeDecisionJsonl } from "./decisionExport";
import type { Filters } from "./types";

const NOW = "2026-12-31T18:00:00.000Z";
const LATER = "2026-12-31T19:00:00.000Z";
const STAGE_AT = "2027-01-02T12:00:00.000Z";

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

function activeFilters(): Filters {
  return {
    ...EMPTY_FILTERS,
    title: "Staff",
    location: "Remote",
    department: "Risk",
    remote: "remote",
    compFloor: 150000,
    visa: "listed",
  };
}

describe("local decision export", () => {
  it("produces a fixture-tested JSONL row shape for frozen decisions", () => {
    const nextId = ids();
    const added = addManual(emptySnapshot(), {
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
      ids: nextId,
      now: NOW,
    });
    const configured = setResumeSource(added.snapshot, {
      path: "~/Documents/resume.txt",
      version: "risk-v3",
    });
    const roleId = added.requisitionId;
    const filters = activeFilters();
    const interested = recordInterest(configured, {
      requisitionId: roleId,
      decidedAt: NOW,
      decision: "interested",
      filters,
      now: NOW,
      ids: nextId,
    });
    const applied = addLedgerEntry(interested, {
      requisitionId: roleId,
      appliedAt: LATER,
      channel: "cold",
      resumeVersion: "risk-v3",
      answersNote: "",
      filters,
      ids: nextId,
      now: LATER,
    });
    const staged = addStageEvent(applied, {
      requisitionId: roleId,
      stage: "reply",
      happenedAt: STAGE_AT,
      note: "Recruiter wrote back.",
      ids: nextId,
    });

    const rows = exportDecisionRows(staged);
    expect(rows).toHaveLength(2);
    expect(rows[0]).toEqual({
      id: staged.decisions[0]?.id,
      requisitionId: roleId,
      decidedAt: NOW,
      kind: "interested",
      label: "interested",
      delayedLabels: [],
      features: {
        title: "Staff Engineer",
        company: "Acme",
        location: "Remote",
        remote: "remote",
        department: "Risk",
        compMin: 180000,
        compText: "$180,000–$210,000",
        visa: "listed",
        freshness: "manual",
        connectors: {
          sources: ["manual"],
          enabled: ["manual", "greenhouse", "ashby"],
        },
        filters,
        resumeVersion: "risk-v3",
        lastAnalysisId: null,
      },
    });
    expect(rows[1]).toMatchObject({
      requisitionId: roleId,
      decidedAt: LATER,
      kind: "applied",
      label: "applied",
      delayedLabels: ["replied"],
    });
    expect(rows[1]?.features.resumeVersion).toBe("risk-v3");
    expect(rows[1]?.features.filters).toEqual(filters);

    const jsonl = serializeDecisionJsonl(staged);
    const lines = jsonl.trimEnd().split("\n");
    expect(lines).toHaveLength(2);
    expect(JSON.parse(lines[0] ?? "")).toEqual(rows[0]);
    expect(JSON.parse(lines[1] ?? "")).toEqual(rows[1]);
    expect(jsonl.endsWith("\n")).toBe(true);
  });

  it("exports parked decisions with a null matching label and an empty file when there are no decisions", () => {
    const added = addRole();
    expect(serializeDecisionJsonl(added.snapshot)).toBe("");
    expect(exportDecisionRows(added.snapshot)).toEqual([]);

    const parked = recordInterest(added.snapshot, {
      requisitionId: added.requisitionId,
      decidedAt: NOW,
      decision: "parked",
      now: NOW,
      ids: ids(),
    });
    const rows = exportDecisionRows(parked);
    expect(rows).toHaveLength(1);
    expect(rows[0]?.kind).toBe("parked");
    expect(rows[0]?.label).toBeNull();
    expect(rows[0]?.delayedLabels).toEqual([]);
    expect(JSON.parse(serializeDecisionJsonl(parked).trimEnd())).toEqual(rows[0]);
  });

  it("documents that decision export is local-only", () => {
    expect(readme).toContain("## Decision export");
    expect(readme).toContain("local-only");
    expect(readme).toContain("decisions.jsonl");
    expect(readme).toContain("Application Support");
    expect(readme).toContain("does not upload");
    expect(readme).toContain("cloud training");
  });
});
