"""Original CSV record numbers for unredacted, grouped company edges."""
import csv
import re
from collections import Counter, defaultdict, deque
from pathlib import Path


OWNER_DIRS = {"Hospice All Owners": "hist_hospice_owners", "HHA All Owners": "hist_hha_owners"}


def _contributors(records, originals):
    # build_graph.recs_of keeps insertion order for ties. Even private records
    # without listed names can therefore be separated by release list and order.
    private = any("aid" in rec for rec in records)
    listed = any("nm" in rec for rec in records)
    by_fields = defaultdict(deque)
    for raw, releases in originals.items():
        aid, code, role, pct, assoc, name = raw
        fields = (code or None, role or None, pct or None, assoc or None)
        if private:
            fields += (aid, tuple(sorted(set(releases))), (name or None) if listed else None)
        by_fields[fields].append((raw, releases))

    for rec in records:
        fields = tuple(rec.get(k) for k in ("code", "role", "pct", "assoc"))
        if private:
            fields += (rec["aid"], tuple(rec["f"]), rec.get("nm"))
        if not by_fields.get(fields):
            raise ValueError("Unmatched company record")
        # public_records unions releases across IDs and spellings.
        yield rec, [by_fields[fields].popleft()] if private else by_fields.pop(fields)
    if any(by_fields.values()):
        raise ValueError("Missing company record")


def _locate(path, index, wanted, iso):
    # Match build_graph.add's original key, including the unstripped owner ID.
    # Only materialize fields for candidate companies in this release.
    owners = {(eid, raw[0]) for eid, raw in wanted}
    with path.open(encoding="cp1252", errors="replace", newline="") as stream:
        rows = csv.reader(stream)
        columns = {field: i for i, field in enumerate(next(rows))}
        eid = columns["ENROLLMENT ID"]
        aid = columns["ASSOCIATE ID - OWNER"]
        kind = columns["TYPE - OWNER"]
        for number, row in enumerate(rows, 1):
            if not row or row[kind] != "O" or (row[eid], row[aid]) not in owners:
                continue
            name = row[columns["ORGANIZATION NAME - OWNER"]] or " ".join(
                row[columns[k + " NAME - OWNER"]] for k in ("FIRST", "MIDDLE", "LAST"))
            pct = row[columns["PERCENTAGE OWNERSHIP"]]
            raw = (row[aid], row[columns["ROLE CODE - OWNER"]], row[columns["ROLE TEXT - OWNER"]],
                   pct.strip() if pct else None,
                   iso(row[columns["ASSOCIATION DATE - OWNER"]]), " ".join(name.upper().split()))
            match = wanted.get((row[eid], raw))
            if match:
                match[0].append(number)
                match[1] -= 1
    if any(remaining for _, remaining in wanted.values()):
        raise ValueError(f"Company CSV row count mismatch in file {index}")


def attach_company_rows(root, graph, edges, files):
    """Attach only file indexes and 1-based data record numbers, after redaction."""
    by_file = defaultdict(dict)
    pending = []
    for group in edges.values():
        for edge in group:
            match = re.fullmatch(r"(o[0-9]+)@[^@]+", edge["from"])
            if not match or not graph["merged_ids"].get(match[1]):
                continue
            eid = edge["to"]
            original = graph["links"].get((match[1], eid))
            if not original or not original["recs"]:
                raise ValueError("Missing original company records")
            for rec, contributors in _contributors(edge["recs"], original["recs"]):
                rows = {str(i): [] for i in rec["f"]}
                pending.append((rec, rows))
                # Graph release lists retain duplicates even when rec["f"] does not.
                for raw, releases in contributors:
                    for i, count in Counter(releases).items():
                        if i not in rec["f"] or not 0 <= i < len(files):
                            raise ValueError("Invalid company record release")
                        by_file[i][eid, raw] = [rows[str(i)], count]

    for i, wanted in by_file.items():
        meta = files[i]
        path = Path(root) / "data/raw" / OWNER_DIRS[meta["ds"]] / meta["name"]
        _locate(path, i, wanted, graph["iso"])
    if any(not rows or not all(rows.values()) for _, rows in pending):
        raise ValueError("Missing company CSV rows for a release")
    for rec, rows in pending:
        rec["csv_rows"] = rows
