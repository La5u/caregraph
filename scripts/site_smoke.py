"""Offline browser checks of site/dist; run ONLY under the requested memory cap:
  systemd-run --user --scope -p MemoryMax=1500M -p MemorySwapMax=0 /usr/bin/python3 -P scripts/site_smoke.py [--dist DIR] [network ids]
--dist private/site_dist checks the private build (scripts/build_site.py --private) instead of site/dist.
No third-party requests are allowed. Chromium is always headless and must use a real GPU.
"""
import csv
import functools
import io
import json
import gzip
import http.server
import re
import shutil
import subprocess
import sys
import threading
import time
from pathlib import Path
from urllib.parse import quote, urlparse

from playwright.sync_api import sync_playwright

args = sys.argv[1:]
dist = Path(__file__).resolve().parent.parent / "site" / "dist"
if "--dist" in args:
    k = args.index("--dist"); dist = Path(args[k + 1]).resolve(); del args[k:k + 2]
PRIVATE = (dist / "PRIVATE_DO_NOT_DEPLOY.txt").is_file()
ids = [int(a) for a in args] or [1, 2, 50, 500]


class LocalHandler(http.server.SimpleHTTPRequestHandler):
    def log_message(self, *args):
        pass

    def copyfile(self, source, outputfile):
        try:
            super().copyfile(source, outputfile)
        except (BrokenPipeError, ConnectionResetError):
            # Navigating away cancels background requests for the previous view.
            pass

    def send_head(self):
        path = Path(self.translate_path(self.path))
        if self.headers.get("X-Test-Compression") != "gzip" or not path.is_file():
            return super().send_head()
        packed = gzip.compress(path.read_bytes(), compresslevel=5)
        self.send_response(200)
        self.send_header("Content-Type", self.guess_type(str(path)))
        self.send_header("Content-Length", str(len(packed)))
        self.send_header("Content-Encoding","gzip")
        self.end_headers()
        return io.BytesIO(packed)


handler = functools.partial(LocalHandler, directory=str(dist))
server = http.server.ThreadingHTTPServer(("127.0.0.1", 0), handler)
threading.Thread(target=server.serve_forever, daemon=True).start()
base = f"http://127.0.0.1:{server.server_port}/index.html"
OVERLAPS = """() => { const ns = network.nodes.filter(n => !n.hidden); let o = 0;
  for (let i = 0; i < ns.length; i++) for (let j = i + 1; j < ns.length; j++) {
    const a = ns[i], b = ns[j]; if (Math.hypot(a.x - b.x, a.y - b.y) < (a.size || 7) + (b.size || 7) - 0.5) o++; }
  return {visible: ns.length, overlaps: o}; }"""

def wait_table(page):
    page.wait_for_selector("#table-results tbody tr", timeout=30000)
    page.wait_for_function("() => !document.getElementById('table-statusline').textContent.includes('Loading')")


def wait_panel(page):
    page.wait_for_function("() => !/Loading source records|Could not load source records/.test(document.getElementById('infobody').textContent) && document.querySelector('#side.detail')", timeout=30000)


def download_text(page, selector):
    with page.expect_download() as download:
        page.click(selector)
    return download.value.path().read_text(encoding="utf-8-sig")


