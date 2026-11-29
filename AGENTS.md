# Splice Plan: start here

Single-file HTML app that draws fibre splice sheets from a spreadsheet. Layout A (template build).
Timezone: Australia/Hobart

## Read order
1. This file. 2. The section list at the top of `src/app.js`. 3. `skills/splice-plan/SKILL.md`.

## Project layout
- `src/index.html`: markup with `{{CSS}}`, `{{BUILD}}`, `{{JS}}` placeholders (each exactly once)
- `src/style.css`: app styles and print rules
- `src/app.js`: all logic
- `src/build-stamp.html`: stamp constants and footer display (values written by the build)
- `assets/`: binary assets, inlined where `__ASSET_NAME__` appears (currently none)
- `build.py`: builds `dist/splice-plan-v8.html` (**generated, never hand-edit**)
- `run_build.bat` / `run_build.sh`: build, test, open
- `tests/smoke.js`: Node test, no dependencies. `tests/browser_test.py`: optional Playwright test
- `samples/`: example input spreadsheet
- `skills/`: project guide and the working rules this project follows
- `HANDOVER.md`: state, decisions, next steps

Build command: `python3 build.py` (Windows: double-click `run_build.bat`).

## Rules after ANY code change
- Edit only `src/`, tools and tests, never `dist/`.
- Whenever you create or modify any code file, the final step is a rebuild so `build.py` stamps the built
  file from the real clock (`YYYY-MM-DD HH:MM:SS`, Australia/Hobart). Verify exactly one `BUILD_STAMP` and
  one `BUILD_VERSION` assignment, `BUILD_VERSION = null` (the smoke test checks this).
- No clock: ask for the time (`--stamp "..."`). If impossible, set `BUILD_STAMP = 'unknown'` and increase
  `BUILD_VERSION` in the built file, and say so.
- One shared stamp: all source files are bundled into one delivered file.
- Must keep working: the four input columns, title from file name, colour sequence, information columns on
  both sides, fit-to-width, print/export, saved settings (`splicePlan.prefs.v1`), editing in the diagram,
  path highlighting, drag and drop with undo, error highlighting, one side per cable, line colour setting,
  CSV save and reopen (including version 4 and 5 files), add and delete splices, any number of information
  columns (add, rename, hide, show, delete and drag to reorder, with undo) from right-click, long press and the Columns button,
  title block, page breaks.
- A new handover gets a new version number: change `NAME` in `build.py`, the paths in `run_build.*`,
  `tests/` and this file. Never reuse a number.
- End the reply with the STATUS block, then the build stamp line.

## Where things are (search words in `src/app.js`)
- `SPLICE-PURE:START`: `parseDelimited`, `guessMap`, `readSaved`, `saveRows`, `ingest`, `pageParts`,
  `drawSheet` (no DOM)
- `THEMES-PURE:START`: `THEME_ROWS`, `palette`, `cleanPrefs`, `cleanTheme`
- `RENDER`: `render` (screen fit), `buildMapping`, `buildCables`
- `Path highlighting`: `showPath`, `refAt` (logic in `tracePath`)
- `Drag and drop`: `startDrag`, `endDrag`, `record`, `applyMove`, `applyAdd`, `applyDelete`, `undo`
- `Column menu`: `columnMenu`, `openMenu`, `columnAt`, `bootMenu` (column data in `addColumn`, `removeColumn`)
- Column dragging: `startColumnDrag`, `drawColumnDrag`, `applyColumnMove` (pure: `columnDrop`, `moveColumn`)
- `Editing in the diagram`: `openEditor`, `closeEditor`
- `SETTINGS and themes`: `applyTheme`, `buildThemeGrid`, custom theme builder
- `FILES`: `.xlsx` reader (`unzip`, `readXlsx`), `load`, `loadSample`
- `EXPORT and print`: `exportSheets`, `saveCsv`, `preparePrint`
- `BOOT`: event wiring

## Checking your work
`python3 build.py && node tests/smoke.js`, then `python3 tests/browser_test.py shots` and look at the images.
Say plainly what could not be tested.

## Skills (in `skills/`)
| Skill | Use it for | Project difference |
|---|---|---|
| splice-plan | code map, data rules, gotchas | |
| single-file-build-pipeline | layout and build | Layout A |
| build-timestamp | build stamp | injected by `build.py` |
| settings-ui | settings and themes | settings only: no global search; theme name filter kept |
| work-in-bulk | multi-part changes | |
| chat-handover | starting a new chat | update `HANDOVER.md` |

## Handover naming
Files `splice-plan-vN.html` and `splice-plan-vN-source.zip`; chats "Splice Plan part N".
