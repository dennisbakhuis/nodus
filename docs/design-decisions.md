# Design decisions

The rules the interface follows, why they exist, and what is still open. Read
this before changing how a screen looks. Change a locked rule only by editing
this file in the same commit, with the reason.

## The direction

"Paper and rule", softened. Screens read as documents: whitespace and hairlines
carry the structure, type carries the hierarchy, and colour is kept for meaning.
The product is neutral by default; an organisation adds its own colours, font
and header style under Manage, Branding.

## Locked rules

### Colour

1. Tokens come in three groups, defined in `src/frontend/src/styles/tokens.css`:
   **neutral** (text, rules, page, tint), **brand** (set at runtime from the
   branding settings) and **data** (rings, segments, status, phases).
2. Neutral colours are never derived from the brand.
3. Brand colour is allowed on: the primary button, links, the selected or
   current item, the focus ring, the header when its style is "brand", and the
   logo area. Nowhere else.
4. The accent is a signal (a mark, a count, an attention dot). It is never the
   fill of an area and never text on white.
5. Data colours are independent of the brand, so a radar means the same in
   every organisation.
6. No literal colours outside `tokens.css`. Add a token instead. Two
   exceptions: the radar palettes in `radar/segmentThemes.ts` and
   `radar/encodings.ts`, because exported images need literal values, and
   the preset and fallback values of the branding code.
7. The older `--color-*` names are aliases. New and converted code uses the
   group names.

### Type

8. One family for everything, from `--font-family`. The default is
   Source Sans 3; the list of choices lives in `src/frontend/src/styles/fonts.ts`.
9. One scale: 12, 13, 15, 18, 21, 25, 28 px. Use the role tokens
   (`--type-label`, `--type-body`, `--type-section`, `--type-statement`,
   `--type-title`).
10. Labels are sentence case, untracked, in the body face. No small capitals
    with letter-spacing.
11. Body text is left aligned. Lines of prose stay under about 75 characters.

### Surfaces

12. The surface ladder, in order of preference: whitespace, a hairline, a
    tinted area, a container. A container (border and radius) is only for
    something that is an object: a board card, a dialog, a menu.
13. Containers are flat. Only layers that float above the page (menus,
    popovers, dialogs) carry the one soft shadow, `--shadow-float`.
14. No card with a coloured stripe on one side.
15. Radii come from the tokens, so the "square" corner setting works.

### Controls

16. One filled primary action per screen. Secondary actions are outlined or
    quiet; edit actions at text level are links.
17. Pill shapes are for things you can click (filters). A status is shown as
    text with a small mark, not as a pill.
18. Controls are 32 to 40 px high. Tables before cards.
19. Keyboard focus is an outline in the brand link colour on every control,
    never only a border colour.
20. Icons come from `src/frontend/src/shared/Icon.tsx`: one set, line style.
    No emoji as icons. An icon without visible text has an accessible name.

### Words

21. Plain British English, sentence case.
22. No middle dots as separators, no arrows glued to labels, no decorative
    dots before text, no em or en dashes in interface text.
23. An explainer never sits above the real content. A page has a lead of one
    sentence; anything longer is a closed disclosure ("About this page") or
    lives in Help.
24. An empty state says what belongs here and offers the one action. No drawn
    illustration.

### Layout

25. Header: wordmark and navigation on the left, account on the right.
26. The signature objects are the radar and the phase stepper on the project
    page. They are the most considered things on their screens.
27. The funnel board is the one place where tinted columns and cards are the
    main structure. The list of phases above the columns stays: it is the
    funnel at a glance and carries the stopped and completed totals.
28. In a list of rows that each have an action (proposals to validate), the
    row action is outlined, so a list never shows a column of filled buttons.

## What polish must not break

Check these four after every round:

1. **Behaviour**: handlers, routes, ids, `data-testid`, roles and accessible
   names are unchanged. A test may be updated only when the visible wording or
   structure changed on purpose.
2. **Legibility**: text contrast at least 4.5:1, marks and control borders at
   least 3:1, with the neutral preset and with the brand header.
3. **Density**: no screen shows fewer rows or needs more scrolling than before
   without a reason.
4. **Branding**: the screen still works with another primary colour, the brand
   header, the system font and square corners.

## Stop rule

A round of changes ends when a strict review finds no rule above broken on the
screens of that round and nothing in "What polish must not break" fails.
Matters of taste that remain go to the backlog, not into another round.

## Backlog

Open matters of taste and known gaps, not yet decided or built.

- Exported radar images use the fallback font, and the longest label at the
  top can be clipped.
- The radar drawing is very small on a phone.
- The settings request at start-up carries the logo as a data URL and can be
  large.
- The breadcrumb separator and the counts inside buttons ("On hold (1)") keep
  their older form.
- About 240 uses of the older `--color-*` alias names remain.
- Screens that the test data could not show were checked with simulated data
  only: self-assessment, review, decision session, on-hold and stopped
  projects, the signed-in account menu.
