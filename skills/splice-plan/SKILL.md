---
name: splice-plan
description: Code map, data rules and gotchas for the Splice Plan app. Read before changing parsing, drawing, layout, themes or export.
---

# Splice Plan codebase

## Flow
file -> `readXlsx` / `parseDelimited` -> worksheets of rows -> `guessMap` + header row -> `ingest`
-> model `{splices, cables, order, notes, info, columns, skipped, nextId, nextCol}` -> `groupSheets` -> (`pageParts`)
-> `drawSheet` (`{svg, W, H, gap, rows, ends}`)
-> screen, print, export.

## Data rules
- Required columns: Cable A Designation, Cable A Core No., Cable B Designation, Cable B Core No.
- Every other spreadsheet column is an information column (see below); a plan may have none.
- One row is one splice. Ranges (`1-12`) must be the same length on both sides.
- Core numbers run along the whole cable. Colour of core n: position `(n-1) % perTube`, then `% 12`.
- Cable size is the next standard size at or above the highest core (minimum 12); editable per cable.
- Blank cable designation takes the value above (merged cells) and is reported.
- A splice is `{id, a, ac, b, bc, row, vals}` (`vals`: column id to text). `id` is permanent (`model.nextId`), not an index; `row` is
  null for a splice added in the app.
- Each cable is drawn once. `order.A` is the left side, `order.B` the right: the column listing the cable most
  wins; a tie keeps the column where it first appears. Sides are set by `ingest` and not recalculated after a drag.
- Information text belongs to a core: `infoIndex(splices, columnId)(name, core)`, whichever column listed it.
- Errors (`findConflicts`): a core with more than one line, or a core spliced to itself. They are allowed and
  highlighted, never rejected.

## Save file (CSV)
- `saveRows` writes the splice table (four columns, then every information column, hidden ones too), then rows that
  could not be drawn, then settings rows whose first cell starts `#SP:` (title, column, infohead, pages, titleblock,
  block, cable). `#SP:column` is `table index, on|off, heading`.
- `readSaved` reads them; `infoColumns` matches saved columns by heading, then position, and keeps their order;
  `ingest(..., saved)` restores cable size, tubes, side and order, and does not fill blank names from the row above.
- Version 5 files have `#SP:service` instead of `#SP:column`; it is still read. Do not drop that.
- A cable row marked `empty` is kept without splices; any other saved cable missing from the data is ignored.
- Anything new that belongs to a plan must go into `saveRows` and `readSaved`, with a round-trip smoke check.
- Screen settings (theme, view, layout, lines, colour, paper) belong to the browser, not the file.
- `state.doc` `{infoHead, pages, block}` holds plan settings; `blankDoc` is the default for an ordinary spreadsheet.

## Information columns
- `state.doc.infoHead` (default "Information") is the editable cell above the columns, both sides; it may be empty.
- A column added in the app is headed "New" (then "New 2"); there is no setting for it.
- `model.columns` is `[{id, head, shown}]`; index 0 is drawn on the outer edge, and the right side mirrors the left.
- A column is shown on first load when `shownByDefault(head)` (a heading containing "service", or "Circuit"/"Circuit ID").
- Change them only through `addColumn`, `removeColumn`, `restoreColumn`, `moveColumn`, `showColumn`,
  `renameColumn`. Headings of added columns are unique. Delete and move go into undo history; add, hide and rename
  do not.
- Dragging a heading reorders: `columnDrop` (pure) turns a sheet x into a list index using `layout.cols`. The right
  half of the sheet is a mirror image, and hidden columns are not counted as places. It shares `drag` with line
  dragging (`drag.column`). A press without movement stays a click (edit). On touch, `touchmove` is cancelled so the
  page does not scroll, and the threshold matches the long press (10 px). A column drag never scrolls vertically.
- One shown column uses `DIM.INFO` width, several use `DIM.INFO_EACH`; both narrow when the screen is short of
  space, and text is then squeezed.
- Column menu: `columnMenu(id, all)` lists entries, `openMenu` shows them in `#ctx`, `bootMenu` wires right-click,
  long press (600 ms, touch) and `#columnBtn`. `held` makes the release of a long press, or of a press that only
  closed the menu, click nothing. Menu keys are handled on `document` because a long press can leave focus on the page.

