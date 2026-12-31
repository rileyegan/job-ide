import { daysBetween } from "./dates";
import type { ParsedGreenhouseJob } from "./greenhouse";
import { assertBoardToken } from "./greenhouse";
import { locationKey, nameKey, titleKey } from "./normalize";
import { buildPlan, EMPTY_FILTERS } from "./plan";
import { validateMatchAnalysis } from "../host/matchAnalysis";
import { defaultResumeSource, normalizeResumeSource, parseResumeSource } from "./resumeSource";
import {
  delayedMatchLabelForStage,
  isDelayedMatchLabel,
  matchLabelForDecisionKind,
} from "./labels";
import type {
  Channel,
  Company,
  ConnectorId,
  DecisionKind,
  DecisionSnapshot,
  DelayedLabelEvent,
  DelayedMatchLabel,
  Filters,
  Freshness,
  FrozenDecisionFeatures,
  ImmediateMatchLabel,
  InterestEvent,
  JourneyStatus,
  LedgerEntry,
  MatchAnalysis,
  Posting,
  RemotePolicy,
  ReqStatus,
  Requisition,
  SearchHit,
  SearchResult,
  Snapshot,
  Stage,
  StageEvent,
  StoredMatchAnalysis,
  VisaStatus,
} from "./types";
import { SNAPSHOT_VERSION } from "./types";

export const STALE_AFTER_DAYS = 45;

export type IdSource = () => string;

const STAGE_STATUS: Record<Stage, ReqStatus> = {
  applied: "applied",
  reply: "replied",
  screen: "interviewing",
  loop: "interviewing",
  offer: "offer",
  rejected: "rejected",
  ghosted: "ghosted",
  closed: "closed",
  withdrawn: "withdrawn",
};

const REPLY_STAGES = new Set<Stage>(["reply", "screen", "loop", "offer", "rejected"]);

const JOURNEY_STATUSES = new Set<ReqStatus>(["interested", "passed", "parked"]);

export function isJourneyStatus(status: ReqStatus): status is JourneyStatus {
  return JOURNEY_STATUSES.has(status);
}

export function canSetJourneyStatus(status: ReqStatus): boolean {
  return status === "open" || isJourneyStatus(status);
}

export function emptySnapshot(): Snapshot {
  return {
    version: SNAPSHOT_VERSION,
    companies: [],
    requisitions: [],
    postings: [],
    ledger: [],
    stages: [],
    interests: [],
    decisions: [],
    delayedLabels: [],
    boards: [],
    connectors: [
      { id: "manual", enabled: true },
      { id: "greenhouse", enabled: true },
      { id: "ashby", enabled: true },
    ],
    resumeSource: defaultResumeSource(),
  };
}

const INTEREST_DECISIONS = new Set<JourneyStatus>(["interested", "passed", "parked"]);

function parseInterestEvent(raw: unknown): InterestEvent | null {
  if (!raw || typeof raw !== "object") return null;
  const event = raw as Record<string, unknown>;
  if (typeof event.id !== "string" || !event.id) return null;
  if (typeof event.requisitionId !== "string" || !event.requisitionId) return null;
  if (typeof event.decidedAt !== "string" || !event.decidedAt) return null;
  if (typeof event.decision !== "string" || !INTEREST_DECISIONS.has(event.decision as JourneyStatus)) return null;
  if (event.note != null && typeof event.note !== "string") return null;
  if (event.resumeVersion != null && typeof event.resumeVersion !== "string") return null;
  const resumeVersion = typeof event.resumeVersion === "string" ? event.resumeVersion.trim() : "";
  return {
    id: event.id,
    requisitionId: event.requisitionId,
    decidedAt: event.decidedAt,
    decision: event.decision as JourneyStatus,
    note: typeof event.note === "string" ? event.note : "",
    resumeVersion: resumeVersion || null,
  };
}

function collapseCurrentInterests(events: InterestEvent[]): InterestEvent[] {
  const current = new Map<string, InterestEvent>();
  for (const event of events) {
    const previous = current.get(event.requisitionId);
    if (!previous) {
      current.set(event.requisitionId, event);
      continue;
    }
    const byTime = event.decidedAt.localeCompare(previous.decidedAt);
    if (byTime > 0 || (byTime === 0 && event.id.localeCompare(previous.id) >= 0)) {
      current.set(event.requisitionId, event);
    }
  }
  return [...current.values()];
}

function backfillInterestsFromJourney(snapshot: Snapshot): void {
  const recorded = new Set(snapshot.interests.map((event) => event.requisitionId));
  for (const role of snapshot.requisitions) {
    if (!isJourneyStatus(role.status) || recorded.has(role.id)) continue;
    snapshot.interests.push({
      id: `interest:${role.id}`,
      requisitionId: role.id,
      decidedAt: role.lastSeenAt || role.firstSeenAt,
      decision: role.status,
      note: "",
      resumeVersion: null,
    });
    recorded.add(role.id);
  }
}

