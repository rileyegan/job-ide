import { describe, expect, it } from "vitest";
import workflow from "../../.github/workflows/ci.yml?raw";
import gitignore from "../../.gitignore?raw";
import readme from "../../README.md?raw";
import electronMain from "../../electron/main.cjs?raw";
import packageJson from "../../package.json?raw";
import {
  addManual,
  emptySnapshot,
  recordMatchAnalysis,
} from "../core/ledger";
import type { MatchAnalysis } from "../core/types";
import liveSource from "./ollamaLive.test.ts?raw";
import persistenceSource from "./persistence.ts?raw";

const testSources = import.meta.glob("../**/*.test.ts", {
  query: "?raw",
  eager: true,
  import: "default",
}) as Record<string, string>;

const analysis: MatchAnalysis = {
  mustHaves: [{ requirement: "Python", status: "met", quote: "Must have Python" }],
  gaps: [],
  stretch: { isStretch: false, sentence: "The resume covers the stated must-have." },
  summary: "Python is present. Pay and visa were unchecked.",
  confidence: 0.4,
};

describe("Plan 4 privacy and CI boundary", () => {
  it("keeps default npm test offline and fixture-only", () => {
    const pkg = JSON.parse(packageJson) as { scripts?: Record<string, string> };
    expect(pkg.scripts?.test).toBe("vitest run");
    expect(pkg.scripts?.test).not.toMatch(/OLLAMA|11434|JOB_IDE_OLLAMA/);
    expect(pkg.scripts?.["test:ollama"]).toContain("JOB_IDE_OLLAMA=1");

    expect(workflow).toContain("npm test");
    expect(workflow).not.toMatch(/ollama|11434|JOB_IDE_OLLAMA/i);

    expect(liveSource).toContain("JOB_IDE_OLLAMA");
    expect(liveSource).toContain("describe.skip");

    const defaultTests = Object.entries(testSources).filter(
      ([path]) => !path.endsWith("ollamaLive.test.ts") && !path.endsWith("privacyBoundary.test.ts"),
    );
    expect(defaultTests.length).toBeGreaterThan(0);
    for (const [path, source] of defaultTests) {
      expect(source, path).not.toMatch(/probeOllama\(\s*\)/);
      expect(source, path).not.toMatch(/chatOllama\(\s*\{[^}]*\}\s*\)/);
    }
  });

  it("documents privacy and the gagoo boundary in README", () => {
    expect(readme).toContain("Match analysis stays on this machine");
    expect(readme).toContain("Application Support");
    expect(readme).toContain("not committed");
    expect(readme).toContain("gagoo remains a separate agent");
    expect(readme).toContain("Job IDE talks to Ollama directly");
    expect(readme).toContain("Default tests do not need Ollama");
    expect(readme).toContain("JOB_IDE_OLLAMA=1");
  });

  it("keeps analysis caches on the ledger under Application Support and out of git", () => {
    expect(gitignore).toContain("ledger.json");
    expect(gitignore).toContain("private/");
    expect(gitignore).toContain("analysis-cache.json");

    expect(electronMain).toContain('app.getPath("userData")');
    expect(electronMain).toContain("ledger.json");
    expect(persistenceSource).toContain("Saved in this browser profile");

    const added = addManual(emptySnapshot(), {
      company: "Acme",
      title: "Staff Engineer",
      url: "https://example.com/jobs/1",
      location: "Remote",
      department: "Risk",
      remote: "remote",
      postedAt: "2026-12-31T18:00:00.000Z",
      compMin: null,
      compText: "",
      visa: "unknown",
      notes: "",
      ids: () => "role-1",
      now: "2026-12-31T18:00:00.000Z",
    });
    const stored = recordMatchAnalysis(added.snapshot, {
      requisitionId: added.requisitionId,
      analyzedAt: "2026-12-31T18:05:00.000Z",
      model: "qwen2.5:7b",
      analysis,
      resumeVersion: "risk-v3",
      resumePath: "~/Documents/resume.txt",
    });
    expect(stored.requisitions[0]?.lastAnalysis?.analysis.summary).toBe(analysis.summary);
    expect(JSON.stringify(stored)).toContain("lastAnalysis");
  });
});
