# Settings

Organisation-wide settings. Each section has its own **Save**.

## Organisation details

**Name**, **Slug** (URL-safe), **Website**, **Contact email**, and **Address**.
These are used as defaults on exports and other shared payloads, for example
peer-reference exports.

## Radar centre logo

Shown at the bottom-centre of the radar half-circle. Choose:

- **Nodus logo + text (default)**: the built-in mark; this also removes the
  corner watermark from exports.
- **Custom**: upload your own (**PNG, JPEG, WebP, or SVG**, up to **512 KB**),
  stored inline. Use Replace / Remove; a preview is shown.

## Group hierarchy

**Maximum nesting depth** (1 to 12, default 8) caps how deep the group tree may
go. The limit is checked when a parent is assigned, so lowering it leaves
existing deeper branches alone and only blocks new ones. Twelve is a hard
ceiling: past it the tree view runs out of distinct level colours and the
layout stops being readable.

## Presentation mode

A self-running tour for unattended displays. Enable it to show a **▶** button on
the radar (any real interaction stops the tour), then tune:

- **Seconds per step** (1 to 60).
- **Scroll the side panel**: the share of stops that scroll the detail panel.
- **Open full detail**: the share of stops that open the full modal.

## Projects

**Show the Projects tab** adds a Projects tab where innovation projects move
through your process. It is off by default; turning it off hides the tab and
keeps all data. **Tab label** (up to 24 characters, empty means "Projects")
renames the tab and is only editable while Projects is on. Changes show in the
header as soon as you save.
