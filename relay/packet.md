---
plan_set: job-ide-journey-interest-ollama-matching
order: [P1.1, P1.2, P1.3, P1.4, P1.5, P2.1, P2.2, P2.3, P2.4, P4.1, P4.2, P4.3, P4.4, P4.5, P4.6, P4.7, P3.1, P3.2, P3.3, P3.4, P3.5]
current_step: DONE
status: complete
feature_branch: "cursor/job-ide-boot-splash-2165"
last_completed: "P3.5"
---

# Job IDE relay packet

## Agent rules (every session)

1. Read this whole packet. Keep every step and every execute prompt in the repo and in any spawn prompt you build.
2. Execute **only** the step named in `current_step`. Do not implement later steps. Do not re-open completed steps unless a check on the current step forces a tiny fix in an earlier file.
3. When the current step’s checks all pass: update this file (`status` on the step, Evidence, `last_completed`, advance `current_step` to the next id in `order`, set packet `status: in_progress` or `complete`), commit, push, then spawn the next session using `spawn-template.md` **unless** you just finished the last step.
4. If any check fails: record Evidence, leave `current_step` as-is, commit/push if useful, **do not spawn**.
5. Never commit `private/`, statements, or secrets. Prefer draft PRs on the feature branch; update the existing PR rather than opening duplicates.
6. Future steps below are **stored context only**. Their execute prompts are for the session that owns that step id.

## Plan map

| Plan | Intent |
| --- | --- |
| 1 | Journey shape: splash → triage → interest resolution (no art) |
| 2 | Interest submissions + apply submissions |
| 4 | Local Ollama resume↔posting analysis (specialize stack, not gagoo app) |
| 3 | Record decisions for better matching |

---

## Plan 1 — Journey shape

### P1.1 — Boot splash shell

- **Status:** completed
- **Execute prompt:** In this repo, add a boot shell while the ledger loads: app name, loading state, and last-session counts when a snapshot already exists (roles, and placeholders for interested/applied if those fields are not wired yet). On `loadError`, stay on the splash with the error. Do not add interest storage yet. Keep persistence behavior.
- **Checks:**
  - [x] `npm test` in this repo passes
  - [x] `npm run typecheck` in this repo passes
  - [x] Splash (or equivalent gate) is visible before `ready` in the UI code path
- **Evidence:** `npm test` — 4 files, 26 passed, 1 skipped. `npm run typecheck` — `tsc --noEmit` exit 0. `src/ui/App.tsx` returns `BootSplash` while `!ready`, while `loadError` is set, and until Continue. Loading copy is "Opening the ledger…". A saved snapshot shows Roles, Interested ("Not recorded yet"), and Applied (ledger length). Load error stays on the splash and hides Continue. Browser check at http://127.0.0.1:5173/: fresh profile showed the splash and Continue before the workspace; reload showed Roles 0, Interested Not recorded yet, Applied 0.

### P1.2 — Primary path after boot

- **Status:** completed
- **Execute prompt:** After ready, land on the discovery path (Query → results → Detail). Treat Connectors as setup, not the default home. Adjust copy so the first job of the session is filter/fetch/triage, not connector admin.
- **Checks:**
  - [x] `npm test` passes
  - [x] `npm run typecheck` passes
  - [x] README notes the post-boot primary path in one short paragraph
- **Evidence:** `npm test` — 4 files, 26 passed, 1 skipped. `npm run typecheck` — `tsc --noEmit` exit 0. README paragraph: after the boot splash, Job IDE opens the discovery path (query filters, fetch, then a role from the results); connector setup stays behind Setup. `src/ui/App.tsx` defaults `setupOpen` to false, so Continue lands on Query and Detail; `ConnectorsColumn` mounts only when Setup is open. Query copy leads with filter/fetch/triage. Browser check at http://127.0.0.1:5173/: splash Continue showed Discover roles, filters, results, and Role without the connectors rail; Setup opened and closed the rail; reload returned to the same discovery landing.

### P1.3 — Role resolution end state (UI)

- **Status:** completed
- **Execute prompt:** On role detail, add explicit resolution actions: Interested / Not for me / Maybe later. These may be UI stubs that set local/component state if Plan 2 storage is not present yet, but the user must be able to resolve a card without opening the apply form. Empty-detail copy should say decide interest first.
- **Checks:**
  - [x] `npm test` passes
  - [x] `npm run typecheck` passes
  - [x] Detail UI exposes the three resolution actions in source
