import {
  isMatchAnalysis,
  parseMatchAnalysis,
  type MatchAnalysis,
  type MatchAnalysisContext,
} from "./matchAnalysis";
import { OLLAMA_DEFAULT_MODEL, OLLAMA_HOST, OLLAMA_ORIGIN, OLLAMA_PORT } from "./ollamaHealth";

export const OLLAMA_CHAT_TIMEOUT_MS = 60_000;
export const OLLAMA_ANALYZE_HOST_PATH = "/job-ide-host/ollama/analyze";

export interface OllamaChatMessage {
  role: "system" | "user" | "assistant";
  content: string;
}

export interface OllamaChatRequest {
  model?: string;
  messages: OllamaChatMessage[];
}

export interface OllamaChatSuccess {
  ok: true;
  model: string;
  content: string;
}

export interface OllamaChatFailure {
  ok: false;
  error: string;
}

export type OllamaChatResult = OllamaChatSuccess | OllamaChatFailure;

export interface AnalyzeMatchInput {
  resumeText: string;
  postingText: string;
  resumeVersion?: string | null;
  title?: string;
  company?: string;
  location?: string;
  remote?: string;
  department?: string;
  compMin?: number | null;
  compText?: string;
  visa?: string;
}

export interface OllamaAnalyzeSuccess {
  ok: true;
  model: string;
  content: string;
  analysis: MatchAnalysis;
}

export type OllamaAnalyzeResult = OllamaAnalyzeSuccess | OllamaChatFailure;

function fail(error: string): OllamaChatFailure {
  return { ok: false, error };
}

function isAbortError(error: unknown): boolean {
  return (
    (error instanceof DOMException && error.name === "AbortError") ||
    (error instanceof Error && error.name === "AbortError")
  );
}

function assistantContent(payload: unknown): { model: string | null; content: string } | null {
  if (!payload || typeof payload !== "object") return null;
  const record = payload as { model?: unknown; message?: unknown };
  if (!record.message || typeof record.message !== "object") return null;
  const message = record.message as { content?: unknown };
  if (typeof message.content !== "string") return null;
  return {
    model: typeof record.model === "string" && record.model ? record.model : null,
    content: message.content,
  };
}

export async function chatOllama(
  request: OllamaChatRequest,
  fetchImpl: typeof fetch = fetch,
  timeoutMs = OLLAMA_CHAT_TIMEOUT_MS,
): Promise<OllamaChatResult> {
  if (!Array.isArray(request.messages) || request.messages.length === 0) {
    return fail("Ollama chat needs at least one message.");
  }
  const model = typeof request.model === "string" && request.model.trim() ? request.model.trim() : OLLAMA_DEFAULT_MODEL;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetchImpl(`${OLLAMA_ORIGIN}/api/chat`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        model,
        messages: request.messages,
        stream: false,
      }),
      signal: controller.signal,
    });
    if (!response.ok) {
      return fail(`Ollama returned ${response.status} at ${OLLAMA_ORIGIN}.`);
    }
    let payload: unknown = null;
    try {
      payload = (await response.json()) as unknown;
    } catch {
      return fail("Ollama returned a chat response this app could not read.");
    }
    const parsed = assistantContent(payload);
    if (!parsed) {
      return fail("Ollama chat reply had no assistant message.");
    }
    return {
      ok: true,
      model: parsed.model ?? model,
      content: parsed.content,
    };
  } catch (error) {
    if (controller.signal.aborted || isAbortError(error)) {
      return fail(`Ollama chat timed out after ${timeoutMs}ms.`);
    }
    return fail(`Ollama is not reachable at ${OLLAMA_HOST}:${OLLAMA_PORT}.`);
  } finally {
    clearTimeout(timer);
  }
}

function fieldOrUnchecked(value: string | null | undefined): string {
  const trimmed = (value ?? "").trim();
  if (!trimmed || trimmed.toLowerCase() === "unknown") return "unchecked";
  return trimmed;
}

function payOrUnchecked(compMin: number | null | undefined, compText: string | undefined): string {
  const note = (compText ?? "").trim();
  const hasMin = typeof compMin === "number" && Number.isFinite(compMin);
  if (!hasMin && !note) return "unchecked";
  if (hasMin && note) return `${compMin} (${note})`;
  if (hasMin) return String(compMin);
  return note;
}

export function buildAnalyzeUserMessage(input: AnalyzeMatchInput): string {
  const resumeVersion = fieldOrUnchecked(input.resumeVersion ?? "");
  return [
    "Analyze this resume against this job posting.",
    "",
    `Resume version: ${resumeVersion}`,
    "Resume:",
    input.resumeText.trim() || "(empty)",
    "",
    "Posting:",
    input.postingText.trim() || "(empty)",
    "",
    "Role fields:",
    `title: ${fieldOrUnchecked(input.title)}`,
    `company: ${fieldOrUnchecked(input.company)}`,
    `location: ${fieldOrUnchecked(input.location)}`,
    `remote: ${fieldOrUnchecked(input.remote)}`,
    `department: ${fieldOrUnchecked(input.department)}`,
    `pay: ${payOrUnchecked(input.compMin, input.compText)}`,
    `visa: ${fieldOrUnchecked(input.visa)}`,
  ].join("\n");
}

