import { describe, expect, it, vi } from "vitest";
import matchPrompt from "../../prompts/job-match.md?raw";
import {
  OLLAMA_ANALYZE_HOST_PATH,
  OLLAMA_CHAT_TIMEOUT_MS,
  analyzeMatch,
  buildAnalyzeUserMessage,
  chatOllama,
  runAnalyzeMatch,
} from "./ollamaChat";
import { MATCH_ANALYSIS_PARSE_ERROR, type MatchAnalysis } from "./matchAnalysis";
import { OLLAMA_DEFAULT_MODEL, OLLAMA_ORIGIN } from "./ollamaHealth";

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

const sampleInput = {
  resumeText: "Built payment risk models in Python.",
  postingText: "Must have Python and payments experience.",
  resumeVersion: "risk-v3",
  title: "Staff Engineer",
  company: "Acme",
  location: "Remote",
  remote: "remote",
  department: "Risk",
  compMin: null,
  compText: "",
  visa: "unknown",
};

const validAnalysis: MatchAnalysis = {
  mustHaves: [{ requirement: "Python", status: "met", quote: "Must have Python" }],
  gaps: [],
  stretch: { isStretch: false, sentence: "The resume covers the stated must-have." },
  summary: "Python is present. Pay and visa were unchecked.",
  confidence: 0.4,
};

const validAnalysisJson = JSON.stringify(validAnalysis);

describe("chatOllama", () => {
  it("POSTs /api/chat with stream false and returns the assistant message", async () => {
    const fetchImpl = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      expect(String(input)).toBe(`${OLLAMA_ORIGIN}/api/chat`);
      expect(init?.method).toBe("POST");
      expect(init?.headers).toEqual({ "Content-Type": "application/json" });
      const body = JSON.parse(String(init?.body)) as {
        model: string;
        stream: boolean;
        messages: { role: string; content: string }[];
      };
      expect(body.model).toBe(OLLAMA_DEFAULT_MODEL);
      expect(body.stream).toBe(false);
      expect(body.messages).toEqual([{ role: "user", content: "hello" }]);
      return jsonResponse({
        model: OLLAMA_DEFAULT_MODEL,
        message: { role: "assistant", content: '{"summary":"ok"}' },
        done: true,
      });
    });

    await expect(
      chatOllama({ messages: [{ role: "user", content: "hello" }] }, fetchImpl as unknown as typeof fetch),
    ).resolves.toEqual({
      ok: true,
      model: OLLAMA_DEFAULT_MODEL,
      content: '{"summary":"ok"}',
    });
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });

  it("returns a clear error when Ollama is unreachable", async () => {
    const fetchImpl = vi.fn(async () => {
      throw new TypeError("fetch failed");
    });
    await expect(
      chatOllama({ messages: [{ role: "user", content: "hello" }] }, fetchImpl as unknown as typeof fetch),
    ).resolves.toEqual({
      ok: false,
      error: "Ollama is not reachable at 127.0.0.1:11434.",
    });
  });

  it("returns a clear timeout error", async () => {
    const fetchImpl = vi.fn((_input: RequestInfo | URL, init?: RequestInit) => {
      return new Promise<Response>((_resolve, reject) => {
        init?.signal?.addEventListener("abort", () => {
          reject(new DOMException("Aborted", "AbortError"));
        });
      });
    });
    await expect(
      chatOllama(
        { messages: [{ role: "user", content: "hello" }] },
        fetchImpl as unknown as typeof fetch,
        20,
      ),
    ).resolves.toEqual({
      ok: false,
      error: "Ollama chat timed out after 20ms.",
    });
  });

  it("returns a clear error for a non-OK status, unreadable body, or missing message", async () => {
    const badStatus = vi.fn(async () => jsonResponse({ error: "nope" }, 500));
    await expect(
      chatOllama({ messages: [{ role: "user", content: "hello" }] }, badStatus as unknown as typeof fetch),
    ).resolves.toEqual({
      ok: false,
      error: "Ollama returned 500 at http://127.0.0.1:11434.",
    });

    const badBody = vi.fn(async () => new Response("not-json", { status: 200 }));
    await expect(
      chatOllama({ messages: [{ role: "user", content: "hello" }] }, badBody as unknown as typeof fetch),
    ).resolves.toEqual({
      ok: false,
      error: "Ollama returned a chat response this app could not read.",
    });

    const missing = vi.fn(async () => jsonResponse({ done: true }));
    await expect(
      chatOllama({ messages: [{ role: "user", content: "hello" }] }, missing as unknown as typeof fetch),
    ).resolves.toEqual({
      ok: false,
      error: "Ollama chat reply had no assistant message.",
    });
  });

  it("refuses an empty message list without calling HTTP", async () => {
    const fetchImpl = vi.fn();
    await expect(chatOllama({ messages: [] }, fetchImpl as unknown as typeof fetch)).resolves.toEqual({
      ok: false,
      error: "Ollama chat needs at least one message.",
    });
    expect(fetchImpl).not.toHaveBeenCalled();
  });
});

