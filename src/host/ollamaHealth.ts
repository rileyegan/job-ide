export const OLLAMA_HOST = "127.0.0.1";
export const OLLAMA_PORT = 11434;
export const OLLAMA_ORIGIN = `http://${OLLAMA_HOST}:${OLLAMA_PORT}`;
export const OLLAMA_DEFAULT_MODEL = "qwen2.5:7b";
export const OLLAMA_HEALTH_TIMEOUT_MS = 2000;

export interface OllamaHealth {
  reachable: boolean;
  modelPresent: boolean;
  models: string[];
  error: string | null;
}

export const OLLAMA_SETUP_COPY =
  "Ollama is not reachable at 127.0.0.1:11434. Job IDE still works for filter, fetch, and triage. To set it up: install Ollama, run ollama serve, then ollama pull qwen2.5:7b. Verify with curl http://127.0.0.1:11434.";

export const OLLAMA_MODEL_COPY =
  "Ollama is running at 127.0.0.1:11434, but qwen2.5:7b is not pulled. Run ollama pull qwen2.5:7b. Job IDE still works without that model.";

export function ollamaSetupCopy(health: OllamaHealth): string | null {
  if (!health.reachable) return OLLAMA_SETUP_COPY;
  if (!health.modelPresent) return OLLAMA_MODEL_COPY;
  return null;
}

function down(error: string): OllamaHealth {
  return { reachable: false, modelPresent: false, models: [], error };
}

function modelNames(payload: unknown): string[] {
  if (!payload || typeof payload !== "object") return [];
  const models = (payload as { models?: unknown }).models;
  if (!Array.isArray(models)) return [];
  const names: string[] = [];
  for (const item of models) {
    if (!item || typeof item !== "object") continue;
    const record = item as { name?: unknown; model?: unknown };
    const name = typeof record.name === "string" ? record.name : typeof record.model === "string" ? record.model : "";
    if (name) names.push(name);
  }
  return names;
}

function hasDefaultModel(models: string[]): boolean {
  return models.some((name) => name === OLLAMA_DEFAULT_MODEL || name.startsWith(`${OLLAMA_DEFAULT_MODEL}-`));
}

export async function probeOllama(
  fetchImpl: typeof fetch = fetch,
  timeoutMs = OLLAMA_HEALTH_TIMEOUT_MS,
): Promise<OllamaHealth> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetchImpl(`${OLLAMA_ORIGIN}/api/tags`, {
      method: "GET",
      signal: controller.signal,
    });
    if (!response.ok) {
      return down(`Ollama returned ${response.status} at ${OLLAMA_ORIGIN}.`);
    }
    let payload: unknown = null;
    try {
      payload = (await response.json()) as unknown;
    } catch {
      return down("Ollama returned a response this app could not read.");
    }
    const models = modelNames(payload);
    return {
      reachable: true,
      modelPresent: hasDefaultModel(models),
      models,
      error: null,
    };
  } catch {
    return down(`Ollama is not reachable at ${OLLAMA_HOST}:${OLLAMA_PORT}.`);
  } finally {
    clearTimeout(timer);
  }
}

function electronHealth(): (() => Promise<OllamaHealth>) | null {
  if (typeof window === "undefined") return null;
  const host = window.jobIdeHost;
  if (!host || host.kind !== "electron" || typeof host.ollamaHealth !== "function") return null;
  return host.ollamaHealth;
}

export async function checkOllamaHealth(): Promise<OllamaHealth> {
  try {
    const desktop = electronHealth();
    if (desktop) {
      const result = await desktop();
      if (!result || typeof result !== "object") {
        return down(`Ollama is not reachable at ${OLLAMA_HOST}:${OLLAMA_PORT}.`);
      }
      return {
        reachable: Boolean(result.reachable),
        modelPresent: Boolean(result.modelPresent),
        models: Array.isArray(result.models) ? result.models.filter((name) => typeof name === "string") : [],
        error: typeof result.error === "string" ? result.error : result.reachable ? null : `Ollama is not reachable at ${OLLAMA_HOST}:${OLLAMA_PORT}.`,
      };
    }
    return await probeOllama();
  } catch {
    return down(`Ollama is not reachable at ${OLLAMA_HOST}:${OLLAMA_PORT}.`);
  }
}
