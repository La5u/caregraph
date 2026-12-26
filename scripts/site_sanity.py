"""Bounded, offline publication checks. No clinician dictionary, fuzzy matching or geocoding.

The former audit materialized all graph records, all owner rows, a million-clinician name dictionary,
and deletion indexes for fuzzy spelling suggestions. Those identity checks are obsolete for tokens.
This audit streams one shard at a time and projects only distinct identity columns from CMS.
Usage: .venv/bin/python -I scripts/site_sanity.py
"""
import json
import re
import runpy
import time
import sys
from collections import Counter, defaultdict
from decimal import Decimal
from pathlib import Path

import duckdb


def strings(value):
    if isinstance(value, str):
        yield value
    elif isinstance(value, dict):
        for key, item in value.items():
            yield key
            yield from strings(item)
    elif isinstance(value, list):
        for item in value:
            yield from strings(item)


def privacy_scanner(root, helpers):
    words = helpers['words']
    db = duckdb.connect(str(root / 'data/fraud.duckdb'), read_only=True)
    db.execute("SET threads=2; SET memory_limit='384MB'")
    names, private_ids, orgs, individual_orgs = helpers['owner_identities'](db)
    # Full public business names, never a blanket exception for the contained person's name.
    public_names = {n for n in orgs if not helpers['person_like'](n, names, individual_orgs)}
    public_numbers = set()
    for table in ('hist_hospice_enrollments', 'hist_hha_enrollments', 'hospice_enrollments', 'hha_enrollments'):
        # Addresses and cities count as public place names: streets and towns are often named after people (VANCE JACKSON RD).
        cur = db.execute(f'SELECT DISTINCT "ORGANIZATION NAME", "DOING BUSINESS AS NAME", "ENROLLMENT ID", CCN, NPI, "ADDRESS LINE 1", "ADDRESS LINE 2", CITY FROM {table}')
        while batch := cur.fetchmany(8192):
            for name, dba, eid, ccn, npi, a1, a2, city in batch:
                public_names.update(n for n in (name, dba, a1, a2, city) if n)
                public_numbers.update(str(n) for n in (eid, ccn, npi) if n)
    db.close()
    allowed = defaultdict(set)
    for name in public_names:
        tokens = tuple(words(name))
        if len(tokens) >= 2 and helpers['contains_name'](name, names):
            allowed[tokens[:2]].add(tokens)
    print('Allowlist: public business, street and city names containing owner names:', sum(map(len, allowed.values())))
    print('Allowlist: public identifiers overlapping individual associate IDs:', len(public_numbers & private_ids))
    exempt, failures = Counter(), Counter()
    STREET_TYPES = set("RD ROAD ST STREET DR DRIVE HWY HIGHWAY BLVD AVE AVENUE PKWY PARKWAY LN LANE CT PL WAY CIR TRL FWY SQ TER EXPY LOOP MARIN".split())
    def scan(value, filename):
        tokens = words(value)
        covered = set()
        for i in range(len(tokens) - 1):
            for candidate in allowed.get(tuple(tokens[i:i + 2]), ()):
                if tuple(tokens[i:i + len(candidate)]) == candidate:
                    covered.update(range(i, i + len(candidate)))
                    exempt['business name occurrences'] += 1
        for i in range(len(tokens) - 1):
            for candidate in names.get(tuple(tokens[i:i + 2]), ()):
                if tuple(tokens[i:i + len(candidate)]) == candidate and not all(j in covered for j in range(i, i + len(candidate))):
                    after = tokens[i + len(candidate)] if i + len(candidate) < len(tokens) else ""
                    before = tokens[i - 1] if i else ""
                    if after in STREET_TYPES or before in ("CALLE", "AVENIDA", "AVE", "CARR", "PASEO", "CAMINO"):   # a street named after a person (address keys are normalized, so not in the allowlist)
                        exempt['street name occurrences'] += 1
                        continue
                    failures[filename + ': person name'] += 1
        for token in tokens:
            numeric = re.fullmatch(r'[PO]?(0*\d+)', token)
            if numeric and (numeric[1] in private_ids or numeric[1].lstrip('0') in private_ids):
                if token in public_numbers:
                    exempt['public identifier occurrences'] += 1
                else:
                    failures[filename + ': individual associate ID'] += 1
        if re.search(r'\bFELON|EXCLU(?:DED|SION) FROM (?:MEDICARE|MEDICAID|FEDERAL|PARTICIPATION)|\bDEBARR|SUSPEN(?:DED|SION) FROM (?:MEDICARE|MEDICAID|FEDERAL|PARTICIPATION)|\bCONVICT|\(a\)\s*\(0?[23]\)', value, re.I):
            failures[filename + ': restricted ground text'] += 1
    return scan, exempt, failures


