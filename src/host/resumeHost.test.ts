import { describe, expect, it } from "vitest";
import { expandResumePath } from "./resumeHost";
import { readActiveResume } from "./resumeRead";

describe("resume path expand", () => {
  it("expands a home-relative default path", () => {
    expect(expandResumePath("~/Documents/resume.txt", "/Users/example")).toBe(
      "/Users/example/Documents/resume.txt",
    );
  });

  it("refuses an empty path", () => {
    expect(() => expandResumePath("  ", "/Users/example")).toThrow("Set the active resume path in Setup.");
  });
});

describe("renderer resume read", () => {
  it("does not open local files from the renderer process", async () => {
    const result = await readActiveResume("~/Documents/resume.txt");
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.error).toContain("Job IDE host");
    }
  });
});
