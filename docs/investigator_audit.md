# CareGraph investigator audit

26 December 2026 · [Public site](https://caregraph.lasu.dev/) · Build `cc422f10e3a050ad8fb5`

> This report describes the audited public build above. The desktop implementation and regression tests in this repository address these findings. See the [investigator guide](../site/about.html) for the updated workflow and [verification commands](../README.md#build) for local builds. Deployment is separate.

**Fix the chain of evidence first.** Exporting a case from another network changed the CMS records shown for a link. A separate counting error repeats payments in published totals. Both can survive into an investigator’s notes.

**Until fixed**, reload the page after a case export, reopen the link and check the dated CMS rows. For an agency outside a numbered network, use its Markdown export after metrics finish loading. Check notes before sharing files. For payment analysis, count each provider type, CMS Certification Number (CCN) and year once within the set being analyzed.

## What to ship first

| Priority | Change | Test for completion |
|---|---|---|
| 1 | Isolate case exports and include every enrollment | Exporting B leaves A’s evidence unchanged. A single-agency case keeps all its links. |
| 2 | Correct payment totals and metric attribution | A provider payment counts once per set. Hospice metrics cannot appear on a home health record. |
| 3 | Make dates govern paths, roles and citations | Opening, sharing and exporting a dated link all show the same release and role. |
| 4 | Start with universal lookup and a compact agency page | Any enrollment ID opens the right record, even without a map. Saving and citing require no scrolling. |
| 5 | Turn Changes into a review queue | One comparison shows both filings, the differences and any gaps. It can be saved to a case. |

**Quick wins while the larger fixes land.** Link every empty network search to the same query in Agencies. Pin Save and Export above the timeline. Put the release date next to each role and the payment year next to every dollar amount.

Keep the pseudonymous person codes, original address spellings, row links, shareable table filters and separation between indicators and findings. The filtered Agencies CSV correctly returned all 3,345 California matches for `care` from a 100-row page.

## Evidence that can go wrong

### 1. Exporting one network changes the displayed records of another

In a fresh browser, use **Add to case** on the first #513 row on [this Agencies page](https://caregraph.lasu.dev/#/agencies?page=148) without opening its graph. Open the first row of [the unfiltered first page](https://caregraph.lasu.dev/#/agencies) (#1615), fit the graph and click a line. Export the case CSV, close the tray, then click the same line again.

* One line went from **12 records to 5**, with the first role changing from indirect ownership (35) to direct ownership (34). All 12 links in the displayed graph had records that differed from the original network’s cached records. Reloading restored the original 12 records on that line.
* [Case assembly](../site/case.js#L43-L59) temporarily changes the global selected network. [`loadRecords`](../site/index.html#L288-L296) then writes into the visible graph by array position. I reproduced this in the public build and current source. The error affects the browser’s display. The source files stay intact.

Make record loading return data for the requested group without changing the displayed group. Let the view attach records only to its own graph. Compare the selected edge, records, URLs and active release before and after CSV and print, including two concurrent cold loads.

### 2. A case can lose public evidence and keep private notes

Every one of the **13,101** enrollments outside numbered networks had published links. Case assembly skips them because their table group is null. One tested record had 30 links in its panel and Markdown, an empty CSV links field and no links or timeline in print.

Resolve the same `solo-<enrollment ID>` data as the panel. Build Markdown, CSV and print from one dated record. Include a separate machine-readable row per link, with stable endpoints, source file, role code, percentage, association date and observed releases. Distinguish missing data, unassessed checks and failed downloads.

* With a simulated metrics outage, live Markdown silently omitted the metrics and case CSV stopped with an error. Current source [catches the error](../site/case.js#L45) and emits blank fields. Offer retry or an explicitly marked partial export.
* CSV and print included my synthetic note automatically. Removing the agency left its note in the [notes JSON](../site/case.js#L107-L121) while its ID disappeared from the case list. A fresh browser hid the import control. Keep **Case (0)** visible, separate **Share evidence** from **Back up private notes**, preview included fields, and offer both remove and erase. Show conflicts before importing.

### 3. Payment totals repeat the same provider-year

[Payments](../scripts/build_graph.py#L123-L132) are keyed by provider type and CCN for a year. [Networks](../scripts/build_graph.py#L500-L505) and [addresses](../scripts/site_tables.py#L201-L223) sum enrollment rows. A CCN can span multiple enrollments.

| Reconciliation of published 2024 amounts | Result |
|---|---:|
| Sum of all 15,115 enrollment rows with payment amounts | $44,164,300,573 |
| Sum of 14,617 distinct provider type and CCN pairs | $42,483,839,219 |
| Repeated amounts if someone sums the full table | **$1,680,461,354** |
| Published totals containing repeats | **50 networks and 367 address rows** |

One address total was three times the unique amount. The difference measures repeated attribution in this data. It says nothing about excess billing or Medicare overpayments. Addresses and networks can overlap, so their totals cannot be added together.

Show both enrollment and distinct provider counts. Recompute totals within each selected set, label the payment year and flag shared CCNs. For 292 enrollments first seen in 2025 or later, the page attaches a 2024 payment. Describe it as CCN history until the operator for that payment year is established. I found no repeated paid keys in the active-only subset.

Fix the reverse problem too. [Metrics are keyed by CCN alone](../scripts/build_site.py#L229-L236). Four home health enrollments matched hospice metrics. I opened one and saw hospice peers. Twenty past hospice enrollments also inherited the “Owner or controller added” indicator through CCNs shared with later enrollments. Key measures by type, CCN and period. Attach filing-based checks to the enrollment and releases that qualified.

### 4. A dated graph can still tell an all-time story

[`activeAt`](../site/index.html#L570-L578) checks whether a link appears in a release. Its [category, roles and percentage](../scripts/build_graph.py#L150-L164) summarize its history. Among the 78,126 links classified as ownership, **420** appeared in the latest file with only other roles. With 29 September 2026 selected, one panel showed 100% indirect ownership alongside control. The selected file listed control only.

The path finder already warns that dates may differ. In the numbered networks, 1,421 of 18,102 enrollment pairs sharing a qualifying owner or controller had **no common release for any such shared role**. This measures two-hop links. Other routes may exist.

I found a two-step path with one leg ending in October 2024 and the other listed only in January 2026. [Opening a step](../site/index.html#L486-L510) switched the view to all releases, then replaced the source records with the same step list. Reloading lost the path.

* Default to **Listed together**, with **Any time** available. Search each comparable release for a path so a short historical route cannot hide a valid longer one. Show the common dates or the gap on the result.
* Derive each role, share and citation from that release’s records. Label later revocations separately. January 2026 has different owner and enrollment file dates. Show “No file for this date” where applicable and offer the nearest dated file.
* Keep the path visible and expand the clicked step inline with source rows, link strength and a plain-language explanation. Preserve the chosen date. Give keyboard users the same evidence through a list.

## A shorter route from tip to evidence

### Start with one lookup

The site opens on network #14, with 134 of 323 nodes visible. It looks like an editorial choice. [The selection rule](../site/graph_logic.js#L2) just picks an example. Searching for an exact, unique home health CCN left that unrelated graph on screen, suggested fewer letters, and returned no path candidates. [Agencies](https://caregraph.lasu.dev/#/agencies) found it immediately.

| What the user can search | Enrollments covered |
|---|---:|
| Agencies | 22,227 |
| Network search and path candidates | 9,126 |
| Outside both tools | **13,101 (59%)** |

[Numbered networks require a hospice](../scripts/build_graph.py#L379-L396). That excludes 9,899 of 13,995 home health enrollments. Among those excluded, **1,965** shared a qualifying owner or controller with another excluded home health enrollment in the same release. “No multi-agency network” can shut down a good lead.

* Make Agencies the starting screen. Search once across enrollment IDs, CCNs, agency National Provider Identifiers (NPIs), agency and company names, locations and public person codes. Group results by type, show the matching field, preserve leading zeros and list every matching enrollment. A pasted column of IDs should return exact matches, ambiguous matches and misses.
* Say **“Agency found · outside the published hospice networks”** and open its evidence. Offer **Show other agencies listed with this owner** even outside the numbered networks. Label #14 **Explore an example**. Let users load the next 300 networks.
* All 22,227 agency nodes carried an NPI. A known one returned zero table hits, with no visible registry link in the tested panel. Use the existing [agency registry helper](../site/graph_logic.js#L39-L41). In [Addresses](../site/tables.js#L106-L109), change the search hint to match the actual fields or index the tenants. Even a CCN from an expanded row failed there.

### Make the agency page the workspace

For an active hospice with six links, the median link count, a 49-entry timeline pushed **Add to case** 4,172 pixels down a 346-pixel-high panel on a 1280 × 720 laptop. That is twelve panel heights. Current source moves Summary up, but [the actions](../site/index.html#L780-L781) still sit 3,556 pixels down.

Use the space for the next decision. Keep this header visible. Open the map on demand.

> **Agency name** · Type · State · Status as of release
>
> Enrollment ID · CCN · NPI · Other enrollments using this CCN
>
> **Save to case** · **Compare** · **Copy citation** · **View network**
>
> **Who connects this agency to the other one?**
>
> Shared party · Role at each agency · Dates listed together · Source rows
>
> **What weakens this link?** Different dates, different suites, a common intermediary or a missing file.

Start with direct relationships. Group officers, historical roles and building matches separately. Let users pin two agencies and compare owners, control, percentage, exact address, payments and available peer measures side by side. Keep the public visit-frequency comparison available under **Metrics** if the current layout ships. I could no longer find it in that version.

### Trace what continued when an enrollment ID changed

Of 540 provider type and CCN pairs associated with exactly two enrollments, **500** went from the last listing of one ID to the first listing of the next in consecutive enrollment files. Only 129 had qualifying owner/control records on both exact boundary dates. Of those, 43 shared a party across the change, including 24 where the agency NPI also changed.

Offer **Compare previous enrollment**. Show old and new IDs, agency names, NPIs, suites and continuing or newly listed parties. Mark missing role files as unknown. Keep the payment history on a single CCN timeline. This gives investigators a reason to check continuity while leaving any conclusion about succession to the evidence.

### Compare filings instead of counting changes

[Changes](https://caregraph.lasu.dev/#/changes) has 100,404 rows. Clicking an ownership change took me to an agency with 99 timeline entries and no selected comparison. The person who spotted the change now gets to find it twice.

* **Group by enrollment and release pair.** The 76,890 owner/control adds and removals become **24,011 comparisons**, 69% fewer items to open. Keep the individual rows in the comparison and CSV. Add search by enrollment or public party code.
* **Explain the difference.** Of those raw rows, 31,417 coincided with the enrollment appearing for additions or disappearing for removals on the same release date. Put those in a separate filter. A filing correction, a gap and a transfer can look alike.
* **Show both files.** Display old and new role, percentage and association date with a source button on each side. [The change builder](../scripts/site_tables.py#L135-L174) intentionally ignores percentages. In **655** enrollment comparisons the reported percentage set changed on a link with the same ownership codes and there was no owner/control event for that enrollment. Offer **Reported share changed** as a separate review filter.
* **Remember progress locally.** Default to the latest comparable pair. Add Previous, Next, Reviewed, Save to case and “Changed since I last checked” for saved enrollments. Keep a reason and a last-reviewed release. On a new build, reopen only changed evidence and preserve the original citation.

### Check whether tenants were ever listed together

Of 5,193 address and building rows, **632** never had two distinct enrollments listed in the same release. These are valid historical leads. The useful question is whether the timing supports the lead.

Show **Same suite**, **Same building** and **Listed in different releases** separately. Give each enrollment one row with a mark per observed file, a distinct mark for missing files and a filter for dates shared with the selected agency. Merge spelling variants in the display and keep the raw strings one click away. In 669 rows one enrollment had multiple variants. Preserve the expanded address and focused tenant on Back.

### Make a finding reproducible by a colleague

Save a specific link, path, comparison or source row to a case alongside the agency. Give it three short fields for **Observation**, **Alternative explanation** and **Next check**. A colleague should be able to open the evidence without receiving any of those notes.

**Copy citation** should include the dataset, release, enrollment, public party code, role, reported percentage, association date, row filter, retrieval date and build ID. [CMS links](../site/graph_logic.js#L17-L20) open agency-level results. Say which fields to compare. Offer the query and the original file link. Five of six sampled CMS queries returned the expected records. One older home health query was rate-limited twice. All 69 source entries already have file URLs.

Save stable endpoints and dates in shared links. [Network numbers](../scripts/build_graph.py#L393-L396) depend on size and can move between builds. Following “also in” from #979 to #644 opened the right network but lost the party. Re-select it at the destination. If a later build cannot resolve a link, say which part changed and keep the saved evidence readable.

## Simplifications and quality of life

| Friction observed | Smallest useful change |
|---|---|
| At 390 × 844, Agencies squeezed 850 pixels of table into 374. The case action began at x=792. Changes started its first result at y=622. | Show name, place, status and Save in a compact list. Expand for columns. Keep one-line caveats by the relevant field and put methods one tap away. |
| Back preserved the table’s pixel offset but the selected agency moved as indicator chips filled in. | Reserve chip space, restore focus by enrollment ID and keep Previous / Next within the filtered results. |
| In 397 hospice enrollments with no flags, at least eight of nine indicators were unassessed. | Replace “No indicators apply” with counts such as **0 triggered · 1 assessed · 8 unavailable**. Keep the denominator, year, peer group and reason for missing data visible. Avoid an overall suspicion score. |
| The [source label](../scripts/build_indicators.py#L49-L50) “Recently began billing” overstates the evidence. For 28 flagged enrollments, the CCN also had a 2021 billing row. | Keep the public wording “Present in 2024 billing file, absent in 2022”. Describe the [owner check](../scripts/build_indicators.py#L124-L129) as a comparison of its two actual endpoints. |
| When [WebGL2](../site/renderer.js#L311-L312) was unavailable, clicking an agency produced no detail or message. Blocking browser storage stopped even table startup. Simulated full storage gave no save warning. | Render the HTML record independently. Show “Map unavailable” and “Session only · download a backup” as needed. Confirm saves only after writes succeed. |
| The graph intercepted Ctrl+F. Automated checks found unnamed release, state and sort controls, low-contrast counters and undersized targets. | Ignore modified [shortcut keys](../site/index.html#L952-L958), label controls, darken counters and enlarge disclosure and source targets. Make all links reachable from the list by keyboard. |

### Spend the download budget where the user is looking

I summed the deployed Brotli response sizes for each cold visit, including idle requests and excluding headers. Actual load time depends on the device and connection.

| Entry | Transfer | First change |
|---|---:|---|
| Agencies, first 100 rows | 59 KB | Keep this fast entry. |
| Networks, desktop home | 1.26 MB | Fetch the 1.09 MB search index on intent. |
| Agency detail, one sample | 4.33 MB | Split the 3.09 MB metrics file by provider type and CCN bucket. |
| Changes, first 100 rows | 2.71 MB | Load one release pair at a time. Keep full export explicit. |

The [500 KB build check](../scripts/build_site.py#L430-L450) counts Agencies. Add a check for the route that actually opens and measure time to usable evidence on a slow connection.

## How to verify the redesign

Give investigators three tasks with known answers. Measure time, wrong conclusions and whether a second person can reproduce the result. A fast wrong answer fails.

1. Find a home health enrollment by exact ID, identify another agency with the same controller and cite a common release.
2. Compare two tenants listed years apart, explain the limits of the address match and export the supporting records.
3. Review a share change, save its two filings and share a case. A colleague must recover both rows, the original date and one correctly counted payment. No private note should travel with it.

### Scope and limits

I matched 30 deployed assets byte for byte to the public build, including the page, scripts, indexes, tables and sampled data buckets. I replayed that build locally in Chromium with software WebGL at desktop, laptop and phone sizes. Source line references use commit `56648ea`. I also retested selected failures against the local working copy. Both versions differ from production.

I checked 22,227 enrollments, 230,675 links and the full change and address tables. Independent Python and Node calculations agreed on the main counts. For shared-role comparisons I matched public party IDs, excluded links marked weak, used role codes 34, 35, 38 and 43, and intersected observed release dates. A shared filing date alone cannot establish real-world control or occupancy.

The existing logic, loading and table tests passed. I also tested exports, navigation, missing data, disabled graphics and storage, and ran axe-core 4.14.1. The six CMS spot checks covered enrollment and payment rows. This was a product audit with simulated tasks, without investigator interviews, a full upstream reconciliation, physical device testing or a formal accessibility assessment.
