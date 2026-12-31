const MATCH_ANALYSIS_PARSE_ERROR = "Match analysis reply was not valid JSON for the match schema.";
const MATCH_ANALYSIS_INVENTED_PAY_VISA_ERROR =
  "Match analysis invented pay or visa when those fields were unchecked.";

const PAY_AMOUNT =
  /\$\s*[\d,]+(?:\.\d+)?\s*[kKmM]?|\b\d{2,3}(?:,\d{3})+\b|\b\d{2,3}\s*[kK]\b|\b\d{5,}\b/g;
const VISA_ASSERT =
  /\b(?:visa sponsorship|sponsors?(?:ing)? visas?|h-?1b|will sponsor|does not sponsor|no sponsorship|sponsorship (?:is )?available|eligible for (?:a )?visa)\b/i;

function fail(error) {
  return { ok: false, error };
}

function isRecord(value) {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function asNonEmptyString(value) {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  return trimmed ? trimmed : null;
}

function countSentences(text) {
  const trimmed = text.trim();
  if (!trimmed) return 0;
  return trimmed.split(/(?<=[.!?])\s+/).filter((part) => part.trim()).length;
}

function parseMustHave(value) {
  if (!isRecord(value)) return null;
  const requirement = asNonEmptyString(value.requirement);
  const quote = typeof value.quote === "string" ? value.quote.trim() : null;
  if (!requirement || quote === null) return null;
  if (value.status !== "met" && value.status !== "unmet") return null;
  return { requirement, status: value.status, quote };
}

function parseGaps(value) {
  if (!Array.isArray(value)) return null;
  const gaps = [];
  for (const item of value) {
    if (typeof item !== "string") return null;
    gaps.push(item.trim());
  }
  return gaps;
}

function parseStretch(value) {
  if (!isRecord(value)) return null;
  if (typeof value.isStretch !== "boolean") return null;
  const sentence = asNonEmptyString(value.sentence);
  if (!sentence) return null;
  return { isStretch: value.isStretch, sentence };
}

function validateMatchAnalysis(value) {
  if (!isRecord(value)) return null;
  if (!Array.isArray(value.mustHaves)) return null;
  const mustHaves = [];
  for (const item of value.mustHaves) {
    const parsed = parseMustHave(item);
    if (!parsed) return null;
    mustHaves.push(parsed);
  }
  const gaps = parseGaps(value.gaps);
  const stretch = parseStretch(value.stretch);
  const summary = asNonEmptyString(value.summary);
  if (!gaps || !stretch || !summary) return null;
  if (countSentences(summary) > 3) return null;
  if (typeof value.confidence !== "number" || !Number.isFinite(value.confidence)) return null;
  if (value.confidence < 0 || value.confidence > 1) return null;
  return {
    mustHaves,
    gaps,
    stretch,
    summary,
    confidence: value.confidence,
  };
}

function tryParseJson(text) {
  try {
    return JSON.parse(text);
  } catch {
    return null;
  }
}

function extractJsonObject(raw) {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  const fenced = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const candidate = ((fenced && fenced[1]) || trimmed).trim();
  const start = candidate.indexOf("{");
  const end = candidate.lastIndexOf("}");
  if (start < 0 || end <= start) return null;
  return candidate.slice(start, end + 1);
}

function analysisText(analysis) {
  return [
    ...analysis.mustHaves.flatMap((item) => [item.requirement, item.quote]),
    ...analysis.gaps,
    analysis.stretch.sentence,
    analysis.summary,
  ].join("\n");
}

function sourceHaystack(context) {
  return `${context.resumeText || ""}\n${context.postingText || ""}`.toLowerCase();
}

function inventedPay(analysis, context) {
  if (!context.payUnchecked) return false;
  const text = analysisText(analysis);
  const source = sourceHaystack(context);
  const amounts = text.match(PAY_AMOUNT) || [];
  return amounts.some((amount) => !source.includes(amount.toLowerCase().replace(/\s+/g, "")));
}

function inventedVisa(analysis, context) {
  if (!context.visaUnchecked) return false;
  const text = analysisText(analysis);
  if (!VISA_ASSERT.test(text)) return false;
  return !VISA_ASSERT.test(sourceHaystack(context));
}

function parseValue(value, context) {
  const analysis = validateMatchAnalysis(value);
  if (!analysis) return fail(MATCH_ANALYSIS_PARSE_ERROR);
  if (context && (inventedPay(analysis, context) || inventedVisa(analysis, context))) {
    return fail(MATCH_ANALYSIS_INVENTED_PAY_VISA_ERROR);
  }
  return { ok: true, analysis };
}

function parseMatchAnalysis(raw, context) {
  const trimmed = typeof raw === "string" ? raw.trim() : "";
  if (!trimmed) return fail(MATCH_ANALYSIS_PARSE_ERROR);

  const direct = tryParseJson(trimmed);
  if (direct !== null) return parseValue(direct, context);

  const extracted = extractJsonObject(trimmed);
  if (!extracted || extracted === trimmed) return fail(MATCH_ANALYSIS_PARSE_ERROR);
  const repairedValue = tryParseJson(extracted);
  if (repairedValue === null) return fail(MATCH_ANALYSIS_PARSE_ERROR);
  return parseValue(repairedValue, context);
}

function isMatchAnalysis(value) {
  return validateMatchAnalysis(value) !== null;
}

module.exports = {
  MATCH_ANALYSIS_PARSE_ERROR,
  MATCH_ANALYSIS_INVENTED_PAY_VISA_ERROR,
  parseMatchAnalysis,
  isMatchAnalysis,
};
