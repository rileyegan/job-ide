import { describe, expect, it } from "vitest";
import { EMPTY_FILTERS } from "./plan";
import type { ParsedGreenhouseJob } from "./greenhouse";
import {
  STALE_AFTER_DAYS,
  addBoard,
  addLedgerEntry,
  addManual,
  addStageEvent,
  emptySnapshot,
  importGreenhouse,
  parseSnapshot,
  removeRequisition,
  search,
  setConnectorEnabled,
} from "./ledger";
import type { Filters } from "./types";

const NOW = "2026-11-27T18:00:00.000Z";

function ids() {
  let n = 0;
  return () => `id-${++n}`;
}

function job(overrides: Partial<ParsedGreenhouseJob> = {}): ParsedGreenhouseJob {
  return {
    externalId: "100",
    sourceReqId: null,
    title: "Payments Analyst",
    url: "https://boards.greenhouse.io/example/jobs/100",
    location: "Chicago",
    department: "",
    remote: "onsite",
    postedAt: "2026-11-20T12:00:00.000Z",
    updatedAt: "2026-11-26T12:00:00.000Z",
    companyName: "Example",
    ...overrides,
  };
}

function filters(overrides: Partial<Filters> = {}): Filters {
  return { ...EMPTY_FILTERS, ...overrides };
}

