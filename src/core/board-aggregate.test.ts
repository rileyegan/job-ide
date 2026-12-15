import { describe, expect, it } from "vitest";
import { parseGreenhouseJob } from "./greenhouse";
import { EMPTY_FILTERS } from "./plan";
import {
  PAY_PARITY,
  YC_CANDIDATE_URLS,
  aggregateBoards,
  annualPay,
  fromGreenhouse,
  parseAshbyBoard,
  parseAshbyJob,
  parseHimalayasJob,
  parseHimalayasPage,
  parseLeverBoard,
  parseLeverJob,
  parseJobicyJob,
  parseRemoteOkFeed,
  parseRemoteOkJob,
  searchBoards,
  ycCandidateIsJobList,
} from "./board-aggregate";
import type { BoardSource, NormalizedPosting } from "./board-aggregate";
import type { Filters } from "./types";

function filters(overrides: Partial<Filters> = {}): Filters {
  return { ...EMPTY_FILTERS, ...overrides };
}

function posting(overrides: Partial<NormalizedPosting> = {}): NormalizedPosting {
  return {
    source: "ashby",
    externalId: "one",
    company: "Notion",
    title: "Product Analyst",
    location: "San Francisco",
    remote: "onsite",
    department: "Product",
    url: "https://jobs.ashbyhq.com/notion/one",
    postedAt: "2026-11-01T00:00:00.000Z",
    compMin: null,
    compCurrency: "USD",
    ...overrides,
  };
}

const ALL: ReadonlySet<BoardSource> = new Set([
  "greenhouse",
  "himalayas",
  "ashby",
  "lever",
  "remoteok",
  "ycombinator",
]);

