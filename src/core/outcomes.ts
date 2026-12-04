import { replied } from "./ledger";
import type { Channel, Snapshot } from "./types";

export interface ChannelRecord {
  channel: Channel;
  rolesApplied: number;
  rolesAnswered: number;
  answerRate: number | null;
}

export interface OutcomeSummary {
  rolesApplied: number;
  rolesAnswered: number;
  answerRate: number | null;
  byChannel: ChannelRecord[];
  enoughToRank: boolean;
  note: string;
}

function rate(answered: number, applied: number): number | null {
  if (applied === 0) return null;
  return answered / applied;
}

export function summarizeOutcomes(snapshot: Snapshot): OutcomeSummary {
  const appliedRoles = snapshot.requisitions.filter((role) =>
    snapshot.ledger.some((entry) => entry.requisitionId === role.id),
  );

  const rows = appliedRoles.map((role) => {
    const entries = snapshot.ledger.filter((entry) => entry.requisitionId === role.id);
    const channel: Channel = entries.some((entry) => entry.channel === "referral") ? "referral" : "cold";
    const stages = snapshot.stages.filter((event) => event.requisitionId === role.id);
    return { channel, answered: replied(stages) };
  });

  const byChannel = (["referral", "cold"] as const).map((channel) => {
    const group = rows.filter((row) => row.channel === channel);
    const rolesAnswered = group.filter((row) => row.answered).length;
    return {
      channel,
      rolesApplied: group.length,
      rolesAnswered,
      answerRate: rate(rolesAnswered, group.length),
    };
  });

  const rolesApplied = rows.length;
  const rolesAnswered = rows.filter((row) => row.answered).length;
  const enoughToRank = rolesApplied >= 25;
  const note = enoughToRank
    ? "These rates are your own record. This version leaves each role unranked."
    : `You have ${rolesApplied} ${rolesApplied === 1 ? "role" : "roles"} with an application on file. That is too few to rank other roles. The range around this record is wide.`;

  return {
    rolesApplied,
    rolesAnswered,
    answerRate: rate(rolesAnswered, rolesApplied),
    byChannel,
    enoughToRank,
    note,
  };
}
