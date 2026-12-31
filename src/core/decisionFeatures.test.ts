import { describe, expect, it } from "vitest";
import { EMPTY_FILTERS } from "./plan";
import {
  addLedgerEntry,
  addManual,
  emptySnapshot,
  parseSnapshot,
  recordInterest,
  recordMatchAnalysis,
  removeRequisition,
  setConnectorEnabled,
  setResumeSource,
  updateRoleFacts,
} from "./ledger";
import type { Filters, MatchAnalysis, Snapshot } from "./types";
import { SNAPSHOT_VERSION } from "./types";

const NOW = "2026-12-31T18:00:00.000Z";
const LATER = "2026-12-31T19:00:00.000Z";

const analysis: MatchAnalysis = {
  mustHaves: [{ requirement: "Python", status: "met", quote: "Must have Python" }],
  gaps: [],
  stretch: { isStretch: false, sentence: "The resume covers the stated must-have." },
  summary: "Python is present. Pay and visa were unchecked.",
  confidence: 0.4,
};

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

describe("feature snapshot at decision time", () => {
  it("freezes role, pay, freshness, connectors, filters, resume, and analysis id on interest", () => {
    const configured = setResumeSource(addRole().snapshot, {
      path: "~/Documents/resume.txt",
      version: "risk-v3",
    });
    const roleId = configured.requisitions[0]?.id ?? "";
    const analyzed = recordMatchAnalysis(configured, {
      requisitionId: roleId,
      analyzedAt: NOW,
      model: "qwen2.5:7b",
      analysis,
      resumeVersion: "risk-v3",
      id: "analysis-staff-1",
    });
    const withConnector = setConnectorEnabled(analyzed, "ashby", false);
    const filters = activeFilters();
    const decided = recordInterest(withConnector, {
      requisitionId: roleId,
      decidedAt: LATER,
      decision: "interested",
      filters,
      now: LATER,
      ids: ids(),
    });

    expect(decided.decisions).toHaveLength(1);
    expect(decided.decisions[0]).toMatchObject({
      requisitionId: roleId,
      decidedAt: LATER,
      kind: "interested",
    });
    expect(decided.decisions[0]?.features).toEqual({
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
        enabled: ["manual", "greenhouse"],
      },
      filters,
      resumeVersion: "risk-v3",
      lastAnalysisId: "analysis-staff-1",
    });
  });

  it("freezes features on pass and apply, and keeps the copy after later role edits", () => {
    const added = addRole();
    const filters = activeFilters();
    const passed = recordInterest(added.snapshot, {
      requisitionId: added.requisitionId,
      decidedAt: NOW,
      decision: "passed",
      resumeVersion: "risk-v2",
      filters,
      now: NOW,
      ids: ids(),
    });
    expect(passed.decisions).toHaveLength(1);
    expect(passed.decisions[0]?.kind).toBe("passed");
    expect(passed.decisions[0]?.features).toMatchObject({
      title: "Staff Engineer",
      company: "Acme",
      location: "Remote",
      remote: "remote",
      department: "Risk",
      compMin: 180000,
      compText: "$180,000–$210,000",
      visa: "listed",
      freshness: "manual",
      resumeVersion: "risk-v2",
      lastAnalysisId: null,
    });
    expect(passed.decisions[0]?.features.filters).toEqual(filters);
    expect(passed.decisions[0]?.features.connectors.sources).toEqual(["manual"]);

    const applied = addLedgerEntry(passed, {
      requisitionId: added.requisitionId,
      appliedAt: LATER,
      channel: "cold",
      resumeVersion: "risk-v3",
      answersNote: "",
      filters,
      ids: ids(),
      now: LATER,
    });
    expect(applied.decisions).toHaveLength(2);
    expect(applied.decisions[1]?.kind).toBe("applied");
    expect(applied.decisions[1]?.features.resumeVersion).toBe("risk-v3");
    expect(applied.decisions[1]?.features.filters).toEqual(filters);

    const edited = updateRoleFacts(applied, {
      requisitionId: added.requisitionId,
      compMin: 90000,
      compText: "changed",
      visa: "not_listed",
      department: "Ops",
      notes: "later edit",
    });
    expect(edited.requisitions[0]?.department).toBe("Ops");
    expect(edited.decisions[0]?.features.department).toBe("Risk");
    expect(edited.decisions[0]?.features.compMin).toBe(180000);
    expect(edited.decisions[1]?.features.visa).toBe("listed");
  });

  it("parses an older snapshot v1 ledger that has no decisions field", () => {
    const added = addRole();
    const raw = JSON.parse(JSON.stringify(added.snapshot)) as Record<string, unknown>;
    delete raw.decisions;
    expect(raw.version).toBe(SNAPSHOT_VERSION);
    expect(raw.decisions).toBeUndefined();
    const parsed = parseSnapshot(raw);
    expect(parsed).not.toBeNull();
    expect(parsed?.decisions).toEqual([]);
    expect(parsed?.requisitions[0]?.title).toBe("Staff Engineer");
  });

  it("keeps frozen decisions after parse and drops them when the role is removed", () => {
    const added = addRole();
    const decided = recordInterest(added.snapshot, {
      requisitionId: added.requisitionId,
      decidedAt: NOW,
      decision: "interested",
      filters: activeFilters(),
      now: NOW,
      ids: ids(),
    });
    const parsed = parseSnapshot(JSON.parse(JSON.stringify(decided)) as Snapshot);
    expect(parsed?.decisions).toHaveLength(1);
    expect(parsed?.decisions[0]?.features.title).toBe("Staff Engineer");
    expect(parsed?.decisions[0]?.features.company).toBe("Acme");
    expect(parsed?.decisions[0]?.features.lastAnalysisId).toBeNull();

    const removed = removeRequisition(decided, added.requisitionId);
    expect(removed.decisions).toHaveLength(0);
  });
});
