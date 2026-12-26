"""Public table exports and release comparisons. Only explicitly selected CMS fields leave this module."""
from collections import defaultdict
from decimal import Decimal
import base64
import hashlib
import hmac
import json
import os
import re
from pathlib import Path


def words(value):
    return re.findall(r"[^\W_]+", str(value or "").upper(), re.UNICODE)


def name_pairs(first, last):
    return tuple(words(first) + words(last))


def contains_name(text, names):
    """Word-bigram lookup, including complete multiword first/last names; no per-name scan."""
    tokens = words(text)
    for i in range(len(tokens) - 1):
        for candidate in names.get(tuple(tokens[i:i + 2]), ()):
            if tuple(tokens[i:i + len(candidate)]) == candidate:
                return True
    return False


def owner_identities(db):
    """Read only distinct identity columns, in batches, from all four owner tables."""
    names, ids, orgs, individual_orgs = defaultdict(set), set(), set(), set()
    for table in ("hist_hospice_owners", "hist_hha_owners", "hospice_owners", "hha_owners"):
        cols = {r[0] for r in db.execute(f'DESCRIBE {table}').fetchall()}
        type_cols = [c for c in cols if c in ("OTHER TYPE TEXT - OWNER", "ORGANIZATION TYPE - OWNER")]
        extra = [f'"{c}"' for c in type_cols]
        query = ', '.join(f'"{c}"' for c in ("TYPE - OWNER", "ASSOCIATE ID - OWNER", "FIRST NAME - OWNER", "LAST NAME - OWNER", "ORGANIZATION NAME - OWNER"))
        cur = db.execute(f'SELECT DISTINCT {query}' + (', ' + ', '.join(extra) if extra else '') + f' FROM {table}')
        while batch := cur.fetchmany(8192):
            for typ, aid, first, last, org, *other in batch:
                if typ == "I":
                    if aid:
                        ids.update((str(aid), str(aid).lstrip("0")))
                    nm = name_pairs(first, last)
                    if first and last and len(nm) >= 2:
                        names[nm[:2]].add(nm)
                elif org:
                    orgs.add(org)
                    if re.search(r"\b(SOLE PROPRIETOR(?:SHIP)?|INDIVIDUAL)\b", ' '.join(str(x or '') for x in other), re.I):
                        individual_orgs.add(org)
    return names, ids, orgs, individual_orgs


def person_like(name, names, individual_orgs=()):
    return name in individual_orgs or bool((re.search(r"\b(ESTATE OF|TRUST|TRUSTEE|REVOCABLE)\b", name or '', re.I) and not re.search(r"\b(BANK|TRUST (COMPANY|CO)\b|N\.?A\.?$)", name or '', re.I))) or contains_name(name, names)


def public_token(key, secret):
    return base64.b32encode(hmac.new(secret, key.encode(), hashlib.sha256).digest()).decode()[:16]


def person_secret(path=None):
    path = Path(path) if path else Path.home() / '.config/caregraph/person_hmac_key'
    path.parent.mkdir(parents=True, exist_ok=True)
    try:
        fd = os.open(path, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600)
    except FileExistsError:
        pass
    else:
        with os.fdopen(fd, 'wb') as fh:
            fh.write(os.urandom(32))
    if path.stat().st_mode & 0o077:
        raise SystemExit('person_hmac_key must have mode 600: ' + str(path))
    secret = path.read_bytes()
    if len(secret) < 32:
        raise SystemExit('person_hmac_key must contain at least 32 secret bytes')
    return secret


# Optional local suppression: data/suppress.txt, one enrollment ID, CCN or person token per line; # comments.
def suppressions(path):
    return {line.split('#', 1)[0].strip() for line in path.read_text().splitlines() if line.split('#', 1)[0].strip()} if path.exists() else set()


def public_reason(reason):
    """Replace the 42 CFR 424.535(a)(2) and (a)(3) segments; the other grounds keep CMS's words."""
    replacement = 'Other grounds; see the CMS record'
    parts = []
    for segment in (reason or '').split(';'):
        hidden = re.search(r'\(a\)\s*\(0?[23]\)|FELON|CONVICT|EXCLU(?:DED|SION)|DEBARR|SUSPEN(?:DED|SION)', segment, re.I)
        text = replacement if hidden else segment.strip()
        if text and text not in parts:
            parts.append(text)
    return '; '.join(parts)