def check_site(root):
    started = time.monotonic()
    built = root / 'site/dist'
    helpers = runpy.run_path(str(root / 'scripts/site_tables.py'))
    scan, exempt, failures = privacy_scanner(root, helpers)
    html = (built / 'index.html').read_text()
    match = re.search(r'const DATA = "data/([a-f0-9]{20})/"', html)
    assert match, 'Missing content-versioned data path; rebuild the site'
    assert '__VERSION__' not in html
    dist = built / 'data' / match[1]
    index = json.loads((dist / 'index.json').read_text())
    assert all('people' not in g and 's' not in g for g in index['groups'])
    search = json.loads((dist / 'search.json').read_text())
    assert set(search) == {str(g['id']) for g in index['groups']}
    del search
    assert 'immutable' in (built / '_headers').read_text()
    assert 'X-Robots-Tag: noindex, nofollow, noarchive' in (built / '_headers').read_text()
    for tag in re.findall(r'<(?:script src|link rel="stylesheet" href)="([^"]+)"', html):
        assert match[1] in tag and (built / tag).is_file(), 'Missing versioned asset: ' + tag
        assert "/" + tag in (built / "_headers").read_text(), "Missing immutable cache rule"
    agencies = json.loads((dist / 'agencies.json').read_text())
    assert len({n['id'] for n in agencies}) == len(agencies), 'Duplicate agency enrollment'
    assert json.loads((dist / 'agencies-first.json').read_text()) == agencies[:100]
    assert all(n.get('kind') == 'hospice' or not n.get('ind') for n in agencies)
    forbidden = {'carrier', 'leie_name_match', 'official_phone', 'official', 'official_title', 'risk_score',
                 'bene_avg_risk_scre', 'cms_id', 'listed_names', 'merged_ids', 'same_name', 'same_name_ids', 'middle', 'title', 'phone'}
    suppressed = helpers['suppressions'](root / 'data/suppress.txt')
    def check_node(n):
        assert not forbidden.intersection(n), 'Private field in published node'
        assert n['id'] not in suppressed and n.get('ccn') not in suppressed, 'Suppressed node published'
        if n['kind'] == 'person' or n.get('name', '').startswith('Entity '):
            assert re.fullmatch(r'[A-Z2-7]{16}', n['id']), 'Non-token identity'
            assert n['name'] == ('Person ' if n['kind'] == 'person' else 'Entity ') + n['id']
            assert n['name'] not in suppressed
        if n['kind'] not in ('hospice', 'hha'):
            assert not {'ind', 'ind_na', 'm', 'na'}.intersection(n), 'Agency measures on non-agency'   # x/y are layout coordinates
        if n.get('ccn'):
            assert re.fullmatch(r'[0-9A-Z]{6,7}', n['ccn']), 'Invalid CCN'
        if n.get('first_seen') and n.get('last_seen'):
            assert n['first_seen'] <= n['last_seen'], 'Reversed release dates'
        if isinstance(n.get('paid'), (int, float)):
            assert n['paid'] >= 0, 'Negative payment'
    for n in agencies:
        check_node(n)
    by_id = {n['id']:n for n in agencies}
    tables = json.loads((dist / "tables.json").read_text())
    assert helpers["payment_summary"](agencies) == tables["payments"]
    assert tables["count"] == len(agencies)
    assert all(n.get("revision") for n in agencies)
    for n in agencies:
        for prior in n.get("prior", []):
            assert set(prior) <= {"f", "name", "dba", "kind", "ccn", "npi", "city", "state", "paid"}
            assert not prior.get("ccn") or prior["ccn"] not in suppressed
            assert set(prior["f"]) <= set(n["ef"])
    # Recompute address amounts directly from each filing's type and provider ID.
    provider_pay = {}
    with duckdb.connect(str(root / 'data/fraud.duckdb'), read_only=True) as db:
        db.execute("SET threads=2; SET memory_limit='384MB'")
        for kind in ("hha", "hospice"):
            sql = f"SELECT PRVDR_ID, TRY_CAST(TOT_MDCR_PYMT_AMT AS DOUBLE) FROM {kind}_pac_2024 WHERE SMRY_CTGRY='PROVIDER'"
            provider_pay.update({(kind, ccn): paid for ccn, paid in db.execute(sql).fetchall() if ccn})

    def check_address_totals(address, rows):
        providers, in_year = {}, set()
        for row in rows:
            n = by_id[row["id"]]
            for i in row["files"]:
                assert i in n["ef"]
                r = next((p for p in n.get("prior", []) if i in p["f"]), n)
                key = r["kind"], r.get("ccn")
                paid = provider_pay.get(key)
                assert r.get("paid", n.get("paid")) == paid, "Wrong payment for filing identity"
                if index["files"][i]["rel"].startswith("2024-"):
                    in_year.add(n["id"])
                    providers[key] = True
                else:
                    providers.setdefault(key, False)
        assert address["listed_2024"] == len(in_year)
        for suffix in ("", "_ever"):
            cents = [round(provider_pay[k] * 100) for k, listed in providers.items()
                     if (listed or suffix) and provider_pay.get(k) is not None]
            assert address["paid_providers" + suffix] == len(cents)
            assert address["paid" + suffix] == (sum(cents) / 100 if cents else None)

    def check_totals(g, ids):
        actual = helpers["payment_summary"](by_id[eid] for eid in set(ids))
        assert actual["paid_providers"] == g["paid_providers"] and actual["paid"] == g.get("paid"), "Repeated payment"
    groups = {str(g["id"]): g for g in index["groups"]}
    addresses = {r["id"]: r for r in json.loads((dist / "addresses.json").read_text())}
    by_identifier = defaultdict(set)
    for n in agencies:
        for record in [n, *n.get("prior", [])]:
            for key in ("npi", "ccn"):
                if record.get(key):
                    by_identifier[record[key].upper()].add(n["id"])
    for path in (dist / "i").glob("*.json"):
        for key, ids in json.loads(path.read_text()).items():
            assert set(ids) == by_identifier.pop(key) and len(ids) == len(set(ids))
    assert not by_identifier
    enrollment_ids = set()
    for path in (dist / "u").glob("*.json"):
        for eid, row in json.loads(path.read_text()).items():
            assert row == by_id[eid]
            enrollment_ids.add(eid)
    assert enrollment_ids == set(by_id)
    release_pairs = {ds: set(helpers["release_pairs"](index["files"], ds)) for ds in {f["ds"] for f in index["files"]}}
    event_count = 0
    changed_pairs = defaultdict(list)
    for position, (before, after) in enumerate(tables["pairs"]):
        pair = json.loads((dist / "changes" / ((before or "extract") + "_" + after + ".json")).read_text())
        assert set(pair["agencies"]) == {e["id"] for e in pair["events"]}
        for eid, display in pair["agencies"].items():
            changed_pairs[eid].append(position)
            n = by_id[eid]
            for key, date in (("left", before), ("right", after)):
                i = next((f for f in n.get("ef", []) if before and index["files"][f]["rel"] == date), None)
                if i is None:
                    assert display[key] is None
                else:
                    filing = next((p for p in n.get("prior", []) if i in p["f"]), n)
                    assert display[key] == {k: filing.get(k) for k in ("name", "state", "ccn")}
            latest = {k: n.get(k) for k in ("name", "state", "ccn")}
            if n.get("ef") and (display["right"] or display["left"]) != latest:
                assert display["reference"] == {**latest, "date": n["last_seen"]}
            else:
                assert "reference" not in display
        for event in pair["events"]:
            assert event["before"] == before and event["release"] == after
            assert event["id"] in by_id and pair["agencies"][event["id"]]["revision"]
            if before:
                assert (before, after) in release_pairs[event["ds"]]
            if "old_ds" in event:
                assert (before, after) in release_pairs[event["old_ds"]]
            if "related_release" in event:
                assert not event.get("transition") and after != event["related_release"]
                assert after[:7] == event["related_release"][:7]
                assert (before, event["related_release"]) in release_pairs[event["ds"].replace(" All Owners", " Enrollments")]
            if event["event"] == "Owner/control role changed":
                a, b = [{r[3] for r in event[k]} for k in ("old", "new")]
                assert a and b and a != b
            if event["event"] == "Reported share changed":
                a, b = [{Decimal(r[1]) for r in event[k] if r[1]} for k in ("old", "new")]
                assert a and b and a != b, "Empty or formatting-only share change"
        event_count += len(pair["events"])
    assert event_count == tables["change_count"]
    assert all(n.get("pairs", []) == changed_pairs[n["id"]] for n in agencies)
    del pair
    metrics_seen = set()
    for path in (dist / "m").glob("*.json"):
        for eid, rec in json.loads(path.read_text()).items():
            assert rec["k"] == by_id[eid]["kind"]
            assert rec["k"] != "hha" or not set(rec).intersection(("ind", "ind_na", "bldg_n"))
            assert not set(rec.get("ind", [])) & set(rec.get("ind_na", []))
            assert rec.get("ind", []) == by_id[eid].get("flags", [])
            assert len(rec.get("ind_na", [])) == by_id[eid].get("unassessed", 0)
            metrics_seen.add(eid)
    assert metrics_seen == set(by_id)
    paths = json.loads((dist / "path-names.json").read_text())
    assert {k for k, kind in zip(paths["ids"], paths["kinds"]) if kind in "hH"} == set(by_id)
    path_data = json.loads((dist / "path-edges.json").read_text())
    assert len(path_data["edges"]) == len(path_data["strong"]) * 4 == len(path_data["seen"]) * 4 == len(path_data["qualifying"]) * 4
    assert all(strong & seen == strong for strong, seen in zip(path_data["strong"], path_data["seen"]))
    assert path_data["releases"] == index["releases"]
    assert 's' not in path_data['cat'], 'Same-name path edge published'
    edges, ids = path_data["edges"], paths["ids"]
    path_index = defaultdict(dict)
    for i in range(len(path_data["seen"])):
        party, enrollment, group, k = edges[4*i:4*i+4]
        gid = str(group) if group else "solo-" + ids[enrollment]
        assert k not in path_index[gid], "Ambiguous path step"
        path_index[gid][k] = i
    bits = {d: 1 << i for i, d in enumerate(index["releases"])}
    def mask(files):
        return sum({bits[index["files"][i]["rel"]] for i in files})
    del paths, agencies
    counts = Counter()
    files = [f for f in built.rglob('*') if f.is_file()]
    assert len(files) < 20_000, 'Cloudflare file limit'
    for f in files:
        assert time.monotonic() - started < 175, 'Publication check exceeded 175 seconds'
        assert f.stat().st_size <= 25 * 1024 * 1024, 'Cloudflare size limit: ' + str(f)
        filename = str(f.relative_to(built))
        if f.suffix == '.json':
            value = json.loads(f.read_text())
            for text in strings(value):
                scan(text, filename)
            if f.parent == dist / 'a':
                for key, rows in value.items():
                    address = addresses.pop(key)
                    tenants = {r["id"] for r in rows}
                    assert address["ever"] == len(tenants)
                    check_address_totals(address, rows)
                    occupied = defaultdict(set)
                    for r in rows:
                        for i in r["files"]:
                            occupied[index["files"][i]["rel"]].add(r["id"])
                    assert address["overlap"] == sorted(d for d, enrs in occupied.items() if len(enrs) > 1)
            if f.parent == dist / 'g':
                records = json.loads((dist / 'r' / f.name).read_text())
                for gid, graph in value.items():
                    rs = records[gid]
                    assert len(rs) == len(graph['edges']), 'Record alignment'
                    byid = {n['id']: n for n in graph['nodes']}
                    for n in graph['nodes']:
                        check_node(n)
                    if gid in groups:
                        check_totals(groups.pop(gid), (eid for eid in byid if eid in by_id))
                    mapping = path_index.pop(gid, {})
                    assert len(mapping) == len(rs)
                    for k, (e, recs) in enumerate(zip(graph['edges'], rs)):
                        i = mapping[k]
                        assert ids[edges[4*i]] == e["from"].split("@")[0] and ids[edges[4*i+1]] == e["to"]
                        assert path_data["seen"][i] == mask(e["fs"])
                        assert path_data["qualifying"][i] == mask(
                            f for r in recs if r.get("code") in ("34", "35", "38", "43") for f in r["f"])
                        strong_mask = 0 if e.get("weak") else mask(
                            f for r in recs if r.get("addr") or r.get("code") in ("34", "35", "38", "43") for f in r["f"])
                        assert path_data["strong"][i] == strong_mask, "Incorrect dated path membership"
                        assert e['from'] in byid and e['to'] in byid
                        assert e['cat'] != 'samename' and 'recs' not in e
                        assert e['fs'] == sorted({i for r in recs for i in r['f']}), 'Release membership'
                        for r in recs:
                            assert set(r) <= {'f', 'role', 'code', 'pct', 'assoc', 'addr', 'csv_rows'}, 'Private record field'
                            if 'csv_rows' in r:
                                assert byid[e['from']]['kind'] == 'org' and re.fullmatch(r'o[0-9]+@[^@]+', e['from'])
                                assert set(r['csv_rows']) == set(map(str, r['f']))
                                for file_id, nums in r['csv_rows'].items():
                                    assert index["files"][int(file_id)]["ds"].endswith(" All Owners")
                                    assert nums and all(type(v) is int and v > 0 for v in nums)
                                    assert nums == sorted(set(nums))
                            if r.get('pct'):
                                assert 0 <= float(r['pct']) <= 100, 'Ownership percentage'
                    counts['nodes'] += len(byid); counts['links'] += len(graph['edges'])
        else:
            text = f.read_text()
            scan(re.sub(r'<[^>]+>', ' ', text) if f.suffix == '.html' else text, filename)
        counts['bytes'] += f.stat().st_size
    assert not path_index and not groups and not addresses, "Incomplete published data"
    counts.update(enrollments=len(by_id), changes=event_count)
    report = [f'# Site publication check', str(dict(counts)), f'Allowlist occurrences: {dict(exempt)}',
              f'Publication failures: {sum(failures.values())}']
    report += [f'- {key}: {count}' for key, count in failures.items()]
    report.append(f'Elapsed: {time.monotonic() - started:.1f}s; files: {len(files)}')
    (root / 'out/site_sanity.md').write_text('\n'.join(report) + '\n')
    print('\n'.join(report))
    if failures:
        raise SystemExit('Publication check FAILED; see out/site_sanity.md')


if __name__ == '__main__':
    check_site(Path(sys.argv[1]) if len(sys.argv) > 1 else Path(__file__).resolve().parent.parent)
