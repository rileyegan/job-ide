import type { RemotePolicy } from "./types";

const PLACEHOLDER_REQ_IDS = new Set([
  "see opening id",
  "see opening",
  "n/a",
  "na",
  "none",
  "null",
  "tbd",
  "-",
]);

export interface ParsedGreenhouseJob {
  externalId: string;
  sourceReqId: string | null;
  title: string;
  url: string;
  location: string;
  department: string;
  remote: RemotePolicy;
  postedAt: string | null;
  updatedAt: string | null;
  companyName: string;
}

export class GreenhousePayloadError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "GreenhousePayloadError";
  }
}

export function assertBoardToken(token: string): string {
  const normalized = token.trim().toLowerCase();
  if (!/^[a-z0-9][a-z0-9_-]{0,80}$/.test(normalized)) {
    throw new Error("Use the board slug only, such as gitlab. No URL, spaces, or slashes.");
  }
  return normalized;
}

export function inferRemote(location: string): RemotePolicy {
  const text = location.toLowerCase();
  if (/\bhybrid\b/.test(text)) return "hybrid";
  if (/\bremote\b/.test(text)) return "remote";
  if (text.trim() === "") return "unknown";
  return "onsite";
}

export function cleanSourceReqId(value: unknown): string | null {
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  if (trimmed.length < 3 || trimmed.length > 40) return null;
  if (PLACEHOLDER_REQ_IDS.has(trimmed.toLowerCase())) return null;
  if (!/^[A-Za-z0-9][A-Za-z0-9._-]+$/.test(trimmed)) return null;
  return trimmed;
}

function readString(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

function readDate(value: unknown): string | null {
  const text = readString(value);
  if (!text) return null;
  const parsed = Date.parse(text);
  if (Number.isNaN(parsed)) return null;
  return new Date(parsed).toISOString();
}

export function parseGreenhouseJob(raw: unknown): ParsedGreenhouseJob | null {
  if (!raw || typeof raw !== "object") return null;
  const record = raw as Record<string, unknown>;
  const id = record.id;
  const externalId =
    typeof id === "number" && Number.isFinite(id)
      ? String(id)
      : typeof id === "string" && id.trim()
        ? id.trim()
        : "";
  const title = readString(record.title);
  if (!externalId || !title) return null;
  const locationRecord = record.location;
  const location =
    locationRecord && typeof locationRecord === "object"
      ? readString((locationRecord as { name?: unknown }).name)
      : "";
  return {
    externalId,
    sourceReqId: cleanSourceReqId(record.requisition_id),
    title,
    url: readString(record.absolute_url),
    location,
    department: "",
    remote: inferRemote(location),
    postedAt: readDate(record.first_published),
    updatedAt: readDate(record.updated_at),
    companyName: readString(record.company_name),
  };
}

export function parseGreenhouseBoardList(raw: unknown): ParsedGreenhouseJob[] {
  if (!raw || typeof raw !== "object" || !Array.isArray((raw as { jobs?: unknown }).jobs)) {
    throw new GreenhousePayloadError("Greenhouse returned a board list this app could not read.");
  }
  const jobs: ParsedGreenhouseJob[] = [];
  for (const item of (raw as { jobs: unknown[] }).jobs) {
    const parsed = parseGreenhouseJob(item);
    if (parsed) jobs.push(parsed);
  }
  return jobs;
}

export function readBoardName(raw: unknown, fallback: string): string {
  if (!raw || typeof raw !== "object") return fallback;
  const name = (raw as { name?: unknown }).name;
  if (typeof name === "string" && name.trim()) return name.trim();
  return fallback;
}