export function parseSnapshot(raw: unknown): Snapshot | null {
  if (!raw || typeof raw !== "object") return null;
  const record = raw as Record<string, unknown>;
  if (record.version !== SNAPSHOT_VERSION) return null;
  for (const key of ["companies", "requisitions", "postings", "ledger", "stages", "boards", "connectors"]) {
    if (!Array.isArray(record[key])) return null;
  }
  if (record.interests != null && !Array.isArray(record.interests)) return null;
  if (record.decisions != null && !Array.isArray(record.decisions)) return null;
  if (record.delayedLabels != null && !Array.isArray(record.delayedLabels)) return null;
  const parsedInterests: InterestEvent[] = [];
  if (Array.isArray(record.interests)) {
    for (const item of record.interests) {
      const event = parseInterestEvent(item);
      if (!event) return null;
      parsedInterests.push(event);
    }
  }
  const connectors = record.connectors as { id?: unknown; enabled?: unknown }[];
  const ids = new Set(connectors.map((item) => item.id));
  if (!ids.has("manual") || !ids.has("greenhouse")) return null;
  if (connectors.some((item) => typeof item.enabled !== "boolean")) return null;
  if (!ids.has("ashby")) {
    connectors.push({ id: "ashby", enabled: true });
  }
  const snapshot = raw as Snapshot;
  snapshot.interests = collapseCurrentInterests(parsedInterests);
  backfillInterestsFromJourney(snapshot);
  const parsedDecisions: DecisionSnapshot[] = [];
  if (Array.isArray(record.decisions)) {
    for (const item of record.decisions) {
      const decision = parseDecisionSnapshot(item);
      if (!decision) return null;
      parsedDecisions.push(decision);
    }
  }
  snapshot.decisions = parsedDecisions;
  if (Array.isArray(record.delayedLabels)) {
    const parsedDelayed: DelayedLabelEvent[] = [];
    for (const item of record.delayedLabels) {
      const event = parseDelayedLabelEvent(item);
      if (!event) return null;
      parsedDelayed.push(event);
    }
    snapshot.delayedLabels = parsedDelayed;
  } else {
    snapshot.delayedLabels = backfillDelayedLabelsFromStages(snapshot);
  }
  snapshot.resumeSource = parseResumeSource(record.resumeSource);
  for (const role of snapshot.requisitions) {
    if (!role || typeof role !== "object") continue;
    role.lastAnalysis = parseStoredMatchAnalysis(role.lastAnalysis);
  }
  return snapshot;
}

function parseStoredMatchAnalysis(raw: unknown): StoredMatchAnalysis | null {
  if (raw == null) return null;
  if (!raw || typeof raw !== "object") return null;
  const record = raw as Record<string, unknown>;
  if (typeof record.analyzedAt !== "string" || !record.analyzedAt.trim()) return null;
  if (typeof record.model !== "string" || !record.model.trim()) return null;
  const analysis = validateMatchAnalysis(record.analysis);
  if (!analysis) return null;
  if (record.resumeVersion != null && typeof record.resumeVersion !== "string") return null;
  if (record.resumePath != null && typeof record.resumePath !== "string") return null;
  const resumeVersion = typeof record.resumeVersion === "string" ? record.resumeVersion.trim() : "";
  const resumePath = typeof record.resumePath === "string" ? record.resumePath.trim() : "";
  const id = typeof record.id === "string" && record.id.trim() ? record.id.trim() : record.analyzedAt;
  return {
    id,
    analyzedAt: record.analyzedAt,
    model: record.model.trim(),
    analysis,
    resumeVersion: resumeVersion || null,
    resumePath,
  };
}

function cloneSnapshot(snapshot: Snapshot): Snapshot {
  const next = structuredClone(snapshot);
  if (!Array.isArray(next.decisions)) next.decisions = [];
  if (!Array.isArray(next.delayedLabels)) next.delayedLabels = [];
  return next;
}

const DECISION_KINDS = new Set<DecisionKind>(["interested", "passed", "parked", "applied"]);
const REMOTE_POLICIES = new Set<RemotePolicy>(["remote", "hybrid", "onsite", "unknown"]);
const VISA_STATUSES = new Set<VisaStatus>(["unknown", "listed", "not_listed"]);
const FRESHNESS_VALUES = new Set<Freshness>(["listed", "aging", "unlisted", "manual"]);
const CONNECTOR_IDS = new Set<ConnectorId>(["manual", "greenhouse", "ashby"]);
const FILTER_REMOTES = new Set<Filters["remote"]>(["any", "remote", "hybrid", "onsite"]);
const FILTER_VISAS = new Set<Filters["visa"]>(["any", "listed", "not_listed"]);

function cloneFilters(filters?: Filters): Filters {
  const source = filters ?? EMPTY_FILTERS;
  return {
    title: source.title,
    location: source.location,
    department: source.department,
    postedWithinDays: source.postedWithinDays,
    remote: source.remote,
    compFloor: source.compFloor,
    visa: source.visa,
  };
}

function parseConnectorIdList(raw: unknown): ConnectorId[] | null {
  if (!Array.isArray(raw)) return null;
  const ids: ConnectorId[] = [];
  for (const item of raw) {
    if (typeof item !== "string" || !CONNECTOR_IDS.has(item as ConnectorId)) return null;
    ids.push(item as ConnectorId);
  }
  return ids;
}

