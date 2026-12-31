import { readFileSync } from "node:fs";
import type { IncomingMessage, ServerResponse } from "node:http";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import react from "@vitejs/plugin-react";
import { defineConfig, type Plugin } from "vitest/config";
import { OLLAMA_ANALYZE_HOST_PATH, runAnalyzeMatch, type AnalyzeMatchInput } from "./src/host/ollamaChat.ts";

const MATCH_PROMPT_PATH = join(dirname(fileURLToPath(import.meta.url)), "prompts/job-match.md");

function readBody(req: IncomingMessage): Promise<string> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    req.on("data", (chunk) => {
      chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
    });
    req.on("end", () => resolve(Buffer.concat(chunks).toString("utf8")));
    req.on("error", reject);
  });
}

function sendJson(res: ServerResponse, status: number, body: unknown): void {
  res.statusCode = status;
  res.setHeader("Content-Type", "application/json");
  res.end(JSON.stringify(body));
}

async function analyzeMatchOnHost(input: AnalyzeMatchInput) {
  let systemPrompt = "";
  try {
    systemPrompt = readFileSync(MATCH_PROMPT_PATH, "utf8");
  } catch {
    return { ok: false as const, error: "The match prompt could not be read." };
  }
  return runAnalyzeMatch(input, { systemPrompt });
}

function ollamaAnalyzeHostPlugin(): Plugin {
  return {
    name: "job-ide-ollama-analyze-host",
    configureServer(server) {
      server.middlewares.use(OLLAMA_ANALYZE_HOST_PATH, (req, res, next) => {
        if (req.method !== "POST") {
          next();
          return;
        }
        void (async () => {
          try {
            const raw = await readBody(req);
            let input: AnalyzeMatchInput = { resumeText: "", postingText: "" };
            if (raw.trim()) {
              const parsed = JSON.parse(raw) as unknown;
              if (parsed && typeof parsed === "object") {
                input = parsed as AnalyzeMatchInput;
              }
            }
            const result = await analyzeMatchOnHost(input);
            sendJson(res, result.ok ? 200 : 502, result);
          } catch {
            sendJson(res, 400, {
              ok: false,
              error: "The Job IDE host could not read the analyze request.",
            });
          }
        })();
      });
    },
  };
}

export default defineConfig({
  base: "./",
  plugins: [react(), ollamaAnalyzeHostPlugin()],
  server: { host: "127.0.0.1", port: 5173, strictPort: true },
  build: { outDir: "dist", emptyOutDir: true },
  test: { environment: "node", include: ["src/**/*.test.ts"] },
});
