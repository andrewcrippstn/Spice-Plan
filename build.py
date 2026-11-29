#!/usr/bin/env python3
"""Build the single-file app: src/ (+ assets/) -> dist/<name>.html. Standard library only."""
import argparse, base64, datetime, mimetypes, os, re, sys, tempfile
from pathlib import Path

NAME = "splice-plan-v8"
TIMEZONE = "Australia/Hobart"
ROOT = Path(__file__).resolve().parent
FORMAT = "%Y-%m-%d %H:%M:%S"


def fail(message):
    sys.exit("BUILD ERROR: " + message)


def now_stamp():
    try:
        from zoneinfo import ZoneInfo
        return datetime.datetime.now(ZoneInfo(TIMEZONE)).strftime(FORMAT)
    except Exception:  # no time zone database (Windows without tzdata): use the PC's local time
        return datetime.datetime.now().strftime(FORMAT)


def read(rel):
    return (ROOT / rel).read_text(encoding="utf-8")


def replace_line(text, marker, line):
    pattern = re.compile(r"^const %s\s*=.*;\s*// %s$" % (marker, marker), re.M)
    if len(pattern.findall(text)) != 1:
        fail("expected exactly one %s line in src/build-stamp.html" % marker)
    return pattern.sub(lambda _: line, text)


def inline_assets(text):
    """Replace __ASSET_NAME__ tokens with data URIs for assets/name.ext."""
    folder = ROOT / "assets"
    for path in sorted(folder.glob("*")) if folder.is_dir() else []:
        if path.name.startswith(".") or path.suffix == ".md":
            continue
        token = "__ASSET_%s__" % re.sub(r"[^A-Z0-9]", "_", path.stem.upper())
        mime = mimetypes.guess_type(path.name)[0] or "application/octet-stream"
        text = text.replace(token, "data:%s;base64,%s" % (mime, base64.b64encode(path.read_bytes()).decode()))
    left = re.findall(r"__ASSET_[A-Z0-9_]+__", text)
    if left:
        fail("no asset file for " + ", ".join(sorted(set(left))))
    return text


def build(stamp):
    try:
        datetime.datetime.strptime(stamp, FORMAT)
    except ValueError:
        fail("--stamp must look like YYYY-MM-DD HH:MM:SS")
    template = read("src/index.html")
    build_html = read("src/build-stamp.html").rstrip("\n")
    build_html = replace_line(build_html, "BUILD_STAMP", "const BUILD_STAMP   = '%s'; // BUILD_STAMP" % stamp)
    build_html = replace_line(build_html, "BUILD_VERSION", "const BUILD_VERSION = null; // BUILD_VERSION")
    css, js = read("src/style.css").rstrip("\n"), read("src/app.js").rstrip("\n")
    if re.search(r"</script", js, re.I):
        fail("src/app.js contains '</script'")
    if re.search(r"</style", css, re.I):
        fail("src/style.css contains '</style'")
    parts = {"{{CSS}}": css, "{{BUILD}}": build_html, "{{JS}}": js}
    for token in parts:
        if template.count(token) != 1:
            fail("placeholder %s must occur exactly once in src/index.html" % token)
    # One pass, so text inside an inlined file is never treated as a placeholder
    html = re.sub("|".join(map(re.escape, parts)), lambda m: parts[m.group(0)], template)
    return inline_assets(html)


def main():
    ap = argparse.ArgumentParser(description=__doc__)
    ap.add_argument("--stamp", help="force a build stamp (YYYY-MM-DD HH:MM:SS)")
    ap.add_argument("--out", default=str(ROOT / "dist" / (NAME + ".html")))
    args = ap.parse_args()
    stamp = args.stamp or now_stamp()
    html = build(stamp)
    out = Path(args.out)
    out.parent.mkdir(parents=True, exist_ok=True)
    handle, temp = tempfile.mkstemp(dir=out.parent, suffix=".tmp")
    try:
        with os.fdopen(handle, "w", encoding="utf-8", newline="\n") as f:
            f.write(html)
        os.chmod(temp, 0o644)
        os.replace(temp, out)
    finally:
        if os.path.exists(temp):
            os.remove(temp)
    print("Built %s (%d bytes)\nBuild stamp %s" % (out, out.stat().st_size, stamp))


if __name__ == "__main__":
    main()