def public_records(records, private=True):
    # Owner associate IDs ("aid") and names as listed identify people, so they are dropped for every record: source
    # links filter on the agency's enrollment ID. "assoc" is the association date. Union identical rows' releases.
    keep = ('f', 'code', 'role', 'pct', 'assoc', 'addr')
    result = {}
    for record in records:
        row = {k: record[k] for k in keep if record.get(k) not in (None, '', [])}
        fs = row.pop('f', [])
        key = json.dumps(row, sort_keys=True)
        if key not in result:
            result[key] = {**row, 'f': []}
        result[key]['f'] = sorted(set(result[key]['f']) | set(fs))
    return list(result.values())


def shard_key(value):
    number = 2166136261
    for c in value:
        number = ((number ^ ord(c)) * 16777619) & 0xffffffff
    return f'{number % 256:02x}'


def payment_summary(rows):
    """One payment per provider-year within this particular set, even across a change of enrollment."""
    amounts = {}
    for n in rows:
        if n.get("paid") is None:
            continue
        key = (n["kind"], n.get("ccn") or n["id"], 2024)
        cents = round(n["paid"] * 100)
        if amounts.setdefault(key, cents) != cents:
            raise ValueError(f"Conflicting provider payments for {key}")
    return {"paid": sum(amounts.values()) / 100 if amounts else None, "paid_providers": len(amounts)}


def metric_record(indicators, n):
    kind = n["kind"]
    source = indicators["agencies"].get(kind + "/" + (n.get("ccn") or ""), {})
    if source and source["k"] != kind:
        raise ValueError("Provider type mismatch")
    rec = {**source, "k": kind}
    if kind == "hospice":
        check = indicators.get("filings", {}).get(n["id"], {})
        count = check.get("bldg_n")
        rec["ind"] = list(source.get("ind", []))
        rec["ind_na"] = list(source.get("ind_na", [k for k in indicators["indicators"]
                                                  if k not in ("busy_building", "owner_added")]))
        if count is not None:
            rec["bldg_n"] = count
        for key, value in (("owner_added", check.get("owner_added")),
                           ("busy_building", count >= 5 if count is not None else None)):
            if key not in indicators["indicators"]:
                continue
            if value is None:
                rec["ind_na"].append(key)
            elif value:
                rec["ind"].append(key)
    return rec


TABLE_FIELDS = ("id", "name", "dba", "kind", "city", "state", "ccn", "npi", "address", "status",
                "paid", "benes_2024", "first_seen", "last_seen", "shared_ccn", "revision")
BAR_FIELDS = ("RE_ENRLMT_BAR_YRS", "REENRLMT_BAR_YRS", "RE_ENRLMT_BAR", "REENRLMT_BAR", "RE_ENROLLMENT_BAR", "RE_ENRLMT_BAR_END_DT")


def release_pairs(files, dataset):
    """Compare consecutive releases of the same dataset, never infer absence from an unavailable file."""
    dates = sorted({f["rel"] for f in files if f["ds"] == dataset})
    return list(zip(dates, dates[1:]))


def fingerprint(value):
    return hashlib.sha256(json.dumps(value, sort_keys=True, default=str).encode()).hexdigest()[:16]


def runs(calendar, observed):
    """Record gaps and starts. Adding an unchanged latest filing leaves a review current."""
    return [(date, date in observed) for k, date in enumerate(calendar)
            if (date in observed) != (k > 0 and calendar[k - 1] in observed)]