function parseFrozenFilters(raw: unknown): Filters | null {
  if (!raw || typeof raw !== "object") return null;
  const record = raw as Record<string, unknown>;
  if (typeof record.title !== "string") return null;
  if (typeof record.location !== "string") return null;
  if (typeof record.department !== "string") return null;
  if (record.postedWithinDays != null && typeof record.postedWithinDays !== "number") return null;
  if (typeof record.remote !== "string" || !FILTER_REMOTES.has(record.remote as Filters["remote"])) return null;
  if (record.compFloor != null && typeof record.compFloor !== "number") return null;
  if (typeof record.visa !== "string" || !FILTER_VISAS.has(record.visa as Filters["visa"])) return null;
  return {
    title: record.title,
    location: record.location,
    department: record.department,
    postedWithinDays: typeof record.postedWithinDays === "number" ? record.postedWithinDays : null,
    remote: record.remote as Filters["remote"],
    compFloor: typeof record.compFloor === "number" ? record.compFloor : null,
    visa: record.visa as Filters["visa"],
  };
}

function parseFrozenFeatures(raw: unknown): FrozenDecisionFeatures | null {
  if (!raw || typeof raw !== "object") return null;
  const record = raw as Record<string, unknown>;
  if (typeof record.title !== "string") return null;
  if (typeof record.company !== "string") return null;
  if (typeof record.location !== "string") return null;
  if (typeof record.remote !== "string" || !REMOTE_POLICIES.has(record.remote as RemotePolicy)) return null;
  if (typeof record.department !== "string") return null;
  if (record.compMin != null && typeof record.compMin !== "number") return null;
  if (typeof record.compText !== "string") return null;
  if (typeof record.visa !== "string" || !VISA_STATUSES.has(record.visa as VisaStatus)) return null;
  if (typeof record.freshness !== "string" || !FRESHNESS_VALUES.has(record.freshness as Freshness)) return null;
  if (!record.connectors || typeof record.connectors !== "object") return null;
  const connectors = record.connectors as Record<string, unknown>;
  const sources = parseConnectorIdList(connectors.sources);
  const enabled = parseConnectorIdList(connectors.enabled);
  if (!sources || !enabled) return null;
  const filters = parseFrozenFilters(record.filters);
  if (!filters) return null;
  if (record.resumeVersion != null && typeof record.resumeVersion !== "string") return null;
  if (record.lastAnalysisId != null && typeof record.lastAnalysisId !== "string") return null;
  const resumeVersion = typeof record.resumeVersion === "string" ? record.resumeVersion.trim() : "";
  const lastAnalysisId = typeof record.lastAnalysisId === "string" ? record.lastAnalysisId.trim() : "";
  return {
    title: record.title,
    company: record.company,
    location: record.location,
    remote: record.remote as RemotePolicy,
    department: record.department,
    compMin: typeof record.compMin === "number" ? record.compMin : null,
    compText: record.compText,
    visa: record.visa as VisaStatus,
    freshness: record.freshness as Freshness,
    connectors: { sources, enabled },
    filters,
    resumeVersion: resumeVersion || null,
    lastAnalysisId: lastAnalysisId || null,
  };
}

const STAGES = new Set<Stage>([
  "applied",
  "reply",
  "screen",
  "loop",
  "offer",
  "rejected",
  "ghosted",
  "closed",
  "withdrawn",
]);

function parseImmediateLabel(raw: unknown, kind: DecisionKind): ImmediateMatchLabel | null | undefined {
  const derived = matchLabelForDecisionKind(kind);
  if (raw == null) return derived;
  if (raw === derived) return derived;
  return undefined;
}

function parseDecisionSnapshot(raw: unknown): DecisionSnapshot | null {
  if (!raw || typeof raw !== "object") return null;
  const record = raw as Record<string, unknown>;
  if (typeof record.id !== "string" || !record.id) return null;
  if (typeof record.requisitionId !== "string" || !record.requisitionId) return null;
  if (typeof record.decidedAt !== "string" || !record.decidedAt) return null;
  if (typeof record.kind !== "string" || !DECISION_KINDS.has(record.kind as DecisionKind)) return null;
  const kind = record.kind as DecisionKind;
  const label = parseImmediateLabel(record.label, kind);
  if (label === undefined) return null;
  const features = parseFrozenFeatures(record.features);
  if (!features) return null;
  return {
    id: record.id,
    requisitionId: record.requisitionId,
    decidedAt: record.decidedAt,
    kind,
    label,
    features,
  };
}

function parseDelayedLabelEvent(raw: unknown): DelayedLabelEvent | null {
  if (!raw || typeof raw !== "object") return null;
  const record = raw as Record<string, unknown>;
  if (typeof record.id !== "string" || !record.id) return null;
  if (typeof record.requisitionId !== "string" || !record.requisitionId) return null;
  if (typeof record.labeledAt !== "string" || !record.labeledAt) return null;
  if (typeof record.label !== "string" || !isDelayedMatchLabel(record.label)) return null;
  if (typeof record.stage !== "string" || !STAGES.has(record.stage as Stage)) return null;
  const stage = record.stage as Stage;
  if (delayedMatchLabelForStage(stage) !== record.label) return null;
  if (record.decisionId != null && typeof record.decisionId !== "string") return null;
  const decisionId = typeof record.decisionId === "string" && record.decisionId.trim() ? record.decisionId.trim() : null;
  return {
    id: record.id,
    requisitionId: record.requisitionId,
    labeledAt: record.labeledAt,
    label: record.label as DelayedMatchLabel,
    stage,
    decisionId,
  };
}

function latestAppliedDecisionId(snapshot: Snapshot, requisitionId: string): string | null {
  const applied = snapshot.decisions.filter(
    (item) => item.requisitionId === requisitionId && item.kind === "applied",
  );
  return applied.length > 0 ? applied[applied.length - 1]?.id ?? null : null;
}

