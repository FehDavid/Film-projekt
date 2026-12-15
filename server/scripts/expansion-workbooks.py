"""Prepare and validate the manual synopsis batches without database access."""

import argparse
import json
import re
import sys
import unicodedata
from collections import Counter, defaultdict
from pathlib import Path
from uuid import uuid4
from xml.etree import ElementTree as ET
from zipfile import BadZipFile, ZIP_DEFLATED, ZipFile

OUTPUT = Path(__file__).resolve().parents[2] / "outputs"
TEMPLATE = OUTPUT / "filmest-synopsis-2026-12-03" / "Filmest-hianyzo-filmleirasok.xlsx"
RANKED = json.loads((OUTPUT.parent / "shared/letterboxd-500.json").read_text(encoding="utf-8"))
OMITTED = set(json.loads(Path(__file__).with_name("expansion-omissions.json").read_text(encoding="utf-8")))
SHEET = "xl/worksheets/sheet1.xml"
LINKS = "xl/worksheets/_rels/sheet1.xml.rels"
STRINGS = "xl/sharedStrings.xml"
BOOK = "xl/workbook.xml"
MAIN = "{http://schemas.openxmlformats.org/spreadsheetml/2006/main}"
ET.register_namespace("r", "http://schemas.openxmlformats.org/officeDocument/2006/relationships")
HEADERS = ["Filmcím", "Év", "IMDb-azonosító", "Magyar leírás"]


def batches(directory):
    movies = json.loads((directory / "selection.json").read_text(encoding="utf-8-sig"))
    if not isinstance(movies, list):
        raise ValueError("Expected a list in selection.json")
    selected = {}
    for index, movie in enumerate(movies, 1):
        imdb, title, year = movie["imdbId"], movie["title"], movie["year"]
        if (not isinstance(imdb, str) or not re.fullmatch(r"tt[0-9]{7,62}", imdb)
                or imdb in selected or not isinstance(year, int) or (year < 1990 and RANKED.get(imdb) != year)
                or not isinstance(title, str) or not title.strip() or re.search(r"[\x00-\x1f]", title)):
            raise ValueError(f"Invalid or duplicate movie at position {index} in selection.json")
        selected[imdb] = (title, str(year))
    items = list(selected.items())
    groups = {}
    for name, start, end in (("01", 0, 1000), ("02", 1000, 2000),
                             ("03", 2000, 3004), ("cserek", 3004, len(items))):
        if start < end <= len(items):
            groups[name] = dict(items[start:end])
    if not groups:
        raise ValueError(f"Only {len(items)} eligible movies. The first batch requires 1000.")
    return groups


def xml(part):
    ET.register_namespace("", part.tag[1:].split("}")[0])
    return ET.tostring(part, encoding="utf-8", xml_declaration=True)


def write_batch(path, name, batch):
    with ZipFile(TEMPLATE) as template:
        parts = {key: template.read(key) for key in template.namelist()}
    sheet, links, strings, book = (ET.fromstring(parts[key]) for key in (SHEET, LINKS, STRINGS, BOOK))
    data = sheet.find(MAIN + "sheetData")
    count, end = len(batch), 6 + len(batch)
    if end > len(data):
        raise ValueError("Batch exceeds template capacity")
    del data[end:]
    del sheet.find(MAIN + "hyperlinks")[count:]
    del links[count:]
    del strings[7:]
    strings[1][0].text = "A sárga oszlopba írj filmenként 1–2 rövid, spoilermentes magyar mondatot, legfeljebb 320 karakterben."
    label = "Cserefilmek" if name == "cserek" else f"{int(name)}. rész"
    strings[2][0].text = f"Filmest   {label}   {count} film"
    indexes = {item[0].text: i for i, item in enumerate(strings)}

    def text_index(value):
        if value not in indexes:
            indexes[value] = len(strings)
            ET.SubElement(ET.SubElement(strings, MAIN + "si"), MAIN + "t").text = value
        return str(indexes[value])

    for i, (imdb, (title, year)) in enumerate(batch.items()):
        row = data[i + 6]
        row[0][0].text = text_index(title)
        row[1][0].text = year
        row[2][0].text = text_index(imdb)
        links[i].set("Target", f"https://www.imdb.com/title/{imdb}/")
    strings.set("count", str(7 + count * 2))
    strings.set("uniqueCount", str(len(strings)))
    sheet.find(MAIN + "dimension").set("ref", f"A1:D{end}")
    sheet.find(MAIN + "autoFilter").set("ref", f"A6:D{end}")
    book.find(".//" + MAIN + "definedName").text = f"'Hiányzó leírások'!$A$6:$D${end}"
    parts.update({SHEET: xml(sheet), LINKS: xml(links), STRINGS: xml(strings), BOOK: xml(book)})
    with ZipFile(path, "x", ZIP_DEFLATED) as archive:
        for part, content in parts.items():
            archive.writestr(part, content)