def evidence_revision(n, edges, files, calendars, measures):
    """A stable fingerprint of facts, independent of graph positions and release indexes."""
    def periods(indexes):
        dates = defaultdict(set)
        for i in indexes:
            f = files[i]
            dates[f["ds"]].add(f["rel"])
        return {ds: runs(calendars[ds], observed) for ds, observed in dates.items()}
    keys = ("kind", "ccn", "npi", "name", "dba", "city", "state", "address", "status",
            "rev_date", "rev_reason", "rev_bar", "paid", "benes_2024")
    facts = {k: n.get(k) for k in keys}
    old = sorted(fingerprint([{k: v for k, v in r.items() if k != "f"}, periods(r["f"])])
                 for r in n.get("prior", []))
    rows = defaultdict(set)
    for e in edges:
        for r in e["recs"]:
            row = {k: v for k, v in r.items() if k != "f"}
            if row.get("pct") is not None:
                row["pct"] = str(Decimal(row["pct"]).normalize())
            rows[e["from"].split("@")[0], json.dumps(row, sort_keys=True)].update(r["f"])
    links = [(key, periods(rows[key])) for key in sorted(rows)]
    return fingerprint([facts, periods(n.get("ef", [])), old, links, measures])


def changes_for(enrollments, links, files, names, tokens=None):
    """Compare exact rows on each dataset's own calendar. Only public keys leave this function."""
    events = []
    calendars = {ds: release_pairs(files, ds) for ds in {f["ds"] for f in files}}
    transitions = {}
    def emit(eid, before, after, event, detail="", **extra):
        events.append({"id": eid, "before": before, "release": after, "event": event, "detail": detail, **extra})

    for eid, n in enrollments.items():
        seen = defaultdict(set)
        for i in n.get("ef", []):
            seen[files[i]["ds"]].add(files[i]["rel"])
        prior = {i: row for row in n.get("prior", []) for i in row["f"]}
        identities = {(files[i]["ds"], files[i]["rel"]): prior.get(i, n) for i in n.get("ef", [])}
        for ds, present in seen.items():
            for before, after in calendars[ds]:
                if (before in present) != (after in present):
                    added = after in present
                    transitions[eid, after] = added
                    emit(eid, before, after, "New enrollment" if added else "Enrollment no longer listed", ds, ds=ds)
                elif prior and before in present:
                    left, right = identities[ds, before], identities[ds, after]
                    for field, label in (("name", "Agency name"), ("dba", "Trade name"), ("npi", "NPI"), ("ccn", "CCN")):
                        previous, current = left.get(field) or "", right.get(field) or ""
                        if previous != current:
                            detail = (previous or "Unavailable") + " → " + (current or "Unavailable")
                            emit(eid, before, after, label + " changed", detail, ds=ds)

    addresses = defaultdict(lambda: defaultdict(set))
    for (key, eid), link in links.items():
        if key.endswith(" *"):
            continue  # synthetic whole-building copy
        # Work one party at a time. A large national graph cannot afford four full copies.
        roles = defaultdict(lambda: defaultdict(set))
        for record, indexes in link["recs"].items():
            if isinstance(record, str):
                for i in indexes:
                    f = files[i]
                    addresses[eid, f["ds"]][f["rel"]].add(key)
                continue
            _, code, role, pct, assoc, _ = record
            if code not in ("34", "35", "38", "43"):
                continue
            for i in indexes:
                f = files[i]
                roles[f["ds"], code][f["rel"]].add((role, pct or "", assoc or ""))
        for (ds, code), by_date in roles.items():
            for before, after in calendars[ds]:
                old, new = by_date.get(before, set()), by_date.get(after, set())
                if old == new:
                    continue
                def change(event):
                    fields = dict(party=(tokens or {}).get(key, key), code=code, ds=ds,
                                  old=sorted(old), new=sorted(new))
                    if (not old or not new) and transitions.get((eid, after)) == bool(new):
                        fields["transition"] = True
                    emit(eid, before, after, event, names[key] + " · " + sorted(new or old)[0][0], **fields)
                if not old or not new:
                    change("Owner/control added" if new else "Owner/control removed")
                else:
                    # Keep the raw values for citations. Spelling 100 as 100.00 is not a change.
                    old_shares = {Decimal(r[1]) for r in old if r[1]}
                    new_shares = {Decimal(r[1]) for r in new if r[1]}
                    if old_shares != new_shares:
                        if not old_shares:
                            change("Share newly reported")
                        elif not new_shares:
                            change("Share no longer reported")
                        else:
                            change("Reported share changed")
                    if {r[2] for r in old} != {r[2] for r in new}:
                        change("Association date changed")
    for (eid, ds), by_date in addresses.items():
        for before, after in calendars[ds]:
            old, new = by_date[before], by_date[after]
            if new - old:
                moved = bool(old - new)
                detail = ("; ".join(names[k] for k in sorted(old - new)) + " → " if moved else "")
                detail += "; ".join(names[k] for k in sorted(new - old))
                emit(eid, before, after, "Address moved" if moved else "Address added", detail, ds=ds)
            elif old - new and transitions.get((eid, after)) is not False:
                emit(eid, before, after, "Address removed", "; ".join(names[k] for k in sorted(old - new)), ds=ds)
    rev_file = next((f for f in files if "Revoked" in f["ds"]), None)
    if rev_file:
        for eid, n in enrollments.items():
            if n.get("rev_date") and n["rev_date"] != "None":
                emit(eid, "", rev_file["rel"], "Revocation", "Effective " + n["rev_date"] + " · CMS extract observation", ds=rev_file["ds"])
    return sorted(events, key=lambda e: (e["release"], e["id"], e["event"], e["detail"]), reverse=True)