function delayedLabelFromStage(snapshot: Snapshot, event: StageEvent): DelayedLabelEvent | null {
  const label = delayedMatchLabelForStage(event.stage);
  if (!label) return null;
  return {
    id: `delayed:${event.id}`,
    requisitionId: event.requisitionId,
    labeledAt: event.happenedAt,
    label,
    stage: event.stage,
    decisionId: latestAppliedDecisionId(snapshot, event.requisitionId),
  };
}

function backfillDelayedLabelsFromStages(snapshot: Snapshot): DelayedLabelEvent[] {
  const events: DelayedLabelEvent[] = [];
  for (const stage of snapshot.stages) {
    const labeled = delayedLabelFromStage(snapshot, stage);
    if (labeled) events.push(labeled);
  }
  return events;
}

function postingConnectors(snapshot: Snapshot, requisitionId: string): ConnectorId[] {
  const ids = new Set<ConnectorId>();
  for (const posting of snapshot.postings) {
    if (posting.requisitionId === requisitionId) ids.add(posting.connectorId);
  }
  return [...ids].sort();
}

function enabledConnectors(snapshot: Snapshot): ConnectorId[] {
  return snapshot.connectors.filter((item) => item.enabled).map((item) => item.id);
}

function freezeDecision(
  snapshot: Snapshot,
  role: Requisition,
  input: {
    kind: DecisionKind;
    decidedAt: string;
    resumeVersion: string | null;
    filters?: Filters;
    now: string;
    ids: IdSource;
  },
): DecisionSnapshot {
  const company = snapshot.companies.find((item) => item.id === role.companyId);
  const postings = snapshot.postings.filter((posting) => posting.requisitionId === role.id);
  const lastAnalysisId = role.lastAnalysis?.id?.trim() ? role.lastAnalysis.id.trim() : null;
  return {
    id: input.ids(),
    requisitionId: role.id,
    decidedAt: input.decidedAt,
    kind: input.kind,
    label: matchLabelForDecisionKind(input.kind),
    features: {
      title: role.title,
      company: company?.name ?? "",
      location: role.location,
      remote: role.remote,
      department: role.department,
      compMin: role.compMin,
      compText: role.compText,
      visa: role.visa,
      freshness: freshnessFor(postings, input.now),
      connectors: {
        sources: postingConnectors(snapshot, role.id),
        enabled: enabledConnectors(snapshot),
      },
      filters: cloneFilters(input.filters),
      resumeVersion: input.resumeVersion,
      lastAnalysisId,
    },
  };
}

function companyIdFor(key: string): string {
  return `company:${key}`;
}

function ensureCompany(companies: Company[], displayName: string): Company {
  const key = nameKey(displayName);
  if (!key) throw new Error("Company name is required.");
  const existing = companies.find((company) => company.nameKey === key);
  if (existing) return existing;
  const created: Company = { id: companyIdFor(key), name: displayName.trim(), nameKey: key };
  companies.push(created);
  return created;
}

const COMPANY_CONNECTORS = new Set<ConnectorId>(["greenhouse", "ashby"]);

function connectorOn(snapshot: Snapshot, id: ConnectorId): boolean {
  return snapshot.connectors.find((item) => item.id === id)?.enabled ?? false;
}

export function setConnectorEnabled(snapshot: Snapshot, id: ConnectorId, enabled: boolean): Snapshot {
  const next = cloneSnapshot(snapshot);
  const row = next.connectors.find((item) => item.id === id);
  if (!row) throw new Error("Unknown connector.");
  row.enabled = enabled;
  return next;
}

export function addBoard(snapshot: Snapshot, token: string, companyName = ""): Snapshot {
  const normalized = assertBoardToken(token);
  const next = cloneSnapshot(snapshot);
  const existing = next.boards.find((board) => board.token === normalized);
  if (existing) {
    if (companyName.trim()) existing.companyName = companyName.trim();
    return next;
  }
  next.boards.push({
    token: normalized,
    companyName: companyName.trim(),
    enabled: true,
    lastImportedAt: null,
  });
  return next;
}

export function setBoardEnabled(snapshot: Snapshot, token: string, enabled: boolean): Snapshot {
  const next = cloneSnapshot(snapshot);
  const board = next.boards.find((item) => item.token === assertBoardToken(token));
  if (!board) throw new Error("That board is not saved.");
  board.enabled = enabled;
  return next;
}

export function removeBoard(snapshot: Snapshot, token: string): Snapshot {
  const normalized = assertBoardToken(token);
  const next = cloneSnapshot(snapshot);
  next.boards = next.boards.filter((board) => board.token !== normalized);
  return next;
}

function postingFields(job: ParsedGreenhouseJob, fetchedAt: string, token: string, postingId: string, requisitionId: string): Posting {
  return {
    id: postingId,
    requisitionId,
    connectorId: "greenhouse",
    externalId: job.externalId,
    boardToken: token,
    sourceReqId: job.sourceReqId,
    url: job.url,
    title: job.title,
    location: job.location,
    department: job.department,
    remote: job.remote,
    postedAt: job.postedAt,
    updatedAt: job.updatedAt,
    stillListed: true,
    lastFetchedAt: fetchedAt,
  };
}

