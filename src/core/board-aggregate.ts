import type { ParsedGreenhouseJob } from "./greenhouse";
import { locationKey, nameKey, titleKey } from "./normalize";
import type { Filters, RemotePolicy } from "./types";

/**
 * Experiment only. The running app does not import this module.
 * It checks whether several public boards can land in one role list.
 */

export type BoardSource =
  | "greenhouse"
  | "himalayas"
  | "ashby"
  | "lever"
  | "remoteok"
  | "jobicy"
  | "ycombinator";

export const COMPANY_BOARDS = new Set<BoardSource>(["greenhouse", "ashby", "lever"]);

export const SOURCE_RANK: Record<BoardSource, number> = {
  greenhouse: 0,
  ashby: 1,
  lever: 2,
  himalayas: 3,
  ycombinator: 4,
  remoteok: 5,
  jobicy: 6,
};

/** What a pay-floor filter can honestly do on that board's list payload. */
export const PAY_PARITY: Record<BoardSource, "exact" | "dropped" | "unavailable"> = {
  greenhouse: "dropped",
  ashby: "dropped",
  lever: "dropped",
  himalayas: "exact",
  remoteok: "exact",
  jobicy: "exact",
  ycombinator: "unavailable",
};

export const YC_CANDIDATE_URLS = [
  "https://www.ycombinator.com/jobs.json",
  "https://www.workatastartup.com/jobs.json",
  "https://www.workatastartup.com/api/jobs?page=1",
] as const;

export interface NormalizedPosting {
  source: BoardSource;
  externalId: string;
  company: string;
  title: string;
  location: string;
  remote: RemotePolicy;
  department: string;
  url: string;
  postedAt: string | null;
  compMin: number | null;
  /** ISO currency of compMin. A peso amount is not USD. */
  compCurrency: string;
}

export interface AggregatedRole {
  id: string;
  company: string;
  title: string;
  location: string;
  remote: RemotePolicy;
  department: string;
  url: string;
  postedAt: string | null;
  compMin: number | null;
  compCurrency: string;
  fieldSource: BoardSource;
  postings: NormalizedPosting[];
}

export class BoardPayloadError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "BoardPayloadError";
  }
}