def make_catalog(graph, files, group_of, indicators=None, tokens=None):
    enr = graph["enr"]
    indicators = indicators or {"agencies": {}, "metrics": {}, "indicators": {}}
    rows, ind_of, details = [], {}, {}
    same_ccn = defaultdict(list)
    for n in enr.values():
        if n.get("ccn"):
            same_ccn[n["kind"], n["ccn"]].append(n["id"])
    by_ccn = {kind + "/" + ccn: sorted(ids) for (kind, ccn), ids in same_ccn.items() if len(ids) > 1}
    changes = changes_for(enr, graph["links"], files, graph["names"], tokens)
    pairs = defaultdict(list)
    for event in changes:
        pairs[event["before"], event["release"]].append(event)
    for (before, after), events in pairs.items():
        # Browsing one release pair must not require downloading every enrollment.
        by_agency = defaultdict(list)
        for e in events:
            by_agency[e["id"]].append(e)
        details["changes/" + (before or "extract") + "_" + after] = {
            "events": events,
            "agencies": {eid: {**{k: enr[eid].get(k) for k in ("name", "state", "ccn")},
                               "revision": fingerprint(rows)} for eid, rows in sorted(by_agency.items())},
        }
    latest_changes = {}
    for event in changes:
        latest_changes.setdefault(event["id"], event["release"])
    for eid, n in enr.items():
        row = {k: n[k] for k in TABLE_FIELDS if n.get(k) is not None}
        if n.get("prior"):
            row["prior"] = n["prior"]
        row["group"] = group_of[eid] if isinstance(group_of[eid], int) else None
        rec = metric_record(indicators, n)
        details["m/" + eid] = rec
        ind_of[eid] = rec.get("ind", [])
        if n["kind"] == "hospice":
            row["flags"], row["unassessed"] = ind_of[eid], len(rec["ind_na"])
        if (n["kind"] + "/" + (n.get("ccn") or "")) in by_ccn:
            row["shared_ccn"] = True
        if eid in latest_changes:
            row["changed"] = latest_changes[eid]
        rows.append(row)
    rows.sort(key=lambda n: (not bool(n.get("name")), (n.get("name") or "").upper(), n["id"]))
    address_rows = []
    virtual_buildings = {key.split(" #")[0] + " *" for key in graph["virt_addr"]}
    for key, ids in graph["addr_enr"].items():
        if len(ids) < 2: continue
        aid = hashlib.sha256(key.encode()).hexdigest()[:20]
        current = set()
        occupants = defaultdict(set)
        listings = []
        for eid in sorted(ids):
            x = graph["addr_links"][(key, eid)]
            for raw, fs in x["recs"].items():
                rs = sorted({files[i]["rel"] for i in fs})
                for r in rs:
                    occupants[r].add(eid)
                # Current means listed at this address in the latest enrollment file of its own type.
                ds = {files[i]["ds"] for i in fs}
                latest = max(f["rel"] for f in files if f["ds"] in ds)
                if latest in rs: current.add(eid)
                listings.append({"id": eid, "address": raw, "first": rs[0], "last": rs[-1], "files": sorted(set(fs))})
        mt = graph["MULTITENANT"].get(key[1:]) or graph["MULTITENANT"].get(key[1:].removesuffix(" *"))
        flags = (["Multi-tenant checked"] if mt else []) + (["Executive suite"] if key in graph["virt_addr"] or key in virtual_buildings else [])
        address_rows.append({"id": aid, "address": graph["names"][key], "building": key in graph["bldg"],
                             "ever": len(ids), "current": len(current), "revoked": sum(enr[e]["status"] == "revoked" for e in ids),
                             "suite": " #" in key, "overlap": sorted(r for r, es in occupants.items() if len(es) > 1),
                             **payment_summary(enr[e] for e in ids), "flags": flags})
        details["a/" + aid] = listings
    address_rows.sort(key=lambda n: (-n["current"], n["address"]))
    return {"agencies": rows, "agencies-first": rows[:100], "addresses": address_rows, "shared-ccns": by_ccn,
            "tables": {"count": len(rows), "states": sorted({n["state"] for n in rows if n.get("state")}),
                       "pairs": sorted(pairs, reverse=True),
                       "dates": sorted({f["rel"] for f in files if f["ds"].endswith(" Enrollments")}),
                       "change_count": len(changes),
                       "payments": payment_summary(rows),
                       "events": sorted({e["event"] for e in changes}), "latest": graph["LATEST"],
                       "metrics": indicators["metrics"], "indicators": indicators["indicators"],
                       "indicator_counts": {key: sum(key in ind for ind in ind_of.values()) for key in indicators["indicators"]}}, **details}