function applyPostingToRole(role: Requisition, posting: Posting): void {
  role.title = posting.title;
  role.titleKey = titleKey(posting.title);
  role.location = posting.location;
  role.remote = posting.remote;
  if (posting.department) role.department = posting.department;
  if (posting.url) role.canonicalUrl = posting.url;
  role.lastSeenAt = posting.lastFetchedAt;
}

function preferCompanyBoard(role: Requisition, postings: Posting[]): void {
  const board = postings.filter((posting) => posting.requisitionId === role.id && posting.connectorId === "greenhouse");
  const live = board.filter((posting) => posting.stillListed);
  const pool = live.length > 0 ? live : board;
  if (pool.length === 0) return;
  const best = [...pool].sort((a, b) => (b.postedAt ?? "").localeCompare(a.postedAt ?? ""))[0];
  applyPostingToRole(role, best);
}

function findRoleBySourceReq(requisitions: Requisition[], postings: Posting[], companyId: string, sourceReqId: string): Requisition | null {
  const hit = postings.find((posting) => {
    if (posting.connectorId !== "greenhouse" || posting.sourceReqId !== sourceReqId) return false;
    const role = requisitions.find((item) => item.id === posting.requisitionId);
    return role?.companyId === companyId;
  });
  if (!hit) return null;
  return requisitions.find((item) => item.id === hit.requisitionId) ?? null;
}

function findManualOnlyRole(
  requisitions: Requisition[],
  postings: Posting[],
  companyId: string,
  title: string,
  location: string,
): Requisition | null {
  const wantedTitle = titleKey(title);
  const wantedLocation = locationKey(location);
  const hits = requisitions.filter((role) => {
    if (role.companyId !== companyId || role.titleKey !== wantedTitle) return false;
    if (locationKey(role.location) !== wantedLocation) return false;
    const own = postings.filter((posting) => posting.requisitionId === role.id);
    return own.length > 0 && own.every((posting) => posting.connectorId === "manual");
  });
  return hits.length === 1 ? hits[0] : null;
}

function findUniqueBoardRole(
  requisitions: Requisition[],
  postings: Posting[],
  companyId: string,
  title: string,
  location: string,
): Requisition | null {
  const wantedTitle = titleKey(title);
  const wantedLocation = locationKey(location);
  const hits = requisitions.filter((role) => {
    if (role.companyId !== companyId || role.titleKey !== wantedTitle) return false;
    if (locationKey(role.location) !== wantedLocation) return false;
    return postings.some((posting) => posting.requisitionId === role.id && posting.connectorId === "greenhouse");
  });
  return hits.length === 1 ? hits[0] : null;
}

export interface ImportInput {
  token: string;
  companyName: string;
  jobs: ParsedGreenhouseJob[];
  fetchedAt: string;
  ids: IdSource;
}

export interface ImportResult {
  token: string;
  fetched: number;
  added: number;
  updated: number;
  missing: number;
}

export function importGreenhouse(snapshot: Snapshot, input: ImportInput): { snapshot: Snapshot; result: ImportResult } {
  const token = assertBoardToken(input.token);
  const next = cloneSnapshot(snapshot);
  const company = ensureCompany(next.companies, input.companyName || input.jobs.find((job) => job.companyName)?.companyName || token);
  let added = 0;
  let updated = 0;
  const seen = new Set<string>();

  for (const job of input.jobs) {
    seen.add(job.externalId);
    const existing = next.postings.find(
      (posting) => posting.connectorId === "greenhouse" && posting.externalId === job.externalId,
    );
    if (existing) {
      const refreshed = postingFields(job, input.fetchedAt, token, existing.id, existing.requisitionId);
      const index = next.postings.findIndex((posting) => posting.id === existing.id);
      next.postings[index] = refreshed;
      const role = next.requisitions.find((item) => item.id === existing.requisitionId);
      if (role) {
        role.lastSeenAt = input.fetchedAt;
        if (role.companyId !== company.id) role.companyId = company.id;
      }
      updated += 1;
      continue;
    }

    let role =
      (job.sourceReqId ? findRoleBySourceReq(next.requisitions, next.postings, company.id, job.sourceReqId) : null) ??
      findManualOnlyRole(next.requisitions, next.postings, company.id, job.title, job.location);

    if (!role) {
      role = {
        id: input.ids(),
        companyId: company.id,
        title: job.title,
        titleKey: titleKey(job.title),
        status: "open",
        location: job.location,
        remote: job.remote,
        department: job.department,
        compMin: null,
        compText: "",
        visa: "unknown",
        canonicalUrl: job.url,
        notes: "",
        firstSeenAt: input.fetchedAt,
        lastSeenAt: input.fetchedAt,
      };
      next.requisitions.push(role);
    } else {
      role.lastSeenAt = input.fetchedAt;
    }

    next.postings.push(postingFields(job, input.fetchedAt, token, input.ids(), role.id));
    added += 1;
  }

  let missing = 0;
  for (const posting of next.postings) {
    if (posting.connectorId !== "greenhouse" || posting.boardToken !== token) continue;
    if (seen.has(posting.externalId)) continue;
    if (posting.stillListed) missing += 1;
    posting.stillListed = false;
    posting.lastFetchedAt = input.fetchedAt;
  }

  for (const role of next.requisitions) {
    if (role.companyId !== company.id) continue;
    preferCompanyBoard(role, next.postings);
  }

  const board = next.boards.find((item) => item.token === token);
  if (board) {
    board.companyName = company.name;
    board.lastImportedAt = input.fetchedAt;
  } else {
    next.boards.push({
      token,
      companyName: company.name,
      enabled: true,
      lastImportedAt: input.fetchedAt,
    });
  }

  return {
    snapshot: next,
    result: { token, fetched: input.jobs.length, added, updated, missing },
  };
}

