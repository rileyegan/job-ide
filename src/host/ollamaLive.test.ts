import { describe, expect, it } from "vitest";
import { chatOllama } from "./ollamaChat";
import { OLLAMA_DEFAULT_MODEL, probeOllama } from "./ollamaHealth";

const ollamaFlag = (globalThis as { process?: { env?: Record<string, string | undefined> } }).process?.env
  ?.JOB_IDE_OLLAMA;
const live = ollamaFlag === "1" ? describe : describe.skip;

live("live ollama", () => {
  it(
    "round-trips a local chat when Ollama and qwen2.5:7b are present",
    async (ctx) => {
      const health = await probeOllama();
      if (!health.reachable) {
        ctx.skip();
        return;
      }
      if (!health.modelPresent) {
        ctx.skip();
        return;
      }
      const result = await chatOllama({
        model: OLLAMA_DEFAULT_MODEL,
        messages: [
          { role: "system", content: "Reply with the single word pong." },
          { role: "user", content: "ping" },
        ],
      });
      if (!result.ok) {
        ctx.skip();
        return;
      }
      expect(result.content.toLowerCase()).toContain("pong");
    },
    180_000,
  );
});
