# CareGraph

CareGraph uses quarterly CMS records to track who runs Medicare-enrolled hospices and home health agencies, which share owners or buildings and how those links change.

https://caregraph.lasu.dev

The repository includes code and methods. To build the site, download
the data from data.cms.gov and oig.hhs.gov.

## Privacy and interpretation
- Owners keep the same `Person XXXXXXXXXXXXXXXX` code across agencies. `scripts/site_tables.py` computes it from the CMS associate ID using HMAC-SHA256 with a secret key stored separately. Entities that reveal names, including trusts and estates get `Entity` codes.
- Revocation reasons involving felonies or exclusions read "Other grounds; see the CMS record".
- Only agency indicators that passed backtesting against later CMS revocations appear. There’s no combined score. Links and indicators cannot establish wrongdoing.
- Before publication, `scripts/site_sanity.py` checks every file for owner names, CMS IDs and criminal grounds.

## Methodology
- **Networks** (`scripts/build_graph.py`) use qualifying owners, controllers and practice addresses. An address
  needs a common release. Building-only matches and secondary roles remain visible. Numbered networks include
  a hospice. The agency, party, comparison and path views also cover enrollments outside these networks. Address merges and their reasons are in `scripts/address_aliases.json`
  (checked with the U.S. Census geocoder, `scripts/check_address_aliases.py`); multi-tenant buildings that should not
  join networks are listed in `scripts/address_multitenant.json`.
- **Indicators** (`scripts/backtest_indicators.py`, results in `docs/indicator_backtest.md`): candidate checks were
  declared before any result was seen and tested on the January 2024 cohort against revocations that came later,
  using a Mantel-Haenszel risk ratio stratified by state and a Bonferroni-adjusted threshold. Only hospice checks
  passed; home health agencies get metrics and national percentiles but no indicators.
- **Metrics and indicators** (`scripts/build_indicators.py`) use provider type and CCN for billing and enrollment ID
  for filing checks. Payments count once per type, CCN and year within each set. Overlapping sets are non-additive.
- **Evidence** (`scripts/site_tables.py`) compares consecutive releases of each dataset. A dated view uses exact
  file membership. The public exports omit local notes and review history. See [the investigator guide](site/about.html)
  for lookup, citations, filing review and sharing cases.

## Build
Requires Python 3.12+, Node 22, `brotli`, and about 3 GB of free RAM.

    python3 -m venv .venv && .venv/bin/pip install -r requirements.txt
    scripts/download.sh && scripts/download.sh --history     # CMS and OIG files into data/raw/
    .venv/bin/python -I scripts/build_db.py                  # data/fraud.duckdb
    python3 -I scripts/cms_files.py                          # data.cms.gov API endpoint per release (source links)
    mkdir -p out && .venv/bin/python -I scripts/backtest_indicators.py   # out/indicator_backtest.md
    .venv/bin/python -I scripts/build_indicators.py          # data/derived/indicators.json
    .venv/bin/python -I scripts/build_site.py --public       # site/dist/ (creates ~/.config/caregraph/person_hmac_key on first run)
    .venv/bin/python -I scripts/site_sanity.py               # publication check
    python3 -IB scripts/test_site_tables.py                 # data and attribution tests
    python3 -IB scripts/test_company_rows.py                # grouped corporate source rows
    node site/test_logic.js && node site/test_loading.js     # logic and loading tests
    node site/test_case.js                                  # local review, backup and export scope
    node site/test_data.js                                  # browser rules on all built records, totals and releases

With system Python Playwright, Chromium and WebGL2 available, test the built site on a local server.

    systemd-run --user --scope -p MemoryMax=1800M -p MemorySwapMax=1400M /usr/bin/python3 -BP scripts/site_smoke.py

The smoke test checks evidence, navigation, downloads, storage and WebGL fallbacks, and a throttled first visit.
Add `--desktop-review` for the [December 2026 public data regressions](docs/desktop_review.md), including a full agency CSV.
Rebuild indicators before building the site. Publish only `site/dist/` after the publication check passes.

Keep the key secret and backed up: anyone with it can recompute codes from CMS IDs, and a new key changes every code.
Your key gives every person different codes from the live site.

## Data sources
CMS Hospice and Home Health Agency All Owners and Enrollments files (quarterly, 2023 to 2026), CMS Revocation
Extract, CMS Post-Acute Care Utilization by Provider (2021 to 2024), Care Compare hospice data, and the HHS-OIG
List of Excluded Individuals/Entities. Exact URLs are in `scripts/download.sh`.

## Report fraud
This project does not take tips. Report suspected Medicare fraud to the HHS Office of Inspector General:
https://oig.hhs.gov/fraud/report-fraud/ or 1-800-HHS-TIPS.

## Corrections and privacy
Corrections, removal requests and privacy questions: lasushin@proton.me. Privacy notice: https://caregraph.lasu.dev/about.html#privacy

## License
MIT (code). The CMS and OIG data are U.S. government works.