export interface ManualInput {
  company: string;
  title: string;
  url: string;
  location: string;
  department: string;
  remote: RemotePolicy;
  postedAt: string | null;
  compMin: number | null;
  compText: string;
  visa: VisaStatus;
  notes: string;
  ids: IdSource;
  now: string;
}

export function addManual(snapshot: Snapshot, input: ManualInput): { snapshot: Snapshot; requisitionId: string } {
  const companyName = input.company.trim();
  const title = input.title.trim();
  if (!companyName || !title) throw new Error("Company and title are required.");
  const next = cloneSnapshot(snapshot);
  const company = ensureCompany(next.companies, companyName);
  const existing = findUniqueBoardRole(next.requisitions, next.postings, company.id, title, input.location);
  let role = existing;
  if (!role) {
    role = {
      id: input.ids(),
      companyId: company.id,
      title,
      titleKey: titleKey(title),
      status: "open",
      location: input.location.trim(),
      remote: input.remote,
      department: input.department.trim(),
      compMin: input.compMin,
      compText: input.compText.trim(),
      visa: input.visa,
      canonicalUrl: input.url.trim(),
      notes: input.notes.trim(),
      firstSeenAt: input.now,
      lastSeenAt: input.now,
    };
    next.requisitions.push(role);
  } else {
    if (role.compMin == null && input.compMin != null) role.compMin = input.compMin;
    if (!role.compText && input.compText.trim()) role.compText = input.compText.trim();
    if (role.visa === "unknown" && input.visa !== "unknown") role.visa = input.visa;
    if (!role.department && input.department.trim()) role.department = input.department.trim();
    if (!role.notes && input.notes.trim()) role.notes = input.notes.trim();
    role.lastSeenAt = input.now;
  }

  const postingId = input.ids();
  next.postings.push({
    id: postingId,
    requisitionId: role.id,
    connectorId: "manual",
    externalId: postingId,
    boardToken: null,
    sourceReqId: null,
    url: input.url.trim(),
    title,
    location: input.location.trim(),
    department: input.department.trim(),
    remote: input.remote,
    postedAt: input.postedAt,
    updatedAt: null,
    stillListed: true,
    lastFetchedAt: input.now,
  });

  if (existing) preferCompanyBoard(role, next.postings);
  return { snapshot: next, requisitionId: role.id };
}

export interface RoleFactsInput {
  requisitionId: string;
  compMin: number | null;
  compText: string;
  visa: VisaStatus;
  department: string;
  notes: string;
}

export interface MatchAnalysisRecordInput {
  requisitionId: string;
  analyzedAt: string;
  model: string;
  analysis: MatchAnalysis;
  resumeVersion?: string | null;
  resumePath?: string | null;
  id?: string | null;
}

export function recordMatchAnalysis(snapshot: Snapshot, input: MatchAnalysisRecordInput): Snapshot {
  const analyzedAt = input.analyzedAt.trim();
  const model = input.model.trim();
  if (!analyzedAt) throw new Error("Match analysis needs a timestamp.");
  if (!model) throw new Error("Match analysis needs a model name.");
  const analysis = validateMatchAnalysis(input.analysis);
  if (!analysis) throw new Error("Match analysis reply was not valid JSON for the match schema.");
  const next = cloneSnapshot(snapshot);
  const role = next.requisitions.find((item) => item.id === input.requisitionId);
  if (!role) throw new Error("That role is not in the ledger.");
  const resumeVersion = input.resumeVersion?.trim() ? input.resumeVersion.trim() : null;
  const resumePath = input.resumePath?.trim() ? input.resumePath.trim() : next.resumeSource.path;
  const id = input.id?.trim() ? input.id.trim() : `analysis:${analyzedAt}`;
  role.lastAnalysis = { id, analyzedAt, model, analysis, resumeVersion, resumePath };
  return next;
}

export function setResumeSource(
  snapshot: Snapshot,
  input: { path?: string | null; version?: string | null },
): Snapshot {
  const next = cloneSnapshot(snapshot);
  next.resumeSource = normalizeResumeSource(input);
  return next;
}

export function updateRoleFacts(snapshot: Snapshot, input: RoleFactsInput): Snapshot {
  const next = cloneSnapshot(snapshot);
  const role = next.requisitions.find((item) => item.id === input.requisitionId);
  if (!role) throw new Error("That role is not in the ledger.");
  role.compMin = input.compMin;
  role.compText = input.compText.trim();
  role.visa = input.visa;
  role.department = input.department.trim();
  role.notes = input.notes.trim();
  return next;
}

export function setJourneyStatus(snapshot: Snapshot, requisitionId: string, status: JourneyStatus): Snapshot {
  const next = cloneSnapshot(snapshot);
  const role = next.requisitions.find((item) => item.id === requisitionId);
  if (!role) throw new Error("That role is not in the ledger.");
  if (!canSetJourneyStatus(role.status)) {
    throw new Error("Interest can be set only before an application is recorded.");
  }
  role.status = status;
  return next;
}