def case_export_checks(page):
    # Reproduce the original cross-network failure without warming the saved networks.
    page.goto("about:blank")
    page.goto(base + "#/agencies")
    wait_table(page)
    a, b, solo, number = page.evaluate("""async () => {
        const rows = await tableData("agencies");
        const a = rows.find(n=>n.group === 1615) || rows.find(n=>n.group);
        const b = rows.find(n=>n.group === 513) || rows.find(n=>n.group && a.group !== n.group);
        return [a,b,rows.find(n=>!n.group),1+Math.floor(rows.indexOf(b)/TABLE_SIZE)];
    }""")
    page.click(f'[data-case-toggle="{solo["id"]}"]')
    page.goto(f"{base}#/agencies?page={number}")
    page.click(f'[data-case-toggle="{b["id"]}"]')
    assert page.evaluate("!G && !network")
    page.goto(f'{base}#{a["group"]}')
    page.wait_for_function("() => network?.edges.length")
    page.evaluate("""async () => {
        await loadRecords(current);
        const best = G.edges.reduce((n,e,i) => e.recs.length > G.edges[n].recs.length ? i : n,0);
        const e = network.edges[best];
        revealed.add(e.from); revealed.add(e.to); filterGraph(); select(null,e);
    }""")
    wait_panel(page)
    snapshot = """() => JSON.stringify([current, graphDate(), location.hash, $("infobody").innerHTML,
       network.edges.map(e=>[e.from,e.to,e.cat,e.recs,e.highlighted]),G.edges.map(e=>e.recs)])"""
    before = page.evaluate(snapshot)
    links = page.locator("#infobody [data-source-row]").count()
    assert links and page.evaluate("network.edges.every(e => e.recs === G.edges[e.id].recs)")
    assert page.evaluate("([b,id])=>!cache[b] && !cache['solo-'+id]", [b["group"], solo["id"]])
    page.click("#casebtn")
    page.locator(".caseactions summary", has_text="Share evidence").click()
    item = f'[data-case-item="{solo["id"]}"]'
    secret = "PRIVATE-NOTE-DO-NOT-SHARE"
    page.click(item + " .private-fields summary")
    for field in ("note", "alternative", "next"):
        page.fill(item + f' [data-note="{field}"]', secret)
    csv_text = download_text(page, "#casecsv")
    assert page.evaluate(snapshot) == before
    exports = list(csv.DictReader(io.StringIO(csv_text)))
    assert [r["Enrollment ID"] for r in exports] == [solo["id"], b["id"]]
    assert all(r["Links and observed releases"] and r["Citation"] for r in exports)
    sources = download_text(page, "#casesources")
    rows = list(csv.DictReader(io.StringIO(sources)))
    observed = [r for r in rows if r["enrollment"] == solo["id"] and r["party"]]
    assert observed and all(r["release"] and r["query"] and r["csv"] and r["build"] for r in observed)
    assert len(observed) == page.evaluate("async id => sourceRows(await agencyEvidence(await lookupAgency(id)),true).length", solo["id"])
    page.click("#caseprint")
    printed = page.frame_locator('iframe[title="Printable evidence"]').locator("body").inner_text()
    assert "Timeline" in printed and solo["id"] in printed and observed[0]["party"] in printed
    public = download_text(page, "#casepublic")
    assert all(secret not in value for value in (public, csv_text, printed, sources))
    assert "notes" not in json.loads(public)
    page.locator(".caseactions summary", has_text="Private backup").click()
    backup = download_text(page, "#casenotesout")
    assert secret in backup
    page.fill(item + ' [data-note="note"]', "later")
    page.set_input_files("#casenotesin", {"name":"mine.json","mimeType":"application/json","buffer":backup.encode()})
    page.click('[data-import="keep"]')
    assert page.evaluate("id=>caseNotes[id].note",solo["id"]) == "later"
    page.keyboard.press("Escape")
    assert page.evaluate(snapshot) == before
    page.evaluate("select(null,network.edges.find(e=>e.highlighted))")
    wait_panel(page)
    assert page.evaluate(snapshot) == before
    page.goto(f'{base}#/agency/{solo["id"]}')
    page.wait_for_selector("#agency-md")
    md = download_text(page, "#agency-md")
    assert observed[0]["party"] in md and secret not in md
    page.click("#casebtn")
    page.click(item + " [data-case-toggle]")
    page.locator("#casebody summary", has_text="Notes kept after removal").click()
    page.click(item + " .private-fields summary")
    page.once("dialog", lambda d: d.accept())
    page.click(item + " [data-erase-note]")
    assert page.evaluate("id=>!caseNotes[id] && !caseHas(id)",solo["id"])
    page.keyboard.press("Escape")
    print(f"CSV and print preserved all {links} selected rows. Unnumbered enrollment exported {len(observed)} dated rows. Private note isolation and merge OK.")


