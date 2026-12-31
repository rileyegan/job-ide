import { RESUME_READ_HOST_PATH, type ResumeReadResult } from "./resumeHost";

function fail(error: string): ResumeReadResult {
  return { ok: false, error };
}

function electronResumeRead(): ((path: string) => Promise<ResumeReadResult>) | null {
  if (typeof window === "undefined") return null;
  const host = window.jobIdeHost;
  if (!host || host.kind !== "electron" || typeof host.resumeRead !== "function") return null;
  return host.resumeRead;
}

function normalizeResumeRead(result: unknown): ResumeReadResult {
  if (!result || typeof result !== "object") {
    return fail("The Job IDE host returned a resume reply this app could not read.");
  }
  const record = result as { ok?: unknown; path?: unknown; text?: unknown; error?: unknown };
  if (record.ok === true && typeof record.path === "string" && typeof record.text === "string") {
    return { ok: true, path: record.path, text: record.text };
  }
  if (typeof record.error === "string" && record.error) return fail(record.error);
  return fail("The Job IDE host returned a resume reply this app could not read.");
}

async function readViaBrowserHost(path: string): Promise<ResumeReadResult> {
  const response = await fetch(RESUME_READ_HOST_PATH, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ path }),
  });
  let payload: unknown = null;
  try {
    payload = (await response.json()) as unknown;
  } catch {
    return fail("The Job IDE host returned a resume reply this app could not read.");
  }
  if (!response.ok) {
    const record = payload && typeof payload === "object" ? (payload as { error?: unknown }) : null;
    if (record && typeof record.error === "string" && record.error) return fail(record.error);
    return fail(`The Job IDE host returned ${response.status} for the active resume.`);
  }
  return normalizeResumeRead(payload);
}

export async function readActiveResume(path: string): Promise<ResumeReadResult> {
  try {
    const desktop = electronResumeRead();
    if (desktop) return normalizeResumeRead(await desktop(path));
    if (typeof window === "undefined") {
      return fail("Reading the active resume needs the Job IDE host.");
    }
    return await readViaBrowserHost(path);
  } catch {
    return fail("The active resume could not be read. The renderer does not open local files directly.");
  }
}
