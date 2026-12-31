import { describe, expect, it } from "vitest";
import {
  countJsonlRows,
  decisionExportFilePath,
  localAppDataDir,
} from "./decisionExportHost";
import { exportDecisionsLocally } from "./decisionExport";
import { emptySnapshot } from "../core/ledger";
import exportSource from "./decisionExport.ts?raw";
import electronMain from "../../electron/main.cjs?raw";
import preload from "../../electron/preload.cjs?raw";

describe("local decision export host", () => {
  it("writes to a local app-data path and counts JSONL rows", () => {
    expect(localAppDataDir("/Users/example", "darwin")).toBe(
      "/Users/example/Library/Application Support/job-ide",
    );
    expect(decisionExportFilePath("/Users/example", "darwin")).toBe(
      "/Users/example/Library/Application Support/job-ide/decisions.jsonl",
    );
    expect(decisionExportFilePath("/home/ubuntu", "linux")).toBe(
      "/home/ubuntu/.config/job-ide/decisions.jsonl",
    );
    expect(countJsonlRows("")).toBe(0);
    expect(countJsonlRows('{"id":"a"}\n{"id":"b"}\n')).toBe(2);
  });

  it("keeps export on the Job IDE host and does not upload", async () => {
    expect(exportSource).toContain("DECISION_EXPORT_HOST_PATH");
    expect(exportSource).toContain("decisionsExport");
    expect(exportSource).not.toMatch(/https?:\/\/(?!127\.0\.0\.1)/);
    expect(electronMain).toContain("decisions:export");
    expect(electronMain).toContain("decisions.jsonl");
    expect(electronMain).toContain('app.getPath("userData")');
    expect(preload).toContain("decisions:export");

    const result = await exportDecisionsLocally(emptySnapshot());
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.error).toContain("Job IDE host");
    }
  });
});
