# Job IDE step relay

One Cloud Agent session runs **one** step. When that step’s checks pass, it writes evidence into `packet.md`, commits and pushes, then starts a **new** agent session for the next step. The new session’s prompt still carries every step and every step prompt. It is only allowed to execute the current step.

This is not a user journey mockup. It is the execution chain for Plans 1 → 2 → 4 → 3.

## How it works

1. **Packet** — `packet.md` holds the full plan: ordered steps, per-step execute prompts, checklists, status, and evidence. Agents update status and evidence; they do not delete future steps.
2. **Current pointer** — Frontmatter `current_step` names the only step this session may implement.
3. **Checks** — A step is done only when every item under its `Checks` list is marked done with a real command or path result (same spirit as PR test-plan rules: write the outcome, not “Confirm …”).
4. **Push before spawn** — A new cloud VM only sees **remote** commits. Commit and `git push` the feature branch before starting the next session.
5. **Spawn** — Build the next prompt from `spawn-template.md` + the full current `packet.md`. Start a new Cloud Agent (`Task` with `machine.type = new_cloud_vm`, `base_branch` = this feature branch). Do not use `resume` for the next step; that continues the same session.
6. **Carry, don’t run** — The next prompt includes all steps. Instructions say: execute only `current_step`; treat other steps as stored context.

## Who starts the chain

A human (or this planning PR’s follow-up) opens the first Cloud Agent with the spawn template, `current_step: P1.1`, and the full packet body. Each later session is started by the previous agent after checks pass.

## Branch

Work stays on one feature branch off `master` (name set by the first implementer). Later sessions set `base_branch` to that same branch so they inherit prior commits.

## Files

| Path | Role |
| --- | --- |
| `packet.md` | Full step list, prompts, checks, status, evidence |
| `spawn-template.md` | Exact prompt shell for the next agent session |
| `README.md` | This mechanism |

## Stop conditions

- A check fails: do **not** spawn. Leave `current_step` unchanged, record the failure under Evidence, push, and stop.
- Last step (`P3.5`) checks pass: mark packet `status: complete`, push, do **not** spawn.
