# Innovation funnel

The funnel is an optional part of Nodus that records how ideas become tested results. Projects move through the phases of a method, and checkpoints decide whether they continue. The radar stays the primary product: a project is evidence for a technology and never moves a ring, and Nodus never suggests one.

Nodus does not prescribe a process. It ships one generic five-phase example method (Ideation, Exploration, Demonstration, Evaluation, Implementation) that an organisation replaces or edits. This document is for operators and administrators. The plain-language description for all users is the Guide chapter "Innovation funnel" ([`funnel.md`](../src/frontend/src/guide/content/funnel.md)).

## Enabling the funnel

A fresh deployment has the funnel off, and an upgraded deployment looks identical until an administrator switches it on. Three things control visibility:

- **The switch.** Settings has a funnel switch (`funnel.enabled`). While it is off, the tab, the routes and the data are hidden for everyone.
- **The tab label.** The label of the tab (`funnel.tab_label`) defaults to "Funnel". The method's own word for its items names the projects, not the tab.
- **The "View the funnel" capability.** Data Visibility holds a capability (`funnel_view`) per role. By default readers, writers and admins hold it.

Public and anonymous callers never receive funnel data. The server denies it whatever the capability says, including the linked projects shown on a technology. See [`auth.md`](auth.md#funnel-access).

## Concepts in brief

A **method** is a versioned process description made of **phases**, **steps**, **deliverables**, **checkpoints**, **roles**, **fields**, **self-assessments** and **end states**. A **project** is one item moving through a method, in exactly one phase at a time. A **checkpoint** has a position (after a step or at the end of a phase), an optional form, a rule and the authorities who decide. Its **outcomes** advance, hold, return, stop or complete the project. The Guide chapter explains each term; the file structure is in [`method-format.md`](method-format.md).

A checkpoint follows one of four rules: an authority decides; the team records the result of a self-check; a self-assessment passes when every answer is safe (a flagged answer opens a review by the team responsible for that question); or notify and wait, which passes unless someone objects within a number of working days. A request for more information pauses the clock.

## Methods and versions

Each method has versions with one of three statuses:

| Status | Meaning |
|---|---|
| Draft | Editable. Never used by projects |
| Published | Immutable. Projects can be created on it |
| Retired | Kept for the projects pinned to it. Accepts no new projects |

A project is pinned to the method version it started on. When a new version is published:

- **Compatible changes** upgrade the pinned projects automatically.
- **Breaking changes** need a mapping for the affected projects, which the administrator previews before applying it.
- **Open attempts** at a checkpoint finish on the version they started on. A breaking migration waits until a project has none.

Several published methods can run side by side. Publishing is refused while an authority is bound to no team, to an empty team or to a role nobody holds.

## Importing and exporting a method

A method travels as one JSON file that holds the definition and nothing else: no projects, people or decisions. Validation is strict and every import lands as a draft. It never overwrites a published version.

- **Process page.** An administrator imports and exports in the browser, with a preview and a list of problems before anything is saved.
- **CLI.** From `src/backend`: `uv run python -m app.cli method validate|import|export|list`.
- **Script.** For loading a method onto a running deployment: `scripts/import-method.py --url <base-url> --file <method.json> [--publish]`. The script reads an administrator API key from the environment variable `NODUS_API_KEY`, and `--publish` publishes in the same call.

The bundled example is installed and published on a fresh setup. A newer bundled version is only ever offered as a draft, never applied over an administrator's changes.

An organisation should keep its own method file outside this repository, under its own version control, and load it with the script. The editor can also export an edited method back to that file. The file format is described in [`method-format.md`](method-format.md).

## Teams and authorities

A **team** is a named set of Nodus users, managed by an administrator on the Teams page under Access. A team has a stable key that survives renaming. A user can be in several teams.

A method names its authorities by key and never contains user or team names, so it stays portable. When a method is published, an administrator binds each authority key to one or more teams. An authority can instead be a project role, such as the business owner, who is a person named on the project.

A team member who is also an editor of the project may not decide on it, unless the method allows it. The exclusion does not apply to role authorities. When nobody is eligible, an administrator decides and the record shows an override.

## Permissions

The four roles are unchanged. Owner and editor apply to one project only, whatever the person's role.

| Action | Reader | Writer | Admin | Owner | Editor | Team member |
|---|---|---|---|---|---|---|
| See the funnel, projects and methods | Yes | Yes | Yes | Yes | Yes | Yes |
| Propose a project | Yes | Yes | Yes | n/a | n/a | n/a |
| Accept or decline a proposal | No | Yes | Yes | n/a | n/a | No |
| Create a project directly | No | Yes | Yes | n/a | n/a | n/a |
| Edit a project and link technologies | No | No | Yes | Yes | Yes | No |
| Submit a project to a checkpoint | No | No | Yes | Yes | Yes | No |
| Decide a checkpoint that needs an authority | No | No | Yes | No | No | Yes |
| Record a checkpoint the team records itself | No | No | Yes | Yes | Yes | n/a |
| Add editors, transfer ownership | No | No | Yes | Yes | No | No |
| Reassign the owner | No | Yes | Yes | n/a | n/a | n/a |
| Archive a project | No | No | Yes | No | No | No |
| Manage teams and their members | No | No | Yes | No | No | No |
| Create, edit, import, export, publish a method | No | No | Yes | No | No | No |

A reader who is made an editor gains edit rights on that project and nothing else. Public readers hold no funnel access. See [`auth.md`](auth.md) for the roles and the per-record grant mechanism.

## What is recorded

Projects are archived, never deleted.

- **Decisions are append-only.** A decision is never edited or deleted through the API. A correction is a new decision that supersedes the latest one, and both stay visible. Its effect applies from where the project is now, and nothing is replayed.
- **Attempts.** One open attempt per checkpoint and project. Evidence is frozen on submission, and the first recorded decision wins.
- **Activity log.** Changes to projects, links, roles and statuses are written to a log with the actor and time.
- **Snapshots.** Names are stored as snapshots, so history survives a removed account. Funnel payloads contain no e-mail addresses.

"Append-only" means that no endpoint edits history. A restore from backup overwrites rows, as it does for all data.

## Backup and restore

Everything the funnel stores is in the Nodus backup: methods and all their versions, teams, projects, grants, links, attempts, decisions, actions and the activity log. Restoring an older backup that contains no funnel data works, and the bundled method is installed again afterwards so the funnel remains usable. A backup that includes the funnel cannot be restored by an older Nodus, which refuses it rather than dropping the data. Project identifiers come from a counter that is reconciled after a restore.

## What the funnel does not do

- It sends no e-mail or other notifications. People find their work in a personal "My work" view and the count on the tab, and can copy a request as e-mail text.
- It handles no finance or procurement.
- It is not a task manager. It records conditions and follow-up actions with an owner and a date, and nothing more.
- It never changes a ring, and it does not copy a project's phase onto a technology.
