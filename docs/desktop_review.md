# CareGraph desktop review by Opus and Neon

26 December 2026 · Commit `b8cac7e` · Follow-up to the [original investigator audit](investigator_audit.md)

**Follow-up on 26 December.** The desktop fixes below passed local checks using the September 2026 filings and October revocation extract. Record IDs are test cases. A shared listing, change or payment does not establish wrongdoing.

## What changed for investigators

- **Save comparison** keeps both filings, the rows behind shared roles and the before/after values in Evidence JSON. An absent role and a missing file have different labels. Saving a row keeps its date and adds the agency with **All releases** by default. Change its **Export range** in Case. Previously saved citations keep their original content.
- **Source CSV** separates the filing identity from a dated enrollment reference when the release lacks an enrollment row. It includes a separate revocation extract when relevant. Grouped companies have original CSV record numbers, starting at 1 after the header.
- **Changes** distinguishes a switch of provider file series, a continuing party changing roles, and an enrollment entry or exit on a nearby publication date. The CSV keeps the two dates’ enrollment details separate and leaves gaps blank. Reference columns link to the latest known enrollment. Exported rows show which events matched and which give context.
- **Find a connection** uses one search form. A shared owner excluded by the network rules still appears with the dates of the qualifying roles. Ordinary agency searches offer a separate company, person code and address search.
- **Addresses** counts 2024 payments for providers listed there in 2024, using the provider type and CCN on each filing. Expand the amount for all past and present tenants. Provider payments can appear at several addresses.
- **Case** retains the last review through priority changes. Use **Mark rechecked** to acknowledge a revision. Restoring a backup refreshes open filings. Back restores a pasted batch and its results without putting the list in the URL.

## Verification after the fixes

| Check | Result on the local public data |
|---|---|
| Saved evidence | All 5,794 qualifying role citations present at 540 two-enrollment boundaries, including all 122 pairs with a shared party. The removal example includes the later file and describes the missing role. |
| Filing history | Checked names, states, provider types, CCNs and NPIs against all 270,766 observations in 30 enrollment CSVs. The public build substituted trade or generic names for 384 protected name occurrences. The Houston row retains `071798`. The earlier CCN `101569` survives a filtered export. A dated case cites the October revocation extract separately. |
| Changes | Verified the dated identities in all 120,360 events from 17 Chromium CSV exports. Across 33,931 comparisons, the filed names differed from the latest in 923 cases, CCNs in 13 and states in 7. |
| Source CSV | Checked the export logic on 3,238,058 dated records. All 173,641 owner rows without a same-day enrollment file and all 539 revocation extracts kept the separate enrollment reference. |
| Company tracing | Checked 53,253 original record numbers in 30 CSVs. All 6,568 combinations without an exact company ID **and role** have locators. The original 6,367 count below tested the ID alone. |
| Networks | Party, Compare and the path explanation agree on all 15 shared dates for `o244561702`. All 1,316 affected parties retain their qualifying dates. All 261 incorrect address explanations now describe the timing of the listings. Another 222 addresses outside numbered networks have the same explanation. |
| Ownership | Recomputed all 93,237 role, share and association events from 92,559 qualifying links. The queue flags 2,996 January events on 972 enrollments as possibly related and reports 2,182 changes of role set across all releases. |
| Payments | The Tampa address has no providers listed there in 2024. The $82,280,919 appears only in the all-tenants detail. |
| Workflow | The review, backup, batch and suggestion checks passed in Chromium. The latest share filter exports 838 matches and 1,238 context events after reclassification. The full agency export reports progress and preserves all 22,227 enrollments in display order. |
| Desktop layout | Agencies, Addresses and Changes fit without horizontal scrolling at 1,024, 1,140, 1,280, 1,440 and 1,920 pixels in Chromium. |
| Requests | Review changes for `O20141013002201` fetched 2 of 17 comparison files. Searching `care` fetched the agency index alone until the broader search was selected. |

[Build and test commands](../README.md) include [full-data checks](../site/test_data.js) and the [desktop Chromium regressions](../scripts/site_smoke.py) under `--desktop-review`. The latter use specific public releases and enrollment IDs. Update those fixtures when changing the source snapshot.

## Original findings at `b8cac7e`

Opus traced the data and citations. Neon walked the investigation and recovery workflows. Both reviewed the same commit independently. Their findings below include separate desktop Chromium reproductions and counts from that build. The failure counts describe the original build.

### 1. Saving a comparison can drop the evidence for its conclusion

**Opus and independent reproduction.** Compare `O20120329000384` with `O20240319000634` under CCN `447424`. Both list `o8224946835` in role 35 at the boundary, on 2024-10-07 and 2025-01-02. The saved item's 45 citations include the first date. For the second enrollment they cite this party only in July and September 2026. Source CSV includes both boundary dates.

Grouping by provider type and CCN gave 540 groups with exactly two nonoverlapping enrollments. In 122 pairs, the earlier enrollment's final release and the later enrollment's first release share a listed owner or controller. The default save logic would omit at least one required party/date citation in **81 of those 122 pairs**. In 80, no shared party has both exact citations. These counts describe potential exports.

