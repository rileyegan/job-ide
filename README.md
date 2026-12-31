# Job IDE

Local Mac app for roles you might apply to. One requisition can carry a Greenhouse posting and a manual record. The query plan says which filters each connector honors, approximates, or drops. The saved snapshot stores interest decisions and apply records separately: interest is Interested, Not for me, or Maybe later; apply is the resume version you sent, whether it was a cold application or a referral, and the stages that followed.

The ledger stays on this machine. A browser session uses the browser profile. The installed app writes `ledger.json` under Application Support. A run fetches a public Greenhouse board only when you click **Run fetch**. The app does not submit applications.

## Privacy

Match analysis stays on this machine. Resume text and posting text go only to local Ollama at `127.0.0.1:11434`. The last analysis is cached on the ledger snapshot: the installed app writes that file under Application Support, and a browser session keeps it in the browser profile. Those caches are not committed. Decision export is local-only and writes `decisions.jsonl` on this machine. Job IDE does not upload decisions for cloud training. gagoo remains a separate agent. Job IDE talks to Ollama directly and does not send analysis through gagoo.

## Interest and apply

Interest and apply are two different writes.

**Interest** is a decision on the role: **Interested**, **Not for me**, or **Maybe later**. That write stores one current interest event (`requisitionId`, `decidedAt`, `decision`, optional note, optional resume version) and sets the role status to `interested`, `passed`, or `parked`. A later interest decision overwrites the current event for that role. Interest works with no apply ledger row, and it does not record a send.

**Apply** is self-reported. You record what you sent in **What you sent**; that write is an explicit ledger row and moves the role to `applied`. Job IDE does not call ATS APIs and does not detect applications from Greenhouse, Ashby, or any other applicant-tracking system. Prefer recording a send after you mark Interested, but interest is not required. Apply may keep more than one ledger row for the same role if you record more than one send. After an application is recorded, interest can no longer be changed.

## Snapshot version

Saved ledgers use snapshot version `1` (`SNAPSHOT_VERSION`). Job IDE loads version `1` only. A file with any other version is left unchanged, and the splash says the ledger is not version 1.

Older version-`1` files still load. A missing `interests` array is treated as empty. If a role already has status `interested`, `passed`, or `parked` and no interest event, parse backfills one current event from that status. Duplicate stored interest events collapse to the latest `decidedAt`. A missing `decisions` array is treated as empty. A missing `delayedLabels` array is backfilled from saved application stages. A missing `resumeSource` loads as the default active resume path `~/Documents/resume.txt`. There is no version-`2` migrate step.

When you record Interested, Not for me, Maybe later, or an apply send, Job IDE freezes a decision snapshot of the role at that moment: title, company, location, remote, department, pay fields, freshness, connectors, active filters, resume version, and last analysis id if any. Later edits to the role do not rewrite that frozen copy.

## Decision labels

Matching uses a fixed label set: `passed`, `interested`, `applied`, plus later stage outcomes as delayed labels.

Immediate labels are written when you decide or apply. Delayed labels are written later, when you record an application stage. Maybe later (`parked`) is a journey hold, not a matching label.

| Source | Label | Timing |
| --- | --- | --- |
| Not for me (`passed`) | `passed` | immediate |
| Interested (`interested`) | `interested` | immediate |
| Apply send | `applied` | immediate |
| Maybe later (`parked`) | none | not a matching label |
| Stage Reply | `replied` | delayed |
| Stage Screen or Loop | `interviewing` | delayed |
| Stage Offer | `offer` | delayed |
| Stage Rejected | `rejected` | delayed |
| Stage Ghosted | `ghosted` | delayed |
| Stage Closed | `closed` | delayed |
| Stage Withdrawn | `withdrawn` | delayed |

The delayed label set is `replied`, `interviewing`, `offer`, `rejected`, `ghosted`, `closed`, and `withdrawn`. A delayed label stays attached to the latest `applied` decision for that role when one exists. Older version-`1` files that stored decisions without a `label` field derive the immediate label from the decision kind. Older files with stages and no `delayedLabels` array backfill those delayed labels from the stages.

## Decision export

**Export decisions** in Setup writes frozen decision rows as JSONL. Each line is one decision: `id`, `requisitionId`, `decidedAt`, `kind`, `label`, `delayedLabels`, and the frozen features from decision time. The installed app writes `decisions.jsonl` under Application Support, next to `ledger.json`. A browser session posts the same JSONL to the local Job IDE host, which writes `decisions.jsonl` under the local app-data folder (`~/Library/Application Support/job-ide` on a Mac, `~/.config/job-ide` on Linux). Decision export is local-only. Job IDE does not upload decisions for cloud training. The export file is not committed.

