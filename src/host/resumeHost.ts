export const RESUME_READ_HOST_PATH = "/job-ide-host/resume/read";
export const MAX_RESUME_BYTES = 512 * 1024;

export interface ResumeReadSuccess {
  ok: true;
  path: string;
  text: string;
}

export interface ResumeReadFailure {
  ok: false;
  error: string;
}

export type ResumeReadResult = ResumeReadSuccess | ResumeReadFailure;

export function expandResumePath(raw: string, home: string): string {
  const trimmed = raw.trim();
  if (!trimmed) throw new Error("Set the active resume path in Setup.");
  const root = home.replace(/\/+$/, "");
  if (trimmed === "~") return root;
  if (trimmed.startsWith("~/")) return `${root}/${trimmed.slice(2)}`;
  return trimmed;
}
