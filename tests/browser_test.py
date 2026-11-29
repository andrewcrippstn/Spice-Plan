"""Optional real-browser test (needs Python Playwright):  python3 tests/browser_test.py [screenshot_dir]"""
import asyncio, pathlib, sys, tempfile
from playwright.async_api import async_playwright

ROOT = pathlib.Path(__file__).resolve().parent.parent
APP = (ROOT / "dist" / "splice-plan-v8.html").as_uri()
SHOTS = pathlib.Path(sys.argv[1] if len(sys.argv) > 1 else tempfile.mkdtemp())
failures = []


def check(ok, name):
    if not ok:
        failures.append(name)
        print("FAIL:", name)


async def overflow(page):
    return await page.evaluate("() => { const m = document.getElementById('main'); return [m.scrollWidth - m.clientWidth, document.documentElement.scrollWidth - innerWidth]; }")


async def interaction(browser, work, errors):
    """Path highlighting, dragging, errors, one-sided cables and line colours, with real pointer events."""
    page = await browser.new_page(viewport={"width": 1366, "height": 768})
    page.on("pageerror", lambda e: errors.append(str(e)))
    await page.goto(APP)
    await page.click("#drop [data-click=sample]")

    async def cell(name, core, nth=0):  # nth: 0 fibre colour, 1 fibre number, 2 service
        index = await page.evaluate("([n, c]) => state.layouts[0].rows.findIndex(r => r.name === n && r.core === c)", [name, core])
        return page.locator(f"#sheets .cell[data-row='{index}']").nth(nth)

    async def lit():
        return await page.evaluate("""() => [[...document.querySelectorAll('.ln.hl')].map(g => +g.dataset.id),
          [...document.querySelectorAll('.rowmark.hl')].map(g => { const r = state.layouts[0].rows[g.dataset.row]; return r.name + ':' + r.core; })]""")

    want = [[13], ["C3028:14", "C0001:23"]]
    for name, core in [("C3028", 14), ("C0001", 23)]:
        for nth in range(3):
            await page.mouse.move(2, 2)
            await (await cell(name, core, nth)).hover()
            check(await lit() == want, f"path from {name} cell {nth}: {await lit()}")
    await page.screenshot(path=SHOTS / "hover.png")
    await page.mouse.move(2, 2)
    check(await lit() == [[], []], "highlight clears")

    async def point(splice, fraction):
        return await page.evaluate("""([i, f]) => { const p = document.querySelector(`.ln[data-id="${i}"] .hit`), q = p.getPointAtLength(p.getTotalLength() * f),
          m = p.getScreenCTM(); return [m.a * q.x + m.e, m.d * q.y + m.f]; }""", [splice, fraction])

    await page.mouse.move(*await point(4, .4))
    check((await lit())[0] == [4], "hovering a line highlights it")
    await page.mouse.click(*await point(4, .4))
    await page.mouse.move(2, 2)
    check((await lit())[0] == [4], "click pins the path")
    await page.keyboard.press("Escape")
    check(await lit() == [[], []], "Escape unpins")

    async def drag(start, target, shot=None):
        await page.mouse.move(*start)
        await page.mouse.down()
        box = await target.bounding_box()
        await page.mouse.move(box["x"] + box["width"] / 2, box["y"] + box["height"] / 2, steps=12)
        if shot:
            await page.screenshot(path=SHOTS / shot)
        await page.mouse.up()

    ends = "() => state.model.splices.map(s => [s.a, s.ac, s.b, s.bc])"
    await drag(await point(2, .85), await cell("C0001", 6, 1), "dragging.png")
    check((await page.evaluate(ends))[2] == ["C3028", 3, "C0001", 6], "dragging the right part moves the right end")
    check(await page.locator(".splice.error").count() == 2 and "error" in await page.inner_text("#counts") + await page.inner_text("#notice"), "second line on a core is an error")
    await page.mouse.move(2, 2)
    await page.screenshot(path=SHOTS / "error.png")
    await page.keyboard.press("Control+z")
    check((await page.evaluate(ends))[2] == ["C3028", 3, "C0001", 3] and await page.locator(".splice.error").count() == 0, "Ctrl+Z undoes")
    await drag(await point(2, .15), await cell("C3028", 9, 0))
    check((await page.evaluate(ends))[2] == ["C3028", 9, "C0001", 3], "dragging the left part moves the left end")
    await page.click("#undoBtn")
    check(await page.locator("#undoBtn").is_hidden(), "undo button")

    await page.mouse.move(*await point(5, .5))
    handle = await page.locator(".handles[data-id='5'] .handle[data-end=b]").bounding_box()
    await drag((handle["x"] + handle["width"] / 2, handle["y"] + handle["height"] / 2), await cell("C3028", 20, 1))
    check((await page.evaluate(ends))[5] == ["C3028", 6, "C3028", 20], "a handle can move an end to the other side")
    await page.click("#undoBtn")

    start = await point(6, .8)
    await page.mouse.move(*start)
    await page.mouse.down()
    await page.mouse.move(start[0], start[1] + 40, steps=4)
    await page.keyboard.press("Escape")
    await page.mouse.up()
    check((await page.evaluate(ends))[6] == ["C3028", 7, "C0001", 7], "Escape cancels a drag")

    start = await point(7, .9)
    box = await page.locator("#main").bounding_box()
    await page.mouse.move(*start)
    await page.mouse.down()
    await page.mouse.move(start[0] + 20, box["y"] + box["height"] - 4, steps=6)
    await page.wait_for_timeout(2500)
    scrolled = await page.evaluate("main.scrollTop")
    await page.mouse.up()
    check(scrolled > 400, f"drag scrolls the sheet ({scrolled})")

    both = work / "XX_YY loops.csv"
    rows = ["Cable A Designation,Cable A Core No.,Cable B Designation,Cable B Core No.,Service ID"]
    rows += [f"C100,{n},C200,{n},{'Link ' + str(n) if n < 3 else ''}" for n in range(1, 13)]
    rows += [f"C200,{n},C300,{n - 12}," for n in range(13, 19)] + [f"C200,{n},C300,{n - 12}," for n in range(19, 37)]
    rows += ["C100,13,C100,24,Loop", "C100,14,C100,23,", "C100,15,C100,22,"]
    both.write_text("\n".join(rows))
    await page.set_input_files("#file", str(both))
    await page.wait_for_function("state.fileName.startsWith('XX')")
    sides = await page.evaluate("state.model.order")
    check(sides == {"A": ["C100", "C200"], "B": ["C300"]}, f"sides {sides}")  # C200: 24 entries as A, 12 as B
    check(await page.locator(".edit[data-edit=cable]").count() == 3, "each cable once")
    await page.screenshot(path=SHOTS / "loops.png")
    await (await cell("C100", 14)).hover()
    await page.screenshot(path=SHOTS / "loops_hover.png")

    for mode in ["left", "right"]:
        await page.click("#settingsBtn")
        await page.click("[data-tab=diagram]")
        await page.select_option("[data-pref=lineColour]", mode)
        await page.click("#settingsClose")
        await page.mouse.move(2, 2)
        await page.screenshot(path=SHOTS / f"colour_{mode}.png")
    await page.evaluate("preparePrint()")
    await page.pdf(path=SHOTS / "print_loops.pdf", prefer_css_page_size=True, print_background=True)
    await page.close()

    phone = await browser.new_context(viewport={"width": 820, "height": 1000}, has_touch=True)
    page = await phone.new_page()
    page.on("pageerror", lambda e: errors.append(str(e)))
    await page.goto(APP)
    await page.click("#drop [data-click=sample]")
    cdp = await phone.new_cdp_session(page)

    async def swipe(a, b):
        await cdp.send("Input.dispatchTouchEvent", {"type": "touchStart", "touchPoints": [{"x": a[0], "y": a[1]}]})
        for i in range(1, 9):
            await cdp.send("Input.dispatchTouchEvent", {"type": "touchMove", "touchPoints": [{"x": a[0] + (b[0] - a[0]) * i / 8, "y": a[1] + (b[1] - a[1]) * i / 8}]})
        await cdp.send("Input.dispatchTouchEvent", {"type": "touchEnd", "touchPoints": []})
        await page.wait_for_timeout(500)

    await page.touchscreen.tap(*await point(3, .5))
    await page.wait_for_timeout(200)
    check(await page.evaluate("pinned && pinned.id") == 3, "tap pins a line")
    handle = await page.locator(".handles[data-id='3'] .handle[data-end=b]").bounding_box()
    target = await (await cell("C0001", 9, 1)).bounding_box()
    await swipe((handle["x"] + handle["width"] / 2, handle["y"] + handle["height"] / 2), (target["x"] + target["width"] / 2, target["y"] + target["height"] / 2))
    check((await page.evaluate(ends))[3] == ["C3028", 4, "C0001", 9], "touch drag of a handle moves the line")
    await phone.close()


