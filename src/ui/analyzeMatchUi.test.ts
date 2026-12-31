import { describe, expect, it } from "vitest";
import appSource from "./App.tsx?raw";
import detailSource from "./DetailColumn.tsx?raw";

function sliceBetween(source: string, start: string, end: string): string {
  const from = source.indexOf(start);
  const to = source.indexOf(end, from + start.length);
  expect(from).toBeGreaterThanOrEqual(0);
  expect(to).toBeGreaterThan(from);
  return source.slice(from, to);
}

describe("Analyze match UI", () => {
  it("exposes Analyze match and an advisory panel on role detail", () => {
    expect(detailSource).toContain("Analyze match");
    expect(detailSource).toContain("Match analysis");
    expect(detailSource).toContain("Advisory only");
    expect(detailSource).toContain("function AnalyzeMatchPanel");
    expect(detailSource).toContain("function AdvisoryResult");
    expect(detailSource).toContain("key={`analyze-${role.id}`}");
    expect(detailSource).toContain("key={`facts-${role.id}`}");
    expect(detailSource).toContain("snapshot.resumeSource");
    expect(detailSource).toContain("readActiveResume");
  });

  it("does not call interest or apply setters from analyze success", () => {
    const panel = sliceBetween(detailSource, "function AnalyzeMatchPanel", "function AdvisoryResult");
    expect(panel).toContain("analyzeMatch");
    expect(panel).toContain("readActiveResume");
    expect(panel).toContain("resumeSource.version");
    expect(panel).toContain("onStore({");
    expect(panel).not.toContain("onSetJourneyStatus");
    expect(panel).not.toContain("onAddLedger");
    expect(panel).not.toContain("recordInterest");
    expect(panel).not.toContain("addLedgerEntry");
    expect(panel).not.toContain("setJourneyStatus");

    const successPath = sliceBetween(panel, "if (!result.ok)", "onStore({");
    expect(successPath).toContain("return");
    expect(successPath).not.toContain("onSetJourneyStatus");
    expect(successPath).not.toContain("onAddLedger");

    expect(appSource).toContain(
      "onStoreMatchAnalysis={(input) => setSnapshot((current) => recordMatchAnalysis(current, input))}",
    );
    const storeHandler = sliceBetween(appSource, "onStoreMatchAnalysis=", "onRemove=");
    expect(storeHandler).toContain("recordMatchAnalysis");
    expect(storeHandler).not.toContain("recordInterest");
    expect(storeHandler).not.toContain("addLedgerEntry");
    expect(storeHandler).not.toContain("setJourneyStatus");
  });
});
