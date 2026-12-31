import { serializeDecisionJsonl } from "../core/decisionExport";
import type { Snapshot } from "../core/types";
import {
  DECISION_EXPORT_HOST_PATH,
  type DecisionExportResult,
} from "./decisionExportHost";

function fail(error: string): DecisionExportResult {
  return { ok: false, error };
}

function electronExport(): ((jsonl: string) => Promise<DecisionExportResult>) | null {
  if (typeof window === "undefined") return null;
  const host = window.jobIdeHost;
  if (!host || host.kind !== "electron" || typeof host.decisionsExport !== "function") return null;
  return host.decisionsExport;
}

function normalizeExport(result: unknown): DecisionExportResult {
  if (!result || typeof result !== "object") {
    return fail("The Job IDE host returned an export reply this app could not read.");
  }
  const record = result as { ok?: unknown; path?: unknown; rows?: unknown; error?: unknown };
  if (
    record.ok === true &&
    typeof record.path === "string" &&
    record.path &&
    typeof record.rows === "number" &&
    Number.isFinite(record.rows)
  ) {
    return { ok: true, path: record.path, rows: record.rows };
  }
  if (typeof record.error === "string" && record.error) return fail(record.error);
  return fail("The Job IDE host returned an export reply this app could not read.");
}

async function exportViaBrowserHost(jsonl: string): Promise<DecisionExportResult> {
  const response = await fetch(DECISION_EXPORT_HOST_PATH, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ jsonl }),
  });
  let payload: unknown = null;
  try {
    payload = (await response.json()) as unknown;
  } catch {
    return fail("The Job IDE host returned an export reply this app could not read.");
  }
  if (!response.ok) {
    const record = payload && typeof payload === "object" ? (payload as { error?: unknown }) : null;
    if (record && typeof record.error === "string" && record.error) return fail(record.error);
    return fail(`The Job IDE host returned ${response.status} for the decision export.`);
  }
  return normalizeExport(payload);
}

export async function exportDecisionsLocally(snapshot: Snapshot): Promise<DecisionExportResult> {
  const jsonl = serializeDecisionJsonl(snapshot);
  try {
    const desktop = electronExport();
    if (desktop) return normalizeExport(await desktop(jsonl));
    if (typeof window === "undefined") {
      return fail("Decision export needs the Job IDE host.");
    }
    return await exportViaBrowserHost(jsonl);
  } catch {
    return fail("Decision export stays on this machine. The renderer does not write the file directly.");
  }
}