## Pages and title block
- `pageCapacity` gives core rows per side per page (0 = off). `pageParts` cuts each side between tubes, splitting
  a tube only when it exceeds a page. All parts of a sheet share one drawing size.
- A line to a core on another page is a stub labelled with that cable, core and page.
- Page break marks (`.pagebreak`) are drawn only on screen (`o.breaks` with `interactive`).
- The title block is drawn when `block.on`; notes wrap with `wrapText`. Page numbers come from `exportSheets`.

## Drawing
- `DIM` holds sheet geometry. `gap` is the splice line length: a number or `function(tableW, height)`.
- Screen "fit width": `gap = availW - 2*tableW - margins`, minimum `DIM.MIN_GAP`; information columns narrow
  when space is short; only then is the SVG scaled down.
- Print and export redraw with their own gap (`aspectGap` matches the paper) and `interactive:false`.
- The sheet is always black on white. Themes never change it.
- Both ends on one side make a loop. `assignLanes` gives overlapping loops separate depths; when both sides have
  loops each side may use 45% of the gap, otherwise 80%.
- `lineColour` (`none`, `left`, `right`) goes by position on the sheet; for a loop, left = Cable A end and
  right = Cable B end. White and yellow lines get a grey casing. Error styling (red, dashed, red core cell)
  overrides the colour and also appears in print and export.
- `groupSheets(model, 'pair')` makes one sheet per unordered cable pair; a sheet may use one side only.

## Highlighting, moving, adding and deleting lines
- A reference is `{id}` (a line) or `{key}` (a core, from `key(name, core)`). `showPath` highlights everything
  `tracePath` reaches through shared cores. A click pins the path; another click or Esc releases it.
- `rows` (drop targets and row marks) and `ends` (line end points) come from `drawSheet`.
- Drag a handle, or the line itself (the nearest end moves). The drop target is a core's cells, or up to
  `DIM.SNAP` into the line area, on the same sheet (`rowAt`). On touch, tap a line first or drag a handle.
- Dragging from a fibre or number cell to another core adds a splice (left core = Cable A end). On touch, tap
  the core first. A selected (pinned) path shows a `.del` button on each line; Delete deletes a single line.
  Information cells (`.cell.info`) highlight the path but do not start a new splice (`isCore`).
- Change splices only through `moveSplice`, `addSplice`, `removeSplice`, `restoreSplice`. App changes go through
  `record`, which feeds `undo` (button or Ctrl/Cmd+Z). History types: move, add, delete, column, columnMove.
- Deleting a column removes its text; hiding keeps it.
- `.cell`, `.hit`, `.rowmark` and `.handle` exist only with `interactive:true`.

## Editing in the diagram
Cells with class `edit` (`data-edit` = `title`, `cable`, `infoHead`, `colHead`, `block`) and information cells (`info`) open
`openEditor`.
Cable renames go through `renameCable` (updates splices, sizes and order; refuses blank or duplicate names).
`cables` has no prototype, so any name is a safe key. A rename also updates the names in `state.history` and `model.skipped`.
An information edit applies to every splice on that core (either end).
The editor follows its cell on scroll; do not close it on scroll (phone keyboards scroll the page).

## Settings
- `DEFAULTS` and `CHOICES` define every preference; `cleanPrefs` validates stored and imported values.
  Add a new setting to both, give its control `data-pref="name"`, and add a smoke check.
- Theme tokens are CSS variables `--color-*`; cached in `splicePlan.tokens` for first paint (`src/index.html`).
- Theme colours come from `palette`; the smoke test checks contrast for every theme in both modes.

## Gotchas
- Splice data is never stored in the browser; changes are lost on reload unless saved as CSV.
- Changing column mapping re-reads the file and discards added, moved and deleted lines, column changes and text, cable
  renames, cable settings changed since opening, and the undo history. Title block, information heading and page setting stay.
- `render` cancels any open editor or drag and then reapplies the pinned path.
- `src/app.js` must not contain a closing script tag.
- No network requests, external libraries or web fonts.

## Not built
Global search (excluded by request), splice trays or closures, loose or through fibres, adding a new cable.
Not wanted (user decision): change report, find service or core, spreadsheet compare, spare core summary.
Planned later: tracing a service across several joint files.
