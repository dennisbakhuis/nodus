# Method file format

A method describes how projects move through the funnel: its phases, steps, checkpoints, roles, fields, self-assessments and end states. One method version is one JSON document. The same document is stored in the database, exported, imported and shipped as the bundled method (`src/backend/app/seed/methods/five-phase-funnel.nodus-method.json`).

The schema lives in `app/schemas/method.py` (`MethodDefinition`), the checks in `app/services/method_validation.py`, and the functions the engine uses in `app/services/method_logic.py`.

## Keys and labels

Every element has a `key` and a `label`. Projects store keys, so a key never changes once a method is published; a label can change at any time.

- A key is lowercase letters, digits, `-` and `_`, starts with a letter, and is at most 64 characters (`ideation`, `poc-self-check`).
- Phase, step, checkpoint and deliverable keys are unique across the whole method. Option, question, section, criterion and outcome keys are unique within their parent. Every other collection has unique keys.

## Limits

A method file is input from outside and is treated that way.

- Unknown properties are refused everywhere.
- Labels are at most 200 characters, descriptions and help texts 4,000.
- Lists have count limits (for example 30 phases, 30 steps per phase, 20 checkpoints per phase, 100 questions per self-assessment).
- The serialised document is at most 512 KB.
- URLs (`meta.url`, `guidance_url`) must be absolute `http` or `https` URLs.

## Structure

