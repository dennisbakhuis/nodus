# Process

A **method** describes how projects move through the innovation funnel: its phases, the steps in each phase, the checkpoints where someone decides, and the possible outcomes. This page is where administrators look at methods, bring in new versions and say who decides.

## Versions and drafts

Every method has numbered versions. At most one version is published; it is the one new projects start on. Changes arrive as a **draft**, which can be checked and viewed without affecting anyone. When you publish a draft, the previous version is retired.

Publishing never changes running projects silently. Projects stay on the version they started on until they are moved on purpose.

A draft with errors can be saved but not published. The issue list shows each problem with its path in the file. Warnings do not block publishing.

## Changing a method

Select a method and choose **Edit** on its draft, or **Edit as new draft** on a published version. **New method** starts a new one from a small template. The process editor (see its own help page) shows the method as forms, checks it as you type and saves it as a draft.

You can also work with files:

1. Choose **Export** on the version you want to start from.
2. Edit the file in a text editor.
3. Under **Import a method**, choose the file. Nodus checks it and shows a preview: whether it creates a new method or replaces the draft of an existing one, any issues, and, when a published version exists, a list of changes marked compatible or breaking.
4. Choose **Import as draft**, check the result, then **Publish**.

Files larger than 512 KB are refused.

## Who decides

Checkpoints name **authorities**. A team authority must be bound to a Nodus team here, using the list under **Who decides**; until it is, it shows as not bound and nobody can decide on its behalf. A role authority, such as the project lead, is filled per project and needs no binding.

## Reading the diagram

Phases run from left to right with their steps inside. Diamonds are checkpoints, drawn differently for each rule: an authority decides, the team records the result, a self-assessment passes by itself when every answer is safe, or a decision passes unless someone objects in time. Dashed orange arrows return to an earlier phase. Select any element to see its details.

## Publishing and running projects

When you choose **Publish**, Nodus first checks what the change means for projects that are already running. Running means not archived and planned, active or on hold. Stopped and completed projects are never moved; they keep their version for the record.

- **Errors** block publishing. The dialog lists them.
- **Compatible changes** upgrade running projects automatically. The dialog lists the changes and says how many projects are upgraded. A project with an open checkpoint attempt waits and is upgraded when that checkpoint closes.
- **Breaking changes** need a choice. **Only new projects use this version** leaves running projects on the version they started on. **Move running projects to this version** asks where projects in removed or renamed phases, tracks and paths should go. Choose a new phase for each, and "No track" or "Clear path" where a project may have none. Publishing stays disabled until every required choice is made.

Add a change summary if you like, then choose **Publish** or **Publish and migrate**. The dialog shows how many projects were upgraded, migrated or are waiting.

Under **Projects by version**, each earlier version lists its running projects and why they are still there: you chose new projects only, or they wait for an open checkpoint. Choose **Move to the current version…** to move a whole version or a single project later, using the same mapping. The Funnel board shows a note while projects still run on an earlier version.