def read_rows(path):
    with ZipFile(path) as archive:
        files = archive.namelist()
        if (len(set(files)) != len(files) or sum(f.file_size for f in archive.infolist()) > 16_000_000
                or [p for p in files if re.fullmatch(r"xl/worksheets/[^/]+\.xml", p)] != [SHEET]):
            raise ValueError(f"{path.name} must contain one worksheet and fit within 16 MB uncompressed")

        def read_xml(key):
            content = archive.read(key)
            if b"<!DOCTYPE" in content or b"\0" in content:
                raise ValueError(f"Unsupported XML in {path.name}")
            return ET.fromstring(content)

        def text(node):
            return "".join(t.text or "" for t in node.iter(MAIN + "t"))

        strings = [text(si) for si in read_xml(STRINGS)] if STRINGS in files else []
        sheet = read_xml(SHEET)
    if sheet.find(".//" + MAIN + "f") is not None:
        raise ValueError(f"Formulas are not allowed in {path.name}")
    rows = {}
    for row in sheet.find(MAIN + "sheetData"):
        number = int(row.get("r"))
        if number < 6:
            continue
        cells = {}
        for cell in row.findall(MAIN + "c"):
            ref = cell.get("r", "")
            kind = cell.get("t", "n")
            value = cell.findtext(MAIN + "v", "")
            if kind == "inlineStr":
                value = text(cell)
            elif kind == "s" and value.isdigit() and int(value) < len(strings):
                value = strings[int(value)]
            elif kind not in ("n", "str") or (kind == "n" and value and not ref.startswith("B")):
                raise ValueError(f"Invalid cell type in {path.name} {ref}")
            if not value:
                continue
            if not re.fullmatch(f"[A-D]{number}", ref) or ref[0] in cells:
                raise ValueError(f"Unexpected cell {path.name} {ref}")
            cells[ref[0]] = value
        if cells:
            if number in rows:
                raise ValueError(f"Duplicate row in {path.name} {number}")
            rows[number] = [cells.get(key, "") for key in "ABCD"]
    if rows.pop(6, None) != HEADERS:
        raise ValueError(f"Invalid headers in {path.name}")
    return rows


def check_batch(path, groups, filled=True):
    rows = read_rows(path)
    ids = {row[2] for row in rows.values()}
    group = next((key for key, group in groups.items() if group.keys() == ids), None)
    if group is None or len(ids) != len(rows):
        raise ValueError(f"{path.name} contains unknown, missing or duplicate IMDb IDs")
    result, errors = {}, []
    for number, (title, year, imdb, description) in rows.items():
        if filled and imdb in OMITTED:
            continue
        if groups[group][imdb] != (title, year):
            errors.append(f"Title or year mismatch in row {number} ({imdb})")
        description = " ".join(description.split())
        if filled and (not description or len(description) > 320 or re.search(r"[<>]|^=", description)
                       or description.casefold().rstrip(".") in {"n/a", "todo", "skip", "nincs leírás", "kitöltendő"}
                       or not any(c.isalpha() for c in description)):
            errors.append(f"Check the description in D{number} ({imdb})")
        result[imdb] = description
    if errors:
        raise ValueError(f"{path.name} ({len(errors)} issues)\n" + "\n".join(errors[:20]))
    return group, result


def export_batches(directory, groups):
    for name, batch in groups.items():
        path = directory / f"Filmest-filmleirasok-{name}.xlsx"
        if not path.exists():
            # Windows keeps a private temporary directory's ACL on rename.
            # Stage beside the workbook so the desktop Excel user inherits access.
            staged = directory / f".{path.name}.{uuid4().hex}.tmp"
            try:
                write_batch(staged, name, batch)
                check_batch(staged, {name: batch}, filled=False)
                staged.rename(path)
            finally:
                staged.unlink(missing_ok=True)
        else:
            check_batch(path, {name: batch}, filled=False)
        print(f"{path} ({len(batch)})")


def check_duplicates(descriptions):
    seen, words, matches = {}, {}, defaultdict(list)
    for imdb, text in descriptions.items():
        normalized = unicodedata.normalize("NFC", text).casefold()
        if normalized in seen:
            raise ValueError(f"Duplicate descriptions for {seen[normalized]} and {imdb}")
        seen[normalized] = imdb
        tokens = set(re.findall(r"\w+", normalized))
        overlap = Counter(other for word in tokens for other in matches[word])
        for other, common in overlap.items():
            if common >= 5 and common / (len(tokens) + words[other] - common) >= 0.8:
                print(f"Review similar descriptions for {imdb} and {other}", file=sys.stderr)
        words[imdb] = len(tokens)
        for token in tokens:
            matches[token].append(imdb)


def import_batches(directory, groups, files):
    path = directory / "descriptions.json"
    saved = json.loads(path.read_text(encoding="utf-8")) if path.exists() else {}
    if not isinstance(saved, dict) or saved.keys() - {imdb for group in groups.values() for imdb in group}:
        raise ValueError("Existing descriptions do not match the current selection")
    for imdb in OMITTED:
        saved.pop(imdb, None)
    imported = set()
    for file in files:
        key, batch = check_batch(file, groups)
        if key in imported:
            raise ValueError(f"Batch {key} was submitted twice")
        imported.add(key)
        saved.update(batch)
    check_duplicates(saved)
    # Inherit the same Windows permissions as the exported workbooks.
    staged = directory / f".{path.name}.{uuid4().hex}.tmp"
    stream = staged.open("x", encoding="utf-8")
    try:
        with stream:
            json.dump(saved, stream, ensure_ascii=False, indent=2)
            stream.write("\n")
        staged.replace(path)
    finally:
        staged.unlink(missing_ok=True)
    print(f"{len(saved)} validated descriptions in {path}")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("command", choices=("export", "import"))
    parser.add_argument("files", nargs="*", type=Path)
    parser.add_argument("--directory", type=Path, default=OUTPUT / "catalog-5000")
    args = parser.parse_intermixed_args()
    if (args.command == "import") != bool(args.files):
        parser.error("Only import requires one or more filled .xlsx files")
    try:
        groups = batches(args.directory)
        if args.command == "export":
            export_batches(args.directory, groups)
        else:
            import_batches(args.directory, groups, args.files)
    except (ValueError, OSError, TypeError, KeyError, BadZipFile, ET.ParseError) as error:
        parser.error(str(error))
