# Projects

Projects is an optional part of Nodus that records how ideas become tested results. Projects move through the phases of a method, and checkpoints decide whether they continue. The radar stays the primary product: a project is evidence for a technology and never moves a ring, and Nodus never suggests one.

Nodus does not prescribe a process. It ships one generic five-phase example method (Ideation, Exploration, Demonstration, Evaluation, Implementation) that an organisation replaces or edits. This document is for operators and administrators. The plain-language description for all users is the Guide chapter "Projects" ([`funnel.md`](../src/frontend/src/guide/content/funnel.md)). Internally the code keeps the name funnel: the `src/frontend/src/funnel/` folder, the `/api/funnel/...` endpoints, the `funnel.*` settings and the `funnel_view` capability. Users see the pages under `/projects`; the board view is still called the Funnel board.

## Enabling Projects

A fresh deployment has Projects off, and an upgraded deployment looks identical until an administrator switches it on. Three things control visibility:

- **The switch.** Settings → Projects has the switch **Show the Projects tab** (`funnel.enabled`). While it is off, the tab, the routes and the data are hidden from everyone except administrators, who keep access so that they can prepare methods and teams.
- **The tab label.** The label of the tab (`funnel.tab_label`, at most 24 characters) defaults to "Projects". The method's own word for its items names the projects, not the tab.
- **The "View projects" capability.** Data Visibility holds a capability (`funnel_view`) per role. By default readers, writers and admins hold it.