def hospice_visit_comparisons(db, allowed):
    """Same-state neighbors match patient count and days per patient within a factor of two."""
    import math
    from heapq import nsmallest
    from statistics import median

    billing = defaultdict(dict)
    candidates = defaultdict(list)
    columns = ("patients", "care_days", "aide_count", "nursing_count", "social_count")
    for year, ccn, state, *values in db.execute("""
        SELECT year, prvdr_id, state, try_cast(bene_dstnct_cnt AS DOUBLE),
               try_cast(tot_srvc_days AS DOUBLE), try_cast(aide_visits_cnt AS DOUBLE),
               try_cast(nrsng_visits_cnt AS DOUBLE), try_cast(msw_visits_cnt AS DOUBLE)
        FROM (FROM hist_hospice_pac UNION ALL BY NAME FROM hospice_pac_2024)
        WHERE smry_ctgry='PROVIDER' AND year IN ('2023','2024')
    """).fetchall():
        if ccn not in allowed:
            continue
        patients, days, *visits = values
        metrics = dict(zip(columns, values))
        counts = visits + [sum(visits) if None not in visits else None]
        for key, count in zip(("aide_100", "nurse_100", "social_100", "visits_100"), counts):
            metrics[key] = 100 * count / days if count is not None and days and days > 0 else None
        size = None
        if state and patients and patients > 0 and days and days > 0:
            size = (math.log(patients), math.log(days / patients))
            candidates[year, state].append((ccn, size))
        billing[ccn][year] = (state, size, metrics)

    limit = math.log(2) + 1e-12
    for ccn, years in billing.items():
        base = max((year for year, (_, size, _) in years.items() if size), default=None)
        peers = []
        if base:
            state, (volume, stay), _ = years[base]
            distances = ((abs(v-volume) + abs(s-stay), other)
                         for other, (v,s) in candidates[base,state] if other != ccn
                         and abs(v-volume) <= limit and abs(s-stay) <= limit)
            peers = [other for _, other in nsmallest(5, distances)]
        comparison = {}
        for year, (_, _, metrics) in years.items():
            available = [billing[other][year][2] for other in peers if year in billing[other]]
            summary = {}
            for key, value in metrics.items():
                vals = [m[key] for m in available if m[key] is not None]
                stats = [value, median(vals) if vals else None, min(vals, default=None), max(vals, default=None)]
                summary[key] = [round(v, 4) if v is not None else None for v in stats] + [len(vals)]
            comparison[year] = summary
        yield ccn, base, comparison
