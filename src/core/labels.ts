import type {
  DecisionKind,
  DelayedMatchLabel,
  ImmediateMatchLabel,
  JourneyStatus,
  MatchLabel,
  Stage,
} from "./types";

export const IMMEDIATE_MATCH_LABELS = ["passed", "interested", "applied"] as const;

export const DELAYED_MATCH_LABELS = [
  "replied",
  "interviewing",
  "offer",
  "rejected",
  "ghosted",
  "closed",
  "withdrawn",
] as const;

export const MATCH_LABELS = [...IMMEDIATE_MATCH_LABELS, ...DELAYED_MATCH_LABELS] as const;

export const INTEREST_LABEL_MAP: Record<JourneyStatus, ImmediateMatchLabel | null> = {
  passed: "passed",
  interested: "interested",
  parked: null,
};

export const STAGE_DELAYED_LABEL_MAP: Record<Stage, DelayedMatchLabel | null> = {
  applied: null,
  reply: "replied",
  screen: "interviewing",
  loop: "interviewing",
  offer: "offer",
  rejected: "rejected",
  ghosted: "ghosted",
  closed: "closed",
  withdrawn: "withdrawn",
};

const MATCH_LABEL_SET = new Set<string>(MATCH_LABELS);
const DELAYED_MATCH_LABEL_SET = new Set<string>(DELAYED_MATCH_LABELS);

export function isMatchLabel(value: string): value is MatchLabel {
  return MATCH_LABEL_SET.has(value);
}

export function isDelayedMatchLabel(value: string): value is DelayedMatchLabel {
  return DELAYED_MATCH_LABEL_SET.has(value);
}

export function matchLabelForDecisionKind(kind: DecisionKind): ImmediateMatchLabel | null {
  if (kind === "applied") return "applied";
  return INTEREST_LABEL_MAP[kind];
}

export function delayedMatchLabelForStage(stage: Stage): DelayedMatchLabel | null {
  return STAGE_DELAYED_LABEL_MAP[stage];
}