export interface InterestInput {
  requisitionId: string;
  decidedAt: string;
  decision: JourneyStatus;
  note?: string;
  resumeVersion?: string | null;
  filters?: Filters;
  now?: string;
  ids: IdSource;
}

export function currentInterest(snapshot: Snapshot, requisitionId: string): InterestEvent | null {
  return snapshot.interests.find((event) => event.requisitionId === requisitionId) ?? null;
}

export function recordInterest(snapshot: Snapshot, input: InterestInput): Snapshot {
  if (!INTEREST_DECISIONS.has(input.decision)) throw new Error("Interest decision must be interested, passed, or parked.");
  if (!input.decidedAt.trim()) throw new Error("Interest decisions need a decided-at time.");
  const next = cloneSnapshot(snapshot);
  const role = next.requisitions.find((item) => item.id === input.requisitionId);
  if (!role) throw new Error("That role is not in the ledger.");
  if (!canSetJourneyStatus(role.status)) {
    throw new Error("Interest can be set only before an application is recorded.");
  }
  const note = input.note?.trim() ?? "";
  const resumeVersion = input.resumeVersion?.trim() ? input.resumeVersion.trim() : null;
  const existing = next.interests.find((event) => event.requisitionId === role.id);
  if (existing) {
    existing.decidedAt = input.decidedAt;
    existing.decision = input.decision;
    existing.note = note;
    existing.resumeVersion = resumeVersion;
  } else {
    next.interests.push({
      id: input.ids(),
      requisitionId: role.id,
      decidedAt: input.decidedAt,
      decision: input.decision,
      note,
      resumeVersion,
    });
  }
  role.status = input.decision;
  const frozenResume = resumeVersion ?? (next.resumeSource.version.trim() || null);
  next.decisions.push(
    freezeDecision(next, role, {
      kind: input.decision,
      decidedAt: input.decidedAt,
      resumeVersion: frozenResume,
      filters: input.filters,
      now: input.now?.trim() || input.decidedAt,
      ids: input.ids,
    }),
  );
  return next;
}

export interface LedgerInput {
  requisitionId: string;
  appliedAt: string;
  channel: Channel;
  resumeVersion: string;
  answersNote: string;
  filters?: Filters;
  ids: IdSource;
  now: string;
}

export function addLedgerEntry(snapshot: Snapshot, input: LedgerInput): Snapshot {
  const resumeVersion = input.resumeVersion.trim();
  if (!resumeVersion) throw new Error("Name the resume version you sent.");
  const next = cloneSnapshot(snapshot);
  const role = next.requisitions.find((item) => item.id === input.requisitionId);
  if (!role) throw new Error("That role is not in the ledger.");
  const entry: LedgerEntry = {
    id: input.ids(),
    requisitionId: role.id,
    appliedAt: input.appliedAt,
    channel: input.channel,
    resumeVersion,
    answersNote: input.answersNote.trim(),
    createdAt: input.now,
  };
  next.ledger.push(entry);
  // Apply is self-reported. A later send adds another ledger row; it does not overwrite.
  if (canSetJourneyStatus(role.status)) role.status = "applied";
  next.decisions.push(
    freezeDecision(next, role, {
      kind: "applied",
      decidedAt: input.now,
      resumeVersion,
      filters: input.filters,
      now: input.now,
      ids: input.ids,
    }),
  );
  return next;
}

export interface StageInput {
  requisitionId: string;
  stage: Stage;
  happenedAt: string;
  note: string;
  ids: IdSource;
}

export function addStageEvent(snapshot: Snapshot, input: StageInput): Snapshot {
  const next = cloneSnapshot(snapshot);
  const role = next.requisitions.find((item) => item.id === input.requisitionId);
  if (!role) throw new Error("That role is not in the ledger.");
  const event: StageEvent = {
    id: input.ids(),
    requisitionId: role.id,
    stage: input.stage,
    happenedAt: input.happenedAt,
    note: input.note.trim(),
  };
  next.stages.push(event);
  role.status = statusFromStages(next.stages.filter((item) => item.requisitionId === role.id));
  const delayed = delayedLabelFromStage(next, event);
  if (delayed) {
    delayed.id = input.ids();
    next.delayedLabels.push(delayed);
  }
  return next;
}

function statusFromStages(events: StageEvent[]): ReqStatus {
  const ordered = [...events].sort((a, b) => {
    const byTime = a.happenedAt.localeCompare(b.happenedAt);
    if (byTime !== 0) return byTime;
    return a.id.localeCompare(b.id);
  });
  const latest = ordered[ordered.length - 1];
  return latest ? STAGE_STATUS[latest.stage] : "open";
}

export function removeRequisition(snapshot: Snapshot, requisitionId: string): Snapshot {
  const next = cloneSnapshot(snapshot);
  const role = next.requisitions.find((item) => item.id === requisitionId);
  if (!role) return next;
  next.requisitions = next.requisitions.filter((item) => item.id !== requisitionId);
  next.postings = next.postings.filter((item) => item.requisitionId !== requisitionId);
  next.ledger = next.ledger.filter((item) => item.requisitionId !== requisitionId);
  next.stages = next.stages.filter((item) => item.requisitionId !== requisitionId);
  next.interests = next.interests.filter((item) => item.requisitionId !== requisitionId);
  next.decisions = next.decisions.filter((item) => item.requisitionId !== requisitionId);
  next.delayedLabels = next.delayedLabels.filter((item) => item.requisitionId !== requisitionId);
  const companyStillUsed = next.requisitions.some((item) => item.companyId === role.companyId);
  if (!companyStillUsed) next.companies = next.companies.filter((item) => item.id !== role.companyId);
  return next;
}