describe("ledger", () => {
  it("rejects a ledger from another version and leaves the shape check in place", () => {
    expect(parseSnapshot({ version: 2, companies: [] })).toBeNull();
    expect(parseSnapshot(emptySnapshot())?.connectors).toHaveLength(3);
  });

  it("keeps two board roles with the same title as two requisitions", () => {
    const imported = importGreenhouse(addBoard(emptySnapshot(), "example"), {
      token: "example",
      companyName: "Example",
      fetchedAt: NOW,
      ids: ids(),
      jobs: [
        job({ externalId: "1", location: "Chicago" }),
        job({ externalId: "2", location: "Chicago" }),
      ],
    });
    expect(imported.snapshot.requisitions).toHaveLength(2);
    expect(imported.result).toMatchObject({ added: 2, updated: 0, missing: 0 });
  });

  it("folds a new job id onto the same requisition id and marks the missing id unlisted", () => {
    const first = importGreenhouse(addBoard(emptySnapshot(), "example"), {
      token: "example",
      companyName: "Example",
      fetchedAt: "2026-11-01T12:00:00.000Z",
      ids: ids(),
      jobs: [job({ externalId: "1", sourceReqId: "R0041642", postedAt: "2026-09-01T12:00:00.000Z" })],
    });
    const second = importGreenhouse(first.snapshot, {
      token: "example",
      companyName: "Example",
      fetchedAt: NOW,
      ids: ids(),
      jobs: [job({ externalId: "2", sourceReqId: "R0041642", postedAt: "2026-11-20T12:00:00.000Z" })],
    });
    expect(second.snapshot.requisitions).toHaveLength(1);
    const postings = second.snapshot.postings;
    expect(postings).toHaveLength(2);
    expect(postings.find((posting) => posting.externalId === "1")?.stillListed).toBe(false);
    expect(postings.find((posting) => posting.externalId === "2")?.stillListed).toBe(true);
    const hit = search(second.snapshot, EMPTY_FILTERS, NOW).hits[0];
    expect(hit.freshness).toBe("listed");
    expect(hit.fieldSource).toBe("Company board");
  });

  it("marks a role aging from the first publish date, not the edit date", () => {
    const imported = importGreenhouse(emptySnapshot(), {
      token: "example",
      companyName: "Example",
      fetchedAt: NOW,
      ids: ids(),
      jobs: [
        job({
          postedAt: "2026-09-01T12:00:00.000Z",
          updatedAt: "2026-11-26T12:00:00.000Z",
        }),
      ],
    });
    expect(STALE_AFTER_DAYS).toBe(45);
    expect(search(imported.snapshot, EMPTY_FILTERS, NOW).hits[0].freshness).toBe("aging");
  });

  it("marks a role unlisted when the board no longer returns it", () => {
    const first = importGreenhouse(emptySnapshot(), {
      token: "example",
      companyName: "Example",
      fetchedAt: "2026-11-01T12:00:00.000Z",
      ids: ids(),
      jobs: [job()],
    });
    const second = importGreenhouse(first.snapshot, {
      token: "example",
      companyName: "Example",
      fetchedAt: NOW,
      ids: ids(),
      jobs: [],
    });
    expect(second.result.missing).toBe(1);
    expect(search(second.snapshot, EMPTY_FILTERS, NOW).hits[0].freshness).toBe("unlisted");
  });

  it("folds one manual role into the single matching board role and shares a company", () => {
    const board = importGreenhouse(emptySnapshot(), {
      token: "example",
      companyName: "Stripe",
      fetchedAt: NOW,
      ids: ids(),
      jobs: [job({ title: "Payments Analyst", location: "Chicago, IL" })],
    });
    const manual = addManual(board.snapshot, {
      company: "Stripe, Inc.",
      title: "Payments Analyst",
      url: "",
      location: "Chicago IL",
      department: "Risk",
      remote: "hybrid",
      postedAt: null,
      compMin: 140000,
      compText: "about 140000",
      visa: "not_listed",
      notes: "referred by Sam",
      ids: ids(),
      now: NOW,
    });
    expect(manual.snapshot.requisitions).toHaveLength(1);
    expect(manual.snapshot.companies).toHaveLength(1);
    const role = manual.snapshot.requisitions[0];
    expect(role.location).toBe("Chicago, IL");
    expect(role.remote).toBe("onsite");
    expect(role.department).toBe("Risk");
    expect(role.compMin).toBe(140000);
    expect(role.visa).toBe("not_listed");
    expect(role.notes).toBe("referred by Sam");
    expect(role.canonicalUrl).toContain("greenhouse.io");
  });

  it("does not fold a manual role when two board roles share the title and location", () => {
    const board = importGreenhouse(emptySnapshot(), {
      token: "example",
      companyName: "Example",
      fetchedAt: NOW,
      ids: ids(),
      jobs: [job({ externalId: "1" }), job({ externalId: "2" })],
    });
    const manual = addManual(board.snapshot, {
      company: "Example",
      title: "Payments Analyst",
      url: "",
      location: "Chicago",
      department: "",
      remote: "onsite",
      postedAt: null,
      compMin: null,
      compText: "",
      visa: "unknown",
      notes: "",
      ids: ids(),
      now: NOW,
    });
    expect(manual.snapshot.requisitions).toHaveLength(3);
  });

  it("shows dropped pay and visa on Greenhouse rows and leaves manual rows without pay out", () => {
    const nextId = ids();
    const board = importGreenhouse(emptySnapshot(), {
      token: "example",
      companyName: "Example",
      fetchedAt: NOW,
      ids: nextId,
      jobs: [job({ externalId: "1", title: "Analyst" })],
    });
    const withManual = addManual(board.snapshot, {
      company: "Other Co",
      title: "Analyst",
      url: "",
      location: "Chicago",
      department: "",
      remote: "onsite",
      postedAt: NOW,
      compMin: null,
      compText: "",
      visa: "unknown",
      notes: "",
      ids: nextId,
      now: NOW,
    }).snapshot;
    const result = search(withManual, filters({ title: "analyst", compFloor: 120000, visa: "listed" }), NOW);
    const greenhousePlan = result.plan.find((item) => item.connectorId === "greenhouse");
    expect(greenhousePlan?.clauses.find((clause) => clause.filter === "compFloor")?.parity).toBe("dropped");
    expect(greenhousePlan?.clauses.find((clause) => clause.filter === "visa")?.parity).toBe("dropped");
    expect(greenhousePlan?.clauses.find((clause) => clause.filter === "postedWithinDays")).toBeUndefined();
    expect(result.hits.map((hit) => hit.company.name)).toEqual(["Example"]);
    expect(result.hits[0].compUnverified).toBe(true);
    expect(result.hits[0].visaUnverified).toBe(true);
  });

  it("hides a board-only role when the Greenhouse connector is off", () => {
    const imported = importGreenhouse(emptySnapshot(), {
      token: "example",
      companyName: "Example",
      fetchedAt: NOW,
      ids: ids(),
      jobs: [job()],
    });
    const off = setConnectorEnabled(imported.snapshot, "greenhouse", false);
    const result = search(off, EMPTY_FILTERS, NOW);
    expect(result.hits).toHaveLength(0);
    expect(result.hiddenBecauseDisabled).toBe(1);
    expect(result.plan.find((item) => item.connectorId === "greenhouse")?.enabled).toBe(false);
  });

  it("records what was sent and moves status from the latest stage", () => {
    const manual = addManual(emptySnapshot(), {
      company: "Example",
      title: "Analyst",
      url: "https://example.com/jobs/1",
      location: "Remote - US",
      department: "Risk",
      remote: "remote",
      postedAt: "2026-11-20T12:00:00.000Z",
      compMin: 130000,
      compText: "",
      visa: "not_listed",
      notes: "",
      ids: ids(),
      now: NOW,
    });
    const withLedger = addLedgerEntry(manual.snapshot, {
      requisitionId: manual.requisitionId,
      appliedAt: "2026-11-21T12:00:00.000Z",
      channel: "referral",
      resumeVersion: "risk-v3",
      answersNote: "Used the cohort story.",
      ids: ids(),
      now: NOW,
    });
    expect(withLedger.requisitions[0].status).toBe("applied");
    expect(withLedger.ledger[0].resumeVersion).toBe("risk-v3");
    const withStage = addStageEvent(withLedger, {
      requisitionId: manual.requisitionId,
      stage: "reply",
      happenedAt: "2026-11-25T12:00:00.000Z",
      note: "Recruiter wrote back.",
      ids: ids(),
    });
    expect(withStage.requisitions[0].status).toBe("replied");
    const removed = removeRequisition(withStage, manual.requisitionId);
    expect(removed.requisitions).toHaveLength(0);
    expect(removed.companies).toHaveLength(0);
    expect(removed.ledger).toHaveLength(0);
  });

  it("records an application without an interest decision", () => {
    const manual = addManual(emptySnapshot(), {
      company: "Example",
      title: "Analyst",
      url: "https://example.com/jobs/1",
      location: "Remote - US",
      department: "Risk",
      remote: "remote",
      postedAt: "2026-11-20T12:00:00.000Z",
      compMin: 130000,
      compText: "",
      visa: "not_listed",
      notes: "",
      ids: ids(),
      now: NOW,
    });
    expect(manual.snapshot.requisitions[0].status).toBe("open");
    expect(manual.snapshot.interests).toHaveLength(0);
    const withLedger = addLedgerEntry(manual.snapshot, {
      requisitionId: manual.requisitionId,
      appliedAt: "2026-11-21T12:00:00.000Z",
      channel: "cold",
      resumeVersion: "risk-v3",
      answersNote: "",
      ids: ids(),
      now: NOW,
    });
    expect(withLedger.interests).toHaveLength(0);
    expect(withLedger.ledger).toHaveLength(1);
    expect(withLedger.ledger[0].resumeVersion).toBe("risk-v3");
    expect(withLedger.requisitions[0].status).toBe("applied");
  });

  it("keeps more than one apply ledger row for the same role", () => {
    const manual = addManual(emptySnapshot(), {
      company: "Example",
      title: "Analyst",
      url: "https://example.com/jobs/1",
      location: "Remote - US",
      department: "Risk",
      remote: "remote",
      postedAt: "2026-11-20T12:00:00.000Z",
      compMin: 130000,
      compText: "",
      visa: "not_listed",
      notes: "",
      ids: ids(),
      now: NOW,
    });
    const first = addLedgerEntry(manual.snapshot, {
      requisitionId: manual.requisitionId,
      appliedAt: "2026-11-21T12:00:00.000Z",
      channel: "cold",
      resumeVersion: "risk-v3",
      answersNote: "First send.",
      ids: ids(),
      now: NOW,
    });
    const second = addLedgerEntry(first, {
      requisitionId: manual.requisitionId,
      appliedAt: "2026-11-28T12:00:00.000Z",
      channel: "referral",
      resumeVersion: "risk-v4",
      answersNote: "Updated resume.",
      ids: ids(),
      now: "2026-11-28T18:00:00.000Z",
    });
    expect(second.ledger).toHaveLength(2);
    expect(second.ledger.map((entry) => entry.resumeVersion)).toEqual(["risk-v3", "risk-v4"]);
    expect(second.requisitions[0].status).toBe("applied");
    expect(second.interests).toHaveLength(0);
  });
});
