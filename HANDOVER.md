# Splice Plan handover (v8)

## Built so far
- v1: single HTML file; spreadsheet to splice sheet.
- v2: source project and build script; header bar, toolbar, data panel and footer; splice lines fit the
  screen width; settings dialog with 100 themes and a custom theme builder; build stamp.
- v3: title, cable designations and service heading editable in the diagram; cable rename.
- v4: path highlighting on hover (click to pin); drag and drop of splice lines with undo; duplicate lines on a
  core shown as errors; a cable listed in both columns is drawn once, with loops for same-side splices; splice
  line colour setting (none, left fibre, right fibre; default none).
- v5: CSV is a complete save file; add and delete splices; add and delete the service column from the diagram;
  title block; optional page breaks with screen markers.
- v6: the single service column became any number of information columns, or none; right-click, long press and
  Columns button menu to add, rename, hide, show and delete them.
- v7: "Information" heading above the information columns; added columns are headed "New".
- v8: drag a column heading to rearrange the information columns.

## Decisions and reasons
- Layout A build pipeline: small readable source, one self-contained output.
- Settings only from the search and settings skill, as requested. The theme name filter is part of settings.
- Sheets stay white with standard fibre colours so print matches the reference drawing.
- Print and export lengthen the lines to suit the paper, independent of the screen fit.
- Picking a theme switches to its designed light or dark mode; changing Mode keeps the theme.
- A cable listed in both columns goes to the side with the most entries (tie: first column listed). Sides are
  fixed when the file is read, so a drag never makes a cable jump across.
- Duplicate lines are allowed and highlighted on screen, in print and in exports, so an error cannot be lost.
- A drag moves one end of a line; its information text goes with it. No dragging between separate pair sheets.
- For a same-side loop, "left fibre" means the Cable A end and "right fibre" the Cable B end.
- The CSV is the save file (user decision). Plan settings are `#SP:` rows below the table.
- Screen settings, including paper size and sheet layout, stay in the browser and are not in the CSV.
- Information columns (user request) replace the Show service column checkbox, its heading box and the on-diagram
  x and + buttons.
- Other spreadsheet columns are information columns, hidden unless the heading is a service or circuit ID.
- A new column goes on the outer edge; both sides mirror each other.
- It is headed "New" (user request), then "New 2". The setting for that heading was removed.
- The "Information" heading (user request) is editable, saved in the CSV, and shown only when a column is shown.
- Columns are rearranged by dragging a heading (user request), on either side; undo restores the order.
- Deleting a column deletes its text (undo available); hiding keeps it.
- The app menu replaces the browser menu only over the drawing area with a plan open.
- Page breaks are off by default and automatic: between tubes, by cores per page. No manual positioning.
- Title block is off by default.

## Current state
Smoke test (173 checks) and Chromium browser test pass. In Chromium on file://, an immediate reload occasionally
shows the previous settings; a second reload shows the saved ones, so the test reloads again.

## Known issues and unverified
- Not tried with real project data or a file saved by Microsoft Excel.
- Tested in Chromium only; not Edge, Firefox, Safari or a physical printer.
- `run_build.bat` has not been run on Windows.
- Screen reader behaviour not tested. Editing information cells and adding or moving lines need a mouse or touch.
- Reordering columns needs a mouse or touch (no keyboard method). Adding, hiding and renaming are not in undo.
- Many shown columns leave less room for the lines; on narrow screens the sheet is scaled down.
- Touch dragging and long press were tested with Chromium touch emulation, not on a real device.
- Cannot drag onto tubes hidden by "Show only tubes that have splices", or between separate pair sheets.
- Unsaved changes are lost on reload or on opening a file, with no warning. A mapping change also discards them.
- The CSV does not keep rows above the header, other worksheets, formulas or formatting. Information text stays
  with its splice row when a line moves.
- Excel can reformat values (revision `02`, dates) if the CSV is saved from Excel.
- New cables cannot be added, and a cable with no splices left stays (remove its `#SP:cable` row).
- Check messages keep the cable names as read from the file after a rename.
- On phones the sheet is scaled down to fit, so zooming is needed to read it.
- Rename, duplicate and delete of custom themes are in the builder; there is no separate theme manager.

## Next steps
1. Try a real spreadsheet, save, reopen and compare.
2. Adjust column names or colour shades if they differ.
3. Later (user): trace a service across several joint files; cable names must match between files.

Not wanted: change report, find service or core, spreadsheet compare, spare core summary.

## Files for the next chat
| File | Version | Needed | Where |
|---|---|---|---|
| splice-plan-v8-source.zip | v8 | yes | upload (contains everything below) |
| splice-plan-v8.html | v8 | to use the app | inside the zip, `dist/` |
| TL510T81_JP607 Eastern Tower.xlsx | sample | optional | inside the zip, `samples/` |
| Reference sheet screenshot | original | yes, if the drawing changes | re-upload |

Remove `splice-plan.html` (v1) and the v2 to v7 files wherever they are saved, so versions are not confused.

## Suggested next chat
Name: **Splice Plan part 2**

> Continue the Splice Plan app from the attached splice-plan-v8-source.zip. Read AGENTS.md and HANDOVER.md
> first. It turns a splice spreadsheet into a Cable A / Cable B splice sheet. Next: <your change>.
