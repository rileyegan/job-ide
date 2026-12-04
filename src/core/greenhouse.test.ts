import { describe, expect, it } from "vitest";
import {
  GreenhousePayloadError,
  assertBoardToken,
  cleanSourceReqId,
  inferRemote,
  parseGreenhouseBoardList,
  parseGreenhouseJob,
} from "./greenhouse";

describe("greenhouse parser", () => {
  it("reads the public list fields and ignores placeholder requisition ids", () => {
    const parsed = parseGreenhouseJob({
      id: 8156996,
      title: "Account Executive, SMB (Grower)",
      absolute_url: "https://stripe.com/jobs/search?gh_jid=8156996",
      location: { name: "Chicago" },
      requisition_id: "See Opening ID",
      first_published: "2026-08-25T12:56:13-04:00",
      updated_at: "2026-11-23T12:08:32-05:00",
      company_name: "Stripe",
    });
    expect(parsed).toMatchObject({
      externalId: "8156996",
      sourceReqId: null,
      title: "Account Executive, SMB (Grower)",
      location: "Chicago",
      department: "",
      remote: "onsite",
      companyName: "Stripe",
    });
    expect(parsed?.postedAt).toBe(new Date("2026-08-25T12:56:13-04:00").toISOString());
    expect(parsed?.updatedAt).not.toBe(parsed?.postedAt);
  });

  it("keeps a real requisition id", () => {
    expect(cleanSourceReqId("R0041642")).toBe("R0041642");
    expect(cleanSourceReqId("See Opening ID")).toBeNull();
    expect(cleanSourceReqId("n/a")).toBeNull();
  });

  it("treats hybrid as hybrid even when the location also says remote", () => {
    expect(inferRemote("Hybrid - Remote optional")).toBe("hybrid");
    expect(inferRemote("Remote - US")).toBe("remote");
    expect(inferRemote("")).toBe("unknown");
  });

  it("parses a board list and skips a broken row", () => {
    const jobs = parseGreenhouseBoardList({
      jobs: [{ id: 1, title: "Analyst", location: { name: "Remote" } }, { id: null }, "nope"],
    });
    expect(jobs).toHaveLength(1);
    expect(jobs[0].remote).toBe("remote");
  });

  it("rejects a payload that is not a job list", () => {
    expect(() => parseGreenhouseBoardList({ ok: true })).toThrow(GreenhousePayloadError);
  });

  it("accepts a board slug and rejects a url", () => {
    expect(assertBoardToken(" GitLab ")).toBe("gitlab");
    expect(() => assertBoardToken("https://boards.greenhouse.io/gitlab")).toThrow(/slug/);
    expect(() => assertBoardToken("../stripe")).toThrow(/slug/);
  });
});
