import { describe, expect, it } from "vitest";
import appSource from "./App.tsx?raw";
import connectorsSource from "./ConnectorsColumn.tsx?raw";
import querySource from "./QueryColumn.tsx?raw";
import ledgerSource from "../core/ledger.ts?raw";
import rankingSource from "../core/rankingGates.ts?raw";

function sliceBetween(source: string, start: string, end: string): string {
  const from = source.indexOf(start);
  const to = source.indexOf(end, from + start.length);
  expect(from).toBeGreaterThanOrEqual(0);
  expect(to).toBeGreaterThan(from);
  return source.slice(from, to);
}

describe("ranking gate UI", () => {
  it("shows ranking refusal copy on the discovery path and in Setup", () => {
    expect(appSource).toContain("evaluateRankingGates");
    expect(appSource).toContain("rankingNote={rankingGates.note}");
    expect(querySource).toContain("rankingNote");
    expect(querySource).toContain("{rankingNote}");
    expect(connectorsSource).toContain("evaluateRankingGates");
    expect(connectorsSource).toContain("outcomes.note");
    expect(connectorsSource).toContain("Ranking floors:");
    expect(rankingSource).toContain("too few to rank");
    expect(rankingSource).toContain("does not hide roles");
  });

  it("does not re-rank or hide roles from match scores or ranking gates", () => {
    const searchFn = sliceBetween(ledgerSource, "export function search(", "export function replied(");
    expect(searchFn).toContain("FRESHNESS_RANK");
    expect(searchFn).not.toContain("evaluateRankingGates");
    expect(searchFn).not.toContain("mayRankOrHide");
    expect(searchFn).not.toContain("lastAnalysis");
    expect(searchFn).not.toContain("confidence");
    expect(querySource).not.toContain("mayRankOrHide");
    expect(querySource).not.toContain("confidence");
    expect(appSource).toContain("search(snapshot, filters, now)");
  });
});