## Ranking consumer

Job IDE records decisions only until N labels. N is 25 applied roles, or 50 interest-only labels (Interested or Not for me). Maybe later does not count toward the interest-only floor. Until those floors pass, this version is recording only: it leaves each role unranked and does not hide roles.

A future offline ranker, or a `jobdesk match` reweight, is out of band. Job IDE does not ship that consumer. Meeting a floor still does not re-rank or hide roles in this app. Decision export stays on this machine so an out-of-band ranker can read `decisions.jsonl` later.

After the boot splash, Job IDE opens the discovery path: set query filters, fetch boards, then open a role from the results. Connector setup stays behind **Setup** in the top bar, so the first job of a session is filter, fetch, and triage rather than connector admin.

The home summary strip counts new or undecided roles, interested roles, passed or parked roles, and applied roles from the saved ledger. Discovery is done when no new or undecided roles remain, or when only Maybe later (parked) roles are left.

## Local Ollama

Match analysis later in this app talks to a local Ollama server. The default model is `qwen2.5:7b`, the same fast-start tag gagoo uses. Job IDE does not start Ollama for you, and it does not import the gagoo app. If Ollama is down, Job IDE still opens: filter, fetch, interest, and apply keep working, and the workspace shows setup copy instead of blocking the session.

The match prompt lives in this repo at `prompts/job-match.md`. That file tells the model to return JSON-only advisory output: must-haves with met/unmet and a quote, gaps, stretch, a short summary, and confidence. The reply is advice for the person using Job IDE. It does not set Interested, Not for me, Maybe later, or Applied. Pay and visa stay unchecked when the posting did not list them; the prompt forbids inventing those fields.

Job IDE specializes the local stack with that prompt and, optionally, a `prompts/Modelfile` built `FROM qwen2.5:7b` with the same SYSTEM rules. Create the specialized tag with `ollama create job-match -f prompts/Modelfile` after the base pull. The health check still looks for `qwen2.5:7b`. gagoo remains a separate agent. Job IDE talks to Ollama directly. This repo does not vendor gagoo Python sources.

Install Ollama once per machine, start the server, then pull the default model. On a Mac with Homebrew:

```bash
# =============================================================================
# COMMAND GLOSSARY — tools used in this script
# -----
# brew    Homebrew package manager. Here: installs the Ollama CLI/app.
# ollama  Local LLM runtime. Here: starts the server and pulls model weights.
# curl    HTTP client. Here: checks that the local server answers.
# =============================================================================

# Install Ollama. Review the formula if you like.
# Writes the Ollama app and CLI. Does not start the server.
brew install ollama

# Start a local HTTP server at 127.0.0.1:11434.
# Leave this running in its own terminal. Does not send prompts off this machine.
ollama serve

# Pull the default Job IDE model (same tag as gagoo's fast start).
# Downloads weights into Ollama's local store. Does not change Job IDE files.
ollama pull qwen2.5:7b

# Optional: from the Job IDE repo root, bake the match SYSTEM rules into job-match.
# Reads prompts/Modelfile (FROM qwen2.5:7b + SYSTEM). Does not import gagoo.
ollama create job-match -f prompts/Modelfile
```

Verify the server and the model:

```bash
# A running server answers with: Ollama is running
curl http://127.0.0.1:11434

# Lists pulled models. qwen2.5:7b should appear after the pull above.
# job-match appears only if you ran the optional ollama create step.
curl http://127.0.0.1:11434/api/tags
```

Job IDE checks `GET http://127.0.0.1:11434/api/tags` on boot. The desktop shell runs that check in the Electron main process. A browser session calls the same local address. A refused connection, timeout, or unreadable reply is treated as down: the rest of the app stays usable.

Match chat uses `POST http://127.0.0.1:11434/api/chat` with `stream: false`. The desktop shell sends that request from Electron main. A browser session posts to the local Job IDE host, which then talks to Ollama. The renderer does not open its own Ollama chat connection. The single analyze path loads `prompts/job-match.md`, sends the resume, posting, and role fields, and parses a fixed JSON schema: must-haves with met/unmet and a quote, gaps, stretch, a summary of at most three sentences, and confidence. Pay and visa stay unchecked when the posting did not list them; a reply that invents those fields is rejected. The parser tries the reply once, then one repair retry. If that still fails, Job IDE shows an error and writes no fake score.

## Active resume

