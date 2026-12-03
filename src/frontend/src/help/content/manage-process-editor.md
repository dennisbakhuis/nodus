# Process editor

The editor changes a method inside Nodus, with forms instead of a file. It opens from the **Process** page: **Edit** on a draft, **Edit as new draft** on a published version, or **New method**. It works on a draft only: nothing changes for running projects until you publish.

## Working in the editor

- The tabs hold the parts of a method: **Flow**, **Self-assessments**, **Fields**, **Roles and RACI**, **Authorities**, **Tracks and paths**, **Intake** and **Settings**.
- **Save draft** stores your changes. The status next to the title says whether there are unsaved changes. Leaving the page with unsaved changes asks first.
- **Undo** and **Redo** step through your edits (Ctrl or Cmd + Z, and Shift + Z).
- Keys are made once from the first label and never change, so you can rename anything without breaking a running project. The key is shown small next to each element.
- Removing something that other parts refer to asks first and lists what is cleaned up.

## The flow

Phases are cards in order. Reorder with the drag handle or the arrow buttons. Inside a phase, steps and checkpoints appear in the order a project meets them. Use **Add to this phase** to add a step or a checkpoint from a preset:

- **Decision**: an authority decides (go, hold, return or stop).
- **Self-check**: the team ticks a list of criteria.
- **Self-assessment**: passes by itself when every answer is safe.
- **Notify and wait**: passes unless someone objects within a number of working days.

A checkpoint form has five parts: where it sits, what is filled in, the rule, who decides, and the outcomes. Each outcome has an effect (advance, hold, return, stop, complete or stay), explained next to it. An outcome can also put the project on a **path**, which later steps and checkpoints can depend on.

## The canvas

On the **Flow** tab, switch from **Outline** to **Canvas** to edit the same flow as a diagram. Both views change the same draft, so saving, undo, redo and the checks work the same in either, and the layout is always tidy: it is worked out from the method and never stored.

- Phases are large boxes from left to right, steps sit inside them, checkpoints are diamonds and end states are boxes. Arrows show the outcomes: solid for advance, dashed orange for return, red for stop and green for complete, each labelled with the outcome and the path it sets.
- Drag a block from **Add** onto the canvas: a phase between two phases, a step onto a phase, a checkpoint onto a step (it then sits after that step) or onto a phase (at its end), an end state anywhere. You can also select a phase and click a block to add it there.
- Drag a step up or down to reorder it, or into another phase to move it. Drag a phase left or right to reorder phases.
- Drag from the dot of a checkpoint onto a phase or an end state to connect it. An earlier phase gives a return outcome, the next phase an advance outcome, and an end state a stop or complete outcome. A connection that is not allowed is refused with a short reason.
- Select anything to edit it in the panel on the right; it holds the same forms as the outline. Remove asks first and lists what is cleaned up, as in the outline.
- Select an issue under **Checks** to centre and select its element. Elements with issues carry the same mark as in the outline.
- Use the controls at the bottom left to zoom, fit the view or show a minimap. With the keyboard, the arrow keys move between elements in flow order, Enter opens the panel and Delete removes the selected element.

The canvas is a visual aid. The outline remains the fully accessible way to make every change.

## Checks

The panel on the right checks the draft as you type. Errors block publishing; warnings do not. Select an issue to jump to the element. When a published version exists, the panel also says whether your changes are compatible or breaking.

## Try as project lead

**Try as project lead** walks a pretend project through the draft. Pick a track if there are any, then choose an outcome at each checkpoint and see where the project ends up. Nothing is saved.

## Publishing

**Publish** saves the draft, asks for a change summary and publishes it. It is blocked while there are errors. A breaking change affects running projects, and a migration step follows.