| Property | Content |
| --- | --- |
| `format` | Always `"nodus.method"` (optional) |
| `schema_version` | `1` (required) |
| `exported_at`, `nodus_version` | Written on export, ignored on import |
| `meta` | `key` (the method's slug), `name`, `description`, `version_label`, `authors`, `notes`, `url` |
| `settings` | `item_word` (default `"project"`), `identifier_prefix` (default `"INN"`, capitals and digits), `review_period_days` (default 90), `allow_editor_approval` (default `false`) |
| `tracks` | `key`, `label`, `description`. A track is a variant with the same phases; leave empty for a single flow |
| `roles` | `key`, `label`, `description` |
| `authorities` | `key`, `label`, `description`, `kind` (`team` or `role`), `role_key` when the kind is `role`. Team authorities are bound to Nodus teams per deployment |
| `fields` | `key`, `label`, `type` (`text`, `long_text`, `number`, `date`, `select`, `multi_select`, `url`, `boolean`), `options` (for the select types), `required_from_phase`, `help` |
| `questionnaires` | Self-assessments; see below |
| `phases` | In funnel order; see below |
| `end_states` | `key`, `label`, `description`, `kind` (`stopped` or `completed`) |
| `intake` | Optional triage; see below |

### Phases, steps and checkpoints

The first phase is where projects start; the order of the list is the order of the funnel. A phase has `key`, `label`, `description`, `group` (a label shown over consecutive phases), `raci` (role key to `R`, `A`, `C` or `I`), `steps` and `checkpoints`.

A step has `key`, `label`, `description`, `deliverables` (`key`, `label`, `kind` `link` or `text`), `fields` (field keys asked in this step) and `tracks` (omit for all tracks).

A checkpoint has:

| Property | Meaning |
| --- | --- |
| `position` | `"phase_end"` or `{"after_step": "<step key>"}`. Only a phase-end checkpoint moves the project to another phase |
| `form` | `questionnaires`, `fields` and `deliverables` (keys) and `criteria` (`key`, `label`) the team completes when it submits |
| `rule` | `auto_if_safe` (passes when every self-assessment answer is safe), `team_records`, `authority_decides`, `objection_window` (passes unless an authority objects within `wait_days` working days) |
| `authorities` | Authority keys; when several review, all must pass |
| `wait_days` | Working days for an objection window |
| `outcomes` | `key`, `label`, `effect`, `target_phase`, `end_state`, `requires_rationale`, `allows_conditions` |
| `tracks` | Omit for all tracks |
| `required` | `false` for a checkpoint a project may skip |

Outcome effects: `advance` (to the next phase at a phase end; on to the next step after a step), `hold` (project on hold), `return` (to the earlier phase in `target_phase`), `stop` and `complete` (into the `end_state`, of kind `stopped` or `completed`), `stay` (no change, for example "revise and resubmit"). A checkpoint that passes by itself applies its first `advance` or `complete` outcome.

A phase without a phase-end checkpoint is advanced by its editors.

### Self-assessments

A questionnaire has `key`, `label`, `intro`, `sections`, `questions`, a default reviewing `authority`, `on_safe` (`pass` or `notify_wait`), `on_flagged` (`decide` or `objection_window`), `wait_days` and `always_review` (authorities that review every attempt).

A question has `key`, `text`, `type` (`yes_no`, `choice`, `number`, `text`), `options` (for `choice`), `safe`, `required`, `section`, `guidance`, `guidance_url` and `authority` (overrides the default). `safe` is `true` or `false` for `yes_no`, a list of option keys for `choice`, and `{"min": .., "max": ..}` (inclusive, either bound optional) for `number`. A question without `safe` and every `text` question is never flagged.

Evaluation: an answer outside `safe` flags its question, and the authority of each flagged question reviews, plus `always_review`. When nothing is flagged and nothing required is missing, the attempt is safe: with `pass` it passes at once, with `notify_wait` every authority the questionnaire names is notified and it passes after `wait_days` working days without objection. A missing required answer is not safe but flags nothing.

### Intake

`intake.questions` are yes/no questions (`key`, `text`, `help`). `intake.rules` are tried in order and the first match wins: a rule holds when all its `conditions` (`{"question": key, "answer": true|false}`) hold and, if set, `min_yes` (`{"count": n, "questions": [...]}`, all questions when omitted) counts at least `n` yes answers. The last rule must have neither, so it always matches. Each rule names a `result`:

| `kind` | Effect |
| --- | --- |
| `proceed` | Enter this method; for a method without tracks |
| `track` | Enter this method on `track` |
| `paired` | Two related projects, on the two `tracks` |
| `method` | Hand over to the method with key `method` |
| `stop` | Decline, with `advice` |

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
| `unknown_reference` | A role, authority, field, questionnaire, track, phase, end state, step, deliverable, option, section, intake question or result, or (when known) method key does not exist |
| `no_phases`, `no_end_states` | The method has no phase or no end state |
| `phase_unreachable` | A phase cannot be reached from the first phase (checked per track) |
| `no_path_to_end` | From a reachable phase no path leads to an end state or the final phase |
| `outcome_target_missing` | A `return` without `target_phase`, or a `stop`/`complete` without `end_state` |
| `return_not_earlier` | A `return` targets the same or a later phase |
| `advance_without_next_phase` | A phase-end `advance` in the final phase |
| `end_state_kind_mismatch` | `stop` into a completed end state, or `complete` into a stopped one |
| `multiple_phase_end_checkpoints` | More than one phase-end checkpoint applies to a phase for one track |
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
| `intake_no_default` | The last intake rule has conditions |
| `intake_invalid_rule` | `min_yes.count` is above the number of questions it counts |
| `intake_result_mismatch` | A result misses what its kind needs, or `proceed` in a method with tracks |

Warnings: `phase_without_steps`, `phase_without_checkpoint`, `role_without_raci`, `unused_field`, `unused_questionnaire`, `unused_authority`, `single_outcome`, `options_ignored`, `outcome_target_ignored`, `intake_rule_unreachable`.

Publishing also requires every team authority to be bound to a team with members; that is checked against the database, not in the file.

## Compatible and breaking changes

`compare_definitions(old, new)` lists every change with a `kind`, a key-based `path` (for example `phases.exploration.checkpoints.exploration-decision.rule`) and whether it is breaking. Compatible changes upgrade running projects automatically when the new version is published; breaking changes need a previewed migration.

| Compatible | Breaking |
| --- | --- |
| Labels, descriptions, help and question texts | A phase removed or re-keyed |
| Steps, deliverables and fields added or removed | A phase inserted before an existing phase, or phases reordered |
| A phase added after the last existing phase | A checkpoint removed |
| A checkpoint, outcome, question, role, authority, track or end state added | A checkpoint's rule or position (including its phase) changed |
| Questions removed; safe answers, waiting days, criteria, authorities and RACI changed | An outcome removed, or its effect, target phase or end state changed |
| Settings and intake changed | A track or end state removed, or an end state's kind changed |
| | A field's type changed |
