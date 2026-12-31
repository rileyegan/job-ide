import type { Freshness, Parity, ReqStatus } from "../core/types";

const FRESHNESS_LABEL: Record<Freshness, string> = {
  listed: "Listed",
  aging: "Listed, aging",
  unlisted: "Not listed",
  manual: "Manual record",
};

const STATUS_LABEL: Record<ReqStatus, string> = {
  open: "Open",
  interested: "Interested",
  passed: "Not for me",
  parked: "Maybe later",
  applied: "Applied",
  replied: "Replied",
  interviewing: "Interviewing",
  offer: "Offer",
  rejected: "Rejected",
  ghosted: "Ghosted",
  closed: "Closed",
  withdrawn: "Withdrawn",
};

const PARITY_LABEL: Record<Parity, string> = {
  exact: "Exact",
  approximate: "Approximate",
  dropped: "Dropped",
};

export function freshnessLabel(value: Freshness): string {
  return FRESHNESS_LABEL[value];
}

export function statusLabel(value: ReqStatus): string {
  return STATUS_LABEL[value];
}

export function parityLabel(value: Parity): string {
  return PARITY_LABEL[value];
}

export function formatWhen(iso: string | null): string {
  if (!iso) return "No date";
  const parsed = new Date(iso);
  if (Number.isNaN(parsed.getTime())) return "No date";
  return parsed.toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" });
}

export function todayInputValue(): string {
  const now = new Date();
  const month = String(now.getMonth() + 1).padStart(2, "0");
  const day = String(now.getDate()).padStart(2, "0");
  return `${now.getFullYear()}-${month}-${day}`;
}

export function money(value: number | null): string {
  if (value == null) return "No pay entered";
  return new Intl.NumberFormat("en-US", {
    style: "currency",
    currency: "USD",
    maximumFractionDigits: 0,
  }).format(value);
}
