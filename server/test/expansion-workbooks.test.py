import json
import runpy
import unittest
from unittest.mock import patch
from pathlib import Path
from tempfile import TemporaryDirectory
from xml.etree import ElementTree as ET
from zipfile import ZipFile

code = runpy.run_path(str(Path(__file__).resolve().parents[1] / "scripts/expansion-workbooks.py"))
sheet_xml, main = code["SHEET"], code["MAIN"]


def fill(source, output, change=None):
    with ZipFile(source) as archive:
        parts = {key: archive.read(key) for key in archive.namelist()}
    sheet = ET.fromstring(parts[sheet_xml])
    data = sheet.find(main + "sheetData")
    rows = data[6:]
    for row in rows:
        cell = row[3]
        cell.set("t", "inlineStr")
        node = ET.SubElement(cell, main + "is")
        ET.SubElement(node, main + "t").text = f"A ház titka {source.stem} {row.get('r')}."
    if change:
        change(rows)
    data[6:] = reversed(rows)
    parts[sheet_xml] = code["xml"](sheet)
    with ZipFile(output, "w") as archive:
        for key, content in parts.items():
            archive.writestr(key, content)


class ExpansionWorkbooks(unittest.TestCase):
    def setUp(self):
        temp = TemporaryDirectory()
        self.addCleanup(temp.cleanup)
        self.root = Path(temp.name)
        self.movies = [{"title": f"Ősz & tél {i}", "year": 2001, "imdbId": f"tt{i:07d}"} for i in range(1, 3007)]
        self.first = self.root / "Filmest-filmleirasok-01.xlsx"
        self.descriptions = self.root / "descriptions.json"

    def selection(self, count):
        (self.root / "selection.json").write_text(json.dumps(self.movies[:count]), encoding="utf-8")
        return code["batches"](self.root)

    def test_import_discards_saved_and_incoming_omissions_without_shifting_batches(self):
        self.movies[0]["imdbId"] = "tt2011232"
        self.movies[2000]["imdbId"] = "tt0318034"
        groups = self.selection(3004)
        third = self.root / "third.xlsx"
        code["write_batch"](third, "03", groups["03"])
        filled = self.root / "filled.xlsx"
        fill(third, filled)
        self.descriptions.write_text(json.dumps({"tt2011232": "Old", "tt0000002": "Keep"}))
        groups["03"]["tt0318034"] = ("Other", "2002")
        code["import_batches"](self.root, groups, [filled])
        result = json.loads(self.descriptions.read_text(encoding="utf-8"))
        self.assertEqual(set(result), (set(groups["03"]) - {"tt0318034"}) | {"tt0000002"})
        self.assertEqual(result["tt0000002"], "Keep")

    def test_export_stages_in_destination_and_cleans_up_failed_validation(self):
        groups = self.selection(1000)
        def reject(staged, *args, **kwargs):
            self.assertEqual(staged.parent, self.root)
            self.assertTrue(staged.is_file())
            raise ValueError("rejected")

        with patch.dict(code["export_batches"].__globals__, check_batch=reject):
            with self.assertRaisesRegex(ValueError, "rejected"):
                code["export_batches"](self.root, groups)
        self.assertEqual(list(self.root.iterdir()), [self.root / "selection.json"])

    def test_export_keeps_template_anchors_links_and_existing_work(self):
        with self.assertRaisesRegex(ValueError, "1000"):
            self.selection(999)
        code["export_batches"](self.root, self.selection(1234))
        self.assertEqual(list(self.root.glob("*.xlsx")), [self.first])
        with ZipFile(self.first) as archive:
            sheet = ET.fromstring(archive.read(sheet_xml))
            self.assertEqual(sheet.find(main + "autoFilter").get("ref"), "A6:D1006")
            self.assertEqual(sheet.find(".//" + main + "pane").get("ySplit"), "6")
            self.assertEqual(sheet.find(main + "sheetData")[-1][3].get("s"), "9")
            self.assertIn(b"$D$1006", archive.read(code["BOOK"]))
            links = ET.fromstring(archive.read(code["LINKS"]))
            self.assertEqual(len(links), 1000)
            self.assertEqual(links[-1].get("Target"), "https://www.imdb.com/title/tt0001000/")
        fill(self.first, self.first)
        completed = self.first.read_bytes()
        groups = self.selection(3006)
        code["export_batches"](self.root, groups)
        self.assertEqual(self.first.read_bytes(), completed)
        files = sorted(self.root.glob("*.xlsx"))
        self.assertEqual([len(code["read_rows"](f)) for f in files], [1000, 1000, 1004, 2])
        code["import_batches"](self.root, groups, [self.first])
        for file in files[1:]:
            fill(file, file)
        code["import_batches"](self.root, groups, files[1:])
        descriptions = json.loads(self.descriptions.read_text(encoding="utf-8"))
        self.assertEqual(len(descriptions), 3006)
        self.assertEqual(descriptions["tt0000001"], "A ház titka Filmest-filmleirasok-01 7.")

    def test_bad_returns_do_not_replace_valid_descriptions(self):
        groups = self.selection(3006)
        batch = self.root / "batch.xlsx"
        returned = self.root / "returned.xlsx"
        code["write_batch"](batch, "cserek", groups["cserek"])
        fill(batch, returned)
        code["import_batches"](self.root, groups, [returned])
        previous = self.descriptions.read_bytes()
        def fail_replace(staged, target):
            self.assertEqual(staged.parent, target.parent)
            raise PermissionError("locked")

        with patch.object(Path, "replace", fail_replace):
            with self.assertRaisesRegex(PermissionError, "locked"):
                code["import_batches"](self.root, groups, [returned])
        self.assertEqual(self.descriptions.read_bytes(), previous)
        self.assertEqual(list(self.root.glob("*.tmp")), [])
        for error, change in [
            ("duplicate IMDb", lambda r: setattr(r[1][2][0], "text", r[0][2][0].text)),
            ("unknown", lambda r: setattr(r[0][2][0], "text", "0")),
            ("missing", lambda r: r.pop()),
            ("Title", lambda r: setattr(r[0][0][0], "text", "0")),
            ("year", lambda r: setattr(r[0][1][0], "text", "2002")),
            ("Formulas", lambda r: ET.SubElement(r[0][3], main + "f")),
            ("description", lambda r: setattr(r[0][3][0][0], "text", " ")),
            ("description", lambda r: setattr(r[0][3][0][0], "text", "N/A")),
            ("description", lambda r: setattr(r[0][3][0][0], "text", "É" * 321)),
            ("Duplicate descriptions", lambda r: setattr(r[0][3][0][0], "text", r[1][3][0][0].text)),
        ]:
            with self.subTest(error=error):
                fill(batch, returned, change)
                with self.assertRaisesRegex(ValueError, error):
                    code["import_batches"](self.root, groups, [returned])
                self.assertEqual(self.descriptions.read_bytes(), previous)

    def test_selection_rejects_duplicate_ids(self):
        self.movies[999] = self.movies[0]
        with self.assertRaisesRegex(ValueError, "duplicate"):
            self.selection(1000)

    def test_rejects_duplicate_files_and_changed_exports(self):
        groups = self.selection(3006)
        file = self.root / "Filmest-filmleirasok-cserek.xlsx"
        code["write_batch"](file, "cserek", groups["cserek"])
        fill(file, file)
        with self.assertRaisesRegex(ValueError, "twice"):
            code["import_batches"](self.root, groups, [file, file])
        self.assertFalse(self.descriptions.exists())
        self.movies[-1]["year"] = 1998
        changed = self.selection(3006)
        with self.assertRaisesRegex(ValueError, "year mismatch"):
            code["export_batches"](self.root, {"cserek": changed["cserek"]})


if __name__ == "__main__":
    unittest.main()
