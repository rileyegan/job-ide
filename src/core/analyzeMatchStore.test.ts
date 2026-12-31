import { describe, expect, it } from "vitest";
import { buildAnalyzeMatchInput, postingTextForAnalyze } from "./analyzeInput";
import {
  addLedgerEntry,
  addManual,
  emptySnapshot,
  parseSnapshot,
  recordInterest,
  recordMatchAnalysis,
} from "./ledger";
import type { MatchAnalysis, Snapshot } from "./types";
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
    compMin: null,
    compText: "",
    visa: "unknown",
    notes: "Payments team.",
    ids: ids(),
    now: NOW,
  });
}

describe("recordMatchAnalysis", () => {
  it("stores the last analysis with model and timestamp and leaves interest and apply unchanged", () => {
    const added = addRole();
    const interested = recordInterest(added.snapshot, {
      requisitionId: added.requisitionId,
      decidedAt: NOW,
      decision: "interested",
      ids: ids(),
    });
    const stored = recordMatchAnalysis(interested, {
      requisitionId: added.requisitionId,
      analyzedAt: LATER,
      model: "qwen2.5:7b",
      analysis,
    });
    const role = stored.requisitions.find((item) => item.id === added.requisitionId);
    expect(role?.status).toBe("interested");
    expect(role?.lastAnalysis).toEqual({
      id: `analysis:${LATER}`,
      analyzedAt: LATER,
      model: "qwen2.5:7b",
      analysis,
      resumeVersion: null,
      resumePath: "~/Documents/resume.txt",
    });
    expect(stored.interests).toEqual(interested.interests);
    expect(stored.ledger).toEqual([]);
  });

  it("does not write an apply ledger row or change an applied role", () => {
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
    const stored = recordMatchAnalysis(applied, {
      requisitionId: added.requisitionId,
      analyzedAt: LATER,
      model: "qwen2.5:7b",
      analysis,
    });
    expect(stored.requisitions[0]?.status).toBe("applied");
    expect(stored.ledger).toHaveLength(1);
    expect(stored.ledger[0]?.resumeVersion).toBe("risk-v3");
    expect(stored.interests).toEqual([]);
  });

  it("overwrites the previous analysis on the same role", () => {
    const added = addRole();
    const first = recordMatchAnalysis(added.snapshot, {
      requisitionId: added.requisitionId,
      analyzedAt: NOW,
      model: "qwen2.5:7b",
      analysis,
    });
    const secondAnalysis: MatchAnalysis = { ...analysis, summary: "A later advisory summary.", confidence: 0.2 };
    const second = recordMatchAnalysis(first, {
      requisitionId: added.requisitionId,
      analyzedAt: LATER,
      model: "job-match",
      analysis: secondAnalysis,
    });
    expect(second.requisitions[0]?.lastAnalysis).toEqual({
      id: `analysis:${LATER}`,
      analyzedAt: LATER,
      model: "job-match",
      analysis: secondAnalysis,
      resumeVersion: null,
      resumePath: "~/Documents/resume.txt",
    });
    expect(second.requisitions[0]?.status).toBe("open");
  });

  it("parses an older snapshot with no lastAnalysis and keeps a stored analysis", () => {
    const added = addRole();
    const raw = structuredClone(added.snapshot) as Snapshot;
    delete raw.requisitions[0]?.lastAnalysis;
    const parsedOld = parseSnapshot(raw);
    expect(parsedOld?.version).toBe(SNAPSHOT_VERSION);
    expect(parsedOld?.requisitions[0]?.lastAnalysis).toBeNull();

    const stored = recordMatchAnalysis(added.snapshot, {
      requisitionId: added.requisitionId,
      analyzedAt: LATER,
      model: "qwen2.5:7b",
      analysis,
    });
    const parsed = parseSnapshot(stored);
    expect(parsed?.requisitions[0]?.lastAnalysis).toEqual({
      id: `analysis:${LATER}`,
      analyzedAt: LATER,
      model: "qwen2.5:7b",
      analysis,
      resumeVersion: null,
      resumePath: "~/Documents/resume.txt",
    });
    expect(parsed?.requisitions[0]?.status).toBe("open");
  });

  it("drops an invalid stored analysis without failing the ledger parse", () => {
    const added = addRole();
    const raw = structuredClone(added.snapshot) as Snapshot;
    (raw.requisitions[0] as { lastAnalysis: unknown }).lastAnalysis = {
      analyzedAt: LATER,
      model: "qwen2.5:7b",
      analysis: { confidence: 0.9 },
    };
    const parsed = parseSnapshot(raw);
    expect(parsed).not.toBeNull();
    expect(parsed?.requisitions[0]?.lastAnalysis).toBeNull();
    expect(parsed?.requisitions[0]?.status).toBe("open");
  });
});

describe("analyze input from a saved role", () => {
  it("builds posting text from saved fields and marks unchecked pay and visa", () => {
    const added = addRole();
    const posting = postingTextForAnalyze(added.snapshot, added.requisitionId);
    expect(posting).toContain("Title: Staff Engineer");
    expect(posting).toContain("Company: Acme");
    expect(posting).toContain("Pay: unchecked");
    expect(posting).toContain("Visa: unchecked");
    expect(posting).toContain("Full posting body is not stored on this ledger.");
    const input = buildAnalyzeMatchInput(added.snapshot, added.requisitionId, "Built payment risk models in Python.");
    expect(input.resumeText).toContain("Python");
    expect(input.title).toBe("Staff Engineer");
    expect(input.compMin).toBeNull();
    expect(input.visa).toBe("unknown");
  });
});