def workflow_checks(page, requests):
    """Cold lookup, shared payments, cross-network evidence and a second researcher's view."""
    root = next((dist / "data").glob("?" * 20))
    rows = json.loads((root / "agencies.json").read_bytes())
    solo = next(n for n in rows if not n.get("group") and n.get("ccn") and n["kind"] == "hha")
    by_ccn = {}
    for n in rows:
        if n.get("paid") and n.get("shared_ccn"):
            by_ccn.setdefault((n["kind"], n["ccn"]), []).append(n)
    first, second = next(sorted(pair, key=lambda n: n["first_seen"]) for pair in by_ccn.values()
                         if len(pair) == 2 and max(n["first_seen"] for n in pair) > min(n["last_seen"] for n in pair))
    page.evaluate("localStorage.clear()")
    page.goto("about:blank")
    requests.clear()
    page.goto(f'{base}#/agencies?q={solo["id"]}')
    wait_table(page)
    assert page.locator("#table-results [data-open-agency]").count() == 1
    page.click("#batch summary")
    page.fill("#batch-ids", "\n".join((solo["id"], first["ccn"], "Z99999999999999")))
    page.click("#batch-run")
    page.wait_for_selector("#batch-results tbody")
    result = page.inner_text("#batch-results")
    assert all(term in result for term in ("Exact match", "Ambiguous", "No match", first["id"], second["id"]))
    historical = next((n, r["npi"]) for n in rows for r in n.get("prior", []) if r.get("npi") and n.get("npi") != r["npi"])
    page.goto(f"{base}#/agencies?q={historical[1]}")
    page.wait_for_selector(f'[data-open-agency="{historical[0]["id"]}"]')
    assert not any(x.endswith(("/agencies.json", "/path-names.json", "/path-edges.json")) for x in requests), requests
    page.goto(f'{base}#/compare/{first["id"]}/{second["id"]}')
    page.wait_for_selector("#shared-history", state="attached")
    assert "counted once" in page.inner_text("#tableview") and "Enrollment boundary" in page.inner_text("#tableview")
    assert page.evaluate("ns=>paymentSummary(ns).paid", [first, second]) == first["paid"]
    print("Exact, ambiguous, missing and prior identifiers, shared CCN payment and enrollment boundary: OK")

    # Pick a real same-date owner or controller in two home health filings outside numbered groups.
    a, b = page.evaluate("""async () => {
        const p = await loadPaths(true), seen = new Map();
        for (let i=0; i<p.strong.length; i++) {
            const j=i*4, party=p.edges[j], agency=p.edges[j+1];
            if (p.edges[j+2] || !p.strong[i] || !"oc".includes(p.cat[i]) || p.kinds[agency]!=="H") continue;
            const prev = seen.get(party);
            if (prev && p.strong[prev.i] & p.strong[i] && prev.agency !== agency) return [p.ids[prev.agency],p.ids[agency]];
            seen.set(party,{i,agency});
        }
    }""")
    page.goto(f"{base}#/path?from={a}&to={b}")
    page.wait_for_selector(".path-step")
    path = page.evaluate("location.hash")
    assert "via=" in path and "when=20" in path and page.locator(".path-step").count() == 2
    page.reload()
    page.wait_for_selector(".path-step")
    assert page.evaluate("location.hash") == path
    date = page.evaluate('new URLSearchParams(location.hash.split("?")[1]).get("when")')
    summaries = page.locator(".path-step summary").all_inner_texts()
    assert all(date in text for text in summaries)
    assert a in summaries[0] and b in summaries[1], "Same-name agencies need distinct enrollment IDs"
    page.click("#path-results .pin-actions [data-save-evidence]")
    page.locator(".path-step summary").first.click()
    page.locator(".path-step [data-source-save]").first.click()
    proof = page.evaluate("caseBookmarks")
    assert len(proof) == 2 and all(date in c for item in proof for c in item["citations"])
    assert a in proof[0]["title"] and b in proof[0]["title"] and a in proof[1]["title"]
    assert "row=" in proof[1]["href"] and date in proof[1]["href"]
    page.goto(base + proof[1]["href"])
    page.wait_for_selector(".link-detail[open] .notice-line")
    assert page.input_value("#filing-date") == date
    page.locator(".link-detail[open] .actions a").first.click()
    page.wait_for_selector("#party-list")
    assert b in page.inner_text("#party-list")
    print(f"Two unnumbered home health agencies, one common release ({date}), stable path and saved source row: OK")

    page.goto(base + "#/changes?event=Reported%20share%20changed")
    wait_table(page)
    page.locator("[data-filing]").first.click()
    page.wait_for_selector("#filing-reviewed")
    assert "Reported share changed" in page.inner_text(".differences")
    dates = page.locator(".compare-column h2").all_inner_texts()
    assert len(dates) == 2 and all(page.locator(".compare-column").nth(i).locator("[data-source-row]").count() for i in range(2))
    page.locator("[data-jump-line]").last.click()
    assert page.locator(".filing-line.highlight").count() == 2
    assert page.evaluate("""() => {
        const pair = [...document.querySelectorAll(".filing-line.highlight")];
        return document.activeElement === pair[0] &&
            pair[0].getBoundingClientRect().top === pair[1].getBoundingClientRect().top;
    }""")
    page.check("#filing-reviewed")
    page.reload()
    page.wait_for_selector("#filing-reviewed")
    assert page.is_checked("#filing-reviewed")
    page.click(".pin-actions [data-save-evidence]")
    check_review = "caseNotes[caseBookmarks.at(-1).ids[0]]"
    assert page.evaluate(check_review)["last"]["date"] == dates[1]
    page.uncheck("#filing-reviewed")
    assert not page.evaluate(check_review).get("last")
    page.check("#filing-reviewed")
    page.reload()
    page.wait_for_selector("#filing-reviewed")
    assert page.is_checked("#filing-reviewed")
    page.click("#casebtn")
    page.locator(".caseactions summary", has_text="Share evidence").click()
    public = download_text(page, "#casepublic")
    exported = json.loads(public)
    filing = exported["evidence"][-1]
    assert all(any(d in c for c in filing["citations"]) for d in dates)
    assert "reviews" not in exported and "notes" not in exported
    page.locator(".caseactions summary", has_text="Private backup").click()
    backup = download_text(page, "#casenotesout")
    assert len(page.evaluate("text => Object.keys(parseBackup(text).reviews)", backup)) == 1
    page.evaluate("id=>{caseNotes[id].last.revision='old';caseSave();caseDraw()}", filing["ids"][0])
    page.wait_for_function('document.getElementById("changed-count").textContent === "1"')
    page.check("#changed-only")
    page.wait_for_function("document.querySelectorAll('#casebody [data-revision]').length === 1")
    page.evaluate("localStorage.clear()")
    page.goto("about:blank")
    page.goto(base)
    wait_table(page)
    page.click("#casebtn")
    page.locator(".caseactions summary", has_text="Private backup").click()
    page.set_input_files("#casenotesin", {"name":"shared.json","mimeType":"application/json","buffer":public.encode()})
    page.click('[data-import="keep"]')
    assert page.evaluate("caseBookmarks") == exported["evidence"]
    page.keyboard.press("Escape")
    page.goto(base + filing["href"])
    page.wait_for_selector("#filing-reviewed")
    assert not page.is_checked("#filing-reviewed") and page.locator(".compare-column h2").all_inner_texts() == dates
    print("Share-change review, revision tracking, backup and clean import of both filings: OK")


