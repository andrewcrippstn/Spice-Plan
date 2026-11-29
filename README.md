# Splice Plan

Open `dist/splice-plan-v8.html` in a current Edge, Chrome or Firefox and drop a spreadsheet on it.
`samples/TL510T81_JP607 Eastern Tower.xlsx` is an example. **Save** writes a CSV; open it to carry on.

Information columns (such as Service ID) sit on both sides of the sheet under an editable **Information** heading. Right-click a column to rename, hide
or delete it, or right-click elsewhere on the drawing to add one. On touch screens press and hold. The
**Columns** button lists the same actions. Drag a column heading to rearrange the columns.

To rebuild after editing `src/`: double-click `run_build.bat` (Windows, needs Python 3; Node.js runs the
tests if installed) or run `sh run_build.sh` (macOS, Linux). Do not edit files in `dist/`.