function text(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

function money(value: unknown): number | null {
  if (typeof value !== "number" || !Number.isFinite(value) || value <= 0) return null;
  return value;
}

function currencyCode(value: unknown): string {
  const code = text(value).toUpperCase();
  return /^[A-Z]{3}$/.test(code) ? code : "USD";
}

export function annualPay(amount: number | null, period: string | null): number | null {
  if (amount == null) return null;
  const unit = (period ?? "annual").trim().toLowerCase();
  if (unit === "" || unit === "annual" || unit.startsWith("year")) return Math.round(amount);
  if (unit.startsWith("month")) return Math.round(amount * 12);
  if (unit.startsWith("week")) return Math.round(amount * 52);
  if (unit.startsWith("day")) return Math.round(amount * 260);
  if (unit.startsWith("hour")) return Math.round(amount * 2080);
  return null;
}

function isoFromUnix(value: unknown): string | null {
  if (typeof value !== "number" || !Number.isFinite(value) || value <= 0) return null;
  const millis = value > 1e12 ? value : value * 1000;
  const parsed = new Date(millis);
  if (Number.isNaN(parsed.getTime())) return null;
  return parsed.toISOString();
}

function isoFromString(value: unknown): string | null {
  const raw = text(value);
  if (!raw) return null;
  const parsed = Date.parse(raw);
  if (Number.isNaN(parsed)) return null;
  return new Date(parsed).toISOString();
}

function remoteFromWords(value: string): RemotePolicy | null {
  const lower = value.toLowerCase();
  if (/\bhybrid\b/.test(lower)) return "hybrid";
  if (/\bremote\b/.test(lower)) return "remote";
  if (/\bon-?site\b/.test(lower)) return "onsite";
  return null;
}

export function fromGreenhouse(job: ParsedGreenhouseJob, companyName: string): NormalizedPosting | null {
  const company = job.companyName || companyName;
  if (!job.externalId || !job.title.trim() || !company.trim()) return null;
  return {
    source: "greenhouse",
    externalId: job.externalId,
    company,
    title: job.title,
    location: job.location,
    remote: job.remote,
    department: job.department,
    url: job.url,
    postedAt: job.postedAt,
    compMin: null,
    compCurrency: "USD",
  };
}

export function parseHimalayasJob(raw: unknown): NormalizedPosting | null {
  if (!raw || typeof raw !== "object") return null;
  const record = raw as Record<string, unknown>;
  const title = text(record.title);
  const company = text(record.companyName);
  const guid = text(record.guid);
  if (!title || !company || !guid) return null;
  const restrictions = Array.isArray(record.locationRestrictions)
    ? record.locationRestrictions.map((item) => text(item)).filter(Boolean)
    : [];
  const location = restrictions.join(", ");
  const hinted = remoteFromWords(location);
  return {
    source: "himalayas",
    externalId: guid.split("?")[0],
    company,
    title,
    location,
    remote: hinted ?? (location ? "unknown" : "remote"),
    department: "",
    url: guid.split("?")[0],
    postedAt: isoFromUnix(record.pubDate),
    compMin: annualPay(money(record.minSalary), text(record.salaryPeriod) || null),
    compCurrency: currencyCode(record.currency),
  };
}

export function parseHimalayasPage(raw: unknown): NormalizedPosting[] {
  if (!raw || typeof raw !== "object" || !Array.isArray((raw as { jobs?: unknown }).jobs)) {
    throw new BoardPayloadError("Himalayas returned a page this experiment could not read.");
  }
  return (raw as { jobs: unknown[] }).jobs.flatMap((job) => {
    const parsed = parseHimalayasJob(job);
    return parsed ? [parsed] : [];
  });
}

export function parseAshbyJob(raw: unknown, companyName: string): NormalizedPosting | null {
  if (!raw || typeof raw !== "object") return null;
  const record = raw as Record<string, unknown>;
  const title = text(record.title);
  const externalId = text(record.id);
  if (!title || !externalId || !companyName.trim()) return null;
  const workplace = text(record.workplaceType);
  const fromWorkplace = remoteFromWords(workplace);
  let remote: RemotePolicy = fromWorkplace ?? "unknown";
  if (!fromWorkplace && record.isRemote === true) remote = "remote";
  if (!fromWorkplace && record.isRemote !== true && text(record.location)) remote = "onsite";
  return {
    source: "ashby",
    externalId,
    company: companyName.trim(),
    title,
    location: text(record.location),
    remote,
    department: text(record.department),
    url: text(record.jobUrl),
    postedAt: isoFromString(record.publishedAt),
    compMin: null,
    compCurrency: "USD",
  };
}

export function parseAshbyBoard(raw: unknown, companyName: string): NormalizedPosting[] {
  if (!raw || typeof raw !== "object" || !Array.isArray((raw as { jobs?: unknown }).jobs)) {
    throw new BoardPayloadError("Ashby returned a board this experiment could not read.");
  }
  return (raw as { jobs: unknown[] }).jobs.flatMap((job) => {
    const parsed = parseAshbyJob(job, companyName);
    return parsed ? [parsed] : [];
  });
}

export function parseLeverJob(raw: unknown, companyName: string): NormalizedPosting | null {
  if (!raw || typeof raw !== "object") return null;
  const record = raw as Record<string, unknown>;
  const title = text(record.text);
  const externalId = text(record.id);
  if (!title || !externalId || !companyName.trim()) return null;
  const categories =
    record.categories && typeof record.categories === "object"
      ? (record.categories as Record<string, unknown>)
      : {};
  const workplace = remoteFromWords(text(record.workplaceType));
  return {
    source: "lever",
    externalId,
    company: companyName.trim(),
    title,
    location: text(categories.location),
    remote: workplace ?? "unknown",
    department: text(categories.department),
    url: text(record.hostedUrl),
    postedAt: isoFromUnix(record.createdAt),
    compMin: null,
    compCurrency: "USD",
  };
}

export function parseLeverBoard(raw: unknown, companyName: string): NormalizedPosting[] {
  if (!Array.isArray(raw)) {
    throw new BoardPayloadError("Lever returned a board this experiment could not read.");
  }
  return raw.flatMap((job) => {
    const parsed = parseLeverJob(job, companyName);
    return parsed ? [parsed] : [];
  });
}

export function parseRemoteOkJob(raw: unknown): NormalizedPosting | null {
  if (!raw || typeof raw !== "object") return null;
  const record = raw as Record<string, unknown>;
  const title = text(record.position);
  const company = text(record.company);
  const externalId = record.id == null ? "" : String(record.id).trim();
  if (!title || !company || !externalId) return null;
  return {
    source: "remoteok",
    externalId,
    company,
    title,
    location: text(record.location),
    remote: "remote",
    department: "",
    url: text(record.url),
    postedAt: isoFromString(record.date),
    compMin: annualPay(money(record.salary_min), "annual"),
    compCurrency: currencyCode(record.salaryCurrency ?? record.currency),
  };
}

export function parseJobicyJob(raw: unknown): NormalizedPosting | null {
  if (!raw || typeof raw !== "object") return null;
  const record = raw as Record<string, unknown>;
  const title = text(record.jobTitle);
  const company = text(record.companyName);
  const externalId = record.id == null ? "" : String(record.id).trim();
  if (!title || !company || !externalId) return null;
  const period = text(record.salaryPeriod) || "year";
  return {
    source: "jobicy",
    externalId,
    company,
    title,
    location: text(record.jobGeo),
    remote: "remote",
    department: "",
    url: text(record.url),
    postedAt: isoFromString(record.pubDate),
    compMin: annualPay(money(record.salaryMin), period),
    compCurrency: currencyCode(record.salaryCurrency),
  };
}

export function parseRemoteOkFeed(raw: unknown): NormalizedPosting[] {
  if (!Array.isArray(raw)) {
    throw new BoardPayloadError("Remote OK returned a feed this experiment could not read.");
  }
  return raw.flatMap((job) => {
    const parsed = parseRemoteOkJob(job);
    return parsed ? [parsed] : [];
  });
}

function dedupe(postings: NormalizedPosting[]): NormalizedPosting[] {
  const seen = new Set<string>();
  const unique: NormalizedPosting[] = [];
  for (const posting of postings) {
    const key = `${posting.source}:${posting.externalId}`;
    if (seen.has(key)) continue;
    seen.add(key);
    unique.push(posting);
  }
  return unique;
}

function byRank(a: NormalizedPosting, b: NormalizedPosting): number {
  return SOURCE_RANK[a.source] - SOURCE_RANK[b.source];
}

function seatKey(company: string, title: string, location: string): string {
  return `${nameKey(company)}|${titleKey(title)}|${locationKey(location)}`;
}

function roleFrom(postings: NormalizedPosting[]): AggregatedRole {
  const ordered = [...postings].sort(byRank);
  const lead = ordered[0];
  const department = ordered.find((posting) => posting.department)?.department ?? "";
  const paid = ordered.find((posting) => posting.compMin != null);
  const compMin = paid?.compMin ?? null;
  const compCurrency = paid?.compCurrency ?? "USD";
  return {
    id: `${lead.source}:${lead.externalId}`,
    company: lead.company,
    title: lead.title,
    location: lead.location,
    remote: lead.remote,
    department,
    url: lead.url,
    postedAt: lead.postedAt,
    compMin,
    compCurrency,
    fieldSource: lead.source,
    postings,
  };
}

function sameSeat(role: AggregatedRole, posting: NormalizedPosting): boolean {
  return seatKey(role.company, role.title, role.location) === seatKey(posting.company, posting.title, posting.location);
}

export function aggregateBoards(postings: NormalizedPosting[]): AggregatedRole[] {
  const unique = dedupe(postings).filter((posting) => posting.title.trim() && posting.company.trim());
  const roles = unique.filter((posting) => COMPANY_BOARDS.has(posting.source)).map((posting) => roleFrom([posting]));
  for (const posting of unique.filter((item) => !COMPANY_BOARDS.has(item.source))) {
    const matches = roles.filter((role) => sameSeat(role, posting));
    if (matches.length === 1) {
      matches[0].postings.push(posting);
      const refreshed = roleFrom(matches[0].postings);
      Object.assign(matches[0], refreshed, { postings: matches[0].postings });
      continue;
    }
    roles.push(roleFrom([posting]));
  }
  return roles.sort((a, b) => a.company.localeCompare(b.company) || a.title.localeCompare(b.title));
}

function matches(role: AggregatedRole, filters: Filters): boolean {
  const title = filters.title.trim().toLowerCase();
  if (title && !role.title.toLowerCase().includes(title)) return false;
  const location = filters.location.trim().toLowerCase();
  if (location && !role.location.toLowerCase().includes(location)) return false;
  if (filters.compFloor != null && filters.compFloor > 0 && role.compCurrency === "USD") {
    if (role.compMin == null) {
      const payIsExact = role.postings.every((posting) => PAY_PARITY[posting.source] === "exact");
      if (payIsExact) return false;
    } else if (role.compMin < filters.compFloor) {
      return false;
    }
  }
  return true;
}

export function searchBoards(
  postings: NormalizedPosting[],
  filters: Filters,
  enabled: ReadonlySet<BoardSource>,
): { roles: AggregatedRole[]; hidden: number } {
  const visible = postings.filter((posting) => enabled.has(posting.source));
  const all = aggregateBoards(postings).filter((role) => matches(role, filters));
  const shown = aggregateBoards(visible).filter((role) => matches(role, filters));
  const hidden = all.filter((role) => role.postings.every((posting) => !enabled.has(posting.source))).length;
  return { roles: shown, hidden };
}

export async function ycCandidateIsJobList(url: string, fetchImpl: typeof fetch = fetch): Promise<boolean> {
  let response: Response;
  try {
    response = await fetchImpl(url, { headers: { Accept: "application/json" } });
  } catch {
    return false;
  }
  if (!response.ok) return false;
  const type = response.headers.get("content-type") ?? "";
  if (!type.includes("json")) return false;
  const payload: unknown = await response.json();
  if (Array.isArray(payload)) return payload.some((item) => item && typeof item === "object" && "title" in item);
  if (payload && typeof payload === "object" && Array.isArray((payload as { jobs?: unknown }).jobs)) return true;
  return false;
}