- **Evidence:** `npm test` — 4 files, 26 passed, 1 skipped. `npm run typecheck` — `tsc --noEmit` exit 0. `src/ui/DetailColumn.tsx` renders Interested, Not for me, and Maybe later on role detail and keeps the choice in component state. Empty-detail copy is "Select a role from the results. Decide interest first." Browser check at http://127.0.0.1:5173/: empty Role panel showed that copy; a manual Acme / Staff Engineer role showed the three actions above the apply form; clicking Interested, Maybe later, then Not for me updated "This session" without filling or submitting "What you sent". Role status stayed Open, which P1.4 wires next.

### P1.4 — Journey statuses in the model

- **Status:** completed
- **Execute prompt:** Extend requisition status (or an adjacent field) for `interested`, `passed`, and `parked` (Maybe later) without breaking existing `open` → `applied` → … stages. Wire the P1.3 actions to these statuses. Applied remains a later step.
- **Checks:**
  - [x] Unit tests cover status transitions for the three journey outcomes
  - [x] `npm test` passes
  - [x] `npm run typecheck` passes
  - [x] Old `ledger.json` / snapshot v1 still parses or a documented migrate path exists
- **Evidence:** `npx vitest run src/core/journey.test.ts --reporter=verbose` — 6 passed: open→interested, open→passed, open→parked, later decision replaces earlier, interested then apply→applied then reply→replied (journey setter refused after apply), and a v1 snapshot with only old statuses still parses. `npm test` — 5 files, 32 passed, 1 skipped. `npm run typecheck` — `tsc --noEmit` exit 0. `SNAPSHOT_VERSION` stays 1; `parseSnapshot` still accepts version-1 ledgers whose requisitions use `open` / `applied` / later stages, so old `ledger.json` files load with no migrate step. `src/ui/DetailColumn.tsx` calls `setJourneyStatus` for Interested / Not for me / Maybe later. Browser check at http://127.0.0.1:5173/: Acme / Staff Engineer moved Open → Interested → Maybe later → Not for me; reload kept Not for me; recording resume v1 moved status to Applied and disabled the three interest buttons.

### P1.5 — Home summary strip

- **Status:** completed
- **Execute prompt:** Add a summary strip: counts for new/undecided, interested, passed/parked, applied. Discovery loop is “done” when undecided is empty or only parked remain (document that rule in the UI or README).
- **Checks:**
  - [x] `npm test` passes
  - [x] `npm run typecheck` passes
  - [x] Counts are derived from snapshot data in code (not hard-coded)
- **Evidence:** `npx vitest run src/core/summary.test.ts --reporter=verbose` — 7 passed: empty snapshot zeros and discovery done; mixed open/interested/passed/parked/applied/replied buckets; counts change when a role moves from open to interested; each journey decision leaves undecided; only parked remaining counts as discovery done. `npm test` — 6 files, 39 passed, 1 skipped. `npm run typecheck` — `tsc --noEmit` exit 0. `src/core/summary.ts` `summarizeJourney` counts `open` as new/undecided, `interested`, `passed`+`parked`, and applied-or-later (or any role with a ledger row) from `snapshot.requisitions` and `snapshot.ledger`. `src/ui/SummaryStrip.tsx` renders those values; none of the four counts are literals. README and the strip copy state that discovery is done when no new or undecided roles remain, or when only Maybe later (parked) roles are left. Browser check at http://127.0.0.1:5173/: empty strip 0/0/0/0; Acme / Staff Engineer made New / undecided 1; Interested moved it to Interested 1; Beta / Analyst Maybe later made Passed / parked 1 and showed the parked-done status; recording resume v1 moved Applied to 1; reload kept Passed / parked 1 and Applied 1. Desktop detail scroll kept the strip on screen.

---

## Plan 2 — Interest and apply submissions

### P2.1 — Interest event store

- **Status:** completed
- **Execute prompt:** Add durable interest events on the snapshot (`interests[]` or equivalent): `requisitionId`, `decidedAt`, `decision` (`interested` \| `passed` \| `parked`), optional note, optional resume version. Migrate/parse so older ledgers load. One current decision per role (overwrite or history—pick one and test it).
- **Checks:**
  - [x] Unit tests for write/overwrite (or history) and parse of old snapshots
  - [x] `npm test` passes
  - [x] `npm run typecheck` passes