export function freshnessFor(postings: Posting[], nowIso: string): Freshness {
  const board = postings.filter((posting) => COMPANY_CONNECTORS.has(posting.connectorId));
  if (board.length === 0) return "manual";
  const live = board.filter((posting) => posting.stillListed);
  if (live.length === 0) return "unlisted";
  const ages = live.map((posting) => (posting.postedAt ? daysBetween(posting.postedAt, nowIso) : null));
  const known = ages.filter((age): age is number => age != null);
  if (known.length === 0) return "listed";
  if (known.some((age) => age <= STALE_AFTER_DAYS)) return "listed";
  return "aging";
}

export function fieldSourceFor(postings: Posting[]): "Company board" | "Manual" {
  const liveBoard = postings.some((posting) => COMPANY_CONNECTORS.has(posting.connectorId) && posting.stillListed);
  if (liveBoard) return "Company board";
  const anyBoard = postings.some((posting) => COMPANY_CONNECTORS.has(posting.connectorId));
  return anyBoard ? "Company board" : "Manual";
}

function visiblePostings(snapshot: Snapshot, requisitionId: string): Posting[] {
  return snapshot.postings.filter((posting) => {
    if (posting.requisitionId !== requisitionId) return false;
    return connectorOn(snapshot, posting.connectorId);
  });
}

function publishDate(postings: Posting[]): string | null {
  const board = postings.filter((posting) => COMPANY_CONNECTORS.has(posting.connectorId) && posting.postedAt);
  const pool = board.length > 0 ? board : postings.filter((posting) => posting.postedAt);
  if (pool.length === 0) return null;
  return [...pool].sort((a, b) => (b.postedAt ?? "").localeCompare(a.postedAt ?? ""))[0].postedAt;
}

interface MatchFlags {
  compUnverified: boolean;
  visaUnverified: boolean;
}

function matches(role: Requisition, postings: Posting[], filters: Filters, nowIso: string): MatchFlags | null {
  const title = filters.title.trim().toLowerCase();
  if (title && !role.title.toLowerCase().includes(title)) return null;
  const location = filters.location.trim().toLowerCase();
  if (location && !role.location.toLowerCase().includes(location)) return null;
  if (filters.department.trim() && nameKey(role.department) !== nameKey(filters.department)) return null;
  if (filters.remote !== "any" && role.remote !== filters.remote) return null;
  if (filters.postedWithinDays != null && filters.postedWithinDays > 0) {
    const postedAt = publishDate(postings);
    const age = postedAt ? daysBetween(postedAt, nowIso) : null;
    if (age == null || age > filters.postedWithinDays) return null;
  }

  let compUnverified = false;
  if (filters.compFloor != null && filters.compFloor > 0) {
    if (role.compMin == null) {
      const hasBoard = postings.some((posting) => COMPANY_CONNECTORS.has(posting.connectorId));
      if (!hasBoard) return null;
      compUnverified = true;
    } else if (role.compMin < filters.compFloor) {
      return null;
    }
  }

  let visaUnverified = false;
  if (filters.visa !== "any") {
    if (role.visa === "unknown") {
      const hasBoard = postings.some((posting) => COMPANY_CONNECTORS.has(posting.connectorId));
      if (!hasBoard) return null;
      visaUnverified = true;
    } else if (role.visa !== filters.visa) {
      return null;
    }
  }

  return { compUnverified, visaUnverified };
}

const FRESHNESS_RANK: Record<Freshness, number> = {
  listed: 0,
  aging: 1,
  manual: 2,
  unlisted: 3,
};

export function search(snapshot: Snapshot, filters: Filters, nowIso: string): SearchResult {
  const hits: SearchHit[] = [];
  let hiddenBecauseDisabled = 0;

  for (const role of snapshot.requisitions) {
    const own = snapshot.postings.filter((posting) => posting.requisitionId === role.id);
    const visible = visiblePostings(snapshot, role.id);
    const flags = matches(role, own, filters, nowIso);
    if (!flags) continue;
    if (visible.length === 0) {
      hiddenBecauseDisabled += 1;
      continue;
    }
    const company = snapshot.companies.find((item) => item.id === role.companyId);
    if (!company) continue;
    hits.push({
      requisition: role,
      company,
      postings: visible,
      freshness: freshnessFor(visible, nowIso),
      fieldSource: fieldSourceFor(visible),
      compUnverified: flags.compUnverified,
      visaUnverified: flags.visaUnverified,
    });
  }

  hits.sort((a, b) => {
    const byFresh = FRESHNESS_RANK[a.freshness] - FRESHNESS_RANK[b.freshness];
    if (byFresh !== 0) return byFresh;
    const byCompany = a.company.name.localeCompare(b.company.name);
    if (byCompany !== 0) return byCompany;
    return a.requisition.title.localeCompare(b.requisition.title);
  });

  return {
    plan: buildPlan(filters, snapshot.connectors, snapshot.boards.filter((board) => board.enabled).length),
    hits,
    hiddenBecauseDisabled,
  };
}

export function replied(stages: StageEvent[]): boolean {
  return stages.some((event) => REPLY_STAGES.has(event.stage));
}