async def editing(browser, work, errors):
    """Adding and deleting splices, information columns, title block, page breaks and the CSV save file."""
    context = await browser.new_context(viewport={"width": 1366, "height": 768}, accept_downloads=True, has_touch=False)
    page = await context.new_page()
    page.on("pageerror", lambda e: errors.append(str(e)))
    await page.goto(APP)
    await page.click("#drop [data-click=sample]")

    async def cell(name, core, nth=1):
        index = await page.evaluate("([n, c]) => state.layouts[0].rows.findIndex(r => r.name === n && r.core === c)", [name, core])
        return page.locator(f"#sheets .cell[data-row='{index}']").nth(nth)

    async def centre(locator):
        box = await locator.bounding_box()
        return box["x"] + box["width"] / 2, box["y"] + box["height"] / 2

    async def drag(a, b, shot=None):
        await page.mouse.move(*a)
        await page.mouse.down()
        await page.mouse.move(*b, steps=12)
        if shot:
            await page.screenshot(path=SHOTS / shot)
        await page.mouse.up()

    async def point(splice, fraction):
        return await page.evaluate("""([i, f]) => { const p = document.querySelector(`.ln[data-id="${i}"] .hit`), q = p.getPointAtLength(p.getTotalLength() * f),
          m = p.getScreenCTM(); return [m.a * q.x + m.e, m.d * q.y + m.f]; }""", [splice, fraction])

    count = "() => state.model.splices.length"
    check(await page.locator(".del:visible").count() == 0, "no delete buttons until a line is selected")
    await page.mouse.click(*await point(4, .3))
    check(await page.locator(".del:visible").count() == 1, "selecting a line shows its delete button")
    await page.screenshot(path=SHOTS / "delete.png")
    await page.locator(".del[data-id='4']").click()
    check(await page.evaluate(count) == 95, "the x deletes the line")
    await page.mouse.click(*await point(6, .3))
    await page.keyboard.press("Delete")
    check(await page.evaluate(count) == 94, "Delete key deletes the selected line")

    await (await cell("C3028", 5)).click()
    check(await page.evaluate(count) == 94 and await page.evaluate("!!pinned"), "a click on a core does not add a splice")
    await page.keyboard.press("Escape")
    await drag(await centre(await cell("C3028", 5)), await centre(await cell("C0001", 7)), "adding.png")
    added = await page.evaluate("() => { const s = state.model.splices.at(-1); return [s.a, s.ac, s.b, s.bc]; }")
    check(await page.evaluate(count) == 95 and added == ["C3028", 5, "C0001", 7], f"drag core to core adds a splice {added}")
    check(await page.locator(".splice.error").count() == 0, "adding on free cores is not an error")
    await drag(await centre(await cell("C0001", 5, 0)), await centre(await cell("C3028", 7, 0)))
    added = await page.evaluate("() => { const s = state.model.splices.at(-1); return [s.a, s.ac, s.b, s.bc]; }")
    check(added == ["C3028", 7, "C0001", 5], f"right to left drag also adds, left core as Cable A {added}")
    await drag(await centre(await cell("C3028", 8)), await centre(await cell("C3028", 8)))
    here = await centre(await cell("C3028", 8))
    await drag(here, (here[0] + 300, here[1] + 3))
    check(await page.evaluate(count) == 96, "dropping on nothing or the same core adds nothing")
    for _ in range(4):
        await page.keyboard.press("Control+z")
    check(await page.evaluate("state.model.splices.map(s => s.id).join()") == ",".join(map(str, range(96))), "undo all four changes")

    items = "() => [...document.querySelectorAll('#ctx button')].map(b => b.textContent)"
    heads = "() => state.model.columns.map(c => c.head + (c.shown ? '' : ' (hidden)'))"
    menu = page.locator("#ctx")

    async def choose(label):
        await menu.get_by_role("menuitem", name=label, exact=True).click()

    async def texts(text):
        return await page.locator("#sheets text", has_text=text).count()

    heading = page.locator(".edit[data-edit=colHead]")
    group = page.locator(".edit[data-edit=infoHead]")
    check(await group.count() == 2 and await texts("Information") == 2, "Information heading on both sides")
    await group.first.click()
    check(await page.input_value("#editor") == "Information", "Information heading is editable")
    await page.fill("#editor", "Circuit details")
    await page.press("#editor", "Enter")
    check(await texts("Circuit details") == 2, "heading changes on both sides")
    await group.first.click(button="right")
    check(await page.evaluate(items) == ["Add information column"], "right-click on the Information heading")
    await page.keyboard.press("Escape")
    await heading.first.click(button="right")
    check(await menu.is_visible() and await page.evaluate(items) == ["Rename “Service ID”", "Hide “Service ID”", "Delete “Service ID”", "Add information column"], "right-click on a heading")
    await page.screenshot(path=SHOTS / "menu_column.png")
    await page.keyboard.press("Escape")
    check(await menu.is_hidden(), "Escape closes the menu")
    await (await cell("C3028", 3, 2)).click(button="right")
    await choose("Delete “Service ID”")
    check(await page.evaluate(heads) == [] and await texts("Protection A") == 0 and await page.locator(".cell.info").count() == 0, "delete from a cell leaves no columns")
    await page.screenshot(path=SHOTS / "no_columns.png")
    await page.keyboard.press("Control+z")
    check(await page.evaluate(heads) == ["Service ID"] and await texts("Protection A") == 4, "Ctrl+Z restores the column")

    await page.locator("#sheets svg").click(button="right", position={"x": 600, "y": 300})
    check(await page.evaluate(items) == ["Add information column"], "right-click elsewhere")
    await page.wait_for_timeout(300)
    check(await menu.is_visible(), "menu stays open")
    await choose("Add information column")
    check(await page.locator("#editor").is_visible() and await page.input_value("#editor") == "New", "new heading ready to type")
    await page.keyboard.type("Tray")
    await page.keyboard.press("Enter")
    check(await page.evaluate(heads) == ["Tray", "Service ID"] and await texts("Tray") == 2, "new column named")
    await page.locator(".cell.info[data-name=C3028][data-core='3'][data-col]").first.click()
    await page.fill("#editor", "T-07")
    await page.press("#editor", "Enter")
    check(await texts("T-07") == 2, "typed text shows at both ends of the splice")

    # Right-click while scrolled down: the menu must stay and the view must not jump
    await page.evaluate("main.scrollTop = 500")
    await page.wait_for_timeout(300)
    await page.mouse.click(683, 400, button="right")
    await page.wait_for_timeout(300)
    check(await menu.is_visible() and await page.evaluate("main.scrollTop") == 500, "menu while scrolled")
    await choose("Add information column")
    await page.wait_for_timeout(300)
    check(await page.evaluate("main.scrollTop") == 500 and await page.locator("#editor").count() in (0, 1) and len(await page.evaluate(heads)) == 3, "adding does not move the view")
    await page.evaluate("main.scrollTop = 0")
    await page.wait_for_timeout(300)

    # Right-click while a cell editor is open keeps the typed text
    await page.locator(".cell.info[data-name=C3028][data-core='4'][data-col]").first.click()
    await page.fill("#editor", "typed")
    await heading.first.click(button="right")
    check(await menu.is_visible() and await texts("typed") == 2, "right-click saves an open edit")
    box = await page.locator("#main").bounding_box()
    before_pin = await page.evaluate("JSON.stringify(pinned)")
    await page.mouse.click(*await point(8, .4))
    check(await menu.is_hidden() and await page.evaluate("JSON.stringify(pinned)") == before_pin, "a click outside only closes the menu")
    await page.mouse.click(*await point(8, .4))
    check(await page.evaluate("pinned && pinned.id") == 8, "the next click works")
    await page.keyboard.press("Escape")

    await heading.first.click(button="right")
    await page.keyboard.press("ArrowDown")
    await page.keyboard.press("Enter")
    check((await page.evaluate(heads))[0].endswith("(hidden)"), "hide from the keyboard")
    await page.click("#columnBtn")
    listed = await page.evaluate(items)
    check(any(i.startswith("Show ") for i in listed) and "Delete “Service ID”" in listed and await page.get_attribute("#columnBtn", "aria-expanded") == "true", f"Columns button lists columns {listed}")
    await page.screenshot(path=SHOTS / "menu_button.png")
    await page.click("#columnBtn")
    check(await menu.is_hidden() and await page.get_attribute("#columnBtn", "aria-expanded") == "false", "button closes the menu")
    await page.focus("#columnBtn")
    await page.keyboard.press("Enter")
    await page.keyboard.press("End")
    await page.keyboard.press("Escape")
    check(await page.evaluate("document.activeElement.id") == "columnBtn", "focus returns to the button")
    await page.click("#columnBtn")
    await choose([i for i in listed if i.startswith("Show ")][0])
    check(not any("(hidden)" in h for h in await page.evaluate(heads)), "show again")
    await heading.nth(1).click(button="right")
    await choose([i for i in await page.evaluate(items) if i.startswith("Rename")][0])
    await page.fill("#editor", "Zone")
    await page.press("#editor", "Enter")
    check((await page.evaluate(heads))[1] == "Zone" and await texts("Zone") == 2, "rename from the menu")
    await page.screenshot(path=SHOTS / "columns3.png")
    await page.evaluate("preparePrint()")
    await page.pdf(path=SHOTS / "print_columns.pdf", prefer_css_page_size=True, print_background=True)
    await page.evaluate("printArea.textContent = ''")
    # Drag headings to rearrange the columns
    order = "() => state.model.columns.map(c => c.head)"
    first = await page.evaluate(order)

    async def head(position, side=0):  # position: left to right on screen; side 0 left, 1 right
        boxes = await page.evaluate("() => [...document.querySelectorAll('#sheets .edit[data-edit=colHead]')].map(e => e.getBoundingClientRect().toJSON())")
        boxes = sorted(boxes[:], key=lambda b: (b["x"]))
        b = boxes[side * len(first) + position]
        return b["x"] + b["width"] / 2, b["y"] + b["height"] / 2, b["width"]

    async def at(position, side=0, shift=0):
        x, y, w = await head(position, side)
        return x + shift * w, y

    await drag(await at(0), await at(2, shift=.25), "column_drag.png")
    moved = [first[1], first[2], first[0]]
    check(await page.evaluate(order) == moved, f"drag the outer column inwards {await page.evaluate(order)}")
    check(await page.locator("#editor").count() == 0 or await page.locator("#editor").is_hidden(), "dragging does not open the editor")
    check(await page.locator(".dragcol, .preview").count() == 0, "drag markings removed")
    await page.keyboard.press("Control+z")
    check(await page.evaluate(order) == first, "Ctrl+Z restores the order")
    await drag(await at(0, 1), await at(2, 1, .25))  # right side: screen order is reversed
    check(await page.evaluate(order) == [first[2], first[0], first[1]], f"drag on the right side {await page.evaluate(order)}")
    await page.click("#undoBtn")
    start = await at(0)
    await page.mouse.move(*start)
    await page.mouse.down()
    await page.mouse.move(*await at(2, shift=.25), steps=8)
    marks = await page.evaluate("document.querySelector('.preview.insert').getAttribute('d')")
    check(marks.count("M") == 2, f"insertion line on both sides {marks}")
    await page.keyboard.press("Escape")
    await page.mouse.up()
    check(await page.evaluate(order) == first and await page.locator(".dragcol, .preview").count() == 0 and await page.locator("#editor").count() == 0, "Escape cancels a column drag")
    await drag(start, (start[0], start[1] + 200))
    check(await page.evaluate(order) == first and await page.evaluate("main.scrollTop") == 0, "dropping in place changes nothing")
    await page.mouse.click(*start)
    check(await page.input_value("#editor") == first[0], "a click still edits the heading")
    await drag(await at(1), await at(2, shift=.25))  # while an editor is open
    check(await page.evaluate(order) == [first[0], first[2], first[1]] and await page.locator("#editor").count() == 0, "drag while editing")
    await page.click("#undoBtn")
    await page.evaluate("main.scrollTop = 30")
    await page.wait_for_timeout(200)
    start = await at(0)
    await page.mouse.move(*start)
    await page.mouse.down()
    await page.mouse.move(start[0] + 60, start[1], steps=4)
    await page.wait_for_timeout(600)
    check(await page.evaluate("main.scrollTop") == 30, "a column drag near the top does not scroll the view")
    await page.mouse.up()
    await page.evaluate("state.history = []; main.scrollTop = 0; render()")
    await drag(await at(0), await at(2, shift=.25))
    kept = await page.evaluate(order)
    async with page.expect_download() as info:
        await page.click("#save")
    moved_file = work / "moved.csv"
    await (await info.value).save_as(moved_file)
    await page.set_input_files("#file", str(moved_file))
    await page.wait_for_function("state.fileName === 'moved.csv'")
    check(await page.evaluate(order) == kept and kept != first, "order kept in the saved file")
    for w, h in [(1024, 768), (390, 844)]:
        await page.set_viewport_size({"width": w, "height": h})
        await page.wait_for_timeout(400)
        check(max(await overflow(page)) <= 0, f"no sideways scroll with three columns at {w}px")
        await page.screenshot(path=SHOTS / f"columns_{w}.png")
    await page.click("#columnBtn")
    box = await menu.bounding_box()
    check(box["x"] >= 0 and box["x"] + box["width"] <= 390 and box["y"] + box["height"] <= 844, f"menu on screen on a phone {box}")
    await page.screenshot(path=SHOTS / "menu_390.png")
    await page.keyboard.press("Escape")
    await page.set_viewport_size({"width": 1366, "height": 768})
    await page.wait_for_timeout(400)

    await page.check("#blockOn")
    for field, value in [("no", "DRG-0042"), ("rev", "B"), ("date", "28/11/2026"), ("by", "A. Person"), ("approved", "B. Person"),
                         ("notes", "Closure at pole 12. " * 14)]:
        await page.locator(f".edit[data-edit=block][data-name={field}]").click()
        await page.fill("#editor", value)
        await page.press("#editor", "Enter")
    check(await page.evaluate("state.doc.block.no") == "DRG-0042", "title block edited in the diagram")
    await page.locator(".edit[data-name=notes]").scroll_into_view_if_needed()
    await page.screenshot(path=SHOTS / "title_block.png")
    await page.evaluate("main.scrollTop = 0")

    # A line that crosses a page
    await page.evaluate("applyMove(0, 'b', 'C0001', 60)")
    await page.select_option("#pages", "48")
    check(await page.locator(".pagebreak").count() == 1, "page break indicator")
    await page.locator(".pagebreak").scroll_into_view_if_needed()
    await page.screenshot(path=SHOTS / "page_break.png")
    await page.evaluate("preparePrint()")
    check(await page.locator("#printArea svg").count() == 2, "two printed pages")
    await page.pdf(path=SHOTS / "print_pages.pdf", prefer_css_page_size=True, print_background=True)
    bad = await page.evaluate("exportSheets().filter(s => new DOMParser().parseFromString(s.svg,'image/svg+xml').querySelector('parsererror')).length")
    check(bad == 0, "exported drawings are valid SVG")
    await page.evaluate("printArea.textContent = ''")
    names = []
    page.on("download", lambda d: names.append(d.suggested_filename))
    await page.click("#exportBtn")
    await page.click("#pngOut")
    await page.wait_for_timeout(2500)
    check(len(names) == 2, f"one PNG per page {names}")

    snap = """() => JSON.stringify({s:state.model.splices.map(s => [s.a,s.ac,s.b,s.bc,state.model.columns.map(c => s.vals[c.id] || '')]), c:state.model.columns.map(c => [c.head,c.shown]), o:state.model.order, d:state.doc, t:title.value})"""
    before = await page.evaluate(snap)
    async with page.expect_download() as info:
        await page.click("#save")
    download = await info.value
    saved = work / "reopened under another name.csv"
    await download.save_as(saved)
    async with page.expect_download() as info:
        await page.keyboard.press("Control+s")
    check((await info.value).suggested_filename.endswith(".csv"), "Ctrl+S saves")
    await page.reload()
    await page.set_input_files("#file", str(saved))
    await page.wait_for_selector("#sheets svg")
    check(await page.evaluate(snap) == before, "reopened plan matches")
    check(await page.input_value("#pages") == "48" and await page.is_checked("#blockOn"), "toolbar shows the saved settings")
    for w, h in [(1024, 768), (390, 844)]:
        await page.set_viewport_size({"width": w, "height": h})
        await page.wait_for_timeout(400)
        check(max(await overflow(page)) <= 0, f"no sideways scroll with title block at {w}px")
        await page.screenshot(path=SHOTS / f"v5_{w}.png")
    await context.close()

    phone = await browser.new_context(viewport={"width": 820, "height": 1000}, has_touch=True)
    page = await phone.new_page()
    page.on("pageerror", lambda e: errors.append(str(e)))
    await page.goto(APP)
    await page.click("#drop [data-click=sample]")
    cdp = await phone.new_cdp_session(page)

    async def swipe(a, b):
        await cdp.send("Input.dispatchTouchEvent", {"type": "touchStart", "touchPoints": [{"x": a[0], "y": a[1]}]})
        for i in range(1, 9):
            await cdp.send("Input.dispatchTouchEvent", {"type": "touchMove", "touchPoints": [{"x": a[0] + (b[0] - a[0]) * i / 8, "y": a[1] + (b[1] - a[1]) * i / 8}]})
        await cdp.send("Input.dispatchTouchEvent", {"type": "touchEnd", "touchPoints": []})
        await page.wait_for_timeout(500)

    await swipe(await centre(await cell("C3028", 40)), await centre(await cell("C0001", 20)))
    check(await page.evaluate(count) == 96, "a swipe over unselected cores adds nothing")
    await page.evaluate("main.scrollTop = 0")
    await page.wait_for_timeout(300)
    source = await centre(await cell("C3028", 10))
    await page.touchscreen.tap(*source)
    await page.wait_for_timeout(300)
    check(await page.evaluate("!!pinned && !!pinned.key"), "tap selects a core")
    await swipe(source, await centre(await cell("C0001", 30)))
    check(await page.evaluate(count) == 97, "touch drag from a selected core adds a splice")
    await page.touchscreen.tap(*source)
    await page.wait_for_timeout(300)
    await page.touchscreen.tap(*source)
    await page.wait_for_timeout(300)
    check(await page.evaluate("pinned") is None, "tapping the core again releases it")
    await page.touchscreen.tap(*await point(3, .3))
    await page.wait_for_timeout(300)
    await page.locator(".del[data-id='3']").tap()
    await page.wait_for_timeout(300)
    check(await page.evaluate(count) == 96, "touch delete")

    async def press(at, ms=900):
        await cdp.send("Input.dispatchTouchEvent", {"type": "touchStart", "touchPoints": [{"x": at[0], "y": at[1]}]})
        await page.wait_for_timeout(ms)
        await cdp.send("Input.dispatchTouchEvent", {"type": "touchEnd", "touchPoints": []})
        await page.wait_for_timeout(700)

    menu = page.locator("#ctx")
    await page.evaluate("pinned = null; render(); main.scrollTop = 0")
    await page.wait_for_timeout(300)
    await press(await centre(page.locator(".edit[data-edit=colHead]").first))
    check(await menu.is_visible() and await page.locator("#ctx button").count() == 4, "long press on a heading opens the column menu")
    check(await page.locator("#editor").count() == 0 or await page.locator("#editor").is_hidden(), "long press does not open the editor")
    await page.screenshot(path=SHOTS / "menu_touch.png")
    await menu.get_by_role("menuitem", name="Add information column").tap()
    await page.wait_for_timeout(500)
    check(await page.evaluate("state.model.columns.length") == 2, "tap a menu item after a long press")
    await page.evaluate("closeEditor(false)")
    await press(await centre(await cell("C3028", 12, 0)))
    check(await menu.is_visible() and await page.evaluate(count) == 96 and await page.evaluate("pinned") is None, "long press on a core only opens the menu")
    await page.touchscreen.tap(*await point(8, .5))
    await page.wait_for_timeout(700)
    check(await menu.is_hidden() and await page.evaluate("pinned") is None, "tap outside closes the menu only")
    await page.touchscreen.tap(*await point(8, .5))
    await page.wait_for_timeout(300)
    check(await page.evaluate("pinned && pinned.id") == 8, "next tap works")
    await page.evaluate("pinned = null; render()")
    # Long press, close from the keyboard, then an ordinary tap must not be swallowed
    await press(await centre(await cell("C3028", 14, 0)))
    await page.keyboard.press("Escape")
    check(await menu.is_hidden(), "Escape closes a menu opened by touch")
    await page.touchscreen.tap(*await centre(await cell("C3028", 30, 0)))
    await page.wait_for_timeout(300)
    check(await page.evaluate("!!pinned"), "tap after a long press is not lost")
    await page.evaluate("pinned = null; render()")
    await press(await point(5, .5))
    check(await menu.is_visible() and await page.evaluate(count) == 96, "long press on a line opens the menu")
    await page.keyboard.press("Escape")
    await swipe((410, 800), (410, 300))
    check(await menu.is_hidden(), "scrolling does not open the menu")

    await page.evaluate("addColumn(state.model, 'Two'); state.history = []; main.scrollTop = 0; render()")
    await page.wait_for_timeout(300)
    order = "() => state.model.columns.map(c => c.head)"
    heads = page.locator(".edit[data-edit=colHead]")
    first = await page.evaluate(order)
    a, b = await heads.nth(0).bounding_box(), await heads.nth(1).bounding_box()
    start = (a["x"] + a["width"] / 2, a["y"] + a["height"] / 2)
    await swipe(start, (b["x"] + b["width"] * .8, start[1] - 60))
    swapped = [first[1], first[0], *first[2:]]
    check(await page.evaluate(order) == swapped, f"touch drag moves a column {await page.evaluate(order)}")
    check(await page.evaluate("main.scrollTop") == 0 and await menu.is_hidden(), "and does not scroll or open the menu")
    await page.evaluate("main.scrollTop = 200")
    await page.wait_for_timeout(300)
    await page.evaluate("main.scrollTop = 0")
    await page.wait_for_timeout(300)
    await press(await centre(heads.first))
    check(await menu.is_visible() and await page.evaluate(order) == swapped, "long press on a movable heading opens the menu")
    await page.keyboard.press("Escape")
    await page.touchscreen.tap(*await centre(heads.first))
    await page.wait_for_timeout(300)
    check(await page.locator("#editor").is_visible(), "tap still edits a movable heading")
    await page.evaluate("closeEditor(false)")
    await swipe((410, 800), (410, 500))
    check(await page.evaluate("main.scrollTop") > 100, "the drawing still scrolls by swiping")
    await phone.close()