describe("board aggregate experiment", () => {
  it("reads Himalayas, Ashby, Lever, and Remote OK into one posting shape", () => {
    const himalayas = parseHimalayasJob({
      title: "Quality Analyst",
      companyName: "CPSI",
      guid: "https://himalayas.app/companies/cpsi/jobs/quality-analyst?utm_source=api",
      locationRestrictions: ["India"],
      minSalary: 10000,
      salaryPeriod: "month",
      pubDate: 1793989424,
    });
    expect(himalayas).toMatchObject({
      source: "himalayas",
      company: "CPSI",
      location: "India",
      remote: "unknown",
      url: "https://himalayas.app/companies/cpsi/jobs/quality-analyst",
      compMin: 120000,
    });
    expect(himalayas?.postedAt).toBe(new Date(1793989424 * 1000).toISOString());

    const ashby = parseAshbyJob(
      {
        id: "939da8ac",
        title: "Head of Global Security Assurance",
        department: "Security",
        location: "San Francisco, California",
        isRemote: true,
        workplaceType: "Hybrid",
        publishedAt: "2026-11-25T20:53:40.125+00:00",
        jobUrl: "https://jobs.ashbyhq.com/notion/939da8ac",
      },
      "Notion",
    );
    expect(ashby).toMatchObject({
      source: "ashby",
      company: "Notion",
      remote: "hybrid",
      department: "Security",
      compMin: null,
    });

    const lever = parseLeverJob(
      {
        id: "2a55d6c9",
        text: "Account Executive",
        workplaceType: "hybrid",
        hostedUrl: "https://jobs.lever.co/spotify/2a55d6c9",
        createdAt: 1792767640768,
        categories: { location: "New York, NY", department: "Operations" },
      },
      "Spotify",
    );
    expect(lever).toMatchObject({
      source: "lever",
      company: "Spotify",
      location: "New York, NY",
      remote: "hybrid",
      department: "Operations",
      compMin: null,
    });

    const remote = parseRemoteOkJob({
      id: "1138221",
      position: "Director, Sales",
      company: "NielsenIQ",
      location: "US Only",
      url: "https://remoteOK.com/remote-jobs/1138221",
      date: "2026-11-27T06:00:44+00:00",
      salary_min: 117500,
    });
    expect(remote).toMatchObject({
      source: "remoteok",
      remote: "remote",
      location: "US Only",
      compMin: 117500,
    });
    expect(parseRemoteOkFeed([{ legal: "terms" }, { id: "1", position: "Analyst", company: "Acme", location: "" }])).toHaveLength(1);
  });

  it("keeps an annual number and refuses an unknown pay period", () => {
    expect(annualPay(50, "hour")).toBe(104000);
    expect(annualPay(10000, "mystery")).toBeNull();
  });

  it("puts every enabled board in one list and folds a Himalayas hit onto the one matching company board", () => {
    const roles = aggregateBoards([
      posting(),
      posting({
        source: "himalayas",
        externalId: "https://himalayas.app/companies/notion/jobs/product-analyst",
        company: "Notion, Inc.",
        url: "https://himalayas.app/companies/notion/jobs/product-analyst",
        department: "",
        remote: "unknown",
        compMin: 140000,
      }),
      posting({
        source: "lever",
        externalId: "other-seat",
        company: "Spotify",
        title: "Account Executive",
        location: "New York",
        url: "https://jobs.lever.co/spotify/other-seat",
      }),
    ]);
    expect(roles.map((role) => role.company)).toEqual(["Notion", "Spotify"]);
    const notion = roles[0];
    expect(notion.postings.map((item) => item.source).sort()).toEqual(["ashby", "himalayas"]);
    expect(notion.fieldSource).toBe("ashby");
    expect(notion.url).toContain("ashbyhq.com");
    expect(notion.department).toBe("Product");
    expect(notion.compMin).toBe(140000);
    expect(notion.remote).toBe("onsite");
  });

  it("does not fold two company-board seats that share a title and a city", () => {
    const roles = aggregateBoards([
      posting({ externalId: "ae-1", title: "Account Executive", location: "Chicago" }),
      posting({ externalId: "ae-2", title: "Account Executive", location: "Chicago" }),
      posting({
        source: "himalayas",
        externalId: "h-ae",
        title: "Account Executive",
        location: "Chicago",
        url: "https://himalayas.app/companies/notion/jobs/account-executive",
        compMin: 130000,
      }),
    ]);
    expect(roles).toHaveLength(3);
    expect(roles.filter((role) => role.postings.length === 1)).toHaveLength(3);
  });

  it("leaves San Francisco and San Francisco, California as two roles", () => {
    const roles = aggregateBoards([
      posting({ location: "San Francisco" }),
      posting({
        source: "himalayas",
        externalId: "h-sf",
        location: "San Francisco, California",
        url: "https://himalayas.app/companies/notion/jobs/product-analyst",
      }),
    ]);
    expect(roles).toHaveLength(2);
  });

  it("hides a board-only role when that board is off and keeps a folded role on the board that stays on", () => {
    const postings = [
      posting(),
      posting({
        source: "himalayas",
        externalId: "h-1",
        url: "https://himalayas.app/companies/notion/jobs/product-analyst",
        compMin: 150000,
      }),
      posting({
        source: "greenhouse",
        externalId: "g-1",
        company: "GitLab",
        title: "Data Analyst",
        location: "Remote",
        remote: "remote",
        url: "https://boards.greenhouse.io/gitlab/jobs/1",
      }),
    ];
    const enabled = new Set<BoardSource>(["himalayas", "greenhouse"]);
    const result = searchBoards(postings, filters({ title: "analyst" }), enabled);
    expect(result.roles.map((role) => role.company).sort()).toEqual(["GitLab", "Notion"]);
    const notion = result.roles.find((role) => role.company === "Notion");
    expect(notion?.fieldSource).toBe("himalayas");
    expect(notion?.compMin).toBe(150000);
    expect(result.hidden).toBe(0);

    const greenhouseOff = searchBoards(postings, filters({ title: "analyst" }), new Set(["himalayas"]));
    expect(greenhouseOff.roles.map((role) => role.company)).toEqual(["Notion"]);
    expect(greenhouseOff.hidden).toBe(1);
  });

  it("keeps a Jobicy peso salary out of the dollar floor", () => {
    const job = parseJobicyJob({
      id: 168820,
      url: "https://jobicy.com/jobs/168820-lead-strategic-engagement-manager-mexico",
      jobTitle: "Lead Strategic Engagement Manager, Mexico",
      companyName: "Duolingo",
      jobGeo: "Mexico",
      salaryMin: 2034614,
      salaryMax: 3051921,
      salaryCurrency: "MXN",
      salaryPeriod: "yearly",
    });
    expect(job).toMatchObject({
      source: "jobicy",
      company: "Duolingo",
      location: "Mexico",
      compMin: 2034614,
      compCurrency: "MXN",
    });
    const pesos = searchBoards([job!], filters({ compFloor: 160000 }), new Set([...ALL, "jobicy"]));
    expect(pesos.roles).toHaveLength(1);
    expect(pesos.roles[0].compCurrency).toBe("MXN");
    const dollars = parseJobicyJob({
      id: 1,
      jobTitle: "Partnerships Manager",
      companyName: "Example",
      salaryMin: 90000,
      salaryCurrency: "USD",
      salaryPeriod: "yearly",
    });
    const under = searchBoards([dollars!], filters({ compFloor: 160000 }), new Set([...ALL, "jobicy"]));
    expect(under.roles).toHaveLength(0);
  });

  it("drops a pay floor on Greenhouse and applies it on Remote OK", () => {
    expect(PAY_PARITY.greenhouse).toBe("dropped");
    expect(PAY_PARITY.himalayas).toBe("exact");
    expect(PAY_PARITY.ycombinator).toBe("unavailable");
    const postings = [
      fromGreenhouse(
        parseGreenhouseJob({
          id: 1,
          title: "Analyst",
          company_name: "Example",
          location: { name: "Chicago" },
          absolute_url: "https://boards.greenhouse.io/example/jobs/1",
        })!,
        "Example",
      )!,
      parseRemoteOkJob({
        id: "9",
        position: "Analyst",
        company: "Other",
        location: "US Only",
        salary_min: 90000,
        url: "https://remoteOK.com/remote-jobs/9",
      })!,
    ];
    const result = searchBoards(postings, filters({ compFloor: 120000 }), ALL);
    expect(result.roles.map((role) => role.company)).toEqual(["Example"]);
  });

  it("treats the current Y Combinator list addresses as not a job feed", async () => {
    expect(YC_CANDIDATE_URLS.length).toBeGreaterThan(0);
    const fetchImpl = (async () => new Response("", { status: 404 })) as typeof fetch;
    await expect(ycCandidateIsJobList(YC_CANDIDATE_URLS[0], fetchImpl)).resolves.toBe(false);
  });
});

