import type { AnalyzeMatchInput } from "../host/ollamaChat";
import type { Posting, Requisition, Snapshot } from "./types";

function fieldOrUnchecked(value: string | null | undefined): string {
  const trimmed = (value ?? "").trim();
  if (!trimmed || trimmed.toLowerCase() === "unknown") return "unchecked";
  return trimmed;
}

function payLine(role: Requisition): string {
  const note = role.compText.trim();
  const hasMin = typeof role.compMin === "number" && Number.isFinite(role.compMin);
  if (!hasMin && !note) return "unchecked";
  if (hasMin && note) return `${role.compMin} (${note})`;
  if (hasMin) return String(role.compMin);
  return note;
}

function postingLines(postings: Posting[]): string[] {
  if (postings.length === 0) return ["No saved posting rows."];
  return postings.map((posting) => {
    const connector =
      posting.connectorId === "greenhouse" ? "Greenhouse" : posting.connectorId === "ashby" ? "Ashby" : "Manual";
    const listed = posting.stillListed ? "still listed" : "missing on last fetch";
    const url = posting.url.trim() || "no URL";
    return `${connector}: ${posting.title || "untitled"} · ${posting.location || "no location"} · ${listed} · ${url}`;
  });
}

export function postingTextForAnalyze(snapshot: Snapshot, requisitionId: string): string {
  const role = snapshot.requisitions.find((item) => item.id === requisitionId);
  if (!role) return "";
  const company = snapshot.companies.find((item) => item.id === role.companyId);
  const postings = snapshot.postings.filter((item) => item.requisitionId === role.id);
  return [
    `Title: ${fieldOrUnchecked(role.title)}`,
    `Company: ${fieldOrUnchecked(company?.name)}`,
    `Location: ${fieldOrUnchecked(role.location)}`,
    `Remote: ${fieldOrUnchecked(role.remote)}`,
    `Department: ${fieldOrUnchecked(role.department)}`,
    `Pay: ${payLine(role)}`,
    `Visa: ${fieldOrUnchecked(role.visa)}`,
    `URL: ${role.canonicalUrl.trim() || "unchecked"}`,
    `Notes: ${role.notes.trim() || "unchecked"}`,
    "Saved postings:",
    ...postingLines(postings),
    "Full posting body is not stored on this ledger. Use only the fields above.",
  ].join("\n");
}

export function buildAnalyzeMatchInput(
  snapshot: Snapshot,
  requisitionId: string,
  resumeText: string,
  resumeVersion?: string | null,
): AnalyzeMatchInput {
  const role = snapshot.requisitions.find((item) => item.id === requisitionId);
  if (!role) throw new Error("That role is not in the ledger.");
  const company = snapshot.companies.find((item) => item.id === role.companyId);
  return {
    resumeText,
    postingText: postingTextForAnalyze(snapshot, requisitionId),
    resumeVersion: resumeVersion ?? null,
    title: role.title,
    company: company?.name ?? "",
    location: role.location,
    remote: role.remote,
    department: role.department,
    compMin: role.compMin,
    compText: role.compText,
    visa: role.visa,
  };
}