- **Evidence:** `npx vitest run src/core/interests.test.ts --reporter=verbose` — 8 passed: write without an apply ledger row; overwrite keeps one current event per role (same id, later decision/note/resume); two roles each keep one current decision; snapshot v1 with no `interests` field parses to `interests: []`; a saved `interested` status backfills one event; duplicate stored events collapse to the latest `decidedAt`; apply still blocks a new interest write; removing a role drops its interest event. `npm test` — 7 files, 47 passed, 1 skipped. `npm run typecheck` — `tsc --noEmit` exit 0. Store choice is overwrite: `recordInterest` replaces the current event for that `requisitionId`. `parseSnapshot` keeps `SNAPSHOT_VERSION` 1, treats a missing `interests` array as empty, and backfills from journey statuses so older `ledger.json` files load. UI wiring is left for P2.2.

### P2.2 — Wire interest UI to store

- **Status:** completed
- **Execute prompt:** Connect P1.3 actions to P2.1 persistence and status updates. Interest must work with no apply ledger row.
- **Checks:**
  - [x] Test or code path shows interest without ledger apply entry
  - [x] `npm test` passes
  - [x] `npm run typecheck` passes
- **Evidence:** `npx vitest run src/core/interests.test.ts --reporter=verbose` — 9 passed, including "records a detail-style interest decision with no apply ledger row and keeps it after parse": `recordInterest` writes `interests[]`, sets journey status, leaves `ledger` empty, and `parseSnapshot` keeps that decision. `npm test` — 7 files, 48 passed, 1 skipped. `npm run typecheck` — `tsc --noEmit` exit 0. `src/ui/App.tsx` detail actions call `recordInterest` (not `setJourneyStatus` alone). `recordInterest` now also sets `role.status` to the decision so summary counts stay in sync. `src/ui/DetailColumn.tsx` shows the saved `decidedAt` from `currentInterest`. Browser check at http://127.0.0.1:5173/: Acme / Staff Engineer Interested with no apply row; Applied stayed 0; reload kept Interested and "saved Dec 31, 2026"; Maybe later then Not for me persisted after a second reload with Applied still 0.

### P2.3 — Apply submission remains manual

- **Status:** completed
- **Execute prompt:** Keep apply as explicit ledger + `applied` stage (existing forms). Document that ATS APIs are not used. Optional: prefer enabling apply after interest, but do not require it. Clarify idempotency: interest one-current; apply may allow multiple entries if already true.
- **Checks:**
  - [x] README states apply is self-reported / no ATS detect
  - [x] `npm test` passes
  - [x] Existing apply ledger tests still pass
- **Evidence:** README paragraph: "Apply is self-reported. You record what you sent in **What you sent**; that write is an explicit ledger row and moves the role to `applied`. Job IDE does not call ATS APIs and does not detect applications from Greenhouse, Ashby, or any other applicant-tracking system." The same paragraph says interest is preferred but not required, interest keeps one current decision per role, and apply may keep more than one ledger row. `npx vitest run src/core/ledger.test.ts src/core/journey.test.ts src/core/interests.test.ts --reporter=verbose` — 27 passed, including the existing "records what was sent and moves status from the latest stage" and "keeps the apply pipeline after a journey decision", plus new "records an application without an interest decision" and "keeps more than one apply ledger row for the same role". `npm test` — 7 files, 50 passed, 1 skipped. `npm run typecheck` — `tsc --noEmit` exit 0. `addLedgerEntry` still appends a ledger row and sets `applied` from the existing What you sent form. `src/ui/DetailColumn.tsx` keeps that form enabled before interest, highlights it after Interested, and states that apply is self-reported with no ATS detect. Browser check at http://127.0.0.1:5173/: Acme / Staff Engineer recorded risk-v3 with no interest decision; status Applied and Applied 1; a second send kept risk-v3 and added risk-v4; reload kept both rows; Beta / Analyst Interested highlighted What you sent, then analyst-v1 moved Applied to 2.

### P2.4 — Plan 2 docs and freeze

- **Status:** completed
- **Execute prompt:** Update `README.md` for interest vs apply. Ensure snapshot versioning notes are accurate. No Ollama work in this step.
- **Checks:**
  - [x] README distinguishes interest and apply
  - [x] `npm test` passes
  - [x] `npm run typecheck` passes