Public and anonymous callers never receive project data. The server denies it whatever the capability says, including the linked projects shown on a technology. See [`auth.md`](auth.md#funnel-access).

## Concepts in brief

A **method** is a versioned process description made of **phases**, **steps**, **deliverables**, **checkpoints**, **roles**, **fields**, **self-assessments** and **end states**. A **project** is one item moving through a method, in exactly one phase at a time. A **checkpoint** has a position (after a step or at the end of a phase), an optional form, a rule and the authorities who decide. Its **outcomes** advance, hold, return, stop or complete the project. The Guide chapter explains each term; the file structure is in [`method-format.md`](method-format.md).

A checkpoint follows one of four rules: an authority decides (`authority_decides`); the team records the result of a self-check (`team_records`); a self-assessment passes when no answer is flagged, and a flagged answer opens a review by the team responsible for that question (`auto_if_safe`); or an objection window, which passes unless someone objects within a number of working days (`objection_window`). Project screens call these "Your team checks this itself", "A decision-maker decides", "Self-assessment" and "Objection window"; the editor presets are called Self-check, Decision, Self-assessment and Notify and wait.

### Checkpoint order

The checkpoint at the end of a phase (`position: "phase_end"`) only moves the project on once every **required** checkpoint before it in that phase has passed. "Before it" means every checkpoint of the phase placed after a step; "required" means `required` is not `false`, so an optional checkpoint never holds it up. Only checkpoints that apply to the project count: a checkpoint limited to another track or to a path the project is not on does not block. "Passed" is what the project page shows: a decision that passes (go on or complete), recorded since the project entered the phase and not replaced by a later decision. A return to an earlier phase or a superseded decision takes the pass away.

While a phase-end checkpoint waits:

- Recording an outcome that goes on or completes is refused with a conflict (HTTP 409) that names every blocker, for example "Pilot completed cannot go ahead yet: Pilot Plan approval has not passed". Outcomes that hold, stay, send back or stop stay allowed, so a project can always be held or stopped.
- Submitting it for decision, submitting its self-assessment or starting its objection window is refused the same way, because the outcome is not known yet. Filling in a draft self-assessment is still allowed.
- This holds for every caller: team records, deciders, decisions recorded on behalf of someone, and administrators recording a decision taken elsewhere. An administrator who sets the phase directly, with a reason, is the deliberate way around it.
- An open submission from before the blocker was lost (for example a superseded pass) stays open. A decider can still hold, return or stop it. If its objection window runs out, it does not pass by itself: it stays open and passes at the first read after the blocker has passed.

The project page lists the blockers of each phase-end checkpoint in `blocked_by` (`[{key, label}]`, empty when it is free) and shows "Waits for: …" on the card. `can_submit` is false while it waits; recording stays possible, and the record form disables only the outcomes that go on. The next step points at the blocking checkpoint, and never at an optional one while a required one is left. Projects that already moved on before this rule are left as they are.

### Decision paths

A track is chosen when a project starts. A **path** is chosen along the way: a checkpoint outcome can put the project on a path (for example build, buy or partner), and later steps and checkpoints can be limited to certain paths. A project is in one phase and on at most one path per path group. The choice stays until another outcome changes it, also after a return to an earlier phase. Paths let one method hold alternative routes without a second method. The syntax and its validation are in [`method-format.md`](method-format.md#decision-paths).

### Self-assessments and reviews

A self-assessment is a questionnaire that the project team fills in; each question says which answers need no review. Answers save while typing, and submitting shows what will happen. When no required answer is flagged, the checkpoint passes at once, or (with an objection window) on a date unless a reviewer objects. A flagged answer goes to the team named for that question, and each reviewing team records one result: approve (or no objection), approve with conditions, reject (or object), or ask for more information. Asking for information pauses the objection window until the team replies. Days are working days (weekends do not count). A reviewer can still raise a late objection after a pass; it does not undo the pass but opens an action the team must resolve. At a checkpoint in the middle of a phase the team can continue at its own risk, with a reason on record. A team member who also edits the project may not review it, unless the method allows it. Reviews waiting for a team appear in the Decisions view and in My work.

### Proposals and triage

How a project starts is a setting of the method, in its `intake` (see [`method-format.md`](method-format.md#intake)). Two choices apply:

- **How a project starts** (`intake.mode`). With `validated` intake, the default, a submitted proposal waits until a writer or admin accepts or declines it. With `direct` intake, submitting the intake starts the project in the first phase at once, or both projects of a paired result, and the submitter becomes their project lead. No one validates it. The proposal row stays as the audit trail and is marked accepted without a decider, and the project's first event says it was started directly. A direct start is refused while any intake question is unanswered (the form keeps **Start project** disabled and says how many are open; a draft can still be saved), and when the triage result is a stop, where the form shows the method's advice for that result instead. A hand-over to a method that is not published is refused too. A hand-over to a method with validated intake starts nothing: the proposal is submitted and waits there for a writer or admin to accept it, as in a validated method, and the form shows the waiting status.
- **Who may start a project** (`intake.who_may_start`). With `reader`, the default, any signed-in reader who can see Projects may propose or start. With `writer`, only writers and admins may. The server enforces it when a proposal is created, moved to another method and submitted. The wording follows the method: "Start a project" and the button "Start project" for direct intake, "Propose a project" and "Submit proposal" for validated intake. Someone who may not start sees no entry point for that method. A reader who starts a project is its project lead and nothing more.

A method may ask yes/no intake questions; the answers give a triage result: proceed, enter on a track, two paired projects, hand over to another method, or decline with advice. A method can also carry only the two settings, with no questions: the form then has no triage and a project starts without a track. A proposal is a draft, submitted, accepted, declined or withdrawn; with direct intake a submitted proposal is accepted at once.

With validated intake a writer or admin validates a submitted proposal: accepting creates the project (the proposer becomes the project lead), declining needs a reason. A writer cannot accept their own proposal, and accepting something other than the triage result needs a reason. A declined proposal can be resubmitted as a new one.

The proposer may edit a draft or a submitted proposal. A submitted proposal stays submitted, its triage result is computed again, and the card shows "Edited after submission" with the date (`edited_at`). A stop result still needs a justification. The proposer may delete a draft, a submitted or a withdrawn proposal with `DELETE /api/funnel/proposals/{id}`; an accepted or declined one stays as the record. The writer-only "Add a project" dialog starts a project without a proposal, whatever the intake mode.

When no method is published there is nothing to propose in or start. The propose page, the "Add a project" dialog and the dialog that converts an initiative then say "No process is published yet" and, for an administrator, link "Open the Process page". They show no form, because a form would have nowhere to send its answers. Publish a method first.

### Decision sessions

A decision session is a meeting of one team on a date. The team's members (and admins) add the submissions to be decided, keep notes and close the session when it is over. The decisions themselves are still recorded per submission, so a closed session changes nothing about them.

## Help and the process overview

Project leads get help in three places, all with built-in diagrams:

- **How the process works** (`/projects/method`) is drawn from the published version of a method: the journey, each phase with its steps and checkpoints, who decides, and how a project can end. It opens with the method's overview text (`meta.overview`).
- **Help on the project page.** Phases, steps, checkpoints, self-assessments, authorities, paths and tracks can carry markdown help (`help`), shown in "About this step", "How this checkpoint works" and similar disclosures. Method authors write it in the editor under "Help for project leads", and can add a built-in figure. "Note for editors" fields (`editor_note`) are for the people who maintain the method and never appear on project pages. Help is part of the method: a change is published as a new, compatible version.
- **The help panel.** Each Projects screen has its own short help page, with reference pages on checkpoints, roles and the vocabulary. Administrators can override any bundled help page under Manage → Help pages and reset it to the default.

## Strategic priorities, expected decisions, overview, similar items and pairing

- **Strategic priorities.** Administrators keep a list of priorities under Manage → Strategic priorities (`/api/funnel/strategic-priorities`). A project editor links a priority to a project with a short line on the contribution (at most 500 characters). Priorities are archived, not deleted, once projects use them. The project list filters on a priority (`priority`, or `none`), shows the names as a column and exports them as "Strategic priorities". Linking and unlinking write a project event.
- **Expected date of the next decision.** A project can carry `next_decision_date`, set through `PATCH /api/funnel/projects/{identifier}`. The list can sort on it and exports it as "Next decision expected". A date in the past on an active or planned project is flagged overdue. The date is cleared when the project moves to another phase, stops or completes.
- **Portfolio overview.** `GET /api/funnel/overview?method=<key>` feeds the Overview view of the Projects page (`?view=overview`). It shows totals, per phase the active and on hold projects with the median days and the longest waiting project, how many projects moved on or stopped in each phase, projects per division and per strategic priority, and the upcoming decisions. Archived projects are left out. Every chart has a text alternative.
- **Similar items.** `GET /api/funnel/similar` returns up to five projects and submitted proposals that look like a title and summary being typed. The propose page and the "Add a project" dialog show them under "This looks similar to" after a short pause. Stopped and completed projects are included, archived ones are not. It never blocks submitting.
- **Adding the second stream.** `POST /api/funnel/projects/{identifier}/pair` creates a second project on another track of the same method, copying summary, division and business owner and linking the two with a `paired` relation. It is refused when the method has no other track or the project already has a pair. Paired projects are shown next to each other in a decision session.

## Methods and versions

Each method has versions with one of three statuses:

| Status    | Meaning                                                     |
| --------- | ----------------------------------------------------------- |
| Draft     | Editable. Never used by projects                            |
| Published | Immutable. Projects can be created on it                    |
| Retired   | Kept for the projects pinned to it. Accepts no new projects |

A project is pinned to the method version it started on. When a new version is published, Nodus compares it with the version before it (the rules are in [`method-format.md`](method-format.md#compatible-and-breaking-changes)):

- **Compatible changes** upgrade the running projects automatically. For example, adding a step, a question or an outcome, or changing a label, a wait period or the authorities of a checkpoint.
- **Breaking changes** ask for a strategy, with a preview of the affected projects: publish for new projects only (running projects stay on their version), or migrate them with a mapping for the phases, tracks and paths that no longer exist. Removing or re-keying a phase, removing a checkpoint, or changing a checkpoint's rule or an outcome's effect are breaking.
- **Open submissions** finish on the version they started on. A project with an open or draft submission does not move until it closes, and then moves on its own. Stopped and completed projects never move, and past decisions are never changed.

For example, rewording a question, adding a step, or adding a new last phase is compatible: projects move to the new version when it is published. Removing the phase "Exploration", inserting a phase before it, or changing a checkpoint's rule from `authority_decides` to `objection_window` is breaking: the publish dialog shows the affected projects and asks for a strategy. The full list is in [`method-format.md`](method-format.md#compatible-and-breaking-changes).

Migrating is done from the publish dialog, or later on the Process page, for all projects or for one project.

Several published methods can run side by side. Publishing is refused while the draft has validation errors. A team authority that is bound to no team (or to a team without members) only produces a warning, and until a team is bound only an administrator can decide for that authority.

## Importing and exporting a method

A method travels as one JSON file that holds the definition and nothing else: no projects, people or decisions. Validation is strict and every import lands as a draft. It never overwrites a published version.

- **Process page.** An administrator imports and exports in the browser, with a preview and a list of problems before anything is saved. The same page opens the editor for a draft: an outline editor and a visual canvas of the flow, with a check of the draft as it changes, and the publish dialog with its migration preview.
- **CLI.** From `src/backend`: `uv run python -m app.cli method validate <file>`, `method import <file> [--publish]`, `method export <key> [--version N] [--out <file>]` and `method list`. Validate exits with code 1 when the file has errors.
- **Script.** For loading a method onto a running deployment: `scripts/import-method.py --url <base-url> --file <method.json> [--publish]`. The script reads an administrator API key from the environment variable `NODUS_API_KEY`, and `--publish` publishes in the same call.

The bundled example is installed and published once, on a fresh setup or after a restore of a backup from before Projects. Once any method exists or has existed it is never installed again, so an administrator's changes are never overwritten and a deleted method does not come back. The setting `methods.bundled_seeded` records that this has happened.

## Archiving and deleting a method

An administrator archives or deletes a method on the Process page, or with `POST /api/methods/{key}/archive`, `POST /api/methods/{key}/restore` and `DELETE /api/methods/{key}`.

- **Archive** closes a method for new work. It no longer appears where a project or proposal picks a method, and its draft cannot be saved, imported over or published. Projects already on it keep running and can still be decided. An open proposal for an archived method cannot be accepted into it. Restore undoes all of this.
- **Delete** removes the method with all its versions and team bindings, and frees its key. It is refused with a 409 while any project (stopped, completed and archived ones included) or any proposal refers to the method. A project needs its method version to explain its own history, so a method in use can only be archived.

`GET /api/methods` leaves archived methods out; an administrator gets them with `?include_archived=true`.

An organisation should keep its own method file outside this repository, under its own version control, and load it with the script. The editor can also export an edited method back to that file. The file format is described in [`method-format.md`](method-format.md).

## The project page

The current phase is one ordered path: the steps in method order, each checkpoint right after its `position.after_step`, and `phase_end` checkpoints last. The open item shows its fields and documents, earlier ones shrink to a line, and later ones are greyed out as a hint, not a lock. Fields save when the person leaves them.

A step with bound fields or deliverables is done when all of them are filled. A step with neither is done only when ticked. A stored manual choice wins in both directions: "mark done anyway" on an incomplete step, and reopening a complete one. The server computes the state in one place, so the page, the next-step card and the submit summary agree.

Readiness of a checkpoint is the share of its `form` items that are present. It names what is missing and links to it, and it never blocks a submission; the missing items show again at the top of the decision form. Fields and documents "expected from this phase on" produce a warning before the decision that moves the phase.

A checkpoint decision has its own page at `/projects/{identifier}/decide/{checkpoint_key}`, linked from the next-step card, My work and the e-mail text. A decider records the decision there. Someone else sees who it waits for and can record on their behalf where permissions allow, with "Recorded on behalf of" prefilled. A checkpoint with `required: false` is one muted line.

Roles in the process show the RACI letter of the current phase, also when nobody holds the role, and who fills the role on the project's track (`filled_by`). Editors add a person with "+ Assign" and swap one with "Replace", which calls `PUT /api/funnel/projects/{identifier}/roles/{assignment_id}`. The swap is one transaction: the business owner header and the decider of an open submission follow it. Several people can hold a role, so removing stays.

## Teams and authorities

A **team** is a named set of Nodus users, managed by an administrator on the Teams page under Access. A team has a stable key that survives renaming. A user can be in several teams.

A method names its authorities by key and never contains user or team names, so it stays portable. When a method is published, an administrator binds each authority key to one or more teams. An authority can instead be a project role, such as the business owner, who is a person named on the project.

### The business owner

The business owner is one thing with two faces: the field on the project header and the project role with the business-owner key. Changing either changes the other, in both directions, so there is one answer to who decides for a checkpoint that the business owner decides.

The project page says whether the business owner can decide. Someone with a linked, active Nodus account can record the decision. Someone without one cannot, and the page says that a writer or admin records it on their behalf. A checkpoint that an authority decides must be submitted for decision first, by an editor of the project. Until then only an admin can record on it, and the page tells a role holder that it must be submitted first and tells an editor who will decide after submitting.

The same people decide or review for an authority, with the exclusion described under Permissions. When nobody is eligible, an administrator decides and the record shows an override.

## Permissions

The four roles are unchanged. Project lead and editor apply to one project only, whatever the person's role. "Projects viewer" means an internal account whose role holds `funnel_view`; administrators always count. The table follows the routers in `app/routers/funnel*.py`, `methods.py` and `teams.py`.

| Action                                                                                                             | Reader     | Writer                             | Admin          | Project lead | Editor | Team member                     |
| ------------------------------------------------------------------------------------------------------------------ | ---------- | ---------------------------------- | -------------- | ------------ | ------ | ------------------------------- |
| See projects, methods and teams                                                                                    | Yes        | Yes                                | Yes            | Yes          | Yes    | Yes                             |
| Propose or start a project (readers only when the method's `who_may_start` is `reader`; writers and admins always) | Per method | Yes                                | Yes            | n/a          | n/a    | n/a                             |
| Edit, withdraw, resubmit or delete one's own proposal                                                              | Yes        | Yes                                | Yes            | n/a          | n/a    | n/a                             |
| Validate a proposal (accept or decline)                                                                            | No         | Yes                                | Yes            | n/a          | n/a    | No                              |
| Add a project without a proposal, convert an initiative                                                            | No         | Yes                                | Yes            | n/a          | n/a    | n/a                             |
| Edit a project, link technologies, nominate a technology, link an initiative                                       | No         | No                                 | Yes            | Yes          | Yes    | No                              |
| Hold, resume, stop, advance a phase without a checkpoint, submit or withdraw a submission                          | No         | No                                 | Yes            | Yes          | Yes    | No                              |
| Fill in and submit a self-assessment                                                                               | No         | No                                 | Yes            | Yes          | Yes    | No                              |
| Record a checkpoint the team records itself                                                                        | No         | No                                 | Yes            | Yes          | Yes    | No                              |
| Decide a checkpoint or review a self-assessment for an authority                                                   | No         | No                                 | Yes (override) | No           | No     | Yes, for the team it belongs to |
| Record a decision on behalf of a role holder without an account, once the checkpoint is submitted                  | No         | Yes                                | Yes            | No           | No     | No                              |
| Create or change a decision session                                                                                | No         | No                                 | Yes            | No           | No     | Yes, for its own team           |
| Add editors, remove editors                                                                                        | No         | No                                 | Yes            | Yes          | No     | No                              |
| Assign, replace or remove a person in a role of the process                                                        | No         | No                                 | Yes            | Yes          | Yes    | No                              |
| Mark a step done anyway or reopen it, fill fields and documents                                                    | No         | No                                 | Yes            | Yes          | Yes    | No                              |
| Hand the project over                                                                                              | No         | Only when there is no project lead | Yes            | Yes          | No     | No                              |
| Reopen a stopped or completed project                                                                              | No         | Yes                                | Yes            | No           | No     | No                              |
| Correct a phase, unarchive a project                                                                               | No         | No                                 | Yes            | No           | No     | No                              |
| Archive a project                                                                                                  | No         | No                                 | Yes            | Yes          | No     | No                              |
| Delete a project for good                                                                                          | No         | No                                 | Yes            | No           | No     | No                              |
| See the Radar check                                                                                                | No         | Yes                                | Yes            | n/a          | n/a    | n/a                             |
| Create, edit, delete a draft, import, publish, migrate a method, bind authorities                                  | No         | No                                 | Yes            | n/a          | n/a    | n/a                             |
| Export a method, read its versions                                                                                 | Yes        | Yes                                | Yes            | n/a          | n/a    | n/a                             |
| Create, change, delete teams and set their members                                                                 | No         | No                                 | Yes            | n/a          | n/a    | n/a                             |

A team member who is also an editor of the project may not decide on it, unless the method allows it; the exclusion does not apply to role authorities. A reader who is made an editor gains edit rights on that project and nothing else. Public readers hold no access to Projects. See [`auth.md`](auth.md) for the roles and the per-record grant mechanism.

## What is recorded

Projects are archived, not deleted, in daily use.

An administrator can remove a project for good with `DELETE /api/funnel/projects/{identifier}`. It is meant for clearing test data before going live and has no button in the interface. The project goes with its checkpoint attempts and reviews, actions, events, role assignments, edit rights and links, and the proposal that led to it goes too (a proposal that led to two paired projects stays until both are deleted). The identifier counter is set back to one past the highest number still in use, so deleting every project of a process makes the next one start at 0001 again. This cannot be undone other than by restoring a backup.

- **Decisions are append-only.** A decision is never edited or deleted through the API. A correction is a new decision that supersedes the latest one, and both stay visible. Its effect applies from where the project is now, and nothing is replayed.
- **Attempts.** One open attempt per checkpoint and project. Evidence is frozen on submission, and the first recorded decision wins.
- **Checkpoint order.** A phase-end checkpoint goes on only after the required checkpoints before it have passed (see [Checkpoint order](#checkpoint-order)). When a project leaves its phase or ends, open submissions at its other checkpoints are voided with the reason on record.
- **Activity log.** Changes to projects, links, roles and statuses are written to a log with the actor and time.
- **Snapshots.** Names are stored as snapshots, so history survives a removed account. Project payloads contain no e-mail addresses.

"Append-only" means that no endpoint edits history. A restore from backup overwrites rows, as it does for all data.

## Backup and restore

Everything Projects stores is in the Nodus backup: methods and all their versions, teams, projects, grants, links, attempts, reviews, decision sessions, proposals, actions and the activity log. Backups are written as format version 2 and Nodus restores versions 1 and 2. A version 1 backup (from before Projects) restores without project data, and the bundled method is installed again afterwards when no method exists, so Projects remains usable. An older Nodus accepts only version 1 and refuses a version 2 backup rather than dropping the data. Project identifiers come from a counter that is reconciled after a restore.

## Projects and the radar

Projects informs the radar and never changes it.

- **Evidence.** The ring dialog of a curator shows the projects linked to the technology as a read-only line, with their phase, status and latest decision.
- **Filter.** The radar sidebar has a "has active projects" filter (`has_active_projects=1` in the address). It appears only for people who can see Projects.
- **Cycle activity.** The cycle delta lists the project activity in the cycle's period, and a closed cycle's snapshot keeps the linked projects of each entry. Public callers receive neither.
- **Technology card.** Projects and initiatives share one list, "Projects and initiatives". Projects come first, with identifier, phase and status. An initiative that has a project is shown only as that project, and standalone initiatives follow with "Convert to project" for writers. The project page lists its linked initiatives under "Linked initiatives", which readers see only when there are some.
- **Initiatives.** An editor links an existing initiative to a project. A writer converts an initiative into a project; the initiative stays as it is and cannot be converted twice.
- **Nominating a technology.** An editor can nominate a technology that the radar does not have yet. It is created in the Backlog with the project's identifier on its first event, and the project is linked to it.
- **Radar check.** Writers and admins have a "Radar check" view that lists mismatches for review: an Invest ring without an active project, a Monitor ring with a project in a late phase, a technology off the radar with active projects, or a technology whose projects are all stopped. Nothing is changed automatically.

## What Projects does not do

- It sends no e-mail or other notifications. People find their work in a personal "My work" view and the count on the tab, and can copy a request as e-mail text.
- It handles no finance or procurement.
- It is not a task manager. It records conditions and follow-up actions with an owner and a date, and nothing more.
- It never changes a ring, and it does not copy a project's phase onto a technology.