async def main():
    SHOTS.mkdir(parents=True, exist_ok=True)
    work = pathlib.Path(tempfile.mkdtemp())
    csv = work / "TL000_JP1 two cables.csv"
    rows = ["Cable A Designation,Cable A Core No.,Cable B Designation,Cable B Core No."]
    rows += [f"C1,{n},C2,{n}" for n in range(1, 25)] + ["C3,1-12,C4,1-12", "C1,x,C2,1"]
    csv.write_text("\n".join(rows))
    async with async_playwright() as p:
        browser = await p.chromium.launch()
        page = await browser.new_page(viewport={"width": 1920, "height": 1080}, accept_downloads=True)
        errors = []
        page.on("pageerror", lambda e: errors.append(str(e)))
        page.on("console", lambda m: m.type == "error" and errors.append(m.text))
        page.on("dialog", lambda d: asyncio.ensure_future(d.accept()))
        await page.goto(APP)
        await page.screenshot(path=SHOTS / "empty.png")
        await page.click("#drop [data-click=sample]")
        for w, h in [(1920, 1080), (1366, 768), (1024, 768), (800, 600), (390, 844)]:
            await page.set_viewport_size({"width": w, "height": h})
            await page.wait_for_timeout(400)
            check(max(await overflow(page)) <= 0, f"no sideways scroll at {w}px")
            await page.screenshot(path=SHOTS / f"w{w}.png")
        await page.set_viewport_size({"width": 1366, "height": 768})
        await page.wait_for_timeout(400)

        await page.click("#panelBtn")
        await page.wait_for_timeout(400)
        check(max(await overflow(page)) <= 0, "refits when the panel opens")
        await page.screenshot(path=SHOTS / "panel.png")
        await page.click("#panelClose")
        await page.wait_for_timeout(400)

        await page.select_option(".toolbar [data-pref=view]", "page")
        fits = await page.evaluate("() => { const m = main.getBoundingClientRect(), s = document.querySelector('.sheet').getBoundingClientRect(); return s.bottom <= m.bottom + 1 && s.right <= m.right + 1; }")
        check(fits, "whole sheet visible")
        await page.screenshot(path=SHOTS / "page.png")
        await page.select_option(".toolbar [data-pref=view]", "width")

        await page.locator(".cell.info[data-name=C0001][data-core='10']").click()
        await page.fill("#editor", "EDITED")
        await page.press("#editor", "Enter")
        check(await page.locator("#sheets svg text", has_text="EDITED").count() == 2, "information edit shows on both sides")
        await page.locator(".hit").nth(40).hover(position={"x": 5, "y": 1}, force=True)

        await page.locator(".edit[data-edit=title]").click(position={"x": 30, "y": 8})
        await page.fill("#editor", "New plan title")
        await page.press("#editor", "Enter")
        check(await page.input_value("#title") == "New plan title" and await page.locator("#sheets text", has_text="New plan title").count() == 1, "title edited in diagram")
        await page.locator(".edit[data-name=C3028]").click()
        await page.screenshot(path=SHOTS / "editing.png")
        await page.fill("#editor", "C4444")
        await page.locator("#counts").click()  # clicking away saves
        check(await page.locator(".edit[data-name=C4444]").count() == 1, "cable renamed in diagram")
        await page.locator(".edit[data-name=C0001]").focus()
        await page.keyboard.press("Enter")
        await page.fill("#editor", "C5555")
        await page.press("#editor", "Escape")
        check(await page.locator(".edit[data-name=C0001]").count() == 1, "Escape cancels")
        await page.locator(".edit[data-name=C0001]").click()
        await page.fill("#editor", "C4444")  # already used: alert, no change
        await page.press("#editor", "Enter")
        check(await page.locator(".edit[data-name=C0001]").count() == 1, "duplicate name refused")
        await page.locator(".edit[data-edit=colHead]").first.click()
        await page.fill("#editor", "Circuit")
        await page.press("#editor", "Enter")
        check(await page.locator("#sheets text", has_text="Circuit").count() == 2 and await page.evaluate("state.model.columns[0].head") == "Circuit", "heading edited on both sides")
        async with page.expect_download() as info:
            await page.evaluate("saveCsv()")
        saved = pathlib.Path(await (await info.value).path()).read_text(encoding="utf-8-sig")
        check("C4444" in saved and "C3028" not in saved and "Circuit" in saved, "CSV keeps edits")

        for item in ["pngOut", "svgOut", "csvOut", "template"]:
            await page.click("#exportBtn")
            async with page.expect_download() as info:
                await page.click("#" + item)
            check(pathlib.Path(await (await info.value).path()).stat().st_size > 100, item + " download")

        await page.evaluate("preparePrint()")
        await page.pdf(path=SHOTS / "print.pdf", prefer_css_page_size=True, print_background=True)

        await page.click("#settingsBtn")
        for tab in ["general", "diagram", "appearance", "access", "data", "about"]:
            await page.click(f"[data-tab={tab}]")
            await page.screenshot(path=SHOTS / f"set_{tab}.png")
        await page.click("[data-tab=appearance]")
        await page.click("[data-cat=dark]")
        await page.click("[data-theme-pick=midnight]")
        await page.screenshot(path=SHOTS / "set_midnight.png")
        await page.fill("#ctName", "My <test> theme")
        await page.click("#ctNew")
        check(await page.evaluate("prefs.custom.length") == 1, "custom theme saved")
        await page.locator("#builder").screenshot(path=SHOTS / "builder.png")
        async with page.expect_download() as info:
            await page.click("#ctExport")
        theme_file = await (await info.value).path()
        await page.set_input_files("#ctFile", theme_file)
        await page.wait_for_function("prefs.custom.length === 2")
        await page.click("#ctDelete")
        check(await page.evaluate("prefs.custom.length") == 1, "custom theme deleted")
        await page.click("[data-cat=all]")
        await page.click("[data-theme-pick=midnight]")
        await page.keyboard.press("Escape")
        check(not await page.evaluate("settings.open"), "Escape closes settings")
        await page.screenshot(path=SHOTS / "dark.png")

        await page.reload()
        if await page.evaluate("prefs.themeId") != "midnight":
            await page.reload()  # Chromium sometimes serves old storage to the first reload of a file:// page
        check(await page.evaluate("prefs.themeId") == "midnight", "theme persists")
        await page.set_input_files("#file", str(csv))
        await page.wait_for_selector("#sheets svg")
        check(await page.input_value("#title") == "TL000/JP1 two cables", "csv title")
        check(await page.locator(".splice").count() == 36, "csv splices")
        check(await page.is_visible("#notice"), "bad row reported")
        await page.select_option(".toolbar [data-pref=layout]", "pair")
        check(await page.locator(".sheet").count() == 2, "sheet per pair")
        await page.screenshot(path=SHOTS / "csv.png")

        await page.set_viewport_size({"width": 390, "height": 844})
        await page.wait_for_timeout(400)
        await page.click("#settingsBtn")
        await page.click("[data-tab=appearance]")
        await page.screenshot(path=SHOTS / "mobile_settings.png")
        await interaction(browser, work, errors)
        await editing(browser, work, errors)
        check(not errors, "no page errors: " + "; ".join(errors))
        await browser.close()
    print("Screenshots in", SHOTS)
    print("BROWSER TEST " + ("FAILED" if failures else "PASSED"))
    sys.exit(1 if failures else 0)


asyncio.run(main())
