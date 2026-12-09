# Radar view

The radar plots each technology as a dot on a half-circle. Its position encodes
two things:

- **Segment** (the slice): the area of the business the technology belongs to.
- **Ring** (distance from the centre): how committed the organisation is.

## The four rings

| Ring        | Meaning                                         |
| ----------- | ----------------------------------------------- |
| **Invest**  | Actively adopted; we are scaling it up.         |
| **Pilot**   | Running a meaningful trial; learning fast.      |
| **Explore** | Worth a closer look; small experiments allowed. |
| **Monitor** | On our radar, but no investment yet.            |

## Moving around the radar

- **Click a dot** to open its detail panel on the right.
- **Click a segment** to zoom into it; press **Esc** to zoom back out.
- **Scroll** to zoom and **drag** to pan. The zoom controls at the top of the
  sidebar (**−**, the percentage, the home button, **+**) do the same.
- **Switch cycle** at the top of the sidebar to view a past radar snapshot.

## Linking to a technology

Every technology has a permanent link. Open it and the address bar becomes
`/radar/<name>`. **🔗 Copy link** at the top of the detail panel copies that
link to the clipboard. Paste it into a mail, a slide, or a ticket and it opens
the radar with that technology's panel already open. The link survives renaming
the technology only if its slug is unchanged; the slug is shown read-only in the
edit modal. Rows in the **List** view are linkable the same way.

## Colour and shape

By default dots are coloured by segment and drawn as plain dots. Two sidebar
controls change that:

- **Color dots by**: Segment, Ring tier, TRL, Time to mainstream, Strategic
  relevance, or Movement.
- **Shape dots by**: Dot, or Movement (markers showing how a dot has changed).

## Filtering

The **Filters** section narrows what stands out: matching dots stay bright, the
rest dim. Nothing moves. The **↺** next to the Filters heading clears
everything at once.

- **Search**: free text over names and peer references.
- **Segment**, **Rings**, **Movement**: multi-select chips.
- **Strategic relevance**: High / Medium / Low.
- **Person**: show technologies linked to chosen people.
- **TRL range** and **Time to mainstream**: two-handle sliders; the selected
  range is shown in the section label.
- **Group**: see below.

## Group filter

If technologies are organised into groups, the **Group** filter shows them as a
collapsible tree. It starts folded, and a control above it unfolds the whole
tree to a chosen level: a numbered button per level while the hierarchy is six
levels or shallower, a slider once it is deeper than that. Each level has its
own colour, the same one it carries in the tree view.

Selecting a group highlights its members and dims the rest, like search. When no
groups exist the section says so in grey.

## Movements

Filter by **Movement** (New, Promoted, Demoted, Unchanged) to focus on what
changed since the previous cycle. Movement can also drive a dot's colour or shape
(see above).

## Other controls

- **Collapse** the sidebar with the **«** handle on its edge; the **»** tab
  reopens it.
- **Export** (top bar) saves the current radar as **SVG**, **PNG**, or **PDF**.
  The data export next to it includes **Technology share (JSON)**, a file
  another Nodus instance can import as technologies; see the List help.

## Projects (when Projects is on)

If you can see Projects, the sidebar ends with a **Projects** section whose
**Has active projects** filter dims technologies without a planned, active or
on-hold project. Projects are context only: they never move or colour a dot.