const liveFlag = (globalThis as { process?: { env?: Record<string, string | undefined> } }).process?.env
  ?.JOB_IDE_LIVE;
const live = liveFlag === "1" ? describe : describe.skip;

live("live boards", () => {
  it(
    "parses today's Himalayas, Ashby, Lever, Remote OK, and Greenhouse lists, and Y Combinator still has no list feed",
    async () => {
      const [himalayasRes, ashbyRes, leverRes, remoteRes, greenhouseRes] = await Promise.all([
        fetch("https://himalayas.app/jobs/api/search?q=analyst&page=1"),
        fetch("https://api.ashbyhq.com/posting-api/job-board/notion"),
        fetch("https://api.lever.co/v0/postings/spotify?mode=json"),
        fetch("https://remoteok.com/api"),
        fetch("https://boards-api.greenhouse.io/v1/boards/gitlab/jobs?content=false"),
      ]);
      expect(himalayasRes.ok).toBe(true);
      expect(ashbyRes.ok).toBe(true);
      expect(leverRes.ok).toBe(true);
      expect(remoteRes.ok).toBe(true);
      expect(greenhouseRes.ok).toBe(true);

      const { parseGreenhouseBoardList } = await import("./greenhouse");
      const himalayas = parseHimalayasPage(await himalayasRes.json());
      const ashby = parseAshbyBoard(await ashbyRes.json(), "Notion");
      const lever = parseLeverBoard(await leverRes.json(), "Spotify");
      const remote = parseRemoteOkFeed(await remoteRes.json());
      const greenhouse = parseGreenhouseBoardList(await greenhouseRes.json()).flatMap((job) => {
        const parsed = fromGreenhouse(job, "GitLab");
        return parsed ? [parsed] : [];
      });
      expect(himalayas.length).toBeGreaterThan(0);
      expect(ashby.length).toBeGreaterThan(0);
      expect(lever.length).toBeGreaterThan(0);
      expect(remote.length).toBeGreaterThan(0);
      expect(greenhouse.length).toBeGreaterThan(0);

      const combined = aggregateBoards([
        ...himalayas.slice(0, 5),
        ...ashby.slice(0, 5),
        ...lever.slice(0, 5),
        ...remote.slice(0, 5),
        ...greenhouse.slice(0, 5),
      ]);
      const sources = new Set(combined.flatMap((role) => role.postings.map((posting) => posting.source)));
      expect(sources).toEqual(new Set(["himalayas", "ashby", "lever", "remoteok", "greenhouse"]));
      expect(combined.length).toBeLessThanOrEqual(25);

      const yc = await Promise.all(YC_CANDIDATE_URLS.map((url) => ycCandidateIsJobList(url)));
      expect(yc).toEqual([false, false, false]);
    },
    30000,
  );
});