- **Evidence:** README section **Interest and apply** states that interest and apply are two different writes. Interest is Interested / Not for me / Maybe later: one current event per role (`requisitionId`, `decidedAt`, `decision`, optional note, optional resume version), status `interested` / `passed` / `parked`, overwrite on a later decision, and no apply ledger row required. Apply is self-reported in **What you sent**: an explicit ledger row that moves the role to `applied`; Job IDE does not call ATS APIs or detect applications; interest is preferred but not required; apply may keep more than one ledger row; interest cannot be changed after an application is recorded. README section **Snapshot version** states saved ledgers use snapshot version `1` (`SNAPSHOT_VERSION`), Job IDE loads version `1` only, a file with any other version is left unchanged, older version-`1` files still load, a missing `interests` array is treated as empty, journey statuses backfill one current event, duplicate events collapse to the latest `decidedAt`, and there is no version-`2` migrate step. `parseSnapshot` in `src/core/ledger.ts` matches those notes: `record.version !== SNAPSHOT_VERSION` returns null; missing `interests` is allowed; `backfillInterestsFromJourney` and `collapseCurrentInterests` run on parse. `npm test` — 7 files, 50 passed, 1 skipped. `npm run typecheck` — `tsc --noEmit` exit 0. No Ollama work in this step.

---

## Plan 4 — Local Ollama analysis

### P4.1 — Machine contract and health check

- **Status:** completed
- **Execute prompt:** Document Ollama setup (serve + model pull, aligned with gagoo defaults such as `qwen2.5:7b`). Add an in-app or host health check against `127.0.0.1:11434`. If down, show setup copy; do not block the rest of Job IDE.
- **Checks:**
  - [x] README documents install/verify
  - [x] Health-check code exists and fails soft
  - [x] `npm run typecheck` passes
- **Evidence:** README section **Local Ollama** documents `brew install ollama`, `ollama serve` on `127.0.0.1:11434`, `ollama pull qwen2.5:7b` (gagoo fast-start tag), and verify with `curl http://127.0.0.1:11434` plus `curl http://127.0.0.1:11434/api/tags`. `src/host/ollamaHealth.ts` `probeOllama` GETs `http://127.0.0.1:11434/api/tags` with a 2s timeout and returns `{ reachable: false }` on refuse, timeout, non-OK, or unreadable body instead of throwing. `checkOllamaHealth` also catches host IPC failures. Electron main handles `ollama:health`; the browser session probes the same local address. `src/ui/OllamaStatus.tsx` shows setup copy when down and does not gate Continue, Query, Setup, interest, or apply. `npx vitest run src/host/ollamaHealth.test.ts --reporter=verbose` — 6 passed: default model present; reachable with model missing; fail soft when down; fail soft on 500 or unreadable body; fail soft on timeout; host probe rejection does not throw. Live probe with nothing on 11434: `probeOllama()` returned `{"reachable":false,"modelPresent":false,"models":[],"error":"Ollama is not reachable at 127.0.0.1:11434."}`; `curl` exit 7. `npm test` — 8 files, 56 passed, 1 skipped. `npm run typecheck` — `tsc --noEmit` exit 0. Browser check at http://127.0.0.1:5173/: splash Continue was not blocked; workspace showed "Ollama is not reachable at 127.0.0.1:11434. Job IDE still works for filter, fetch, and triage. To set it up: install Ollama, run ollama serve, then ollama pull qwen2.5:7b. Verify with curl http://127.0.0.1:11434."; Setup opened and closed; Acme / Staff Engineer saved and marked Interested with Ollama still down.

### P4.2 — Specialize without importing gagoo

- **Status:** completed
- **Execute prompt:** Add prompt files under this repo (e.g. `prompts/job-match.md`). Optionally add a `Modelfile` (`FROM` base tag + SYSTEM) and document `ollama create job-match`. Do **not** vendor gagoo Python sources.
- **Checks:**
  - [x] Prompt file exists and states JSON-only advisory output
  - [x] No gagoo app sources copied into this repo
  - [x] README names the model/prompt approach
