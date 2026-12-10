# Method file format

A method describes how projects move through the funnel: its phases, steps, checkpoints, roles, fields, self-assessments and end states. One method version is one JSON document. The same document is stored in the database, exported, imported and shipped as the bundled method (`src/backend/app/seed/methods/five-phase-funnel.nodus-method.json`).

The schema lives in `app/schemas/method.py` (`MethodDefinition`), the checks in `app/services/method_validation.py`, and the functions the engine uses in `app/services/method_logic.py`.

## Keys and labels

Every element has a `key` and a `label`. Projects store keys, so a key never changes once a method is published; a label can change at any time.

- A key is lowercase letters, digits, `-` and `_`, starts with a letter, and is at most 64 characters (`ideation`, `poc-self-check`).
- Phase, step, checkpoint, deliverable and path keys are unique across the whole method. Option, question, section, criterion and outcome keys are unique within their parent. Every other collection has unique keys.

## Limits

A method file is input from outside and is treated that way.

- Unknown properties are refused everywhere.
- Labels are at most 200 characters, descriptions, plain help texts (`fields[].help`, `intake.questions[].help`) and notes for editors 4,000.
- Markdown help (`help` on phases, steps, checkpoints, self-assessments, authorities, tracks and paths) is at most 8,000 characters, `meta.overview` at most 40,000. See [Help, overview and notes for editors](#help-overview-and-notes-for-editors).
- Lists have count limits (for example 30 phases, 30 steps per phase, 20 checkpoints per phase, 100 questions per self-assessment, 10 path groups, 12 paths per group).
- The serialised document is at most 512 KB. This cap, not the per-text caps, is the real limit for a large method full of help; it was kept at 512 KB because the import screen refuses larger files.
- URLs (`meta.url`, `guidance_url`) must be absolute `http` or `https` URLs.

## Structure

| Property | Content |
| --- | --- |
| `format` | Always `"nodus.method"` (optional) |
| `schema_version` | `1` (required) |
| `exported_at`, `nodus_version` | Written on export, ignored on import |
| `meta` | `key` (the method's slug), `name`, `description`, `version_label`, `authors`, `notes`, `url`, `overview`, `editor_note` |
| `settings` | `item_word` (default `"project"`), `identifier_prefix` (default `"INN"`, capitals and digits), `review_period_days` (default 90), `allow_editor_approval` (default `false`) |
| `tracks` | `key`, `label`, `description`, `help`. A track is a variant with the same phases; leave empty for a single flow |
| `path_groups` | Decisions along the way that put a project on a path; see below. Leave empty when there are none |
| `roles` | `key`, `label`, `description`, `filled_by` (track key to a short label saying who fills the role on that track) |
| `authorities` | `key`, `label`, `description`, `help`, `kind` (`team` or `role`), `role_key` when the kind is `role`. Team authorities are bound to Nodus teams per deployment |
| `fields` | `key`, `label`, `type` (`text`, `long_text`, `number`, `date`, `select`, `multi_select`, `url`, `boolean`), `options` (for the select types), `required_from_phase`, `help`, `example` (placeholder text, at most 200 characters) |
| `questionnaires` | Self-assessments; see below |
| `phases` | In funnel order; see below |
| `end_states` | `key`, `label`, `description`, `kind` (`stopped` or `completed`) |
| `intake` | Optional triage; see below |

### Phases, steps and checkpoints

The first phase is where projects start; the order of the list is the order of the funnel. A phase has `key`, `label`, `description`, `help`, `editor_note`, `group` (a label shown over consecutive phases), `raci` (role key to `R`, `A`, `C` or `I`), `steps` and `checkpoints`.

A step has `key`, `label`, `description`, `help`, `editor_note`, `deliverables` (`key`, `label`, `kind` `link` or `text`, `description`, `template_url`), `fields` (field keys asked in this step), `tracks` (omit for all tracks) and `paths` (omit for all paths; see [Decision paths](#decision-paths)).

A checkpoint has `key`, `label`, `description`, `help`, `editor_note` and:

| Property | Meaning |
| --- | --- |
| `position` | `"phase_end"` or `{"after_step": "<step key>"}`. Only a phase-end checkpoint moves the project to another phase |
| `form` | `questionnaires`, `fields` and `deliverables` (keys) and `criteria` (`key`, `label`) the team completes when it submits |
| `rule` | `auto_if_safe` (passes when every self-assessment answer is safe), `team_records`, `authority_decides`, `objection_window` (passes unless an authority objects within `wait_days` working days) |
| `authorities` | Authority keys; when several review, all must pass |
| `wait_days` | Working days for an objection window |
| `outcomes` | `key`, `label`, `effect`, `target_phase`, `end_state`, `requires_rationale`, `allows_conditions`, `sets_path` |
| `tracks` | Omit for all tracks |
| `paths` | Omit for all paths |
| `required` | `false` for a checkpoint a project may skip |

Outcome effects: `advance` (to the next phase at a phase end; on to the next step after a step), `hold` (project on hold), `return` (to the earlier phase in `target_phase`), `stop` and `complete` (into the `end_state`, of kind `stopped` or `completed`), `stay` (no change, for example "revise and resubmit"). A checkpoint that passes by itself applies its first `advance` or `complete` outcome.

A phase without a phase-end checkpoint is advanced by its editors.

### Decision paths

A track is chosen when a project starts. A path is chosen by a decision along the way: a checkpoint outcome puts the project on a path, and later steps and checkpoints can be limited to certain paths. A project is always in exactly one phase and follows at most one path per path group.

`path_groups` lists the decisions. A group has `key`, `label`, `description` and `paths`; a path has `key`, `label`, `description` and `help`. A group is one decision with several directions, for example `way_forward` with the paths `build`, `buy` and `partner`. Path keys are unique across the whole method.

- An outcome with `sets_path: "<path key>"` puts the project on that path when it is recorded. It replaces an earlier choice in the same group and leaves other groups alone. A path stays chosen until another outcome changes it, also when the project returns to an earlier phase. `sets_path` works with every effect except `stop` and `complete`, where it is ignored.
- A step or checkpoint with `paths: ["<path key>", ...]` applies when, for every group the list mentions, the project's current path in that group is one of the listed paths of that group. If the project has no path yet in a mentioned group, the element does not apply. An element without `paths` always applies; an empty list, or one without any existing path, never applies. Track and path filters combine: both must match.

```json
"path_groups": [
  {
    "key": "way_forward",
    "label": "Way forward",
    "paths": [
      { "key": "build", "label": "Build" },
      { "key": "buy", "label": "Buy" }
    ]
  }
],
...
"outcomes": [
  { "key": "go-buy", "label": "Go: buy", "effect": "advance", "sets_path": "buy" }
],
...
"steps": [
  { "key": "select-supplier", "label": "Select a supplier", "paths": ["buy"] }
]
```

With `paths: ["build", "narrow"]`, where `narrow` belongs to another group `scope`, the element applies only to projects on `build` and on `narrow`.

Two phase-end checkpoints may share a phase when their path filters exclude each other within one group (for example `["build"]` and `["buy", "partner"]`). For every path choice that can occur, a phase still needs a way out: the phase-end checkpoint that applies, or, when none applies, editors advance the phase (with a `phase_without_checkpoint` warning).

### Self-assessments

A questionnaire has `key`, `label`, `intro`, `help`, `editor_note`, `sections`, `questions`, a default reviewing `authority`, `on_safe` (`pass` or `notify_wait`), `on_flagged` (`decide` or `objection_window`), `wait_days` and `always_review` (authorities that review every attempt).

A question has `key`, `text`, `type` (`yes_no`, `choice`, `number`, `text`), `options` (for `choice`), `safe`, `required`, `section`, `guidance`, `guidance_url` and `authority` (overrides the default). `safe` is `true` or `false` for `yes_no`, a list of option keys for `choice`, and `{"min": .., "max": ..}` (inclusive, either bound optional) for `number`. A question without `safe` and every `text` question is never flagged.

Evaluation: an answer outside `safe` flags its question, and the authority of each flagged question reviews, plus `always_review`. When nothing is flagged and nothing required is missing, the attempt is safe: with `pass` it passes at once, with `notify_wait` every authority the questionnaire names is notified and it passes after `wait_days` working days without objection. A missing required answer is not safe but flags nothing.

### Intake

`intake` holds two settings and the optional triage.

| Field | Values | Default | Meaning |
| --- | --- | --- | --- |
| `mode` | `validated`, `direct` | `validated` | `validated`: a proposal waits until a writer or admin accepts or declines it. `direct`: submitting the intake starts the project (or both projects of a paired result) in the first phase, with the submitter as project lead |
| `who_may_start` | `reader`, `writer` | `reader` | `reader`: any signed-in reader may propose or start. `writer`: only writers and admins |

Both fields are optional and additive, so `schema_version` stays 1. A method without `intake`, or with an `intake` that leaves them out, behaves as `validated` and `reader`. An older Nodus that does not know the fields refuses a file that uses them, as with the help fields below.

An `intake` may hold only these settings, with no questions, rules or results. Triage is then skipped: a proposal or start carries no triage result, and nothing needs a default rule. As soon as an intake has questions, rules or results, the checks below apply, including the default rule at the end. In `direct` mode a result of kind `stop` cannot start a project; the person sees the result's `advice` instead.

`intake.questions` are yes/no questions (`key`, `text`, `help`). `intake.rules` are tried in order and the first match wins: a rule holds when all its `conditions` (`{"question": key, "answer": true|false}`) hold and, if set, `min_yes` (`{"count": n, "questions": [...]}`, all questions when omitted) counts at least `n` yes answers. The last rule must have neither, so it always matches. Each rule names a `result`:

| `kind` | Effect |
| --- | --- |
| `proceed` | Enter this method; for a method without tracks |
| `track` | Enter this method on `track` |
| `paired` | Two related projects, on the two `tracks` |
| `method` | Hand over to the method with key `method` |
| `stop` | Decline, with `advice` |

## Help, overview and notes for editors

These fields are optional. Leave them out when they are empty: an empty or blank value is stored as absent, so a method without help exports exactly as before and still imports into a Nodus that does not know the fields. A file that uses them is refused by such an older Nodus.

| Field | Where | Content | Cap |
| --- | --- | --- | --- |
| `overview` | `meta` | Markdown: how the method works, for newcomers | 40,000 characters |
| `help` | phases, steps, checkpoints, `questionnaires`, `authorities`, `tracks`, `path_groups[].paths` | Markdown: what the element is for, what done looks like, who to ask | 8,000 characters |
| `editor_note` | `meta`, phases, steps, checkpoints, `questionnaires` | Plain text for the people who maintain the method | 4,000 characters |

`fields[].help` and `intake.questions[].help` stay short plain-text hints shown under an input; they are not markdown.

Markdown is stored as text and rendered without raw HTML. Supported: paragraphs, headings, emphasis, lists, tables, block quotes, code, links (`http`, `https` and `mailto`; other schemes are dropped) and links to help pages (`[text](help:slug)`). Images are limited to the built-in figures, written `![Caption](figure:name)` or `![Caption](figure:name?param=value)`; any other image and any raw HTML is not shown, and validation warns about it (`help_unsupported_content`).

Notes for editors are for admins only. The methods API leaves `editor_note` out of every definition it returns to a caller who is not an admin (`GET /api/methods/{key}/published`, `GET /api/methods/{key}/versions/{n}` and its `/export`), and project screens never show them. Admins, and the import, export and backup of an admin, keep them. Draft versions are for admins only as well: other readers get 404 for a draft version and its export; published and retired versions stay readable.

Help belongs to its version. Changing it means saving a draft and publishing it; a change limited to help, the overview or notes for editors is compatible, so running projects are upgraded automatically.

## Per-track roles, examples and templates

Three more fields are optional and additive, so `schema_version` stays 1. Leave them out when empty: an empty value is stored as absent, and a method that does not use them exports exactly as before.

| Field | Where | Content |
| --- | --- | --- |
| `filled_by` | `roles[]` | Map of track key to a short label, for example `{"fast": "Team lead"}`. Every key must be a track of the method; an unknown key is an `unknown_reference` error. A method without tracks shows the role as it is |
| `example` | `fields[]` | Plain text of at most 200 characters, shown as the placeholder of the input |
| `template_url` | `steps[].deliverables[]` | Absolute `http` or `https` link to a template for the deliverable |

An older Nodus that does not know these fields refuses a file that uses them, as with `intake.mode` and the help fields above. Changing them is a compatible change: running projects are upgraded automatically.

## Short texts

The texts that are always visible on a project page should stay short, with the detail in `help`, which is shown on demand. Validation gives the warning `text_long` (never an error, never blocking publishing) when a text is over its soft target.

| Text | Target |
| --- | --- |
| `description` of a step, a checkpoint or a role | 140 characters |
| `description` of a phase | 240 characters |
| `help` of a field | 90 characters |

The warning points at the text that is too long. The process editor shows a live counter against the target and a "Move to explanation" button that keeps the first sentence in the short line and appends the rest to `help`.

## Example

```json
{
  "format": "nodus.method",
  "schema_version": 1,
  "meta": { "key": "idea-check", "name": "Idea check" },
  "roles": [{ "key": "owner", "label": "Owner" }],
  "authorities": [{ "key": "owner", "label": "Owner", "kind": "role", "role_key": "owner" }],
  "phases": [
    {
      "key": "idea",
      "label": "Idea",
      "raci": { "owner": "A" },
      "steps": [{ "key": "describe", "label": "Describe the idea" }],
      "checkpoints": [
        {
          "key": "idea-decision",
          "label": "Idea decision",
          "position": "phase_end",
          "rule": "authority_decides",
          "authorities": ["owner"],
          "outcomes": [
            { "key": "done", "label": "Adopt", "effect": "complete", "end_state": "adopted" },
            { "key": "stop", "label": "Drop", "effect": "stop", "end_state": "dropped" }
          ]
        }
      ]
    }
  ],
  "end_states": [
    { "key": "adopted", "label": "Adopted", "kind": "completed" },
    { "key": "dropped", "label": "Dropped", "kind": "stopped" }
  ]
}
```

## Validation

`validate_definition` returns issues with a `severity`, a `code`, a `message` and a dotted `path` (numeric segments are list indexes, for example `phases.1.checkpoints.2.outcomes.0`). Errors block publishing; a draft with errors can still be saved.

Errors:

| Code | When |
| --- | --- |
| `duplicate_key` | A key is used twice where it must be unique |
| `unknown_reference` | A role, authority, field, questionnaire, track, path, phase, end state, step, deliverable, option, section, intake question or result, or (when known) method key does not exist |
| `no_phases`, `no_end_states` | The method has no phase or no end state |
| `phase_unreachable` | A phase cannot be reached from the first phase (checked per track and path choice) |
| `no_path_to_end` | From a reachable phase, with a path choice that can occur there, no way leads to an end state or the final phase |
| `outcome_target_missing` | A `return` without `target_phase`, or a `stop`/`complete` without `end_state` |
| `return_not_earlier` | A `return` targets the same or a later phase |
| `advance_without_next_phase` | A phase-end `advance` in the final phase |
| `end_state_kind_mismatch` | `stop` into a completed end state, or `complete` into a stopped one |
| `multiple_phase_end_checkpoints` | More than one phase-end checkpoint can apply to a phase at the same time for one track: their path filters do not exclude each other within a group |
| `checkpoint_no_outcomes` | A checkpoint without outcomes |
| `checkpoint_no_authority` | `authority_decides` or `objection_window` without an authority |
| `checkpoint_no_questionnaire` | `auto_if_safe` without a self-assessment |
| `checkpoint_no_pass_outcome` | `auto_if_safe` or `objection_window` without an `advance` or `complete` outcome |
| `wait_days_missing` | `objection_window` or `notify_wait` without days above zero |
| `questionnaire_empty` | A self-assessment without questions |
| `questionnaire_no_reviewer` | A question that can be flagged has no reviewing authority, or `notify_wait` has nobody to notify |
| `options_missing` | A select field or choice question without options |
| `safe_type_mismatch` | `safe` does not fit the question type, or is set on a text question |
| `invalid_range` | A safe range with `min` above `max` |
| `authority_role_mismatch` | A role authority without `role_key`, or a team authority with one |
| `excludes_all_tracks` | An empty `tracks` list on a step or checkpoint |
| `excludes_all_paths` | An empty `paths` list on a step or checkpoint |
| `path_never_set` | A filter names a path that no outcome sets (outcomes that `stop` or `complete` do not count) |
| `intake_no_default` | The last intake rule has conditions |
| `intake_invalid_rule` | `min_yes.count` is above the number of questions it counts |
| `intake_result_mismatch` | A result misses what its kind needs, or `proceed` in a method with tracks |

Warnings: `phase_without_steps`, `phase_without_checkpoint` (also when only some path choices reach the phase without a phase-end checkpoint), `role_without_raci`, `unused_field`, `unused_questionnaire`, `unused_authority`, `single_outcome`, `options_ignored`, `outcome_target_ignored`, `intake_rule_unreachable`, `help_unsupported_content` (markdown help with raw HTML or an image that is not a built-in figure), `text_long` (an always-visible text over its soft target; see [Short texts](#short-texts)), and for paths:

| Code | When |
| --- | --- |
| `unused_path` | A declared path that no outcome sets and no filter names |
| `path_set_ignored` | `sets_path` on a `stop` or `complete` outcome |
| `path_filter_before_choice` | A step or checkpoint filtered on a group comes, in method order, before every checkpoint that can set a path of that group (an earlier phase, or earlier in the same phase), so it only applies after a return |
| `path_group_single` | A path group with fewer than two paths |

The flow checks follow every combination of path choices that checkpoint filters depend on. When phases times combinations exceeds 5,000, each such group is checked on its own, with filters on other groups counted as met: a dead end that needs choices in two groups at once may then be missed.

A team authority that is not yet bound to a team gives a warning when the version is shown, not an error: the version can be published, and until a team is bound only an administrator can decide for that authority.

## Compatible and breaking changes

`compare_definitions(old, new)` lists every change with a `kind`, a key-based `path` (for example `phases.exploration.checkpoints.exploration-decision.rule`) and whether it is breaking. Compatible changes upgrade running projects automatically when the new version is published; breaking changes need a previewed migration.

| Compatible | Breaking |
| --- | --- |
| Labels, descriptions, help, the overview, notes for editors and question texts; `example`, `filled_by` and `template_url` | A phase removed or re-keyed |
| Steps, deliverables and fields added or removed | A phase inserted before an existing phase, or phases reordered |
| A phase added after the last existing phase | A checkpoint removed |
| A checkpoint, outcome, question, role, authority, track, path group, path or end state added | A checkpoint's rule, position (including its phase) or `paths` filter added, changed or removed |
| Questions removed; safe answers, waiting days, criteria, authorities and RACI changed | An outcome removed, or its effect, target phase, end state or `sets_path` changed or removed |
| Settings and intake changed | A track, path group, path or end state removed, or an end state's kind changed |
| `sets_path` added to an outcome that had none; a step's `paths` filter added or changed | |
| | A field's type changed |