def dated_graph_checks(page):
    page.goto(base + "#/networks")
    page.wait_for_function("() => G && network && G === network.source")
    assert page.evaluate("""() => document.dispatchEvent(new KeyboardEvent('keydown', {
        key:'f',ctrlKey:true,cancelable:true,bubbles:true}))""")
    # Recreate an all-time ownership link that only shows control in the latest filing.
    gid, eid, party, date = page.evaluate("""async () => {
        for (const {id} of INDEX.groups.slice(0,40)) {
            const d = await loadRecords(id);
            const e = d.edges.find(e=>e.cat==="owner" && projectEdge(e,INDEX.files,LATEST)?.cat==="control");
            if (e) return [id,e.to,publicId(e.from),LATEST];
        }
    }""")
    url = f"{base}#{gid}/{eid}?date={date}&party={quote(party, safe='')}"
    page.goto(url)
    page.wait_for_selector("#infobody [data-source-row]")
    snapshot = """() => {
        const e = network.edges.find(e=>e.highlighted);
        return [e.cat, e.pct, e.first, e.last, e.recs.map(r=>rowDates(r,INDEX.files)), location.hash];
    }"""
    details = page.evaluate(snapshot)
    assert details[:4] == ["control", None, date, date] and all(x == [date] for x in details[4]), details
    page.reload()
    page.wait_for_selector("#infobody [data-source-row]")
    assert page.evaluate(snapshot) == details
    page.click("#infobody a[href^='#/agency/']")
    page.wait_for_selector(".link-detail[open] [data-source-row]")
    md = download_text(page, "#agency-md")
    assert party in md and date in md
    page.goto(f"{base}#999999/{eid}?date={date}")
    page.wait_for_selector("#infobody #agency-extra details")
    assert page.locator("#agency-extra").count() == 1
    assert page.evaluate("current") == gid and "assignment changed" in page.inner_text("#netmsg")
    page.goto(f"{base}#/agency/{eid}?date=2026-01-21")
    page.wait_for_selector("#filing-date")
    assert "All Owners · No file for this date" in page.inner_text("#tableview")
    page.select_option("#filing-date", "2026-01-02")
    page.wait_for_function("document.getElementById('tableview').innerText.includes('Enrollments · No file for this date')")
    page.goto(f"{base}#/agency/{eid}?date=1900-01-01")
    page.wait_for_selector("#tableview [role=alert]")
    assert "1900-01-01" in page.inner_text("#tableview") and not page.locator("#agency-md").count()

    # Each network may have its own suffixed copy of a party. Follow the real anchor.
    src, dest, code = page.evaluate("""async () => {
        for (const {id} of [{id:979},...INDEX.groups.slice(0,20)]) {
            if (!INDEX.groups.some(g=>g.id === id)) continue;
            const d = await loadGroup(id);
            const n = d.nodes.find(n=>n.other_networks?.length);
            if (n) return [id,n.other_networks[0],publicId(n.id)];
        }
    }""")
    page.goto(f"{base}#{src}/{quote(code,safe='')}")
    page.click(f'#infobody [data-group="{dest}"]')
    page.wait_for_function("""([id,code]) => current === id && G && network.nodes.some(n=>n.highlighted && publicId(n.id) === code)""",
                           arg=[dest, code])
    print("Release-only role, dated deep link and Markdown, stale network, missing files and cross-network party: OK")
    return gid, eid, date


