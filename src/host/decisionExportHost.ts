export const DECISION_EXPORT_HOST_PATH = "/job-ide-host/decisions/export";
export const DECISION_EXPORT_FILENAME = "decisions.jsonl";
export const MAX_DECISION_EXPORT_BYTES = 8 * 1024 * 1024;

export interface DecisionExportSuccess {
  ok: true;
  path: string;
  rows: number;
}

export interface DecisionExportFailure {
  ok: false;
  error: string;
}

export type DecisionExportResult = DecisionExportSuccess | DecisionExportFailure;

export function countJsonlRows(jsonl: string): number {
  return jsonl.split("\n").filter((line) => line.trim()).length;
}

export function localAppDataDir(
  home: string,
  platform: string,
  appData = "",
): string {
  const root = home.replace(/\/+$/, "");
  if (platform === "darwin") return `${root}/Library/Application Support/job-ide`;
  if (platform === "win32") {
    const roaming = appData.trim() || `${root}/AppData/Roaming`;
    return `${roaming.replace(/\/+$/, "")}/job-ide`;
  }
  return `${root}/.config/job-ide`;
}

export function decisionExportFilePath(home: string, platform: string, appData = ""): string {
  return `${localAppDataDir(home, platform, appData)}/${DECISION_EXPORT_FILENAME}`;
}
