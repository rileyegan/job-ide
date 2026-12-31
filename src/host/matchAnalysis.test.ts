import { describe, expect, it } from "vitest";
import {
  MATCH_ANALYSIS_INVENTED_PAY_VISA_ERROR,
  MATCH_ANALYSIS_PARSE_ERROR,
  countSentences,
  parseMatchAnalysis,
  type MatchAnalysis,
  type MatchAnalysisContext,
} from "./matchAnalysis";

const validAnalysis: MatchAnalysis = {
  mustHaves: [
    {
      requirement: "Python",
      status: "met",
      quote: "Must have Python",
    },
    {
      requirement: "payments experience",
      status: "unmet",
      quote: "payments experience",
    },
  ],
  gaps: ["The resume does not show payments experience."],
  stretch: {
    isStretch: true,
    sentence: "The resume is a partial fit because payments experience is missing.",
  },
  summary: "Python is present. Payments experience is missing. This is a partial match.",
  confidence: 0.62,
};

const uncheckedContext: MatchAnalysisContext = {
  resumeText: "Built payment risk models in Python.",
  postingText: "Must have Python and payments experience.",
  payUnchecked: true,
  visaUnchecked: true,
};

describe("parseMatchAnalysis valid path", () => {
  it("accepts a complete schema object", () => {
    expect(parseMatchAnalysis(JSON.stringify(validAnalysis), uncheckedContext)).toEqual({
      ok: true,
      analysis: validAnalysis,
      repaired: false,
    });
  });

  it("accepts empty must-haves and gaps for insufficient inputs", () => {
    const insufficient: MatchAnalysis = {
      mustHaves: [],
      gaps: [],
      stretch: { isStretch: false, sentence: "The inputs were insufficient to compare." },
      summary: "The inputs were insufficient.",
      confidence: 0.1,
    };
    expect(parseMatchAnalysis(JSON.stringify(insufficient))).toEqual({
      ok: true,
      analysis: insufficient,
      repaired: false,
    });
  });

  it("counts summary sentences", () => {
    expect(countSentences("One. Two. Three.")).toBe(3);
    expect(countSentences("One. Two. Three. Four.")).toBe(4);
  });
});

describe("parseMatchAnalysis invalid path", () => {
  it("rejects non-JSON text and writes no score", () => {
    const result = parseMatchAnalysis("The candidate looks like a strong fit.");
    expect(result).toEqual({ ok: false, error: MATCH_ANALYSIS_PARSE_ERROR });
    expect(result).not.toHaveProperty("analysis");
    expect(JSON.stringify(result)).not.toMatch(/confidence/);
  });

  it("rejects a missing field, a bad status, a string confidence, and a long summary", () => {
    const missingGaps = { ...validAnalysis, gaps: undefined };
    expect(parseMatchAnalysis(JSON.stringify(missingGaps))).toEqual({
      ok: false,
      error: MATCH_ANALYSIS_PARSE_ERROR,
    });

    const badStatus = {
      ...validAnalysis,
      mustHaves: [{ requirement: "Python", status: "partial", quote: "Python" }],
    };
    expect(parseMatchAnalysis(JSON.stringify(badStatus))).toEqual({
      ok: false,
      error: MATCH_ANALYSIS_PARSE_ERROR,
    });

    const stringConfidence = { ...validAnalysis, confidence: "0.62" };
    expect(parseMatchAnalysis(JSON.stringify(stringConfidence))).toEqual({
      ok: false,
      error: MATCH_ANALYSIS_PARSE_ERROR,
    });

    const longSummary = {
      ...validAnalysis,
      summary: "One. Two. Three. Four.",
    };
    expect(parseMatchAnalysis(JSON.stringify(longSummary))).toEqual({
      ok: false,
      error: MATCH_ANALYSIS_PARSE_ERROR,
    });
  });

  it("rejects invented pay or visa when those fields were unchecked", () => {
    const inventedPay = {
      ...validAnalysis,
      summary: "Python is present. Pay is $180,000. This is a partial match.",
    };
    expect(parseMatchAnalysis(JSON.stringify(inventedPay), uncheckedContext)).toEqual({
      ok: false,
      error: MATCH_ANALYSIS_INVENTED_PAY_VISA_ERROR,
    });

    const inventedVisa = {
      ...validAnalysis,
      gaps: ["Visa sponsorship is available."],
    };
    expect(parseMatchAnalysis(JSON.stringify(inventedVisa), uncheckedContext)).toEqual({
      ok: false,
      error: MATCH_ANALYSIS_INVENTED_PAY_VISA_ERROR,
    });
  });

  it("allows quoting pay or visa that already appears in the posting", () => {
    const quoted: MatchAnalysis = {
      ...validAnalysis,
      summary: "Python is present. The posting lists $180,000. Visa sponsorship is available.",
    };
    expect(
      parseMatchAnalysis(JSON.stringify(quoted), {
        ...uncheckedContext,
        postingText: "Must have Python. Pay is $180,000. Visa sponsorship is available.",
      }),
    ).toEqual({
      ok: true,
      analysis: quoted,
      repaired: false,
    });
  });
});

describe("parseMatchAnalysis repair path", () => {
  it("repairs a markdown fence and preamble around valid JSON", () => {
    const raw = [
      "Here is the analysis:",
      "```json",
      JSON.stringify(validAnalysis),
      "```",
    ].join("\n");
    expect(parseMatchAnalysis(raw, uncheckedContext)).toEqual({
      ok: true,
      analysis: validAnalysis,
      repaired: true,
    });
  });

  it("does not invent a score when repair still fails", () => {
    const result = parseMatchAnalysis("```json\n{not valid json\n```");
    expect(result).toEqual({ ok: false, error: MATCH_ANALYSIS_PARSE_ERROR });
    expect(result).not.toHaveProperty("analysis");
  });
});
