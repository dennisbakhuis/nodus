# Decisions

A checkpoint can be decided by an authority: a team such as the decision board,
or a role such as the business owner. This page explains how to submit a
checkpoint, how it is decided, and how a decision meeting works.

## Submitting for decision

Editors of a project see **Submit for decision** at a checkpoint that an
authority decides. The dialog shows what will be frozen: the steps of the
phase, the deliverables and the fields as they stand now. Missing items show as
gentle warnings; they never stop you from submitting.

Give a **recommendation** (required), optional **evidence links** (http or https)
and an optional **target date**. After you submit, a banner at the top of the
page and in the checkpoint says who it was submitted to, when and by whom.
Later changes to the project do not alter what the deciders see.

- **Withdraw** closes the submission without a decision. Give a reason; you can
  submit again later.
- **Copy as e-mail** copies a subject and text, with the link, to the clipboard
  so you can send it yourself. Nodus does not send e-mail.

A project has one open submission per checkpoint. When a decision moves the
project to another phase or ends it, other open submissions on the project are
closed automatically.

## Who decides

Under the checkpoint, **Decided by** names the authority. For a team it lists
the team and, when expanded, its members. For a role it names the holders on the
project. When no team is bound to an authority yet, only an administrator can
decide; ask an administrator to bind a team in the process settings.

### The exclusion rule

A team member who is also an owner or editor of the project is **excluded** from
deciding it, unless the process allows editors to approve. The checkpoint then
shows the reason instead of the button, and the item still appears under
**Waiting for my decision** with an "Excluded" note so you can see why. The rule
does not apply to role authorities.

## Recording a decision

Deciders see **Record decision**. The dialog shows the frozen evidence and the
recommendation, then the outcomes, each with what it does in words. Fill in:

- the **date** and the **rationale**. A rationale is required when the outcome
  asks for it, and always when the outcome does not pass (hold, return, stop or
  stay);
- **conditions**, where the outcome allows them, and **follow-ups**. Each becomes
  an action with an owner and a due date;
- for team authorities, optionally the **votes for and against** and a **veto
  used** tick. Nodus does not count votes; these are records.

With several authorities, each records its own result once; the first recorded
wins. The attempt is decided as soon as one authority records a result that does
not pass, or when all have recorded. The worst result wins: stop, then return,
then hold, then stay, then advance or complete.

If someone decided in the meantime you see who decided and when, and the page
reloads.

### On behalf

- When a role holder has no account, a writer can record the decision **on
  behalf** of them and must say for whom.
- An administrator who is not one of the deciders can **record on behalf**. This
  is an administrative override: it needs the text for whom, is logged and is
  marked as such in the decisions.
- Without a submission, only an administrator can record an authority checkpoint
  directly, as an administrative record.

## After the decision

A banner tells the submitter the result and the way forward: passed (the project
moved on), on hold, returned ("Back in Idea; revise and submit again") or
stopped. The **Decisions** section shows the authority, who decided, on behalf
texts, votes and veto marks.

A decision is never edited. To change one, record a new decision that
**supersedes** the earlier one; the earlier record stays visible and marked as
superseded.

## Decisions view

The **Decisions** view of Projects shows:

- **Reviews waiting for me**: self-assessments that flagged answers for your
  team, ordered by due date with overdue, due-soon and paused marks. A row opens
  the review page. See the page on self-assessment and review;
- **Waiting for my decision**: open submissions you may decide, with who
  submitted them and the target date. A row opens the project at the checkpoint.
- **My submissions**: your open submissions and who they wait for.
- **All open decisions** (administrators).
- **Sessions**: decision meetings, open ones first.

## Sessions

A session is a decision meeting of a team. Members of a team, and
administrators, choose **New session**, give a title, date and team, tick the
open submissions that wait on that team and put them in order. Paired projects
sit next to each other.

The session page shows the agenda on the left and one item per screen: the
project, the ask, the frozen evidence, the recommendation and the decision form.
**Record and next** saves the decision with the session and moves on; **Skip**
moves on without recording. Arrow keys and J and K move between items when no
field has focus. A progress line shows "3 of 7 decided".

**Close session** shows a summary of the outcomes that you can copy as text.
Items not decided stay open and can join another session.
