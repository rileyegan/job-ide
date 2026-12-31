export const SNAPSHOT_VERSION = 1;

export type ConnectorId = "manual" | "greenhouse" | "ashby";

export type RemotePolicy = "remote" | "hybrid" | "onsite" | "unknown";

export type VisaStatus = "unknown" | "listed" | "not_listed";

export type JourneyStatus = "interested" | "passed" | "parked";

export type ReqStatus =
  | "open"
  | JourneyStatus
  | "applied"
  | "replied"
  | "interviewing"
  | "offer"
  | "rejected"
  | "ghosted"
  | "closed"
  | "withdrawn";

export type Stage =
  | "applied"
  | "reply"
  | "screen"
  | "loop"
  | "offer"
  | "rejected"
  | "ghosted"
  | "closed"
  | "withdrawn";

export type Channel = "cold" | "referral";

export type Freshness = "listed" | "aging" | "unlisted" | "manual";

export type Parity = "exact" | "approximate" | "dropped";

export type FilterKey =
  | "title"
  | "location"
  | "postedWithinDays"
  | "remote"
  | "department"
  | "compFloor"
  | "visa";

export interface Filters {
  title: string;
  location: string;
  department: string;
  postedWithinDays: number | null;
  remote: "any" | "remote" | "hybrid" | "onsite";
  compFloor: number | null;
  visa: "any" | "listed" | "not_listed";
}

export interface ConnectorSetting {
  id: ConnectorId;
  enabled: boolean;
}

export interface Company {
  id: string;
  name: string;
  nameKey: string;
}

export interface Requisition {
  id: string;
  companyId: string;
  title: string;
  titleKey: string;
  status: ReqStatus;
  location: string;
  remote: RemotePolicy;
  department: string;
  compMin: number | null;
  compText: string;
  visa: VisaStatus;
  canonicalUrl: string;
  notes: string;
  firstSeenAt: string;
  lastSeenAt: string;
  lastAnalysis?: StoredMatchAnalysis | null;
}

export type MustHaveStatus = "met" | "unmet";

export interface MatchMustHave {
  requirement: string;
  status: MustHaveStatus;
  quote: string;
}

export interface MatchStretch {
  isStretch: boolean;
  sentence: string;
}

export interface MatchAnalysis {
  mustHaves: MatchMustHave[];
  gaps: string[];
  stretch: MatchStretch;
  summary: string;
  confidence: number;
}

export interface StoredMatchAnalysis {
  id: string;
  analyzedAt: string;
  model: string;
  analysis: MatchAnalysis;
  resumeVersion: string | null;
  resumePath: string;
}

export interface ResumeSource {
  path: string;
  version: string;
}

export interface Posting {
  id: string;
  requisitionId: string;
  connectorId: ConnectorId;
  externalId: string;
  boardToken: string | null;
  sourceReqId: string | null;
  url: string;
  title: string;
  location: string;
  department: string;
  remote: RemotePolicy;
  postedAt: string | null;
  updatedAt: string | null;
  stillListed: boolean;
  lastFetchedAt: string;
}

export interface LedgerEntry {
  id: string;
  requisitionId: string;
  appliedAt: string;
  channel: Channel;
  resumeVersion: string;
  answersNote: string;
  createdAt: string;
}

export interface InterestEvent {
  id: string;
  requisitionId: string;
  decidedAt: string;
  decision: JourneyStatus;
  note: string;
  resumeVersion: string | null;
}

export type DecisionKind = JourneyStatus | "applied";

export type ImmediateMatchLabel = "passed" | "interested" | "applied";

export type DelayedMatchLabel =
  | "replied"
  | "interviewing"
  | "offer"
  | "rejected"
  | "ghosted"
  | "closed"
  | "withdrawn";

export type MatchLabel = ImmediateMatchLabel | DelayedMatchLabel;

export interface FrozenConnectors {
  sources: ConnectorId[];
  enabled: ConnectorId[];
}

export interface FrozenDecisionFeatures {
  title: string;
  company: string;
  location: string;
  remote: RemotePolicy;
  department: string;
  compMin: number | null;
  compText: string;
  visa: VisaStatus;
  freshness: Freshness;
  connectors: FrozenConnectors;
  filters: Filters;
  resumeVersion: string | null;
  lastAnalysisId: string | null;
}

export interface DecisionSnapshot {
  id: string;
  requisitionId: string;
  decidedAt: string;
  kind: DecisionKind;
  label: ImmediateMatchLabel | null;
  features: FrozenDecisionFeatures;
}

export interface DelayedLabelEvent {
  id: string;
  requisitionId: string;
  labeledAt: string;
  label: DelayedMatchLabel;
  stage: Stage;
  decisionId: string | null;
}

export interface StageEvent {
  id: string;
  requisitionId: string;
  stage: Stage;
  happenedAt: string;
  note: string;
}

export interface GreenhouseBoard {
  token: string;
  companyName: string;
  enabled: boolean;
  lastImportedAt: string | null;
}

export interface Snapshot {
  version: typeof SNAPSHOT_VERSION;
  companies: Company[];
  requisitions: Requisition[];
  postings: Posting[];
  ledger: LedgerEntry[];
  stages: StageEvent[];
  interests: InterestEvent[];
  decisions: DecisionSnapshot[];
  delayedLabels: DelayedLabelEvent[];
  boards: GreenhouseBoard[];
  connectors: ConnectorSetting[];
  resumeSource: ResumeSource;
}

export interface ParityClause {
  filter: FilterKey;
  label: string;
  parity: Parity;
  detail: string;
}

export interface ConnectorPlan {
  connectorId: ConnectorId;
  label: string;
  enabled: boolean;
  clauses: ParityClause[];
  note: string;
}

export interface SearchHit {
  requisition: Requisition;
  company: Company;
  postings: Posting[];
  freshness: Freshness;
  fieldSource: "Company board" | "Manual";
  compUnverified: boolean;
  visaUnverified: boolean;
}

export interface SearchResult {
  plan: ConnectorPlan[];
  hits: SearchHit[];
  hiddenBecauseDisabled: number;
}