def fallback_checks(page, gid, eid, date):
    # Run last. These overrides apply to subsequent documents on this page.
    page.evaluate("localStorage.clear()")
    page.goto("about:blank")
    page.add_init_script("""
        if (location.search === '?blocked') {
            Object.defineProperty(window,'localStorage',{get(){throw new DOMException('Denied','SecurityError')}});
            const get = HTMLCanvasElement.prototype.getContext;
            HTMLCanvasElement.prototype.getContext = function(type,...args) {
                return type==='webgl2' ? null : get.call(this,type,...args);
            };
        } else {
            Storage.prototype.setItem = function(){throw new DOMException('Full','QuotaExceededError')};
        }
    """)
    page.goto(f"{base}?blocked#{gid}/{eid}?date={date}")
    page.wait_for_selector("#storage-warning")
    page.wait_for_selector("#infobody a[href^='#/agency/']")
    assert "Map unavailable" in page.inner_text("#infobody") and not page.evaluate("!!network")
    page.route("**/m/*.json", lambda route: route.fulfill(status=503,body="unavailable"))
    page.locator("#infobody a[href^='#/agency/']").first.click()
    page.wait_for_selector("#agency-extra [role=alert]")
    assert page.input_value("#filing-date") == date
    page.click(".pin-actions [data-case-toggle]")
    assert page.evaluate("caseItems") == [eid] and "Session only" in page.inner_text("#notice")
    page.click("#agency-md")
    page.wait_for_function("document.getElementById('agency-md').textContent === 'Retry export'")
    page.click("#casebtn")
    page.locator(".caseactions summary", has_text="Share evidence").click()
    page.click("#casecsv")
    page.wait_for_selector("#casestatus [role=alert]")
    page.unroute("**/m/*.json")
    assert eid in download_text(page,"#casestatus button")
    page.keyboard.press("Escape")
    assert date in download_text(page,"#agency-md")
    page.click("#agency-extra button")
    page.wait_for_selector("#agency-extra details")
    page.goto(base)
    wait_table(page)
    page.locator("#table-results [data-case-toggle]").first.click()
    page.wait_for_selector("#storage-warning")
    assert page.evaluate("caseItems.length === 1 && !localStorage.getItem(CASE_KEY)")
    assert "Session only" in page.inner_text("#notice")
    print("WebGL fallback, blocked and full storage, metric download failure and complete export retries: OK")


def shared_case_checks(browser, local_only, errors):
    """Two tabs in one profile must not revert a case or replace a note under the cursor."""
    ctx = browser.new_context()
    ctx.route("**/*", local_only)
    try:
        a, b = ctx.new_page(), ctx.new_page()
        for tab in (a, b):
            tab.on("pageerror", lambda e: errors.append(str(e)))
            tab.goto(base)
            wait_table(tab)
        ids = a.evaluate("tableFirst.slice(0,3).map(n=>n.id)")
        save = "#table-results [data-case-toggle]"
        a.locator(save).first.click()
        b.wait_for_function("caseItems.length === 1")
        b.locator(save).nth(1).click()
        a.wait_for_function("caseItems.length === 2")
        assert a.evaluate("caseItems") == ids[:2]
        note = "#casebody .caseitem:first-child [data-note=note]"
        expand = "#casebody .caseitem:first-child .private-fields summary"
        a.click("#casebtn")
        a.click(expand)
        a.fill(note, "first observation")
        a.locator(note).evaluate("el=>el.setSelectionRange(2,7)")
        b.wait_for_function("caseNotes[caseItems[0]]?.note === 'first observation'")
        b.locator(save).nth(2).click()
        a.wait_for_function("document.querySelectorAll('#casebody [data-revision]').length === 3")
        assert a.locator(note).evaluate("el=>document.activeElement===el && el.selectionStart===2 && el.selectionEnd===7")
        assert a.evaluate("caseItems") == ids
        b.click("#casebtn")
        b.click(expand)
        b.fill(note, "edit in another tab")
        a.wait_for_selector("#storage-warning:not([hidden])")
        assert "another tab" in a.inner_text("#storage-warning")
        assert a.input_value(note) == "first observation"
        a.fill(note, "local draft")
        assert a.evaluate("JSON.parse(localStorage.getItem(CASE_KEY)).notes[caseItems[0]].note") == "edit in another tab"
        a.locator(".caseactions summary", has_text="Private backup").click()
        backup = json.loads(download_text(a, "#casenotesout"))
        assert backup["notes"][ids[0]]["note"] == "local draft"
        print("Two-tab additions, active note selection, conflicting edits and recoverable private backup: OK")
    finally:
        ctx.close()


