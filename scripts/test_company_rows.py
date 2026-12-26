"""Synthetic owner releases only. No database or site build."""
import csv
import runpy
import tempfile
import unittest
from pathlib import Path


attach = runpy.run_path(str(Path(__file__).with_name("company_rows.py")))["attach_company_rows"]
public_records = runpy.run_path(str(Path(__file__).with_name("site_tables.py")))["public_records"]

HEADER = ["ENROLLMENT ID", "ASSOCIATE ID - OWNER", "TYPE - OWNER", "ORGANIZATION NAME - OWNER",
          "ROLE CODE - OWNER", "ROLE TEXT - OWNER", "PERCENTAGE OWNERSHIP", "ASSOCIATION DATE - OWNER"]


class CompanyRows(unittest.TestCase):
    def setUp(self):
        tmp = tempfile.TemporaryDirectory()
        self.addCleanup(tmp.cleanup)
        self.root = Path(tmp.name)
        self.files = [{"ds": "Hospice All Owners", "name": "a..csv"}, {},
                      {"ds": "HHA All Owners", "name": "b.csv"}]
        self.base = ["E", "001", "O", "Café,\n Inc", "35", "OWNER", " 50 ", "1/2/2020"]
        self.alias = ["E", "002", "O", "OTHER", *self.base[4:]]
        self.write(0, [self.base, ["E", "002", "I", *self.alias[3:]], ["X", *self.alias[1:]],
                       self.alias, self.base, ["E", "001", "O", "FORMER", *self.base[4:]]])
        self.write(2, [["E", "003", "O", *self.alias[3:]], self.alias,
                       [*self.alias[:4], "43", "CONTROL", "", ""]])
        common = ("35", "OWNER", "50", "2020-01-02")
        originals = {("001", *common, "CAFÉ, INC"): [0, 0],
                     ("002", *common, "OTHER"): [2, 0],
                     ("001", *common, "FORMER"): [0],
                     ("002", "43", "CONTROL", None, None, "OTHER"): [2]}
        self.graph = {"merged_ids": {"o1": [{"cms_id": "2"}], "p1": [{"cms_id": "2"}]},
                      "links": {("o1", "E"): {"recs": originals}},
                      "iso": lambda s: {"1/2/2020": "2020-01-02", "": None}[s]}
        self.records = []
        for raw, releases in originals.items():
            rec = dict(zip(("aid", "code", "role", "pct", "assoc", "nm"), raw))
            self.records.append({**{k: v for k, v in rec.items() if v}, "f": sorted(set(releases))})

    def write(self, index, rows):
        folder = self.root / "data/raw" / ("hist_hha_owners" if index else "hist_hospice_owners")
        folder.mkdir(parents=True, exist_ok=True)
        with (folder / self.files[index]["name"]).open("w", encoding="cp1252", newline="") as stream:
            csv.writer(stream).writerows([HEADER, *rows])

    def apply(self, records):
        edge = {"from": "o1@solo-E", "to": "E", "recs": records}
        attach(self.root, self.graph, {"solo-E": [edge]}, self.files)

    def test_public_union_in_source_order_without_private_fields(self):
        records = public_records(self.records)
        self.apply(records)
        self.assertEqual(records, [
            {"code": "35", "role": "OWNER", "pct": "50", "assoc": "2020-01-02",
             "f": [0, 2], "csv_rows": {"0": [1, 4, 5, 6], "2": [2]}},
            {"code": "43", "role": "CONTROL", "f": [2], "csv_rows": {"2": [3]}}])

    def test_private_separates_ids_and_spellings_even_without_names(self):
        for listed in (True, False):
            records = [dict(r) for r in self.records]
            if not listed:
                for rec in records:
                    del rec["nm"]
            self.apply(records)
            self.assertEqual([r["csv_rows"] for r in records],
                             [{"0": [1, 5]}, {"0": [4], "2": [2]}, {"0": [6]}, {"2": [3]}])

    def test_skip_people_tokens_and_unmerged(self):
        records = public_records(self.records)
        edges = [{"from": key, "to": "E", "recs": records}
                 for key in ("p1@g", "o2@g", "o1", "o1@", "o1@g@x", "entity-123", "o1x@g")]
        attach(self.root, self.graph, {"g": edges}, self.files)
        self.assertEqual(records, public_records(self.records))

    def test_missing_duplicate_or_alias_fails_even_if_release_still_matches(self):
        for rows in ([self.base, self.alias], [self.base, self.base]):
            self.write(0, [*rows, ["E", "001", "O", "FORMER", *self.base[4:]]])
            records = public_records(self.records)
            with self.assertRaisesRegex(ValueError, "count mismatch in file 0"):
                self.apply(records)
            self.assertEqual(records, public_records(self.records))

    def test_missing_release_fails(self):
        records = public_records(self.records)
        records[0]["f"].append(1)
        with self.assertRaisesRegex(ValueError, "Missing company CSV rows"):
            self.apply(records)

    def test_missing_graph_link_fails_without_exposing_ids(self):
        self.graph["links"].clear()
        with self.assertRaisesRegex(ValueError, "^Missing original company records$"):
            self.apply(public_records(self.records))


if __name__ == "__main__":
    unittest.main()
