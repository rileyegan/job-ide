import { describe, expect, it } from "vitest";
import {
  addManual,
  emptySnapshot,
  parseSnapshot,
  recordMatchAnalysis,
  setResumeSource,
} from "./ledger";
import { DEFAULT_RESUME_PATH, defaultResumeSource, parseResumeSource } from "./resumeSource";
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
    notes: "",
    ids: ids(),
    now: NOW,
  });
}

describe("resume source config", () => {
  it("starts with the documented default path and an empty version", () => {
    expect(emptySnapshot().resumeSource).toEqual(defaultResumeSource());
    expect(emptySnapshot().resumeSource.path).toBe(DEFAULT_RESUME_PATH);
    expect(DEFAULT_RESUME_PATH).toBe("~/Documents/resume.txt");
  });

  it("saves a configured path and version on the snapshot", () => {
    const next = setResumeSource(emptySnapshot(), {
      path: " ~/Documents/risk-resume.txt ",
      version: " risk-v3 ",
    });
    expect(next.resumeSource).toEqual({
      path: "~/Documents/risk-resume.txt",
      version: "risk-v3",
    });
  });

  it("refuses an empty path", () => {
    expect(() => setResumeSource(emptySnapshot(), { path: "  ", version: "risk-v3" })).toThrow(
      "Name the active resume path.",
    );
  });

  it("fills the default path when an older snapshot has no resumeSource", () => {
    const raw = JSON.parse(JSON.stringify(emptySnapshot())) as Record<string, unknown>;
    delete raw.resumeSource;
    const parsed = parseSnapshot(raw);
    expect(parsed?.version).toBe(SNAPSHOT_VERSION);
    expect(parsed?.resumeSource).toEqual(defaultResumeSource());
  });

  it("keeps a saved path and version after parse", () => {
    const saved = setResumeSource(emptySnapshot(), {
      path: "/tmp/job-ide-resume.txt",
      version: "risk-v4",
    });
    const parsed = parseSnapshot(JSON.parse(JSON.stringify(saved)));
    expect(parsed?.resumeSource).toEqual({
      path: "/tmp/job-ide-resume.txt",
      version: "risk-v4",
    });
  });

  it("treats a missing or invalid resumeSource as the default", () => {
    expect(parseResumeSource(null)).toEqual(defaultResumeSource());
    expect(parseResumeSource({ path: 12, version: "risk-v3" })).toEqual({
      path: DEFAULT_RESUME_PATH,
      version: "risk-v3",
    });
  });
});

describe("analysis payload resume version", () => {
  it("records the configured resume version and path with the last analysis", () => {
    const configured = setResumeSource(addRole().snapshot, {
      path: "~/Documents/risk-resume.txt",
      version: "risk-v3",
    });
    const roleId = configured.requisitions[0]?.id ?? "";
    const stored = recordMatchAnalysis(configured, {
      requisitionId: roleId,
      analyzedAt: LATER,
      model: "qwen2.5:7b",
      analysis,
      resumeVersion: configured.resumeSource.version,
      resumePath: configured.resumeSource.path,
    });
    expect(stored.requisitions[0]?.lastAnalysis).toEqual({
      id: `analysis:${LATER}`,
      analyzedAt: LATER,
      model: "qwen2.5:7b",
      analysis,
      resumeVersion: "risk-v3",
      resumePath: "~/Documents/risk-resume.txt",
    });
    expect(stored.requisitions[0]?.status).toBe("open");
    expect(stored.ledger).toEqual([]);
    expect(stored.interests).toEqual([]);
  });

  it("parses an older lastAnalysis with no resume version and keeps a stored version", () => {
    const added = addRole();
    const stored = recordMatchAnalysis(added.snapshot, {
      requisitionId: added.requisitionId,
      analyzedAt: LATER,
      model: "qwen2.5:7b",
      analysis,
      resumeVersion: "risk-v3",
      resumePath: "~/Documents/resume.txt",
    });
    const raw = structuredClone(stored) as Snapshot;
    const last = raw.requisitions[0]?.lastAnalysis as unknown as Record<string, unknown>;
    delete last.resumeVersion;
    delete last.resumePath;
    const parsedOld = parseSnapshot(raw);
    expect(parsedOld?.requisitions[0]?.lastAnalysis).toEqual({
      id: `analysis:${LATER}`,
      analyzedAt: LATER,
      model: "qwen2.5:7b",
      analysis,
      resumeVersion: null,
      resumePath: "",
    });

    const parsed = parseSnapshot(stored);
    expect(parsed?.requisitions[0]?.lastAnalysis?.resumeVersion).toBe("risk-v3");
    expect(parsed?.requisitions[0]?.lastAnalysis?.resumePath).toBe("~/Documents/resume.txt");
  });
});