def slow_lookup(page):
    """Cold, compressed page with a simulated 1.6 Mbit/s connection and 150 ms latency."""
    cdp = page.context.new_cdp_session(page)
    cdp.send("Network.enable")
    cdp.send("Network.setCacheDisabled", {"cacheDisabled": True})
    profile = {"offline":False,"latency":150,"downloadThroughput":200000,"uploadThroughput":100000}
    page.set_extra_http_headers({"X-Test-Compression":"gzip"})
    cdp.send("Network.emulateNetworkConditions", profile)
    try:
        page.goto("about:blank")
        start = time.monotonic()
        page.goto(base)
        wait_table(page)
        initial = time.monotonic() - start
        # First record with an owner in the default results.
        page.locator("#table-results [data-open-agency]").first.click()
        page.locator(".link-detail:visible > summary").first.click()
        page.wait_for_selector(".link-body [data-source-copy]")
        evidence = time.monotonic() - start
        data = page.evaluate("""() => performance.getEntriesByType('resource')
            .filter(r=>r.name.endsWith('.json')).map(r=>[r.name.split('/').slice(-2).join('/'),r.encodedBodySize])""")
        assert any(p.startswith("r/") and size for p,size in data), data
        assert not any(p.endswith(("/agencies.json","/path-names.json","/search.json","/path-edges.json")) for p,_ in data), data
        print(f"Cold 1.6 Mbit/s, 150 ms, gzip: {initial:.2f}s to agencies, {evidence:.2f}s to first copyable source, {sum(b for _,b in data):,} JSON bytes")
    finally:
        cdp.send("Network.emulateNetworkConditions", {**profile,"latency":0,"downloadThroughput":-1,"uploadThroughput":-1})
        cdp.detach()
        page.set_extra_http_headers({})


def payload_report(paths):
    raw_total = packed_total = 0
    codec = "brotli" if shutil.which("brotli") else "gzip"
    for name in sorted(paths):
        raw = (dist / name).read_bytes()
        packed = subprocess.run(["brotli", "-c"], input=raw, capture_output=True, check=True).stdout if codec == "brotli" else gzip.compress(raw)
        raw_total += len(raw); packed_total += len(packed)
        print(f"  {name}: {len(raw):,} raw / {len(packed):,} {codec} bytes")
    print(f"Default payload: {raw_total:,} raw / {packed_total:,} {codec} bytes")
    assert packed_total <= 500_000, "Default page exceeds 500 KB compressed"


