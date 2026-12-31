import type {
  DecisionKind,
  DelayedMatchLabel,
  FrozenDecisionFeatures,
  ImmediateMatchLabel,
  Snapshot,
} from "./types";

export const DECISION_EXPORT_FILENAME = "decisions.jsonl";

export interface DecisionExportRow {
  id: string;
  requisitionId: string;
  decidedAt: string;
  kind: DecisionKind;
  label: ImmediateMatchLabel | null;
  delayedLabels: DelayedMatchLabel[];
  features: FrozenDecisionFeatures;
}

function delayedLabelsForDecision(snapshot: Snapshot, decisionId: string): DelayedMatchLabel[] {
  return snapshot.delayedLabels
    .filter((item) => item.decisionId === decisionId)
    .map((item) => item.label);
}

export function exportDecisionRows(snapshot: Snapshot): DecisionExportRow[] {
  return snapshot.decisions.map((decision) => ({
    id: decision.id,
    requisitionId: decision.requisitionId,
    decidedAt: decision.decidedAt,
    kind: decision.kind,
    label: decision.label,
    delayedLabels: delayedLabelsForDecision(snapshot, decision.id),
    features: decision.features,
  }));
}

export function serializeDecisionJsonl(snapshot: Snapshot): string {
  const rows = exportDecisionRows(snapshot);
  if (rows.length === 0) return "";
  return `${rows.map((row) => JSON.stringify(row)).join("\n")}\n`;
}