describe("analyze match host path", () => {
  it("loads the Job IDE prompt and marks unchecked pay and visa", () => {
    expect(matchPrompt).toContain("JSON-only advisory output");
    const user = buildAnalyzeUserMessage(sampleInput);
    expect(user).toContain("pay: unchecked");
    expect(user).toContain("visa: unchecked");
    expect(user).toContain("Resume version: risk-v3");
    expect(user).not.toMatch(/pay: \$/);
  });

  it("runs one analyze call through the chat client", async () => {
    const fetchImpl = vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
      const body = JSON.parse(String(init?.body)) as {
        stream: boolean;
        messages: { role: string; content: string }[];
      };
      expect(body.stream).toBe(false);
      expect(body.messages[0]?.role).toBe("system");
      expect(body.messages[0]?.content).toContain("JSON-only advisory output");
      expect(body.messages[1]?.role).toBe("user");
      expect(body.messages[1]?.content).toContain("Staff Engineer");
      return jsonResponse({
        model: OLLAMA_DEFAULT_MODEL,
        message: { role: "assistant", content: validAnalysisJson },
      });
    });

    await expect(
      runAnalyzeMatch(sampleInput, {
        systemPrompt: matchPrompt,
        fetchImpl: fetchImpl as unknown as typeof fetch,
      }),
    ).resolves.toEqual({
      ok: true,
      model: OLLAMA_DEFAULT_MODEL,
      content: validAnalysisJson,
      analysis: validAnalysis,
    });
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    expect(String(fetchImpl.mock.calls[0]?.[0])).toBe(`${OLLAMA_ORIGIN}/api/chat`);
  });

  it("retries once to repair invalid JSON, then returns the parsed analysis", async () => {
    const fetchImpl = vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
      const body = JSON.parse(String(init?.body)) as {
        messages: { role: string; content: string }[];
      };
      if (fetchImpl.mock.calls.length === 1) {
        return jsonResponse({
          model: OLLAMA_DEFAULT_MODEL,
          message: { role: "assistant", content: "not json" },
        });
      }
      expect(body.messages[1]?.content).toContain("The previous reply was not valid match JSON.");
      expect(body.messages[1]?.content).toContain("not json");
      return jsonResponse({
        model: OLLAMA_DEFAULT_MODEL,
        message: { role: "assistant", content: validAnalysisJson },
      });
    });

    await expect(
      runAnalyzeMatch(sampleInput, {
        systemPrompt: matchPrompt,
        fetchImpl: fetchImpl as unknown as typeof fetch,
      }),
    ).resolves.toEqual({
      ok: true,
      model: OLLAMA_DEFAULT_MODEL,
      content: validAnalysisJson,
      analysis: validAnalysis,
    });
    expect(fetchImpl).toHaveBeenCalledTimes(2);
  });

  it("returns an error and no score when the repair retry is still invalid", async () => {
    const fetchImpl = vi.fn(async () =>
      jsonResponse({
        model: OLLAMA_DEFAULT_MODEL,
        message: { role: "assistant", content: '{"confidence":0.9}' },
      }),
    );

    const result = await runAnalyzeMatch(sampleInput, {
      systemPrompt: matchPrompt,
      fetchImpl: fetchImpl as unknown as typeof fetch,
    });
    expect(result).toEqual({
      ok: false,
      error: MATCH_ANALYSIS_PARSE_ERROR,
    });
    expect(result).not.toHaveProperty("analysis");
    expect(JSON.stringify(result)).not.toMatch(/"confidence"/);
    expect(fetchImpl).toHaveBeenCalledTimes(2);
  });

  it("uses the default chat timeout constant", () => {
    expect(OLLAMA_CHAT_TIMEOUT_MS).toBe(60_000);
  });
});