try:
    with sync_playwright() as p:
        exe = shutil.which("chromium-browser") or shutil.which("chromium")
        browser = p.chromium.launch(executable_path=exe, headless=True,
            args=["--mute-audio", "--enable-gpu", "--use-angle=gl-egl", "--ignore-gpu-blocklist"])
        page = browser.new_page(viewport={"width": 1400, "height": 900}, accept_downloads=True)
        errors, external, requests = [], [], []
        page.on("pageerror", lambda e: errors.append(str(e)))
        def local_only(route):
            url = urlparse(route.request.url)
            if url.scheme in ("http", "https") and url.hostname != "127.0.0.1":
                external.append(route.request.url); route.abort()
            else: route.continue_()
        page.route("**/*", local_only)
        page.on("request", lambda request: requests.append(urlparse(request.url).path))
        page.goto(base)
        wait_table(page)
        assert page.locator("body").get_attribute("data-section") == "agencies"
        # The private build is marked on every view; the public page has no marker at all.
        assert (page.locator("body").get_attribute("data-private") is not None) == PRIVATE
        assert page.locator("#private-badge").count() == PRIVATE and (not PRIVATE or page.locator("#private-badge").is_visible())
        assert page.locator("#table-results tbody > tr").count() <= 100
        initial = {"index.html"} | {p.lstrip("/") for p in requests if p.endswith((".json", ".js", ".css", ".svg"))}
        assert all(re.search(r"/[a-f0-9]{20}/", p) for p in requests if p.endswith(".json"))
        assert not any(re.search(r"/(index|agencies|search|path-names|path-edges)\.json$|/g/|/r/", p) for p in requests), requests
        payload_report(initial)
        assert page.locator("#casebtn").is_visible()
        assert page.locator("[data-open-agency]").count() == 100
        assert page.evaluate("!network && !G")
        # Networks is an explicit choice. Its example stays in the list and defers search.
        page.goto(base + "#/networks")
        page.wait_for_function("() => G && network && network.nodes.length > 0 && document.querySelector('#list .grp.sel')", timeout=30000)
        assert page.locator("body").get_attribute("data-section") == "networks"
        assert page.locator('#topnav a[href="#/networks"]').get_attribute("aria-current") == "page"
        assert page.locator("#list").is_visible() and not page.locator("#side").evaluate("el => el.classList.contains('detail')")
        assert page.evaluate("() => current === defaultNetwork(INDEX.groups) && !network.nodes.some(n => n.highlighted)")
        assert page.evaluate("() => window.scrollY === 0")
        assert not any(path.endswith("/search.json") for path in requests)
        # Shareable filters, a complete CSV (not just the visible page), table back navigation.
        page.goto(base + "#/agencies?state=CA")
        wait_table(page)
        # Export on the same keystroke. A debounced repaint must not leak the previous filter.
        with page.expect_download() as download:
            page.evaluate("""() => {
                const q = document.getElementById("table-q");
                for (const text of ["old", "care"]) {
                    q.value = text;
                    q.dispatchEvent(new Event("input", {bubbles:true}));
                }
                if (!document.getElementById("table-results").inert) throw Error("stale results still active");
                document.getElementById("table-csv").click();
            }""")
        page.wait_for_selector("#table-results:not([aria-busy]) tbody tr")
        assert page.locator("#table-state").input_value() == "CA"
        assert page.locator("#table-q").input_value() == "care"
        assert page.evaluate("() => tableFiltered.every(n => n.state === 'CA')")
        assert "q=care" in page.url
        assert download.value.suggested_filename == "caregraph-agencies.csv"
        filtered = page.evaluate("tableFiltered.map(n => n.id)")
        data = list(csv.DictReader(io.StringIO(download.value.path().read_text(encoding="utf-8-sig"))))
        assert [row["Enrollment ID"] for row in data] == filtered
        print(f"CA care export includes all {len(filtered):,} records")
        origin = page.evaluate("location.hash")
        page.locator("[data-open-agency]").nth(25).click()
        page.wait_for_selector("#agency-md")
        assert page.locator(".pin-actions").bounding_box()["y"] < 160
        page.locator(".record-nav a", has_text="Next").click()
        page.wait_for_function(
            "id => location.hash.endsWith(id) && !!document.querySelector('#agency-md')", arg=filtered[26])
        page.click(".record-nav .back"); wait_table(page)
        assert page.evaluate("location.hash") == origin
        page.wait_for_function("id => document.activeElement?.dataset.openAgency === id", arg=filtered[26])
        page.goto(base + "#/addresses?overlap=never"); wait_table(page)
        page.locator("[data-address]").first.click()
        page.wait_for_selector(".address-detail [data-open-agency]")
        assert page.locator(".matrix tbody tr").count() >= 2
        page.select_option("#tenant", index=1)
        assert page.locator(".matrix .same").count() == 0
        with page.expect_download() as listing:
            page.click("#tenant-csv")
        assert listing.value.path().stat().st_size > 100
        page.check("#together")
        assert page.locator(".matrix tbody tr").count() == 1
        tenant = page.locator("#tenant").input_value()
        origin = page.evaluate("location.hash")
        page.locator("#matrix th [data-open-agency]").click()
        page.wait_for_selector("#agency-md")
        page.go_back()
        page.wait_for_selector("#matrix [data-open-agency]")
        assert page.evaluate("location.hash") == origin
        assert page.locator("#tenant").input_value() == tenant and page.is_checked("#together")
        page.goto(base + "#/changes"); wait_table(page)
        with page.expect_download() as download:
            page.click("#table-csv")
        assert download.value.suggested_filename == "caregraph-changes.csv"
        events = list(csv.DictReader(io.StringIO(download.value.path().read_text(encoding="utf-8-sig"))))
        assert len(events) == page.evaluate("tableFiltered.reduce((n,g)=>n+g.events.length,0)")
        assert len({(e["Before"],e["Release"]) for e in events}) == 1
        print("tables, filters, CSV, address expansion and table back: OK")
        case_export_checks(page)
        workflow_checks(page, requests)
        dated = dated_graph_checks(page)
        # Network rendering and deferred row URLs. No records requested just to draw a graph.
        for gid in ids:
            page.goto("about:blank"); requests.clear()
            t0 = time.time(); page.goto(f"{base}#{gid}")
            page.wait_for_function("gid => current === gid && G && network && network.nodes.length > 0", arg=gid, timeout=30000)
            assert not any("/r/" in path for path in requests)
            renderer = page.evaluate("""() => { const gl = network.gl, ext = gl.getExtension('WEBGL_debug_renderer_info');
              return ext ? gl.getParameter(ext.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER); }""")
            assert not any(token in renderer.lower() for token in ("swiftshader", "llvmpipe", "softpipe", "software rasterizer")), renderer
            assert renderer and renderer != "WebKit WebGL", "Cannot verify real GPU renderer"
            ov = page.evaluate(OVERLAPS)
            assert ov["overlaps"] == 0, (gid, ov)
            page.evaluate("() => select(network.nodes.find(n => !n.hidden && isEnr(n)))")
            wait_panel(page)
            node_sources = page.locator('#infobody a[href^="http"]').count()
            assert node_sources > 0
            with page.expect_download() as export:
                page.click('#infobody [data-export]')
            assert export.value.suggested_filename.startswith("caregraph-") and export.value.suggested_filename.endswith(".md")
            page.evaluate("() => select(null, network.edges.find(e => !e.hidden))")
            wait_panel(page)
            edge_sources = page.locator('#infobody a[href*="data-api"]').count()
            assert edge_sources > 0
            # Double-click a dot: its shown neighbours ring it, the dot stays, the layout is frozen.
            spot = page.evaluate("""() => { const n = network.nodes.find(n => !n.hidden && isEnr(n) && network.edges.some(e => !e.hidden && (e.from === n.id || e.to === n.id)));
              const r = network.canvas.getBoundingClientRect(), p = network.worldToScreen(n.x, n.y); return {id: n.id, x: r.left + p.x, y: r.top + p.y, wx: n.x, wy: n.y}; }""")
            page.mouse.dblclick(spot["x"], spot["y"])
            after = page.evaluate("id => { const n = network.nodeById.get(id); return {x: n.x, y: n.y, msg: document.getElementById('netmsg').textContent}; }", spot["id"])
            assert after["msg"].startswith(("Gathered", "No ")) and (after["x"], after["y"]) == (spot["wx"], spot["wy"]), (gid, after)
            assert page.locator("#animate").get_attribute("aria-pressed") == "false"
            print(f"#{gid}: {ov['visible']} dots, no overlaps; {node_sources} node / {edge_sources} edge sources; {time.time() - t0:.2f}s; GPU {renderer}")
        # A hidden officer / one-link node must be revealed by a deep link.
        node = page.evaluate("() => network.nodes.find(n => n.hidden)?.id || network.nodes.find(n => n.kind === 'person').id")
        page.goto("about:blank"); page.goto(f"{base}#{ids[-1]}/{quote(node, safe='')}")
        page.wait_for_function("id => network && network.nodes.some(n => n.id === id && n.highlighted && !n.hidden)", arg=node)
        wait_panel(page)
        if PRIVATE:
            person = page.evaluate("() => { const n = network.nodes.find(n => n.kind === 'person'); select(n); return n.name; }")
            wait_panel(page)
            assert not person.startswith(("Person ", "Entity ")) and "Pseudonymized" not in page.locator("#infobody").inner_text(), person
        assert not page.locator("#legendwrap").evaluate("el => el.open")
        assert not page.locator("#advanced").evaluate("el => el.open")
        # Fail a record download once, then use the visible Retry.
        page.goto("about:blank")
        page.route("**/r/*.json", lambda r: r.fulfill(status=503, body="unavailable"))
        page.goto(f"{base}#{ids[-1]}/{quote(node, safe='')}")
        page.wait_for_selector("#recordretry")
        assert page.locator('#infobody a[href*="data-api"]').count() == 0
        page.unroute("**/r/*.json")
        page.click("#recordretry"); wait_panel(page)
        # Hold search until the box has a query: no premature no-match result.
        page.goto("about:blank")
        page.route("**/search.json", lambda r: r.fulfill(status=503, body="unavailable"))
        page.goto(base + "#/networks")
        page.wait_for_function("() => G && network && network.nodes.length > 0 && document.querySelector('#list .grp.sel')")
        page.fill("#q", "care")
        page.wait_for_selector("#searchretry")
        page.unroute("**/search.json"); page.click("#searchretry")
        page.wait_for_function("() => searchData && !document.getElementById('list').textContent.includes('Loading search')")
        # Path names load on the first keystroke; the edges wait until Find.
        page.goto("about:blank"); requests.clear(); page.goto(base + "#/networks")
        page.wait_for_function("() => G && network && network.nodes.length > 0 && document.querySelector('#list .grp.sel')")
        page.locator("#connection summary").click()
        page.fill("#pathfrom", "care")
        page.wait_for_function("() => !!pathsData")
        assert not any("path-edges.json" in path for path in requests)
        page.evaluate("""() => {
            const edge = G.edges[0];
            pickPathName("pathfrom",pathsData.ids.indexOf(edge.to));
            pickPathName("pathto",pathsData.ids.indexOf(publicId(edge.from)));
            $("pathstrong").checked = false;
        }""")
        page.click("#pathfind")
        page.wait_for_selector(".path-step")
        assert page.evaluate("!!pathsData.edges")
        page.click(".path-step summary")
        assert page.locator(".path-step [data-source-row]").count()
        print("hidden-node deep links, deferred records/search/path data and retry: OK")
        page.set_viewport_size({"width": 390, "height": 844})
        page.goto("about:blank"); page.goto(base); wait_table(page)
        page.locator("[data-open-agency]").first.click()
        page.wait_for_selector("#agency-md")
        page.click(".record-nav .back"); wait_table(page)
        assert page.locator("#tableview").is_visible()
        page.goto(base + "#/networks"); page.wait_for_selector(".grp")
        assert page.evaluate("() => current === null && G === null && (!network || network.nodes.length === 0)")
        page.locator(".grp").first.focus()
        page.keyboard.press("Enter")
        page.wait_for_function("() => G && document.body.dataset.view === 'map'")
        assert page.locator("#fit").is_visible()
        print("phone tables, back navigation and keyboard network access: OK")
        page.set_viewport_size({"width":1400,"height":900})
        slow_lookup(page)
        shared_case_checks(browser, local_only, errors)
        fallback_checks(page,*dated)
        assert not external, external
        assert not errors, errors
        browser.close()
        print(f"site_smoke: passed ({dist}{', private build' if PRIVATE else ''})")
finally:
    server.shutdown()
