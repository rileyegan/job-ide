# Job IDE

Local Mac app for roles you might apply to. One requisition can carry a Greenhouse posting and a manual record. The query plan says which filters each connector honors, approximates, or drops. The ledger stores the resume version you sent, whether it was a cold application or a referral, and the stages that followed.

The ledger stays on this machine. A browser session uses the browser profile. The installed app writes `ledger.json` under Application Support. A run fetches a public Greenhouse board only when you click **Run fetch**. The app does not submit applications.

Apply is self-reported. You record what you sent in **What you sent**; that write is an explicit ledger row and moves the role to `applied`. Job IDE does not call ATS APIs and does not detect applications from Greenhouse, Ashby, or any other applicant-tracking system. Prefer recording a send after you mark Interested, but interest is not required. Interest keeps one current decision per role. Apply may keep more than one ledger row for the same role if you record more than one send.

After the boot splash, Job IDE opens the discovery path: set query filters, fetch boards, then open a role from the results. Connector setup stays behind **Setup** in the top bar, so the first job of a session is filter, fetch, and triage rather than connector admin.

The home summary strip counts new or undecided roles, interested roles, passed or parked roles, and applied roles from the saved ledger. Discovery is done when no new or undecided roles remain, or when only Maybe later (parked) roles are left.

Multi-step build work for journey, interest/apply, Ollama match analysis, and decision recording is orchestrated under `relay/` (one Cloud Agent session per step; full packet carried forward).

This version has two connectors: Manual, and Greenhouse public boards. The board slug is the last piece of `boards.greenhouse.io/slug`. Pay and visa are fields you type. Greenhouse's public list does not include them, so those filters stay marked dropped and the rows stay visible as unchecked. Your answer rate is your own record. Fewer than 25 applied roles is too small a record to rank other roles, so the app does not put a percent on a role.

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

# Run the ledger, Greenhouse parser, and outcomes tests.
# Read-only. Does not fetch a board.
npm test

# Typecheck the app source.
# Read-only. Does not emit JavaScript.
npm run typecheck
```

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