- **Evidence:** `test -f prompts/job-match.md` succeeded. `rg -n "JSON-only advisory output" prompts/job-match.md prompts/Modelfile` matched `prompts/job-match.md` ("Reply with **JSON-only advisory output**" and the insufficient-input sentence) and `prompts/Modelfile` SYSTEM ("Reply with JSON-only advisory output: a single JSON object and nothing else."). `find . -iname '*gagoo*'` returned no files. Python files in the repo are only `catalog/*.py` (build-catalog, discover-career-pages, harvest-jobs, polite-fetch, search-careers, test-sourcing-methods); `rg -n -i "gagoo" --glob '*.py'` found no matches. gagoo is named only in README, relay packet, and the new prompt comments as a separate agent / do-not-import boundary. README section **Local Ollama** names the model/prompt approach: default tag `qwen2.5:7b`, prompt file `prompts/job-match.md` with JSON-only advisory output, optional `prompts/Modelfile` `FROM qwen2.5:7b`, and `ollama create job-match -f prompts/Modelfile`. Extra (not a P4.2 gate): `npm test` — 8 files, 56 passed, 1 skipped. `npm run typecheck` — `tsc --noEmit` exit 0. No Ollama chat client, parser, or Analyze match UI in this step.

### P4.3 — Host Ollama client

- **Status:** completed
- **Execute prompt:** Implement a TypeScript Ollama chat client (POST `/api/chat`, non-stream, timeout, clear errors) from Electron main or an equivalent host boundary—not an open renderer egress design. Wire a single analyze call path.
- **Checks:**
  - [x] Client unit tests with mocked HTTP
  - [x] `npm test` passes
  - [x] `npm run typecheck` passes
- **Evidence:** `npx vitest run src/host/ollamaChat.test.ts --reporter=verbose` — 12 passed: POST `/api/chat` with `stream: false` returns the assistant message; unreachable, timeout, non-OK, unreadable body, missing assistant message, and empty message list return clear errors; analyze path loads `prompts/job-match.md`, marks unchecked pay/visa, and runs one chat call; renderer `analyzeMatch` uses Electron IPC or same-origin `/job-ide-host/ollama/analyze` and does not fetch `127.0.0.1:11434`. `npm test` — 9 files, 68 passed, 1 skipped. `npm run typecheck` — `tsc --noEmit` exit 0. `src/host/ollamaChat.ts` `chatOllama` POSTs `http://127.0.0.1:11434/api/chat` with a 60s timeout. Electron main handles `ollama:analyze`; preload exposes `ollamaAnalyze`. Browser `npm run dev` posts to the Vite host, which reads the prompt and calls Ollama. Live host smoke with Ollama down: `POST http://127.0.0.1:5173/job-ide-host/ollama/analyze` returned HTTP 502 `{"ok":false,"error":"Ollama is not reachable at 127.0.0.1:11434."}`. No JSON parser or Analyze match UI in this step.

### P4.4 — Fixed analysis schema

- **Status:** completed
- **Execute prompt:** Enforce structured JSON: must-haves (met/unmet + quote), gaps, stretch (bool + sentence), summary (≤3 sentences), confidence. Do not invent pay/visa when unchecked. Parse with one repair retry; on failure show error, write no fake score.
- **Checks:**
  - [x] Parser tests for valid, invalid, and repair paths
  - [x] `npm test` passes
  - [x] `npm run typecheck` passes
- **Evidence:** `npx vitest run src/host/matchAnalysis.test.ts src/host/ollamaChat.test.ts --reporter=verbose` — 23 passed. Parser valid path: complete schema object; empty must-haves/gaps for insufficient inputs; sentence count 3 vs 4. Invalid path: non-JSON writes no score; missing gaps, bad status, string confidence, and a four-sentence summary are rejected; invented `$180,000` or "Visa sponsorship is available" is rejected when pay/visa are unchecked; quoting those values from the posting is allowed. Repair path: markdown fence plus preamble parses as repaired; still-invalid fenced text writes no score. Analyze host path retries once after invalid JSON and returns the parsed analysis; a second invalid reply returns `Match analysis reply was not valid JSON for the match schema.` with no `analysis` or confidence. `npm test` — 10 files, 79 passed, 1 skipped. `npm run typecheck` — `tsc --noEmit` exit 0. `src/host/matchAnalysis.ts` `parseMatchAnalysis` enforces must-haves (`met`/`unmet` + quote), gaps, stretch bool + sentence, summary ≤3 sentences, and confidence 0–1. `runAnalyzeMatch` and Electron `analyzeMatchOnHost` parse, then one repair chat retry; failure returns an error and no fake score. No Analyze match UI in this step.

### P4.5 — Analyze match UI

- **Status:** completed
- **Execute prompt:** Role detail: **Analyze match** control. Show advisory panel. Never auto-set interest or apply. Optionally store last analysis on the requisition with model name + timestamp.
- **Checks:**
  - [x] UI does not call interest/apply setters from analyze success
  - [x] `npm test` passes
  - [x] `npm run typecheck` passes