A second failure affects filing comparisons. Save `O20141013002201` for 2026-07-17 → 2026-09-29. The screen reports the disappearance of role 34 for `o3870713936`. The saved title and three citations omit the event and what was absent in the later file.

**Acceptance test.** From Evidence JSON alone, identify the change, both dates, affected party, roles and before/after values. Cite the exact rows used on screen. Distinguish “no matching row in this file” from “no file.” Never infer a departure from an absent listing.

[Boundary and save logic](../site/workspace.js#L257) · [Filing proof](../site/workspace.js#L317) · [Latest row selection](../site/evidence.js#L139)

### 2. Saving one row quietly changes the scope of later exports

**Neon.** Save a 2026-01-02 owner row for `O20130610000090` first. All releases then says “Saved,” but Case remains on January 2. Agency CSV contains one link instead of five. For `O20250328000702` saved on 2026-01-21, Agency CSV reports the latest status as revoked while Source CSV omits the separate 2026-10-21 extract. Adding both agencies again from All releases restored the extract and increased the combined source export from 6 to 118 rows.

**Acceptance test.** Saving a row first and saving the agency first give the same default agency scope. Keep the bookmark date, show an editable export range and cite any separate extract used for a displayed status with its own date. Preserve explicit dated exports.

[Automatic inclusion](../site/case.js#L96) · [Agency and source exports](../site/case.js#L242)

### 3. Historical rows can carry today's identifiers

**Independent reproduction and Neon.** In the tenant CSV for `2922 ROSENDALE ST, HOUSTON TX`, enrollment `O20220506000576` on 2025-01-02 shows CCN `971798`. The dated citation and Source CSV show `071798`. The Case card repeats the latest CCN beside the historical date. Across 516 address tables, 3,758 listing rows differ from the filing in name or CCN, including eight CCN differences. Building and suite rows may overlap.

The January 2 owner files cover 17,887 enrollments. Those source rows and the 539 revocation records keep the enrollment ID but leave agency name, CCN and NPI blank because no enrollment file has the same date. The All releases export can also leave the reason blank.

**Acceptance test.** Use the filing identity on each dated row and label latest values separately. Where unavailable, explain the gap and link to a separately dated enrollment. Preserve leading zeros. Searching earlier CCN `101569` must keep that match in the filtered CSV alongside latest CCN `101571`.

[Tenant export](../site/tables.js#L496) · [Case cards](../site/case.js#L202) · [Source fields](../site/evidence.js#L106)

### 4. Network exclusions look like evidence against shared ownership

**Opus.** Open party `o244561702` via `O20191104003192` and compare `O20191014003527`. The party page says “No common date with qualifying links on both” beside “15 shared dates.” Compare shows ownership or control on both for all 15. Default path search finds nothing.

The network excludes companies on more than five enrollments and people on more than 25. This suppresses shared qualifying dates for **1,316 parties** with at least one affected pair, including 1,199 companies and 117 people. Separately, 261 addresses whose tenants never appeared together get the reason “manager/officer/director links only.”

**Acceptance test.** Calculate role dates independently of network inclusion. Party and Compare must agree on the 15 dates. Explain exclusions in path results and surface any direct shared owner filtered out. Use an address-specific reason for tenants listed at different times.

[Network rules](../scripts/build_graph.py#L372) · [Published dates](../scripts/build_site.py#L394) · [Party comparison](../site/workspace.js#L435) · [Path result](../site/workspace.js#L529)

### 5. The queue makes routine filing changes look like owner turnover

**Opus and independent reproduction.** Three triggers need separate handling.

| Trigger | Reproduction | Acceptance test |
|---|---|---|
| Different file dates | Of 6,362 owner/control additions and removals ending 2026-01-02, 2,996 across 972 enrollments match an entry or exit in the same direction and provider type ending January 21. Both comparisons start 2025-10-01. None is flagged. `O20250930004762` has 13 additions under “Other comparisons.” | Show a possible related enrollment change with **both dates**. Keep exact coincidence distinct. |
| Different role code | `O20250331001985` lists `o5698298651` moving from 34 to 35 in September 2026. The queue reports removal and addition. Across all pairs, 3,249 unflagged events on 1,528 enrollments involve a party still qualifying in the same filing series on both dates. | Compare each party's full role sets. Show one role change with the raw rows. Keep a true disappearance separate. |
| Different provider type | `O20161028000070` moves from HHA to Hospice files between April and July 2026. The same four parties, roles, numeric shares and association dates generate four removals and four additions. Its January 21 home health page also names the Hospice owner file. | Flag the series change, preserve both filings and use the dated provider type for coverage. |

[Change generation](../scripts/site_tables.py#L214) · [Coverage](../site/evidence.js#L47) · [Queue filters](../site/tables.js#L156)

### 6. Address totals can come entirely from later tenants

**Opus.** `2675 TAMPA RD, PALM HARBOR FL` shows **$82,280,919** under “2024 Medicare.” Its two tenants first appear there in April and September 2026. Of 4,669 paid address rows, 1,290 include a paid provider with no 2024 listing there. In **467** the entire amount comes from such providers. These are provider-wide payments. They cannot establish where services occurred.

**Acceptance test.** Default to providers listed there in a 2024 file. Label the alternative “2024 payments to providers ever listed here.” On the Tampa example show “No providers listed here in 2024” for the first group. Count each provider type, CCN and year once within a row. Never add overlapping address rows.

[Address totals](../scripts/site_tables.py#L335) · [Table label](../site/tables.js#L91) · [CSV](../site/tables.js#L535)

## Source traceability

### 7. A grouped company code can fail a source lookup

**Opus hypothesis, independently verified.** CareGraph groups some company IDs. In 6,367 of 537,942 distinct published file/enrollment/numeric company code/role combinations, the numeric part of the grouped code is absent from the enrollment's company rows in that file. This spans 328 enrollments and 54 grouped codes. A company row with the same role exists under another ID in each case.

For `O20030425000046` on 2025-01-02, the saved citation says `o4183055098`, code 35, 100%, associated 2019-12-31. The file has three corporate rows matching that role, percentage and association date. None uses the grouped ID. This establishes a tracing problem. The identity merge itself may be sound.

**Acceptance test.** Label the CareGraph party code and flag merged companies. Give the reader an unambiguous original-file row locator for each contributing row. Preserve public redactions and test that no individual associate ID or name is exposed.

[Grouping](../scripts/build_graph.py#L214) · [Public rows](../scripts/site_tables.py#L98) · [Citation](../site/evidence.js#L106)

## Workflow fixes

| Priority | Observed behavior | Smallest useful change and regression check |
|---|---|---|
| High · Neon | [Networks](../site/index.html#L469) finds 12 matches for `care`, then shows a download error and zero buttons. `suggestPathNames` calls `.replace` on arrays or null. The smoke test [chooses a node directly](../scripts/site_smoke.py#L639). | Route to the [working path form](../site/workspace.js#L496) with the selected endpoint. Type a name and a company code, then click real suggestions. The standalone form returned 20 selectable name results. |
| High · Neon | Switching Reviewed to Follow up or Referred [deletes the recorded review](../site/case.js#L445). With a simulated later revision, both disappear from “Changed since I last checked.” An already reviewed card has no direct way to acknowledge a change. | Separate priority from last checked. Add “Mark rechecked.” A new revision must surface both priorities, and rechecking must retain the priority. |
| High · Neon | [Import](../site/case.js#L309) reports conflicts on an unchanged private backup after a single observation or filing review. It compares sparse and padded objects as strings. Restoring a checked review for `O20141013002201` left the open filing unchecked until reload. | Normalize both sides, compare fields and refresh Case, Changes and the open filing together. A round trip must have zero conflicts, a real edit must show the differing field, and two independent edits must survive. |
| Medium · Neon | [Batch lookup](../site/tables.js#L287) loses both the pasted IDs and results after opening one match and pressing Back. | Retain input, results, focus and scroll in that tab's history. Test `101569` and `O20130610000090` together. Keep pasted lists out of shared URLs. |
| Medium · Independent | [Filtered Changes CSV](../site/tables.js#L532) exports all events for matched comparisons. “Reported share changed” for the latest pair returns 265 comparisons, 838 matching rows and 1,258 context rows. | Label the current export “All events in matching comparisons.” Mark matching rows or offer a matching-only export. Assert the two counts separately. |

### Download costs on desktop

Neon flagged three expensive actions. Chromium confirmed the requests with cold data caches.

| Action | Requests measured | Decoded | Gzip | Suggested change |
|---|---|---:|---:|---|
| [Review changes](../site/workspace.js#L162) for one agency | All 17 comparison files | 40.9 MB | 4.17 MB | Index changed file pairs per enrollment. |
| Search `care` | Both large indexes | 18.3 MB | 5.26 MB | Offer a separate action to search parties and addresses. |
| [Export every agency](../site/tables.js#L523) | 256 metric files beyond the agency list | 12.9 MB | 3.34 MB | Show progress and test exported rows for completeness. |

## Original verification and limits

- Opus 5.6 and Neon reviewed `b8cac7e` in separate clean checkouts. Line references use that commit. Targeted desktop checks used local public build `55c3f3faa62655ab151f`, Chromium at 1280 × 800 and external requests blocked. No live CMS or deployed-site check.
- The [publication check](../scripts/site_sanity.py) passed on 1,573 files from the committed build. Nine Python tests, JavaScript logic, loading, built-data checks and the browser smoke suite passed on both the committed and working builds. The reproductions above expose gaps in that coverage.
- Counts use public filing rows and codes 34, 35, 38 and 43 for qualifying roles. Company tracing additionally checked all 30 local owner CSVs, comparing corporate IDs after stripping leading zeros. Request sizes use decimal MB and gzip level 5.
- **Already resolved locally.** Neon found pale text on white in Networks under dark mode. Chromium reproduced it at the commit. The pre-existing working build `2c0a73a7fc1ae63c80cc` supplies dark backgrounds and passed the visual recheck. Its sidebar search still fails. No site or deployment changes were made for this review.