export function buildAnalyzeMessages(systemPrompt: string, input: AnalyzeMatchInput): OllamaChatMessage[] {
  return [
    { role: "system", content: systemPrompt },
    { role: "user", content: buildAnalyzeUserMessage(input) },
  ];
}

export function matchAnalysisContextFromInput(input: AnalyzeMatchInput): MatchAnalysisContext {
  return {
    resumeText: input.resumeText,
    postingText: input.postingText,
    payUnchecked: payOrUnchecked(input.compMin, input.compText) === "unchecked",
    visaUnchecked: fieldOrUnchecked(input.visa) === "unchecked",
  };
}

export function buildRepairUserMessage(previousReply: string): string {
  return [
    "The previous reply was not valid match JSON.",
    "Return only one JSON object in the required shape.",
    "Do not invent pay or visa when those fields were unchecked.",
    "Do not add markdown fences, a preamble, or a score outside that object.",
    "",
    "Previous reply:",
    previousReply.trim() || "(empty)",
  ].join("\n");
}

function parsedAnalyzeSuccess(
  chat: OllamaChatSuccess,
  context: MatchAnalysisContext,
): OllamaAnalyzeResult {
  const parsed = parseMatchAnalysis(chat.content, context);
  if (!parsed.ok) return fail(parsed.error);
  return {
    ok: true,
    model: chat.model,
    content: chat.content,
    analysis: parsed.analysis,
  };
}

export async function runAnalyzeMatch(
  input: AnalyzeMatchInput,
  options: {
    systemPrompt: string;
    model?: string;
    fetchImpl?: typeof fetch;
    timeoutMs?: number;
  },
): Promise<OllamaAnalyzeResult> {
  if (!options.systemPrompt.trim()) {
    return fail("The match prompt could not be read.");
  }
  const fetchImpl = options.fetchImpl ?? fetch;
  const timeoutMs = options.timeoutMs ?? OLLAMA_CHAT_TIMEOUT_MS;
  const context = matchAnalysisContextFromInput(input);
  const first = await chatOllama(
    {
      model: options.model,
      messages: buildAnalyzeMessages(options.systemPrompt, input),
    },
    fetchImpl,
    timeoutMs,
  );
  if (!first.ok) return first;
  const parsedFirst = parsedAnalyzeSuccess(first, context);
  if (parsedFirst.ok) return parsedFirst;

  const repair = await chatOllama(
    {
      model: options.model ?? first.model,
      messages: [
        { role: "system", content: options.systemPrompt },
        { role: "user", content: buildRepairUserMessage(first.content) },
      ],
    },
    fetchImpl,
    timeoutMs,
  );
  if (!repair.ok) return repair;
  return parsedAnalyzeSuccess(repair, context);
}

function electronAnalyze(): ((input: AnalyzeMatchInput) => Promise<OllamaAnalyzeResult>) | null {
  if (typeof window === "undefined") return null;
  const host = window.jobIdeHost;
  if (!host || host.kind !== "electron" || typeof host.ollamaAnalyze !== "function") return null;
  return host.ollamaAnalyze;
}

function normalizeAnalyzeResult(result: unknown): OllamaAnalyzeResult {
  if (!result || typeof result !== "object") {
    return fail("The Job IDE host returned an analyze reply this app could not read.");
  }
  const record = result as {
    ok?: unknown;
    model?: unknown;
    content?: unknown;
    analysis?: unknown;
    error?: unknown;
  };
  if (record.ok === true && typeof record.content === "string" && isMatchAnalysis(record.analysis)) {
    return {
      ok: true,
      model: typeof record.model === "string" && record.model ? record.model : OLLAMA_DEFAULT_MODEL,
      content: record.content,
      analysis: record.analysis,
    };
  }
  if (typeof record.error === "string" && record.error) {
    return fail(record.error);
  }
  return fail("The Job IDE host returned an analyze reply this app could not read.");
}

async function analyzeViaBrowserHost(input: AnalyzeMatchInput): Promise<OllamaAnalyzeResult> {
  const response = await fetch(OLLAMA_ANALYZE_HOST_PATH, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(input),
  });
  let payload: unknown = null;
  try {
    payload = (await response.json()) as unknown;
  } catch {
    return fail("The Job IDE host returned an analyze reply this app could not read.");
  }
  if (!response.ok) {
    const record = payload && typeof payload === "object" ? (payload as { error?: unknown }) : null;
    if (record && typeof record.error === "string" && record.error) return fail(record.error);
    return fail(`The Job IDE host returned ${response.status} for match analysis.`);
  }
  return normalizeAnalyzeResult(payload);
}

export async function analyzeMatch(input: AnalyzeMatchInput): Promise<OllamaAnalyzeResult> {
  try {
    const desktop = electronAnalyze();
    if (desktop) {
      return normalizeAnalyzeResult(await desktop(input));
    }
    if (typeof window === "undefined") {
      return fail("Match analysis needs the Job IDE host. This process has no analyze host.");
    }
    return await analyzeViaBrowserHost(input);
  } catch {
    return fail("Match analysis needs the Job IDE host. The renderer does not call Ollama chat directly.");
  }
}