- **Evidence:** `npx vitest run src/ui/analyzeMatchUi.test.ts src/core/analyzeMatchStore.test.ts --reporter=verbose` — 8 passed. UI source test: `AnalyzeMatchPanel` calls `analyzeMatch` and `onStore` only; it does not call `onSetJourneyStatus`, `onAddLedger`, `recordInterest`, `addLedgerEntry`, or `setJourneyStatus`. App `onStoreMatchAnalysis` calls `recordMatchAnalysis` only. Store tests: recording analysis keeps `interested` and an empty ledger; recording on an applied role keeps `applied` and the existing ledger row; parse of a v1 snapshot with no `lastAnalysis` still loads. `npm test` — 12 files, 87 passed, 1 skipped. `npm run typecheck` — `tsc --noEmit` exit 0. Role detail now has **Analyze match**, a resume-text box, and an advisory panel. Success stores `lastAnalysis` with model name and timestamp on the requisition and does not change interest or apply. Browser check at http://127.0.0.1:5173/: with Ollama down, Analyze match showed `Ollama is not reachable at 127.0.0.1:11434.` and left Acme / Staff Engineer Open with Interested 0 and Applied 0. With a local analyze host returning valid JSON, the advisory panel showed `qwen2.5:7b · Dec 31, 2026 · confidence 0.41`, must-haves, gaps, and stretch; status stayed Open; reload kept the stored analysis; Interested still worked afterward.

### P4.6 — Resume source config

- **Status:** completed
- **Execute prompt:** Configurable path/version string for the active resume used in analyze. Record that version with the analysis payload.
- **Checks:**
  - [x] Config/default path documented
  - [x] `npm test` passes
  - [x] `npm run typecheck` passes
- **Evidence:** README section **Active resume** documents the default path `~/Documents/resume.txt` and an empty default version until named. Setup **Active resume** saves `resumeSource.path` and `resumeSource.version` on the snapshot. `npx vitest run src/core/resumeSource.test.ts src/host/resumeHost.test.ts src/core/analyzeMatchStore.test.ts src/ui/analyzeMatchUi.test.ts --reporter=verbose` — 19 passed after the host-path split: default path; save path/version; empty path refused; older snapshot without `resumeSource` fills the default; analysis payload stores `resumeVersion` and `resumePath`; Analyze match UI reads `snapshot.resumeSource` and `readActiveResume`. `npm test` — 14 files, 98 passed, 1 skipped. `npm run typecheck` — `tsc --noEmit` exit 0. `rg` on README matched the default path in **Snapshot version** and **Active resume**. Host smoke: `POST /job-ide-host/resume/read` with `~/Documents/resume.txt` returned 404 `The active resume could not be read at /home/ubuntu/Documents/resume.txt.`; the same call with `/tmp/job-ide-p46-resume.txt` returned the fixture text. Browser check at http://127.0.0.1:5173/: Setup showed the default path; saving `/tmp/job-ide-p46-resume.txt` and `risk-v3` persisted after reload; role detail showed that path and version with no paste box; Analyze match with Ollama down left Acme / Staff Engineer Open; a missing path showed `The active resume could not be read at /tmp/job-ide-missing-resume.txt.`

### P4.7 — Plan 4 privacy and CI boundary

- **Status:** completed
- **Execute prompt:** Default CI stays offline (fixtures only). Optional live smoke documented like gagoo’s ollama mark. Analysis caches stay under Application Support (or equivalent), not committed. State gagoo remains a separate agent; Job IDE talks to Ollama directly.
- **Checks:**
  - [x] Default `npm test` does not require Ollama
  - [x] README privacy + gagoo boundary sentences exist
  - [x] `npm test` passes
- **Evidence:** Default `npm test` ran with no `ollama` binary and nothing on `127.0.0.1:11434` (`curl` exit 7). `package.json` `"test"` is `vitest run` with no Ollama flag. `.github/workflows/ci.yml` runs `npm ci`, `npm test`, and `npm run typecheck` and does not install Ollama. Optional live smoke is gated like gagoo’s `ollama` mark: `src/host/ollamaLive.test.ts` stays skipped unless `JOB_IDE_OLLAMA=1`; `npm run test:ollama` with Ollama missing skipped the live chat (1 skipped). `npx vitest run src/host/privacyBoundary.test.ts src/host/ollamaLive.test.ts --reporter=verbose` — 3 passed, 1 skipped: default suite is fixture-only; README privacy and gagoo sentences; analysis cache stays on the ledger. `npm test` — 15 files, 101 passed, 2 skipped (live boards and live Ollama). Extra: `npm run typecheck` — `tsc --noEmit` exit 0. README **Privacy** states: "Match analysis stays on this machine." Last analysis is cached on the ledger snapshot under Application Support or the browser profile, and those caches are not committed. "gagoo remains a separate agent. Job IDE talks to Ollama directly." `.gitignore` keeps `ledger.json`, `analysis-cache.json`, and `private/` out of git. Electron writes `ledger.json` under `app.getPath("userData")`.

