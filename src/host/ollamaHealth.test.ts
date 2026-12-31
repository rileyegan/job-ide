import { describe, expect, it, vi } from "vitest";
import {
  OLLAMA_DEFAULT_MODEL,
  OLLAMA_MODEL_COPY,
  OLLAMA_ORIGIN,
  OLLAMA_SETUP_COPY,
  checkOllamaHealth,
  ollamaSetupCopy,
  probeOllama,
} from "./ollamaHealth";

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

describe("probeOllama", () => {
  it("reports the default model when /api/tags lists it", async () => {
    const fetchImpl = vi.fn(async (input: RequestInfo | URL) => {
      expect(String(input)).toBe(`${OLLAMA_ORIGIN}/api/tags`);
      return jsonResponse({ models: [{ name: OLLAMA_DEFAULT_MODEL }] });
    });
    const health = await probeOllama(fetchImpl as unknown as typeof fetch);
    expect(health).toEqual({
      reachable: true,
      modelPresent: true,
      models: [OLLAMA_DEFAULT_MODEL],
      error: null,
    });
    expect(ollamaSetupCopy(health)).toBeNull();
  });

  it("stays reachable when the default model is missing", async () => {
    const fetchImpl = vi.fn(async () => jsonResponse({ models: [{ name: "llama3.2:3b" }] }));
    const health = await probeOllama(fetchImpl as unknown as typeof fetch);
    expect(health.reachable).toBe(true);
    expect(health.modelPresent).toBe(false);
    expect(ollamaSetupCopy(health)).toBe(OLLAMA_MODEL_COPY);
  });

  it("fails soft when the server is down", async () => {
    const fetchImpl = vi.fn(async () => {
      throw new TypeError("fetch failed");
    });
    await expect(probeOllama(fetchImpl as unknown as typeof fetch)).resolves.toEqual({
      reachable: false,
      modelPresent: false,
      models: [],
      error: "Ollama is not reachable at 127.0.0.1:11434.",
    });
    expect(ollamaSetupCopy(await probeOllama(fetchImpl as unknown as typeof fetch))).toBe(OLLAMA_SETUP_COPY);
  });

  it("fails soft on a non-OK status or unreadable body", async () => {
    const badStatus = vi.fn(async () => jsonResponse({ error: "nope" }, 500));
    await expect(probeOllama(badStatus as unknown as typeof fetch)).resolves.toMatchObject({
      reachable: false,
      error: "Ollama returned 500 at http://127.0.0.1:11434.",
    });

    const badBody = vi.fn(async () => new Response("not-json", { status: 200 }));
    await expect(probeOllama(badBody as unknown as typeof fetch)).resolves.toMatchObject({
      reachable: false,
      error: "Ollama returned a response this app could not read.",
    });
  });

  it("fails soft when the probe times out", async () => {
    const fetchImpl = vi.fn((_input: RequestInfo | URL, init?: RequestInit) => {
      return new Promise<Response>((_resolve, reject) => {
        init?.signal?.addEventListener("abort", () => {
          reject(new DOMException("Aborted", "AbortError"));
        });
      });
    });
    await expect(probeOllama(fetchImpl as unknown as typeof fetch, 20)).resolves.toMatchObject({
      reachable: false,
      error: "Ollama is not reachable at 127.0.0.1:11434.",
    });
  });
});

describe("checkOllamaHealth", () => {
  it("never throws when the host probe rejects", async () => {
    const originalWindow = globalThis.window;
    vi.stubGlobal("window", {
      jobIdeHost: {
        kind: "electron",
        load: async () => ({ snapshot: null, error: null }),
        save: async () => undefined,
        path: async () => "/tmp/ledger.json",
        ollamaHealth: async () => {
          throw new Error("ipc failed");
        },
      },
    });
    try {
      await expect(checkOllamaHealth()).resolves.toMatchObject({
        reachable: false,
        error: "Ollama is not reachable at 127.0.0.1:11434.",
      });
    } finally {
      vi.stubGlobal("window", originalWindow);
    }
  });
});