describe("analyzeMatch renderer path", () => {
  it("uses the Electron host and does not fetch Ollama from the renderer", async () => {
    const originalWindow = globalThis.window;
    const fetchImpl = vi.fn();
    vi.stubGlobal("fetch", fetchImpl);
    vi.stubGlobal("window", {
      jobIdeHost: {
        kind: "electron",
        load: async () => ({ snapshot: null, error: null }),
        save: async () => undefined,
        path: async () => "/tmp/ledger.json",
        ollamaAnalyze: async () => ({
          ok: true,
          model: OLLAMA_DEFAULT_MODEL,
          content: validAnalysisJson,
          analysis: validAnalysis,
        }),
      },
    });
    try {
      await expect(analyzeMatch(sampleInput)).resolves.toEqual({
        ok: true,
        model: OLLAMA_DEFAULT_MODEL,
        content: validAnalysisJson,
        analysis: validAnalysis,
      });
      expect(fetchImpl).not.toHaveBeenCalled();
    } finally {
      vi.stubGlobal("window", originalWindow);
      vi.unstubAllGlobals();
    }
  });

  it("posts to the same-origin host path in a browser session", async () => {
    const originalWindow = globalThis.window;
    const fetchImpl = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      expect(String(input)).toBe(OLLAMA_ANALYZE_HOST_PATH);
      expect(String(input)).not.toContain("11434");
      expect(init?.method).toBe("POST");
      return jsonResponse({
        ok: true,
        model: OLLAMA_DEFAULT_MODEL,
        content: validAnalysisJson,
        analysis: validAnalysis,
      });
    });
    vi.stubGlobal("window", {});
    vi.stubGlobal("fetch", fetchImpl);
    try {
      await expect(analyzeMatch(sampleInput)).resolves.toEqual({
        ok: true,
        model: OLLAMA_DEFAULT_MODEL,
        content: validAnalysisJson,
        analysis: validAnalysis,
      });
    } finally {
      vi.stubGlobal("window", originalWindow);
      vi.unstubAllGlobals();
    }
  });

  it("returns a host error when the renderer cannot reach the analyze host", async () => {
    const originalWindow = globalThis.window;
    vi.stubGlobal("window", {});
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => {
        throw new TypeError("fetch failed");
      }),
    );
    try {
      await expect(analyzeMatch(sampleInput)).resolves.toEqual({
        ok: false,
        error: "Match analysis needs the Job IDE host. The renderer does not call Ollama chat directly.",
      });
    } finally {
      vi.stubGlobal("window", originalWindow);
      vi.unstubAllGlobals();
    }
  });
});

describe("runAnalyzeMatch", () => {
  it("refuses an empty system prompt", async () => {
    const fetchImpl = vi.fn();
    await expect(
      runAnalyzeMatch(sampleInput, {
        systemPrompt: "   ",
        fetchImpl: fetchImpl as unknown as typeof fetch,
      }),
    ).resolves.toEqual({
      ok: false,
      error: "The match prompt could not be read.",
    });
    expect(fetchImpl).not.toHaveBeenCalled();
  });
});