---

## Plan 3 — Record for better matching

### P3.1 — Feature snapshot at decision time

- **Status:** completed
- **Execute prompt:** When interest/apply/pass is recorded, freeze features: title, company, location, remote, department, pay fields, freshness, connectors, active filters, resume version, and last analysis id if any.
- **Checks:**
  - [x] Unit test asserts frozen fields on decision
  - [x] `npm test` passes
  - [x] `npm run typecheck` passes
- **Evidence:** `npx vitest run src/core/decisionFeatures.test.ts --reporter=verbose` — 4 passed: interest freeze stores title, company, location, remote, department, pay fields (`compMin`, `compText`, `visa`), freshness, connectors (posting sources and enabled ids), active filters, resume version, and last analysis id; pass and apply each append a frozen copy that later `updateRoleFacts` does not rewrite; a v1 snapshot with no `decisions` field parses to `decisions: []`; parse keeps the frozen copy and removing the role drops it. `npm test` — 16 files, 105 passed, 2 skipped (live boards and live Ollama). `npm run typecheck` — `tsc --noEmit` exit 0. `recordInterest` and `addLedgerEntry` append `decisions[]` on the snapshot. `src/ui/App.tsx` passes the active query filters into those writes. Stored match analysis now has an `id` (`analysis:<analyzedAt>` unless named); older analyses without `id` parse as `analyzedAt`. `SNAPSHOT_VERSION` stays 1; a missing `decisions` array loads as empty.

### P3.2 — Label set

- **Status:** completed
- **Execute prompt:** Labels: `passed`, `interested`, `applied`, plus later stage outcomes as delayed labels. Document mapping in README.
- **Checks:**
  - [x] Label enum/docs match implementation
  - [x] `npm test` passes
- **Evidence:** `npx vitest run src/core/labels.test.ts --reporter=verbose` — 4 passed: `MATCH_LABELS` is `passed`, `interested`, `applied`, `replied`, `interviewing`, `offer`, `rejected`, `ghosted`, `closed`, `withdrawn`; README **Decision labels** names that set and the mapping table (Not for me → `passed`, Interested → `interested`, Apply send → `applied`, Maybe later/`parked` is not a matching label, Stage Reply → `replied`, Screen or Loop → `interviewing`, Offer/Rejected/Ghosted/Closed/Withdrawn → those delayed labels); `recordInterest` writes immediate labels `interested` and `passed` and `null` for `parked`; `addLedgerEntry` writes `applied`; later stages append `delayedLabels[]` on the latest applied decision; parse derives a missing decision `label` from `kind` and backfills missing `delayedLabels` from stages. `npm test` — 17 files, 109 passed, 2 skipped (live boards and live Ollama). Extra: `npm run typecheck` — `tsc --noEmit` exit 0. README section **Decision labels** documents the mapping. `SNAPSHOT_VERSION` stays 1.

### P3.3 — Local export

- **Status:** completed
- **Execute prompt:** Export JSONL or CSV of decisions to a local app-data path (or explicit export action). On-machine only; no cloud train upload.
- **Checks:**
  - [x] Export produces at least one fixture-tested row shape
  - [x] `npm test` passes
  - [x] README says local-only
