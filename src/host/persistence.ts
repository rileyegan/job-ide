import type { Snapshot } from "../core/types";

export interface JobIdeHost {
  kind: "electron";
  load: () => Promise<{ snapshot: unknown | null; error: string | null }>;
  save: (snapshot: Snapshot) => Promise<void>;
  path: () => Promise<string>;
  ollamaHealth?: () => Promise<import("./ollamaHealth").OllamaHealth>;
  ollamaAnalyze?: (
    input: import("./ollamaChat").AnalyzeMatchInput,
  ) => Promise<import("./ollamaChat").OllamaAnalyzeResult>;
  resumeRead?: (path: string) => Promise<import("./resumeHost").ResumeReadResult>;
  decisionsExport?: (jsonl: string) => Promise<import("./decisionExportHost").DecisionExportResult>;
}

export interface LoadResult {
  snapshot: unknown | null;
  error: string | null;
  where: string;
}

function electronHost(): JobIdeHost | null {
  const host = window.jobIdeHost;
  if (!host || host.kind !== "electron") return null;
  return host;
}

const DB_NAME = "job-ide";
const STORE = "ledger";
const KEY = "snapshot";

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, 1);
    request.onupgradeneeded = () => {
      if (!request.result.objectStoreNames.contains(STORE)) {
        request.result.createObjectStore(STORE);
      }
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error ?? new Error("The browser ledger could not be opened."));
  });
}

async function loadBrowser(): Promise<unknown | null> {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const request = db.transaction(STORE, "readonly").objectStore(STORE).get(KEY);
    request.onsuccess = () => resolve(request.result ?? null);
    request.onerror = () => reject(request.error ?? new Error("The browser ledger could not be read."));
  });
}

async function saveBrowser(snapshot: Snapshot): Promise<void> {
  const db = await openDb();
  await new Promise<void>((resolve, reject) => {
    const request = db.transaction(STORE, "readwrite").objectStore(STORE).put(snapshot, KEY);
    request.onsuccess = () => resolve();
    request.onerror = () => reject(request.error ?? new Error("The browser ledger could not be saved."));
  });
}

export async function loadLedger(): Promise<LoadResult> {
  const desktop = electronHost();
  if (desktop) {
    const [loaded, where] = await Promise.all([desktop.load(), desktop.path()]);
    return { snapshot: loaded.snapshot, error: loaded.error, where };
  }
  try {
    return {
      snapshot: await loadBrowser(),
      error: null,
      where: "Saved in this browser profile",
    };
  } catch (error) {
    return {
      snapshot: null,
      error: error instanceof Error ? error.message : "The browser ledger could not be read.",
      where: "Saved in this browser profile",
    };
  }
}

export async function saveLedger(snapshot: Snapshot): Promise<void> {
  const desktop = electronHost();
  if (desktop) {
    await desktop.save(snapshot);
    return;
  }
  await saveBrowser(snapshot);
}
