# Spawn template — next Job IDE relay session

Use this as the **entire** user prompt for the new Cloud Agent. Replace the bracketed fields. Paste the **full** current `relay/packet.md` into the packet section (every step and execute prompt). Do not omit future steps.

```text
You are the next session in the Job IDE step relay for repo rileyegan/job-ide.

## Session contract
- Feature branch: <FEATURE_BRANCH>
- Execute ONLY step: <CURRENT_STEP_ID> (<CURRENT_STEP_TITLE>)
- All other steps and their execute prompts below are stored for continuity. Do NOT implement them in this session.
- Read relay/README.md and follow relay/packet.md as source of truth after you pull the branch.
- Prefer updating the existing draft PR for this branch. Do not push to master.

## Prior session
- Last completed: <LAST_COMPLETED_STEP_ID>
- Evidence summary: <ONE_PARAGRAPH>
- Agent/run URL if known: <URL_OR_NONE>

## What you must do
1. git fetch and check out <FEATURE_BRANCH> (create from origin/<FEATURE_BRANCH> if needed). Set packet frontmatter feature_branch if empty.
2. Implement ONLY <CURRENT_STEP_ID> using its Execute prompt in the packet.
3. Run every Checks item for that step. Write outcomes under Evidence (commands + results). Check boxes only when true.
4. If any check fails: update Evidence, commit/push if useful, STOP. Do not spawn.
5. If all checks pass:
   a. Mark the step Status completed.
   b. Set last_completed to <CURRENT_STEP_ID>.
   c. Advance current_step to the next id in packet order (or status complete / DONE if this was P3.5).
   d. Commit and push to origin <FEATURE_BRANCH>.
   e. If not finished: build a new prompt from relay/spawn-template.md with the updated full packet embedded, then start a NEW Cloud Agent session via Task with machine: { type: "new_cloud_vm", base_branch: "<FEATURE_BRANCH>" }. Do not resume this session for the next step.
   f. If finished (P3.5): do not spawn; say the relay is complete.

## Embedded packet (full file — do not truncate)
<<<PACKET_MD
<PASTE_FULL_CONTENTS_OF_relay/packet.md_HERE>
PACKET_MD

## Reminder
Stored steps are context. Execute only <CURRENT_STEP_ID>.
```

## How the finishing agent starts the next session

After push, call the Cursor `Task` tool roughly as:

- `description`: `Job IDE relay <NEXT_STEP_ID>`
- `subagent_type`: `generalPurpose` (or the default coding agent available to you)
- `model`: `inherit` unless the user named another listed model
- `run_in_background`: `true`
- `machine`: `{ "type": "new_cloud_vm", "base_branch": "<FEATURE_BRANCH>" }`
- `prompt`: the filled template above, with `current_step` already advanced in the embedded packet

## Bootstrap (human or planner) — first session only

1. Create feature branch off `master` (Cloud Agents: `cursor/<name>-9fbf`).
2. Ensure `relay/*` is on that branch.
3. Set packet `current_step: P1.1`, `feature_branch` to the branch name, `status: in_progress`.
4. Start the first Cloud Agent with this template (`CURRENT_STEP_ID=P1.1`). No prior evidence required.
