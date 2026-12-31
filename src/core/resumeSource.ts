import type { ResumeSource } from "./types";

export const DEFAULT_RESUME_PATH = "~/Documents/resume.txt";
export const DEFAULT_RESUME_VERSION = "";

export function defaultResumeSource(): ResumeSource {
  return {
    path: DEFAULT_RESUME_PATH,
    version: DEFAULT_RESUME_VERSION,
  };
}

export function parseResumeSource(raw: unknown): ResumeSource {
  const fallback = defaultResumeSource();
  if (!raw || typeof raw !== "object") return fallback;
  const record = raw as Record<string, unknown>;
  const path = typeof record.path === "string" ? record.path.trim() : "";
  const version = typeof record.version === "string" ? record.version.trim() : "";
  return {
    path: path || fallback.path,
    version,
  };
}

export function normalizeResumeSource(input: { path?: string | null; version?: string | null }): ResumeSource {
  const path = (input.path ?? "").trim();
  if (!path) throw new Error("Name the active resume path.");
  return {
    path,
    version: (input.version ?? "").trim(),
  };
}
