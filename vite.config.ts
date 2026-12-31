import { mkdirSync, readFileSync, renameSync, statSync, writeFileSync } from "node:fs";
import type { IncomingMessage, ServerResponse } from "node:http";
import { homedir, platform } from "node:os";
import { dirname, isAbsolute, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import react from "@vitejs/plugin-react";
import { defineConfig, type Plugin } from "vitest/config";
import {
  DECISION_EXPORT_HOST_PATH,
  MAX_DECISION_EXPORT_BYTES,
  countJsonlRows,
  decisionExportFilePath,
} from "./src/host/decisionExportHost.ts";
import { OLLAMA_ANALYZE_HOST_PATH, runAnalyzeMatch, type AnalyzeMatchInput } from "./src/host/ollamaChat.ts";
import { MAX_RESUME_BYTES, RESUME_READ_HOST_PATH, expandResumePath } from "./src/host/resumeHost.ts";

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

function readResumeFile(rawPath: string) {
  const configured = rawPath.trim();
  if (!configured) {
    return { ok: false as const, error: "Set the active resume path in Setup." };
  }
  let resolved = configured;
  try {
    resolved = expandResumePath(configured, homedir());
    if (!isAbsolute(resolved)) resolved = resolve(resolved);
    const stat = statSync(resolved);
    if (!stat.isFile()) {
      return { ok: false as const, error: `The active resume path is not a file: ${resolved}` };
    }
    if (stat.size > MAX_RESUME_BYTES) {
      return { ok: false as const, error: `The active resume file is larger than ${MAX_RESUME_BYTES} bytes.` };
    }
    const text = readFileSync(resolved, "utf8");
    if (text.includes("\0")) {
      return { ok: false as const, error: "The active resume file is not plain text." };
    }
    return { ok: true as const, path: resolved, text };
  } catch {
    return { ok: false as const, error: `The active resume could not be read at ${resolved}.` };
  }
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

function writeDecisionExport(jsonl: string) {
  if (typeof jsonl !== "string") {
    return { ok: false as const, error: "Decision export needs JSONL text." };
  }
  if (jsonl.includes("\0")) {
    return { ok: false as const, error: "Decision export JSONL is not plain text." };
  }
  if (Buffer.byteLength(jsonl, "utf8") > MAX_DECISION_EXPORT_BYTES) {
    return { ok: false as const, error: `Decision export is larger than ${MAX_DECISION_EXPORT_BYTES} bytes.` };
  }
  const file = decisionExportFilePath(homedir(), platform(), process.env.APPDATA ?? "");
  try {
    mkdirSync(dirname(file), { recursive: true });
    const temporary = `${file}.tmp`;
    writeFileSync(temporary, jsonl);
    renameSync(temporary, file);
    return { ok: true as const, path: file, rows: countJsonlRows(jsonl) };
  } catch {
    return { ok: false as const, error: `Decision export could not be written at ${file}.` };
  }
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
      server.middlewares.use(RESUME_READ_HOST_PATH, (req, res, next) => {
        if (req.method !== "POST") {
          next();
          return;
        }
        void (async () => {
          try {
            const raw = await readBody(req);
            let path = "";
            if (raw.trim()) {
              const parsed = JSON.parse(raw) as unknown;
              if (parsed && typeof parsed === "object" && typeof (parsed as { path?: unknown }).path === "string") {
                path = (parsed as { path: string }).path;
              }
            }
            const result = readResumeFile(path);
            sendJson(res, result.ok ? 200 : 404, result);
          } catch {
            sendJson(res, 400, {
              ok: false,
              error: "The Job IDE host could not read the resume request.",
            });
          }
        })();
      });
      server.middlewares.use(DECISION_EXPORT_HOST_PATH, (req, res, next) => {
        if (req.method !== "POST") {
          next();
          return;
        }
        void (async () => {
          try {
            const raw = await readBody(req);
            let jsonl = "";
            if (raw.trim()) {
              const parsed = JSON.parse(raw) as unknown;
              if (parsed && typeof parsed === "object" && typeof (parsed as { jsonl?: unknown }).jsonl === "string") {
                jsonl = (parsed as { jsonl: string }).jsonl;
              }
            }
            const result = writeDecisionExport(jsonl);
            sendJson(res, result.ok ? 200 : 400, result);
          } catch {
            sendJson(res, 400, {
              ok: false,
              error: "The Job IDE host could not read the decision export request.",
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
