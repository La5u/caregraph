"""Small synthetic fixtures only; never opens the CMS database or runs the site build."""
from pathlib import Path
import runpy
import unittest

helpers = runpy.run_path(str(Path(__file__).with_name("site_tables.py")))
changes_for, make_catalog = helpers["changes_for"], helpers["make_catalog"]


class PublicTables(unittest.TestCase):
    def setUp(self):
        self.files = [{"ds": "Hospice Enrollments", "rel": d} for d in ("2024-01-01", "2024-04-01", "2024-07-01")]
        self.files += [{"ds": "Hospice All Owners", "rel": d} for d in ("2024-01-01", "2024-07-01")]
        self.files += [{"ds": "Revoked Medicare Providers and Suppliers", "rel": "2024-10-01"}]
        self.enr = {
            "O1": {"id": "O1", "name": "A CARE", "kind": "hospice", "state": "CA", "status": "active", "ef": [0, 1, 2], "paid": 50, "carrier": ["never publish"], "phone": "5551234567", "official_phone": "never publish"},
            "O2": {"id": "O2", "name": "B CARE", "kind": "hospice", "state": "CA", "status": "revoked", "ef": [1], "paid": 20, "rev_date": "2024-05-02"}}
        self.names = {"I1": "FIRST PERSON", "O9": "COMPANY", "a1": "1 MAIN ST", "a2": "2 MAIN ST"}
        self.links = {
            ("I1", "O1"): {"recs": {("0001", "34", "OWNER", None, None, "FIRST PERSON"): [3]}},
            ("O9", "O1"): {"recs": {("0009", "43", "CONTROL", None, None, "COMPANY"): [4]}},
            ("a1", "O1"): {"recs": {"1 MAIN ST SUITE a": [0, 1]}},
            ("a2", "O1"): {"recs": {"2 MAIN ST SUITE b": [2]}}}

    def test_dataset_calendars_and_gaps(self):
        events = changes_for(self.enr, self.links, self.files, self.names)
        added = next(e for e in events if e["event"] == "Owner/control added")
        self.assertEqual((added["before"], added["release"]), ("2024-01-01", "2024-07-01"))
        self.assertFalse(any(e["event"].startswith("Owner/control") and e["release"] == "2024-04-01" for e in events))
        self.assertEqual(len([e for e in events if e["event"] == "Owner/control removed"]), 1)
        self.assertTrue(any(e["event"] == "New enrollment" and e["id"] == "O2" for e in events))
        self.assertTrue(any(e["event"] == "Enrollment no longer listed" and e["id"] == "O2" for e in events))
        self.assertTrue(any(e["event"] == "Address moved" and "1 MAIN ST → 2 MAIN ST" == e["detail"] for e in events))
        rev = next(e for e in events if e["event"] == "Revocation")
        self.assertEqual(rev["release"], "2024-10-01")
        self.assertIn("Effective 2024-05-02", rev["detail"])

    def test_catalog_whitelist_and_all_enrollments(self):
        graph = {"enr": self.enr, "links": self.links, "names": self.names, "LATEST": "2024-07-01",
                 "addr_enr": {"a1": {"O1", "O2"}}, "addr_links": {
                     ("a1", "O1"): {"recs": {"1 MAIN ST SUITE a": [0, 1]}},
                     ("a1", "O2"): {"recs": {"1 MAIN ST STE B": [1]}}},
                 "MULTITENANT": {"1": {"what": "checked"}}, "virt_addr": {"a1"}, "bldg": {}}
        result = make_catalog(graph, self.files, {"O1": 1, "O2": "solo-O2"})
        self.assertEqual(len(result["agencies"]), 2)
        self.assertIsNone(result["agencies"][1]["group"])
        self.assertFalse(any("ind" in n for n in result["agencies"]))
        ind = {"agencies": {"hospice/123456": {"k": "hospice", "ind": ["new_biller"], "m": {}}}, "metrics": {}, "indicators": {"new_biller": {}}}
        self.enr["O1"]["ccn"] = "123456"
        result = make_catalog(graph, self.files, {"O1": 1, "O2": "solo-O2"}, ind)
        self.assertEqual(result["tables"]["indicator_counts"], {"new_biller": 1})
        self.assertFalse(any("ind" in n for n in result["agencies"]))
        self.assertFalse(any("carrier" in n or "official_phone" in n or "phone" in n for n in result["agencies"]))
        address = result["addresses"][0]
        self.assertEqual((address["ever"], address["current"], address["revoked"], address["paid"]), (2, 0, 1, 70))
        self.assertEqual(address["flags"], ["Multi-tenant checked", "Executive suite"])
        listings = result["a/" + address["id"]]
        self.assertEqual(listings[1]["address"], "1 MAIN ST STE B")
        self.assertEqual(result["agencies-first"], result["agencies"])

    def test_payment_identity_conflict_and_missing_amounts(self):
        summary = helpers["payment_summary"]
        a = dict(self.enr["O1"], ccn="000001", paid=20.21)
        b = dict(a, id="O2")
        c = dict(a, id="O3", kind="hha", paid=10.05)
        self.assertEqual(summary([a, b, c]), {"paid": 30.26, "paid_providers": 2})
        self.assertEqual(summary([dict(a, paid=None)]), {"paid": None, "paid_providers": 0})
        self.assertEqual(summary([dict(a, paid=0)]), {"paid": 0, "paid_providers": 1})
        with self.assertRaises(ValueError):
            summary([a, dict(b, paid=1)])

    def test_filing_checks_stay_with_the_enrollment(self):
        record = helpers["metric_record"]
        ind = {"agencies": {"hospice/012345": {"k": "hospice", "ind": ["a"], "ind_na": []}},
               "indicators": {"a": {}, "owner_added": {}, "busy_building": {}},
               "filings": {"O1": {"owner_added": True, "bldg_n": 5}}}
        a = dict(self.enr["O1"], ccn="012345")
        self.assertEqual(set(record(ind, a)["ind"]), {"a", "owner_added", "busy_building"})
        old = record(ind, dict(a, id="O2"))
        self.assertEqual(old["ind"], ["a"])
        self.assertEqual(set(old["ind_na"]), {"owner_added", "busy_building"})
        self.assertEqual(record(ind, dict(a, kind="hha")), {"k": "hha"})

    def test_share_and_association_changes_keep_raw_rows(self):
        cases = [("100.00", "100", []), ("50", "75.00", ["Reported share changed"]),
                 (None, "30.00", ["Share newly reported"]), ("30.00", None, ["Share no longer reported"])]
        for old, new, expected in cases:
            with self.subTest(old=old, new=new):
                records = {("01", "34", "Owner", old, "2023-01-01", "A"): [3],
                           ("01", "34", "Owner", new, "2023-01-02", "A"): [4]}
                events = changes_for(self.enr, {("I1", "O1"): {"recs": records}}, self.files, self.names, {"I1": "PUB"})
                changes = [e for e in events if e.get("party") == "PUB"]
                self.assertCountEqual([e["event"] for e in changes], expected + ["Association date changed"])
                self.assertEqual(changes[0]["old"][0][1], old or "")
                self.assertEqual(changes[0]["new"][0][1], new or "")

    def test_review_stability_and_corrections(self):
        rev = helpers["evidence_revision"]
        dates = {"Hospice Enrollments": sorted({f["rel"] for f in self.files[:3]})}
        n = dict(self.enr["O1"], ef=[0, 1])
        edge = {"from": "o0001@987", "recs": [{"f": [0, 1], "code": "34", "pct": "50.00"}]}
        before = rev(n, [edge], self.files[:2], {"Hospice Enrollments": dates["Hospice Enrollments"][:2]}, {})
        n["ef"].append(2)
        edge["from"] = "o0001@654"
        edge["recs"].append({"f": [2], "code": "34", "pct": "50"})
        self.assertEqual(rev(n, [edge], self.files, dates, {}), before)
        self.assertNotEqual(rev(n, [edge], self.files, dates, {"ind": ["owner_added"]}), before)
        self.assertNotEqual(rev(dict(n, ef=[0, 2]), [edge], self.files, dates, {}), before)
        edge["recs"][-1]["pct"] = "0"
        self.assertNotEqual(rev(n, [edge], self.files, dates, {}), before)

    def test_changed_identifiers_and_explicit_zero(self):
        n = dict(self.enr["O1"], npi="0123456789", ccn="000001")
        n["prior"] = [dict(n, f=[0], npi="0123456700", ccn="000002")]
        roles = {("01", "34", "Owner", "0.00", None, "A"): [3],
                 ("01", "34", "Owner", "100", None, "A"): [4]}
        events = changes_for({"O1": n}, {("I1", "O1"): {"recs": roles}}, self.files, self.names)
        self.assertCountEqual([e["event"] for e in events], ["CCN changed", "NPI changed", "Reported share changed"])
        self.assertIn("000002 → 000001", [e["detail"] for e in events])

    def test_enrollment_transitions_and_exact_address_dates(self):
        self.enr["O1"]["ef"] = [0, 1]
        rows = changes_for(self.enr, self.links, self.files, self.names)
        role = {e["event"]: e.get("transition", False) for e in rows}
        self.assertTrue(role["Owner/control removed"])
        self.assertFalse(role["Owner/control added"])
        graph = {"enr": self.enr, "links": self.links, "names": self.names, "LATEST": "2024-07-01",
                 "addr_enr": {"a1": {"O1", "O2"}}, "addr_links": {
                     ("a1", "O1"): {"recs": {"1 MAIN ST": [0], "1 MAIN STREET": [2]}},
                     ("a1", "O2"): {"recs": {"1 MAIN ST": [1]}}},
                 "MULTITENANT": {}, "virt_addr": set(), "bldg": {}}
        catalog = make_catalog(graph, self.files, {"O1": 1, "O2": "solo-O2"})
        self.assertEqual(catalog["addresses"][0]["overlap"], [])

    def test_possible_transition_requires_same_baseline_month_series_and_direction(self):
        for start, end, keep, related in (("2024-01-01", "2024-07-21", [0], True),
                                          ("2024-01-02", "2024-07-21", [0], False),
                                          ("2024-01-01", "2024-08-01", [0], False),
                                          ("2024-01-01", "2024-07-21", [1], False)):
            with self.subTest(start=start, end=end, keep=keep):
                files = [{"ds": "Hospice Enrollments", "rel": d} for d in (start, end)]
                files += self.files[3:5]
                recs = {("01", "34", "Owner", None, None, "A"): [2]}
                events = changes_for({"O1": dict(self.enr["O1"], ef=keep)}, {("I1", "O1"): {"recs": recs}},
                                     files, self.names, {"I1": "PUB"})
                event = next(e for e in events if e.get("party"))
                self.assertNotIn("transition", event)
                self.assertEqual(event.get("related_release"), end if related else None)

    def test_role_set_change_is_not_turnover(self):
        records = {("01", "34", "Direct", "100", None, "A"): [3],
                   ("01", "35", "Indirect", "100", None, "A"): [4],
                   ("01", "43", "Control", None, None, "A"): [3, 4]}
        events = changes_for({"O1": self.enr["O1"]}, {("I1", "O1"): {"recs": records}},
                             self.files, self.names, {"I1": "PUB"})
        self.assertEqual([e["event"] for e in events], ["Owner/control role changed"])
        change = events[0]
        self.assertEqual(change["party"], "PUB")
        self.assertEqual(change["code"], "34, 43 → 35, 43")
        self.assertEqual(sorted(r[3] for r in change["old"]), ["34", "43"])
        self.assertEqual(sorted(r[3] for r in change["new"]), ["35", "43"])

    def test_switch_series_keeps_both_files_and_compares_real_differences(self):
        files = [{"ds": ds, "rel": d} for ds in ("HHA Enrollments", "Hospice Enrollments",
                                                 "HHA All Owners", "Hospice All Owners")
                 for d in ("2024-01-01", "2024-04-01")]
        n = dict(self.enr["O1"], ef=[0, 3])
        recs = {("01", "34", "Owner", "33.00", None, "A"): [4],
                ("01", "34", "Owner", "33", None, "A"): [7]}
        links = {("I1", "O1"): {"recs": recs}, ("a1", "O1"): {"recs": {"1 MAIN ST": [0, 3]}}}
        events = changes_for({"O1": n}, links, files, self.names, {"I1": "PUB"})
        self.assertEqual([e["event"] for e in events], ["Provider file series changed"])
        self.assertEqual(events[0]["shared_parties"], ["PUB"])
        self.assertEqual(events[0]["old_ds"], "HHA Enrollments")
        self.assertEqual(events[0]["ds"], "Hospice Enrollments")
        links["O9", "O1"] = {"recs": {("09", "43", "Control", None, None, "B"): [7]}}
        events = changes_for({"O1": n}, links, files, self.names, {"I1": "PUB"})
        added = next(e for e in events if e.get("party") == "O9")
        self.assertEqual(added["old_ds"], "HHA All Owners")
        self.assertEqual(added["ds"], "Hospice All Owners")
        self.assertEqual(added["event"], "Owner/control added")

    def test_comparison_identities_separate_filings_and_references(self):
        identity = helpers["comparison_identity"]
        dates = [f["rel"] for f in self.files]
        n = dict(self.enr["O1"], ef=[0, 2], ccn="000003",
                 prior=[{"f": [0], "name": "EARLIER NAME", "state": "AZ", "ccn": "000001"}])
        earlier = {"name": "EARLIER NAME", "state": "AZ", "ccn": "000001"}
        latest = {"name": "A CARE", "state": "CA", "ccn": "000003"}
        self.assertEqual(identity(n, self.files, dates[0], dates[2]), {"left": earlier, "right": latest})
        absent = identity(n, self.files, dates[0], dates[1])
        self.assertEqual(absent, {"left": earlier, "right": None, "reference": {**latest, "date": dates[2]}})
        self.assertEqual(identity(n, self.files, dates[1], dates[2]), {"left": None, "right": latest})
        # Owner files can mention a business with no enrollment record in any release.
        self.assertEqual(identity({"name": "Owner file only"}, self.files, dates[0], dates[1]),
                         {"left": None, "right": None})
        for before, after in (("", dates[2]), (dates[1], dates[-1])):
            result = identity(n, self.files, before, after)
            self.assertIsNone(result["left"])
            self.assertIsNone(result["right"])
            self.assertEqual(result["reference"], {**latest, "date": dates[2]})

    def test_address_amount_uses_dated_provider_once_per_type_and_year(self):
        files = [self.files[0], {"ds": "Hospice Enrollments", "rel": "2026-01-01"}]
        a = dict(self.enr["O1"], ef=[0, 1], ccn="000222",
                 prior=[{"kind": "hospice", "ccn": "000111", "f": [0]}])
        b = dict(self.enr["O2"], ef=[0], ccn="000111")
        graph = {"enr": {"O1": a, "O2": b}, "links": {}, "names": self.names, "LATEST": "2026-01-01",
                 "addr_enr": {"a1": {"O1", "O2"}}, "addr_links": {
                     ("a1", "O1"): {"recs": {"1 MAIN ST": [0, 1]}},
                     ("a1", "O2"): {"recs": {"1 MAIN ST": [0]}}},
                 "pay": {("hos", "000111"): (3, 20)}, "MULTITENANT": {}, "virt_addr": set(), "bldg": {}}
        result = make_catalog(graph, files, {"O1": 1, "O2": 1})
        r = result["addresses"][0]
        self.assertEqual((r["listed_2024"], r["paid_providers"], r["paid"]), (2, 1, 20))
        self.assertEqual((r["paid_providers_ever"], r["paid_ever"]), (2, 70))
        self.assertEqual(sum(bool(n["pairs"]) for n in result["agencies"]), 2)
        files[0] = dict(files[0], rel="2025-01-01")
        later = make_catalog(graph, files, {"O1": 1, "O2": 1})["addresses"][0]
        self.assertEqual((later["listed_2024"], later["paid_providers"], later["paid"]), (0, 0, None))
        self.assertEqual(later["paid_ever"], 70)

    def test_visit_years_stable_when_database_scan_order_changes(self):
        from unittest.mock import Mock

        db = Mock()
        rows = [(year, "012345", "TX", 20, 200, 15, 32, None) for year in ("2024", "2023")]
        for order in (rows, rows[::-1]):
            db.execute.return_value.fetchall.return_value = order
            [(ccn, base, years)] = helpers["hospice_visit_comparisons"](db, {"012345"})
            self.assertEqual((ccn, base, list(years)), ("012345", "2024", ["2023", "2024"]))

    def test_public_records_and_reasons(self):
        rows = helpers["public_records"]([{"f": [1], "aid": "9", "nm": "A B", "role": "OWNER", "assoc": "2024-01-01"},
                                          {"f": [2], "aid": "7", "nm": "A B", "role": "OWNER", "assoc": "2024-01-01"}])
        self.assertEqual(rows, [{"role": "OWNER", "assoc": "2024-01-01", "f": [1, 2]}])
        reason = helpers["public_reason"]("42 CFR 424.535(a)(8) abuse of billing privileges; 424.535(a)(3) Felony conviction; 424.535(a)(2) excluded; (a)(19) affiliation")
        self.assertEqual(reason, "42 CFR 424.535(a)(8) abuse of billing privileges; Other grounds; see the CMS record; (a)(19) affiliation")
        # Same vectors as site/test_logic.js: the browser must find the same shard.
        self.assertEqual([helpers["shard_key"](x) for x in ("1", "solo-O2021", "abc", "0f3a")], ["1c", "81", "0b", "cb"])


if __name__ == "__main__":
    unittest.main()
