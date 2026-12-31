export const MATCH_ANALYSIS_PARSE_ERROR =
  "Match analysis reply was not valid JSON for the match schema.";
export const MATCH_ANALYSIS_INVENTED_PAY_VISA_ERROR =
  "Match analysis invented pay or visa when those fields were unchecked.";

export type MustHaveStatus = "met" | "unmet";

export interface MatchMustHave {
  requirement: string;
  status: MustHaveStatus;
  quote: string;
}

export interface MatchStretch {
  isStretch: boolean;
  sentence: string;
}

export interface MatchAnalysis {
  mustHaves: MatchMustHave[];
  gaps: string[];
  stretch: MatchStretch;
  summary: string;
  confidence: number;
}

export interface MatchAnalysisContext {
  resumeText?: string;
  postingText?: string;
  payUnchecked: boolean;
  visaUnchecked: boolean;
}

export interface MatchAnalysisSuccess {
  ok: true;
  analysis: MatchAnalysis;
  repaired: boolean;
}

export interface MatchAnalysisFailure {
  ok: false;
  error: string;
}

export type MatchAnalysisParseResult = MatchAnalysisSuccess | MatchAnalysisFailure;

const PAY_AMOUNT =
  /\$\s*[\d,]+(?:\.\d+)?\s*[kKmM]?|\b\d{2,3}(?:,\d{3})+\b|\b\d{2,3}\s*[kK]\b|\b\d{5,}\b/g;
const VISA_ASSERT =
  /\b(?:visa sponsorship|sponsors?(?:ing)? visas?|h-?1b|will sponsor|does not sponsor|no sponsorship|sponsorship (?:is )?available|eligible for (?:a )?visa)\b/i;

function fail(error: string): MatchAnalysisFailure {
  return { ok: false, error };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

function asNonEmptyString(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  return trimmed ? trimmed : null;
}

export function countSentences(text: string): number {
  const trimmed = text.trim();
  if (!trimmed) return 0;
  return trimmed.split(/(?<=[.!?])\s+/).filter((part) => part.trim()).length;
}

function parseMustHave(value: unknown): MatchMustHave | null {
  if (!isRecord(value)) return null;
  const requirement = asNonEmptyString(value.requirement);
  const quote = typeof value.quote === "string" ? value.quote.trim() : null;
  if (!requirement || quote === null) return null;
  if (value.status !== "met" && value.status !== "unmet") return null;
  return { requirement, status: value.status, quote };
}

function parseGaps(value: unknown): string[] | null {
  if (!Array.isArray(value)) return null;
  const gaps: string[] = [];
  for (const item of value) {
    if (typeof item !== "string") return null;
    gaps.push(item.trim());
  }
  return gaps;
}

function parseStretch(value: unknown): MatchStretch | null {
  if (!isRecord(value)) return null;
  if (typeof value.isStretch !== "boolean") return null;
  const sentence = asNonEmptyString(value.sentence);
  if (!sentence) return null;
  return { isStretch: value.isStretch, sentence };
}

export function validateMatchAnalysis(value: unknown): MatchAnalysis | null {
  if (!isRecord(value)) return null;
  if (!Array.isArray(value.mustHaves)) return null;
  const mustHaves: MatchMustHave[] = [];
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

function tryParseJson(text: string): unknown | null {
  try {
    return JSON.parse(text) as unknown;
  } catch {
    return null;
  }
}

export function extractJsonObject(raw: string): string | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  const fenced = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const candidate = (fenced?.[1] ?? trimmed).trim();
  const start = candidate.indexOf("{");
  const end = candidate.lastIndexOf("}");
  if (start < 0 || end <= start) return null;
  return candidate.slice(start, end + 1);
}

function analysisText(analysis: MatchAnalysis): string {
  return [
    ...analysis.mustHaves.flatMap((item) => [item.requirement, item.quote]),
    ...analysis.gaps,
    analysis.stretch.sentence,
    analysis.summary,
  ].join("\n");
}

function sourceHaystack(context: MatchAnalysisContext): string {
  return `${context.resumeText ?? ""}\n${context.postingText ?? ""}`.toLowerCase();
}

function inventedPay(analysis: MatchAnalysis, context: MatchAnalysisContext): boolean {
  if (!context.payUnchecked) return false;
  const text = analysisText(analysis);
  const source = sourceHaystack(context);
  const amounts = text.match(PAY_AMOUNT) ?? [];
  return amounts.some((amount) => !source.includes(amount.toLowerCase().replace(/\s+/g, "")));
}

function inventedVisa(analysis: MatchAnalysis, context: MatchAnalysisContext): boolean {
  if (!context.visaUnchecked) return false;
  const text = analysisText(analysis);
  if (!VISA_ASSERT.test(text)) return false;
  return !VISA_ASSERT.test(sourceHaystack(context));
}

function enforceUncheckedPayVisa(
  analysis: MatchAnalysis,
  context: MatchAnalysisContext | undefined,
): MatchAnalysisFailure | null {
  if (!context) return null;
  if (inventedPay(analysis, context) || inventedVisa(analysis, context)) {
    return fail(MATCH_ANALYSIS_INVENTED_PAY_VISA_ERROR);
  }
  return null;
}

function parseValue(
  value: unknown,
  context: MatchAnalysisContext | undefined,
  repaired: boolean,
): MatchAnalysisParseResult {
  const analysis = validateMatchAnalysis(value);
  if (!analysis) return fail(MATCH_ANALYSIS_PARSE_ERROR);
  const invented = enforceUncheckedPayVisa(analysis, context);
  if (invented) return invented;
  return { ok: true, analysis, repaired };
}

export function parseMatchAnalysis(
  raw: string,
  context?: MatchAnalysisContext,
): MatchAnalysisParseResult {
  const trimmed = raw.trim();
  if (!trimmed) return fail(MATCH_ANALYSIS_PARSE_ERROR);

  const direct = tryParseJson(trimmed);
  if (direct !== null) return parseValue(direct, context, false);

  const extracted = extractJsonObject(trimmed);
  if (!extracted || extracted === trimmed) return fail(MATCH_ANALYSIS_PARSE_ERROR);
  const repairedValue = tryParseJson(extracted);
  if (repairedValue === null) return fail(MATCH_ANALYSIS_PARSE_ERROR);
  return parseValue(repairedValue, context, true);
}

export function isMatchAnalysis(value: unknown): value is MatchAnalysis {
  return validateMatchAnalysis(value) !== null;
}