- **Evidence:** `npx vitest run src/core/decisionExport.test.ts src/host/decisionExport.test.ts --reporter=verbose` — 5 passed: fixture JSONL row shape for an interested decision (`id`, `requisitionId`, `decidedAt`, `kind`, `label`, `delayedLabels`, frozen `features` with title/company/location/remote/department/pay/visa/freshness/connectors/filters/resumeVersion/lastAnalysisId) and an applied decision whose `delayedLabels` is `["replied"]`; parked exports with `label: null`; empty snapshot serializes to an empty JSONL string; local app-data paths are `~/Library/Application Support/job-ide/decisions.jsonl` on Mac and `~/.config/job-ide/decisions.jsonl` on Linux; renderer export uses Electron IPC or same-origin `/job-ide-host/decisions/export` and does not upload. `npm test` — 19 files, 114 passed, 2 skipped (live boards and live Ollama). Extra: `npm run typecheck` — `tsc --noEmit` exit 0. README sections **Privacy** and **Decision export** say decision export is local-only and that Job IDE does not upload decisions for cloud training. Host smoke: `POST http://127.0.0.1:5173/job-ide-host/decisions/export` wrote 1 fixture row to `/home/ubuntu/.config/job-ide/decisions.jsonl`. Browser check at http://127.0.0.1:5173/: Setup **Export decisions** wrote 0 rows on an empty ledger, then 1 row after Acme / Staff Engineer was marked Interested; reload kept the Interested count and a second export wrote 1 row to the same local path.

### P3.4 — Ranking gates

- **Status:** completed
- **Execute prompt:** Keep/extend “enough to rank” gates (e.g. applied ≥ 25; separate floor for interest-only). Do not re-rank or hide roles in-app until gates pass and a consumer exists.
- **Checks:**
  - [x] Gate logic unit-tested
  - [x] UI or outcomes copy still refuses ranking when under floor
  - [x] `npm test` passes
- **Evidence:** `npx vitest run src/core/rankingGates.test.ts src/core/outcomes.test.ts src/ui/rankingGatesUi.test.ts --reporter=verbose` — 13 passed: applied floor stays 25; interest-only floor is 50 current Interested or Not for me labels on roles with no apply row; Maybe later does not count; 24 applied or 49 interest-only labels stay under floor; 25 applied or 50 interest-only labels meet a floor but `mayRankOrHide` stays false because `RANKING_CONSUMER_PRESENT` is false; applying a role drops it from the interest-only count; changing Interested to Maybe later drops the label; a listed role stays in `search` hits after the applied floor is met. `src/core/outcomes.ts` `summarizeOutcomes` now uses `evaluateRankingGates` for `enoughToRank` and the note. Under-floor copy: "You have 0 applied roles and 0 interest-only labels (Interested or Not for me). Ranking needs 25 applied roles or 50 interest-only labels. That is too few to rank other roles. Job IDE leaves each role unranked and does not hide roles." `src/ui/QueryColumn.tsx` shows that note on the discovery results. Setup **Your record** shows `Ranking floors: N of 25 applied roles, M of 50 interest-only labels.` and the same note. `search` still sorts by freshness, company, and title. `npm test` — 21 files, 125 passed, 2 skipped (live boards and live Ollama). Extra: `npm run typecheck` — `tsc --noEmit` exit 0. README still states ranking needs those floors and that Job IDE leaves each role unranked and does not hide roles until a consumer exists. Browser check at http://127.0.0.1:5173/: empty ledger showed the under-floor refusal on Discover roles; Acme / Staff Engineer stayed listed after Interested; Setup showed `Ranking floors: 0 of 25 applied roles, 1 of 50 interest-only labels.` and the same refusal; reload kept Interested and the refusal copy.

### P3.5 — Consumer stub and closeout

- **Status:** completed
- **Execute prompt:** Add README section: recording only until N labels; future offline ranker / `jobdesk match` reweight is out of band. Mark packet `status: complete` when checks pass. Do **not** spawn another agent.
- **Checks:**
  - [x] README consumer section present
  - [x] `npm test` passes
  - [x] `npm run typecheck` passes
  - [x] Packet frontmatter `status: complete` and `current_step` left on `P3.5` or set `current_step: DONE`
- **Evidence:** `rg -n "## Ranking consumer|records decisions only until N labels|jobdesk match|out of band" README.md` matched the new **Ranking consumer** section: Job IDE records decisions only until N labels; N is 25 applied roles or 50 interest-only labels (Interested or Not for me); Maybe later does not count; a future offline ranker or `jobdesk match` reweight is out of band; Job IDE does not ship that consumer and still does not re-rank or hide roles. `npx vitest run src/core/rankingGates.test.ts --reporter=verbose` — 10 passed, including "documents recording-only ranking and an out-of-band consumer in README". `npm test` — 21 files, 126 passed, 2 skipped (live boards and live Ollama). `npm run typecheck` — `tsc --noEmit` exit 0. Packet frontmatter is `status: complete`, `current_step: DONE`, `last_completed: "P3.5"`. Relay is complete; no further agent was spawned.
