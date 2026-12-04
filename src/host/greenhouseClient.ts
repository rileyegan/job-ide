import { GreenhousePayloadError, assertBoardToken, parseGreenhouseBoardList, readBoardName } from "../core/greenhouse";
import type { ParsedGreenhouseJob } from "../core/greenhouse";

export interface FetchedBoard {
  token: string;
  companyName: string;
  jobs: ParsedGreenhouseJob[];
}

async function readJson(response: Response): Promise<unknown> {
  const text = await response.text();
  if (!text) return null;
  try {
    return JSON.parse(text) as unknown;
  } catch {
    throw new GreenhousePayloadError("Greenhouse returned a response this app could not read.");
  }
}

export async function fetchGreenhouseBoard(token: string): Promise<FetchedBoard> {
  const normalized = assertBoardToken(token);
  const boardUrl = `https://boards-api.greenhouse.io/v1/boards/${encodeURIComponent(normalized)}`;
  const jobsUrl = `${boardUrl}/jobs?content=false`;
  let boardResponse: Response;
  let jobsResponse: Response;
  try {
    [boardResponse, jobsResponse] = await Promise.all([fetch(boardUrl), fetch(jobsUrl)]);
  } catch {
    throw new Error("The board could not be reached. Check the network and try the run again.");
  }
  if (boardResponse.status === 404 || jobsResponse.status === 404) {
    throw new Error("No Greenhouse board uses that slug.");
  }
  if (!boardResponse.ok || !jobsResponse.ok) {
    throw new Error(`Greenhouse returned ${jobsResponse.status || boardResponse.status}.`);
  }
  const board = await readJson(boardResponse);
  const jobs = parseGreenhouseBoardList(await readJson(jobsResponse));
  return {
    token: normalized,
    companyName: readBoardName(board, normalized),
    jobs,
  };
}