Analyze match uses one active resume file and version string. The default path is `~/Documents/resume.txt`. The default version is empty until you name one. Change both in **Setup** under **Active resume**. Job IDE stores that path and version on the ledger snapshot. A missing `resumeSource` on an older version-`1` file loads as the default path.

The file should be plain text (`.txt` or similar). The desktop shell reads it in Electron main. A browser session asks the local Job IDE host to read the same path. The renderer does not open local files. If the file is missing or unreadable, Analyze match shows an error and writes no analysis.

On role detail, **Analyze match** sends the saved role fields, the text of the active resume file, and the configured version string to the host analyze path. The advisory panel shows must-haves, gaps, stretch, summary, and confidence. That reply does not set Interested, Not for me, Maybe later, or Applied. The last analysis, model name, timestamp, resume version, and resume path stay on the requisition. That cache is part of `ledger.json` under Application Support on the installed app, or the browser profile in a browser session. It is not committed.

Multi-step build work for journey, interest/apply, Ollama match analysis, and decision recording is orchestrated under `relay/` (one Cloud Agent session per step; full packet carried forward).

This version has two connectors: Manual, and Greenhouse public boards. The board slug is the last piece of `boards.greenhouse.io/slug`. Pay and visa are fields you type. Greenhouse's public list does not include them, so those filters stay marked dropped and the rows stay visible as unchecked. Your answer rate is your own record. Ranking needs 25 applied roles or 50 interest-only labels (Interested or Not for me). Maybe later does not count toward the interest-only floor. Until those floors pass, Job IDE records decisions only, leaves each role unranked, and does not hide roles. A future offline ranker or `jobdesk match` reweight is out of band. The app does not put a percent on a role.

## Run it in a browser

```bash
# =============================================================================
# COMMAND GLOSSARY — tools used in this script
# -----
# cd     Change directory. Here: enters the Job IDE app.
# npm    Node package runner. Here: installs dependencies, then starts the dev server.
# =============================================================================

# Enter the app folder so npm uses this package.json.
# Does not change files outside this folder.
cd /Users/rileyegan/src/GitHub/job-ide

# Install the packages listed for this app.
# Writes node_modules. Does not start the app.
npm install

# Start the local dev server on 127.0.0.1 port 5173.
# Serves the UI. Does not build a .dmg.
npm run dev
```

Open `http://127.0.0.1:5173`. Data from this session stays in that browser profile.

## Run the desktop shell

```bash
# =============================================================================
# COMMAND GLOSSARY — tools used in this script
# -----
# cd     Change directory. Here: enters the Job IDE app.
# npm    Node package runner. Here: starts the Vite server and the Electron window together.
# =============================================================================

# Enter the app folder.
# Does not change files outside this folder.
cd /Users/rileyegan/src/GitHub/job-ide

# Open Job IDE in an Electron window pointed at the dev server.
# The window writes ledger.json under Application Support. It does not build a .dmg.
npm run dev:desktop
```

## Checks

```bash
# =============================================================================
# COMMAND GLOSSARY — tools used in this script
# -----
# cd     Change directory. Here: enters the Job IDE app.
# npm    Node package runner. Here: runs the unit tests, then the TypeScript check.
# =============================================================================

# Enter the app folder.
cd /Users/rileyegan/src/GitHub/job-ide

# Default tests do not need Ollama or the network. They use fixtures and mocks.
# Read-only. Does not fetch a board. Does not start Ollama.
npm test

# Optional live Ollama smoke, like gagoo's ollama mark.
# Skips if Ollama or qwen2.5:7b is missing. Does not run in default CI.
JOB_IDE_OLLAMA=1 npm run test:ollama

# Typecheck the app source.
# Read-only. Does not emit JavaScript.
npm run typecheck
```

Default CI runs `npm test` and `npm run typecheck` with fixtures only. It does not install Ollama.

## Build a .dmg

```bash
# =============================================================================
# COMMAND GLOSSARY — tools used in this script
# -----
# cd     Change directory. Here: enters the Job IDE app.
# npm    Node package runner. Here: builds the web UI and packages a Mac disk image.
# =============================================================================

# Enter the app folder.
cd /Users/rileyegan/src/GitHub/job-ide

# Build the UI and write a .dmg under release/.
# Creates the disk image on this Mac. The app is ad-hoc signed, so Gatekeeper will ask you to confirm the first open: right-click the app and choose Open.
npm run pack:dmg
```

The first open of an ad-hoc signed app needs that right-click **Open**. The disk image is not notarized with Apple.
