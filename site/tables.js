"use strict";
// Tables are independent of the network index. Only the first page is needed on an ordinary visit.
let tableBack = null, tableMeta, tableFirst, tablePage = 0, tableFiltered = [], tableRows = {}, tablePromises = {};
let tableKind = "agencies", tableVersion = 0, tableTimer, tableOrigin, tableReturn;
const TABLE_SIZE = 100;
const IND_SENTENCE = "CareGraph tested these indicators against later CMS revocations. An indicator alone cannot establish wrongdoing. Most agencies with an indicator have done nothing wrong.";
const TABLE_CAVEAT = 'Public CMS records, as of Oct 2026. A link is not evidence of wrongdoing. Past means missing from the latest enrollment file; it does not establish closure. A CMS revocation can be appealed and later reversed; it is not a criminal finding or a finding against a listed person.';
// Labels live in the catalog. Full metrics and enrollment checks load by enrollment bucket.
const indLabel = k => tableMeta?.indicators?.[k]?.label || k;
// Indicators exist for hospices only; a home health agency never has them.
const agencyInd = n => n.kind === "hospice" ? n.flags || [] : [];
function indMeans(k, rec) {
  const means = tableMeta?.indicators?.[k]?.means || "";
  return k === "busy_building" && rec?.bldg_n ? `${rec.bldg_n} hospices and home health agencies are listed in this building. It may be an ordinary office building.` : means;
}
const ordinal = p => p + ((p % 100 >= 11 && p % 100 <= 13) ? "th" : ["th", "st", "nd", "rd"][p % 10] || "th");
const metricValue = (meta, v) => v == null ? "Unavailable" : meta?.money ? fmt$(v) : Number(v).toLocaleString(undefined, {maximumFractionDigits: 2});
function comparisonHTML(rec) {
  const years = rec?.visit_years;
  if (!years) return "";
  const labels = {patients:"Patients", care_days:"Care days", aide_count:"Aide visits", nursing_count:"Nursing visits",
    social_count:"Social-work visits", aide_100:"Aide visits / 100 days", nurse_100:"Nursing visits / 100 days",
    social_100:"Social-work visits / 100 days", visits_100:"Three services combined / 100 days",
    p:"Paid / patient ($)", stay:"Days / patient", per_day:"Paid / day ($)", std_day:"Standardized paid / day ($)",
    std_patient:"Standardized paid / patient ($)", routine:"Routine home care days (%)"};
  const fmt = v => v == null ? "Unavailable" : metricValue(null, v);
  const sections = Object.entries(years).sort(([a], [b]) => b.localeCompare(a)).map(([year, metrics]) => {
    const rows = Object.entries(metrics).map(([k,[value,med,low,high,count]]) =>
      `<tr><td>${esc(labels[k] || k)}</td><td>${fmt(value)}</td><td>${fmt(med)}</td><td>${fmt(low)}–${fmt(high)}</td><td>${esc(count)}</td></tr>`).join("");
    return `<details ${year === Object.keys(years).sort().at(-1) ? "open" : ""}><summary>${esc(year)}</summary><table class="metrics"><thead><tr><th>Measure</th><th>Agency</th><th>Peer median</th><th>Peer range</th><th>Peers assessed</th></tr></thead><tbody>${rows}</tbody></table></details>`;
  }).join("");
  const nearDeath = rec.m?.visits_near_death_pct?.[0];
  const context = nearDeath == null ? "" : ` Care Compare reports visits near death for ${fmt(nearDeath)}% of decedents in 2023–24.`;
  const basis = rec.peer_year ? `Up to five other hospices in the same state were matched on ${esc(rec.peer_year)} patient count and days per patient, within a factor of two on each. The same peers are used across years.` : "Matching requires a state, a patient count and days of care.";
  return `<h3>Visit frequency</h3><p>${basis} A suppressed count makes the combined rate unavailable. Data from CMS Medicare Post-Acute Care Utilization by Provider.${context}</p>${sections}`;
}

function assessmentText(n,rec) {
  if (n.kind !== "hospice") return "Hospice checks only";
  const total = Object.keys(tableMeta.indicators).length;
  const missing = rec?.ind_na?.length ?? n.unassessed ?? total;
  return `${(rec?.ind || agencyInd(n)).length} triggered · ${total - missing} assessed · ${missing} unavailable`;
}
function missingReason(k) {
  if (k === "owner_added") return "Qualifying role rows needed on both 2025-10-01 and 2026-09-29";
  if (k === "busy_building") return "No usable building match in the 2026-09-29 file";
  if (k === "new_biller") return "No 2024 provider row";
  if (["high_spend_cc","low_near_death"].includes(k)) return "Care Compare measure unavailable for 2023–24";
  return "Missing or suppressed 2024 measure or denominator";
}
function indicatorsHTML(n,rec) {
  if (n.kind !== "hospice") return "";
  return `<details class="block"><summary>Indicators · ${assessmentText(n,rec)}</summary>
    <p class="note">${esc(IND_SENTENCE)} <a href="about.html#indicators">How these were tested</a></p>
    <ul class="checks">${Object.keys(tableMeta.indicators).map(k => {
      const missing = rec.ind_na?.includes(k);
      return `<li><b>${esc(indLabel(k))}</b> · ${missing ? "Unavailable" : rec.ind?.includes(k) ? "Triggered" : "Assessed, did not trigger"}
        <small>${esc(missing ? missingReason(k) : indMeans(k,rec))}</small></li>`;
    }).join("")}</ul></details>`;
}
function historyHTML(rec) {
  const years = Object.entries(rec.y || {}).map(([year,values]) =>
    `<tr><th>${esc(year)}</th>${values.map((v,i)=>`<td>${esc(metricValue({money:i === 1},v))}</td>`).join("")}</tr>`).join("");
  return years ? `<h3>CCN billing history</h3><table class="metrics"><thead><tr><th>Year</th><th>Patients</th><th>Paid</th><th>Days</th></tr></thead><tbody>${years}</tbody></table>` : '<p>No matching billing rows available.</p>';
}
function metricsHTML(n,rec,history = true) {
  const meta = tableMeta.metrics;
  const rows = Object.entries(rec.m || {}).map(([k,[v,p]]) =>
    `<tr><th>${esc(meta[k]?.label || k)}</th><td>${esc(metricValue(meta[k],v))}</td><td>${p == null ? "Unavailable" : esc(ordinal(p))}</td></tr>`).join("");
  const na = (rec.na || []).map(k=>meta[k]?.label || k).join(", ");
  return `<details class="block"><summary>Metrics${rec.visit_years ? " &amp; visit frequency" : ""} · ${esc(n.ccn || "No CCN")}</summary>
    <p>${esc(paymentContext(n))} National percentiles compare ${n.kind === "hha" ? "home health agencies" : "hospices"}. Missing or suppressed values are unavailable.</p>
    ${rows ? `<table class="metrics"><thead><tr><th>Measure</th><th>Value</th><th>Percentile</th></tr></thead><tbody>${rows}</tbody></table>` : "<p>Measures unavailable for this provider.</p>"}
    ${na ? `<p class="note">Unavailable · ${esc(na)}</p>` : ""}
    ${history ? historyHTML(rec) : ""}${comparisonHTML(rec)}
    <p class="note">CMS Medicare Post-Acute Care Utilization by Provider · 2024, history 2021–24${n.kind === "hospice" ? " · Care Compare 2023–24" : ""}. ${sourceLink(paymentsUrl(INDEX.files,INDEX.ext,n),"2024 provider row")} ${sourceLink(careCompareUrl(n),"Care Compare")}</p></details>`;
}
function fillAgencyExtra(n,version) {
  const box = $("agency-extra");
  if (!box) return;
  loadMetrics(n).then(rec => {
    if (version === panelVersion) box.innerHTML = metricsHTML(n,rec) + indicatorsHTML(n,rec);
  }).catch(() => {
    if (version === panelVersion) showFailure(box,"Metrics download failed.",()=>fillAgencyExtra(n,version));
  });
}

const TABLE_COLS = {
  agencies:[["name","Agency / enrollment"],["city","Location"],["kind","Type"],["ccn","CCN / NPI"],["status","Status"],
    ["paid","2024 Medicare"],["group","Network"],["","Hospice checks"],["","Case"]],
  addresses:[["address","Address"],["ever","Ever listed"],["current","Latest"],["revoked","Revoked"],["paid","2024 payments · listed in 2024"],["","Shared releases"],["","Labels"]],
  changes:[["release","Files"],["name","Agency"],["state","State"],["event","Changes"],["detail","First difference"],["","Review"]]
};
const agencyStatus = n => n.status === "active" ? "Active" : n.status === "revoked" ? "Revoked" : "Past";
function tableData(kind) {
  if (!tablePromises[kind]) tablePromises[kind] = dataFile(kind).then(d => tableRows[kind] = d)
    .catch(e => { delete tablePromises[kind]; throw e; });
  return tablePromises[kind];
}
function tableParams() { return new URLSearchParams(location.hash.split("?")[1] || ""); }
const extraSort = {state:"State",first_seen:"First seen",benes_2024:"2024 patients",npi:"NPI"};
function sortMenu() {
  const options = [...TABLE_COLS.agencies.filter(([k])=>k),...Object.entries(extraSort)];
  return `<label id="table-sort">Sort <select>${options.flatMap(([k,label])=>
    [tableOption(k + "-asc",label + " ↑"),tableOption(k + "-desc",label + " ↓")]).join("")}</select></label>`;
}
function tableSort(kind,params) {
  const fallback = kind === "addresses" ? "current" : kind === "changes" ? "release" : "name";
  const extra = kind === "agencies" ? Object.keys(extraSort) : [];
  const key = [...TABLE_COLS[kind].map(([k])=>k),...extra].includes(params.get("sort")) && params.get("sort") || fallback;
  return {key,desc:params.has("dir") ? params.get("dir") === "desc" : kind !== "agencies"};
}
function updateTableURL(params) {
  const query = params.toString();
  history.replaceState(null,"","#/" + tableKind + (query ? "?" + query : ""));
}
function tableOption(value,label = value) { return `<option value="${esc(value)}">${esc(label)}</option>`; }
const pairKey = ([before,after]) => before + "|" + after;
const pairLabel = ([before,after]) => before ? before + " → " + after : after + " · revocation extract";
const chosenPair = params => params.get("release") || pairKey(tableMeta.pairs[0]);
const filingHash = g => hrefQuery("#/filing/" + encodeURIComponent(g.id),{before:g.before,release:g.release});
async function loadChanges(key, enrollment = "") {
  let pairs = tableMeta.pairs;
  if (key !== "all") {
    pairs = pairs.filter(p=>pairKey(p) === key);
    if (!pairs.length) throw new Error("Missing release pair");
  } else if (enrollment) {
    // The tiny enrollment shard points directly to its changed release pairs.
    const n = await shardItem("u",enrollment,true);
    pairs = (n?.pairs || []).map(i=>pairs[i]);
  }
  const parts = await mapLimited(pairs,async ([before,after]) => {
    const data = await tableData("changes/" + (before || "extract") + "_" + after);
    const events = enrollment ? data.events.filter(e=>e.id === enrollment) : data.events;
    return groupChanges(events).map(g=>{
      const entry = data.agencies[g.id], {left,right,reference} = entry;
      // Use the filing under review. Fall back only to a visibly dated reference.
      const identityDate = right ? g.release : left ? g.before : reference?.date || "";
      return {...g,...entry,...(right || left || reference),identityDate};
    });
  });
  return parts.flat();
}
function comparisonCoverage(n) {
  if (!n.before) return "Separate revocation extract";
  if (!n.left && !n.right) return "No enrollment row on either date";
  if (!n.right) return "No enrollment row on " + n.release;
  if (!n.left) return "No enrollment row on " + n.before;
  return "Enrollment rows on both dates";
}
function comparisonReference(n) {
  const x = n.reference;
  const shown = n.right || n.left;
  const gap = !n.right ? `<small>${esc(comparisonCoverage(n))}</small>` : "";
  const previous = !n.right && n.left ? `<small>Enrollment · ${esc(n.before)}</small>` : "";
  const latest = x ? `<small><a href="${esc(agencyHash(n,x.date))}">${shown ? "Latest" : "Separate enrollment"} · ${esc(x.date)}</a>${shown ?
    " · " + esc([x.name,x.state,x.ccn].filter(Boolean).join(" · ")) : ""}</small>` : "";
  return previous + gap + latest;
}
function matchesTransition(n,filter) {
  if (filter === "yes") return n.transition;
  if (filter === "possible") return !!n.related_release;
  if (filter === "series") return n.series;
  return filter !== "no" || !(n.transition || n.related_release || n.series);
}
const isReviewed = g => !!reviews[g.key] && (!g.revision || reviews[g.key].revision === g.revision);
const addressKind = r => r.building ? "Same building" : r.suite ? "Same suite" : "Same address · suite unspecified";
function addressMatches(row,params) {
  const type = params.get("match"), date = params.get("overlap");
  return (!type || type === (row.building ? "building" : row.suite ? "suite" : "address")) &&
    (!date || (date === "never" ? !row.overlap.length : date === "ever" ? row.overlap.length : row.overlap.includes(date)));
}
// Full identifiers can be looked up without fetching the national table and path directory.
function exactLookup(q,params) {
  return params.get("partial") !== "1" && /^(?:O\d{14}|\d{2}[A-Z\d]\d{7}|[A-Z\d]\d{5}|\d{6}[A-Z])$/i.test(q);
}
async function matchIdentifier(q) {
  if (q.startsWith("O") && q.length === 15) {
    const row = await shardItem("u",q,true);
    return row ? [row] : [];
  }
  const ids = await shardItem("i",q,true) || [];
  return mapLimited(ids,lookupAgency);
}
async function filteredTable(kind,params) {
  const q = (params.get("q") || "").trim().toUpperCase();
  const exact = kind === "agencies" && exactLookup(q,params);
  const rows = kind === "changes" ? await loadChanges(chosenPair(params),/^O\d{14}$/.test(q) ? q : "") :
    exact ? await matchIdentifier(q) : await tableData(kind);
  const wanted = (params.get("ind") || "").split(",").filter(k=>Object.hasOwn(tableMeta.indicators,k));
  const event = params.get("event"), transition = params.get("transition"), reviewed = params.get("reviewed");
  const filtered = rows.filter(n => {
    if (kind === "addresses") return addressMatches(n,params) &&
      (!q || [n.address,...n.flags].join(" ").toUpperCase().includes(q));
    if (params.get("state") && n.state !== params.get("state")) return false;
    if (kind === "changes") return (!event || n.events.some(e=>e.event === event)) &&
      matchesTransition(n,transition) && (!reviewed || isReviewed(n) === (reviewed === "yes")) &&
      (!q || [n.name,n.id,n.ccn,n.left?.name,n.left?.ccn,n.reference?.name,n.reference?.ccn,n.detail,...n.events.flatMap(e=>[e.party,...(e.shared_parties || [])])].join(" ").toUpperCase().includes(q));
    return (!params.get("type") || n.kind === params.get("type")) &&
      (!params.get("status") || agencyStatus(n) === params.get("status")) &&
      wanted.every(k=>agencyInd(n).includes(k)) && (!q || enrollmentMatch(n,q,exact));
  });
  const {key,desc} = tableSort(kind,params);
  const value = n => key === "status" ? agencyStatus(n) : key === "benes_2024" ? Number(n[key]) || null : n[key];
  filtered.sort((a,b)=>compareTableValues(value(a),value(b),desc) || String(a.id).localeCompare(String(b.id)));
  if (kind === "agencies" && q && !exact && !params.has("sort")) {
    const exactIds = new Set(filtered.filter(n=>enrollmentMatch(n,q,true)).map(n=>n.id));
    if (exactIds.size) filtered.sort((a,b)=>exactIds.has(b.id) - exactIds.has(a.id));
  }
  return filtered;
}
function tableFilterChange() {
  clearTimeout(tableTimer);
  const params = tableParams();
  if (params.get("q") !== $("table-q").value) {
    params.delete("partial");
    params.delete("related");
  }
  for (const input of document.querySelectorAll("[data-filter]")) {
    const key = input.dataset.filter;
    if (input.value) params.set(key,input.value); else params.delete(key);
  }
  const inds = [...document.querySelectorAll("[data-ind]:checked")].map(i=>i.dataset.ind);
  if (inds.length) params.set("ind",inds.join(",")); else params.delete("ind");
  for (const key of ["page","open","tenant","together"]) params.delete(key);
  // The URL and CSV must reflect the controls even inside the typing delay.
  updateTableURL(params);
  ++tableVersion;
  $("table-statusline").textContent = "Updating results…";
  $("table-results").inert = true;
  $("table-results").setAttribute("aria-busy","true");
  $("party-results")?.replaceChildren();
  tableTimer = setTimeout(() => renderTable(),140);
}
function filterMenu(field,label,options,blank = "") {
  return `<label>${esc(label)}<select id="table-${field}" data-filter="${field}">${blank ? tableOption("",blank) : ""}${options.map(o=>Array.isArray(o) ? tableOption(...o) : tableOption(o)).join("")}</select></label>`;
}
function tableShell(kind,params) {
  const agencies = kind === "agencies", addresses = kind === "addresses";
  const title = agencies ? "Agencies" : addresses ? "Addresses" : "Changes";
  const intro = agencies ? "Find a Medicare hospice or home health filing, then follow the people, companies and addresses it lists." :
    addresses ? "Payments cover each provider’s full year, wherever services occurred. Overlapping address totals cannot be added." :
    "Compare consecutive releases. Check for enrollment changes, corrections and filing gaps before inferring turnover.";
  const hint = agencies ? "Agency, ID, CCN, NPI, city, address, company or person code" :
    addresses ? "Street, city, state or published label" : "Agency, ID, CCN or public party code";
  const states = addresses ? "" : filterMenu("state","State",tableMeta.states,"All states");
  const filters = agencies ?
    filterMenu("type","Type",[["hospice","Hospice"],["hha","Home health"]],"All types") +
    filterMenu("status","Latest status",["Active","Past","Revoked"],"All statuses") :
    addresses ? filterMenu("match","Match",[["suite","Same suite"],["building","Same building"],["address","Suite unspecified"]],"All addresses") +
      filterMenu("overlap","Listed together",[["ever","At least once"],["never","Different releases"],...tableMeta.dates.slice().reverse()],"Any timing") :
      filterMenu("release","Release pair",[...tableMeta.pairs.map(p=>[pairKey(p),pairLabel(p)]),["all","All pairs · larger download"]]) +
      filterMenu("event","Change",tableMeta.events,"All changes") +
      filterMenu("transition","Enrollment change",[["yes","Same release date"],["possible","Possibly related dates"],["series","Provider series changed"],["no","Other comparisons"]],"All comparisons") +
      filterMenu("reviewed","Local review",[["no","To review"],["yes","Reviewed"]],"Any status");
  const advanced = agencies ? `<details id="table-advanced" class="inline-tools"><summary>Hospice indicators</summary>
    <fieldset><legend>Match all selected checks</legend>${Object.entries(tableMeta.indicators).map(([k,x]) =>
      `<label><input type="checkbox" data-ind="${esc(k)}"> ${esc(x.label)} (${tableMeta.indicator_counts[k].toLocaleString()})</label>`).join("")}</fieldset>
    <p class="note">${esc(IND_SENTENCE)} <a href="about.html#indicators">Methods</a></p></details>
    <details id="batch" class="inline-tools"><summary>Paste IDs</summary>
      <label>Enrollment IDs, CCNs or NPIs · one per line<textarea id="batch-ids" rows="4" spellcheck="false"></textarea></label>
      <button id="batch-run">Find exact matches</button><div id="batch-results" role="status"></div></details>` : "";
  $("tableview").innerHTML = `<div class="page">
    <header class="page-intro"><div><h1>${title}</h1><p>${intro}</p></div><div class="actions">
    ${agencies ? '<a href="#/path" class="button">Find a connection</a>' : ""}
    <button id="table-csv" aria-live="polite">${exportLabel(kind)}</button></div></header>
    <div class="tablefilters"><label class="query">Search<input id="table-q" data-filter="q" type="search" placeholder="${hint}"></label>
    ${states}${filters}<a class="reset" href="#/${kind}">Reset</a></div>
    <div class="tool-row">${advanced}<details class="inline-tools"><summary>Reading the data</summary>
    <p class="note">${esc(TABLE_CAVEAT)} Active means listed in the latest enrollment file without a matched revocation. Annual payments follow provider type and CCN. Review the <a href="about.html">methods and limitations</a>.</p></details>${agencies ? sortMenu() : ""}</div>
    <div id="party-results"></div><div id="table-statusline" role="status"></div><div id="table-results"></div></div>`;
  for (const input of document.querySelectorAll("[data-filter]")) {
    input.value = input.dataset.filter === "release" ? chosenPair(params) : params.get(input.dataset.filter) || "";
    input.addEventListener(input.tagName === "INPUT" ? "input" : "change",tableFilterChange);
  }
  $("table-csv").onclick = exportTable;
  if (agencies) {
    const chosen = (params.get("ind") || "").split(",");
    $("table-sort").querySelector("select").onchange = ev => {
      const [key,dir] = ev.target.value.split("-");
      sortResults(key,dir);
    };
    $("table-advanced").open = chosen.some(Boolean);
    document.querySelectorAll("[data-ind]").forEach(box=>{
      box.checked = chosen.includes(box.dataset.ind); box.onchange = tableFilterChange;
    });
    $("batch-run").onclick = batchLookup;
    $("table-q").onpaste = ev => {
      const text = ev.clipboardData?.getData("text") || "";
      if (text.trim().includes("\n")) {
        ev.preventDefault(); $("batch").open = true; $("batch-ids").value = text; batchLookup();
      }
    };
  }
}
function enterPage(section,nav = section) {
  document.body.dataset.section = section;
  document.querySelectorAll("#topnav a").forEach(a => a.setAttribute("aria-current",a.hash === "#/" + nav ? "page" : "false"));
  network?.stopLayout(); current = null; G = null; panelVersion++;
  $("infobody").replaceChildren();
  $("tableview").scrollTop = 0;
}
async function tableRoute() {
  const match = /^#\/(agencies|addresses|changes)(?:\?|$)/.exec(location.hash || "#/agencies");
  clearTimeout(tableTimer);
  const version = ++tableVersion;
  if (!match) return false;
  const kind = match[1]; enterPage(kind);
  tableBack = null;
  $("tableview").innerHTML = '<p role="status">Loading table…</p>';
  try {
    tableMeta ||= await tableData("tables");
    if (version !== tableVersion) return true;
    tableKind = kind; tableShell(kind,tableParams());
    await renderTable(true);
  } catch {
    if (version === tableVersion) showFailure($("tableview"),"Could not load the table.",route);
  }
  return true;
}

function enrollmentAnchor(n,date = "",label = "") {
  return `<a data-open-agency="${esc(n.id)}" href="${esc(agencyHash(n,date))}">${esc(label || titleOf(n))}</a>`;
}
let batchVersion = 0;
async function batchLookup() {
  const box = $("batch-results"), version = ++batchVersion, pasted = $("batch-ids").value;
  const queries = [...new Set(pasted.split(/[\s,;]+/).filter(Boolean).map(s=>s.toUpperCase()))];
  box.textContent = "Looking up identifiers…";
  try {
    const bulk = queries.length > 12 || !!tableRows.agencies;
    const rows = bulk ? await tableData("agencies") : [];
    const hits = new Map(queries.map(q=>[q,[]]));
    if (!bulk) await mapLimited(queries,async q=>{
      if (/^[A-Z\d]{1,24}$/.test(q)) hits.set(q,await matchIdentifier(q));
    });
    for (const n of rows) for (const q of new Set([n.id,n.ccn,n.npi,...(n.prior || []).flatMap(r=>[r.ccn,r.npi])])) {
      if (q) hits.get(q.toUpperCase())?.push(n);
    }
    if (version !== batchVersion || !box.isConnected) return;
    box.dataset.lookup = pasted;
    const result = [...hits.entries()].map(([q,rows])=>`<tr><th>${esc(q)}</th>
      <td>${rows.length > 1 ? `Ambiguous · ${rows.length}` : rows.length ? "Exact match" : "No match"}</td>
      <td>${rows.map(n=>`${enrollmentAnchor(n)} · ${esc(enrollmentMatch(n,q,true))} · ${esc(n.id)} <button data-case-toggle="${esc(n.id)}">Save</button>`).join("<br>")}</td></tr>`);
    box.innerHTML = queries.length ? `<p>All enrollments · table filters excluded</p><table class="metrics">${result.join("")}</table>` : "Paste at least one ID.";
    caseRefresh();
  } catch {
    if (version === batchVersion && box.isConnected) showFailure(box,"Could not load the agency list.",batchLookup);
  }
}
async function relatedMatches(q,version) {
  const box = $("party-results");
  if (q.length < 3) { box.replaceChildren(); return; }
  box.textContent = "Checking companies, public codes and addresses…";
  try {
    const p = await loadPaths();
    if (version !== tableVersion) return;
    const matches = matchNames(p,q,Infinity), groups = {o:[],p:[],a:[]};
    for (const i of matches) groups[p.kinds[i]]?.push(i);
    box.innerHTML = Object.entries(groups).filter(([,ids])=>ids.length).map(([k,ids])=>
      `<details class="inline-tools" ${p.ids[ids[0]].toUpperCase() === q.toUpperCase() || ids.length === 1 ? "open" : ""}>
      <summary>${({o:"Companies",p:"Person codes",a:"Addresses"})[k]} · ${ids.length.toLocaleString()}</summary>
      <div class="more-results" data-group="${k}"></div></details>`).join("");
    if (!box.childElementCount) box.textContent = "No matching companies, person codes or addresses.";
    for (const section of box.querySelectorAll("[data-group]")) {
      const ids = groups[section.dataset.group];
      const draw = count => {
        section.innerHTML = ids.slice(0,count).map(i=>`<a href="${esc(partyHash(p.ids[i]))}">${esc(p.names[i])} <small>${esc(p.ids[i])} · All agencies</small></a>`).join("") +
          (ids.length > count ? '<button>Show more matches</button>' : "");
        if (section.querySelector("button")) section.querySelector("button").onclick = ()=>draw(count+50);
      };
      draw(10);
    }
  } catch {
    if (version === tableVersion) showFailure(box,"Party search unavailable. Agency results are separate.",()=>relatedMatches(q,version));
  }
}
function tableRowHTML(kind,n,query) {
  if (kind === "agencies") {
    const label = query ? enrollmentMatch(n,query) : "";
    const flags = agencyInd(n);
    return `<tr data-agency="${esc(n.id)}" class="agency-row">
      <td>${enrollmentAnchor(n,"",nice(n.name))}${n.dba && n.dba !== n.name ? `<small>${esc(nice(n.dba))}</small>` : ""}
      <small>${esc(n.id)}${label ? ` · ${esc(label)} match` : ""}</small>
      ${label === "Address" ? `<small>${esc(n.address)}</small>` : ""}</td>
      <td>${esc(nice(n.city))} ${esc(n.state)}</td><td>${typeLabel(n)}</td>
      <td>${esc(n.ccn || "—")}${n.shared_ccn ? " · shared" : ""}<small>${esc(n.npi)}</small></td>
      <td>${esc(agencyStatus(n))}<small>From ${esc(n.first_seen)}</small></td>
      <td class="amount">${n.paid == null ? "Unavailable" : esc(fmt$(n.paid))}${historyOnly(n) && n.paid != null ? "<small>CCN history</small>" : ""}
        ${n.benes_2024 ? `<small>${esc(n.benes_2024)} patients</small>` : ""}</td>
      <td>${n.group ? `<a href="${esc(mapHash(n))}">#${n.group}</a>` : "Outside"}</td>
      <td class="flag-cell">${n.kind === "hha" ? "—" : (flags.map(k=>`<span class="chip">${esc(indLabel(k))}</span>`).join(" ") +
       `<small>${esc(assessmentText(n))}</small>`)}</td>
      <td><button data-case-toggle="${esc(n.id)}">Save</button></td></tr>`;
  }
  if (kind === "changes") {
    return `<tr><td>${esc(n.release)}<small>${n.before ? "vs " + esc(n.before) : "Extract"}</small></td>
      <td><a data-filing="${esc(n.key)}" href="${esc(filingHash(n))}">${esc(titleOf(n))}</a><small>${esc(n.id)}${n.ccn ? " · " + esc(n.ccn) : ""}</small>${comparisonReference(n)}</td>
      <td>${esc(n.state)}</td><td>${esc(n.event)}${n.transition ? "<small>Role and enrollment changed on the same release date</small>" : ""}
        ${n.related_release ? `<small>Possibly related · owners ${esc(n.release)} · enrollment ${esc(n.related_release)}</small>` : ""}</td>
      <td>${esc(n.events[0].detail)}${n.events.length > 1 ? `<small>+ ${n.events.length-1} more</small>` : ""}</td>
      <td><a href="${esc(filingHash(n))}" data-filing="${esc(n.key)}">${isReviewed(n) ? "Reviewed" : "Review"} →</a></td></tr>`;
  }
  return `<tr><td><button data-address="${n.id}" aria-expanded="false">${esc(n.address)}</button><small>${addressKind(n)}</small></td>
    <td>${n.ever}</td><td>${n.current}</td><td>${n.revoked}</td><td>
      ${n.listed_2024 ? addressPayments(n.paid,n.paid_providers) : "No providers listed here in 2024"}
      <details class="address-payments"><summary>2024 payments to providers ever listed here</summary>
        ${addressPayments(n.paid_ever,n.paid_providers_ever)}</details></td>
    <td>${n.overlap.length ? `${n.overlap.length}<small>Latest ${n.overlap.at(-1)}</small>` : "Different releases only"}</td><td>${esc(n.flags.join(" · "))}</td></tr>`;
}
function addressPayments(paid,count) {
  return paid == null ? "No amount published" : `${esc(fmt$(paid))}<small>${count} paid provider${count === 1 ? "" : "s"}</small>`;
}
function changeCounts(rows,event) {
  let total = 0, matches = 0;
  for (const g of rows) {
    total += g.events.length;
    if (event) matches += g.events.filter(e=>e.event === event).length;
  }
  return event ? `${matches.toLocaleString()} matching events · ${(total-matches).toLocaleString()} context events` :
    `${total.toLocaleString()} source changes`;
}
function pager(total,page,position = "above") {
  const pages = Math.ceil(total / TABLE_SIZE);
  if (pages <= 1) return "";
  return `<nav class="pager" aria-label="Result pages ${position} table"><button data-page="${page-1}" ${page <= 1 ? "disabled" : ""}>← Previous</button>
    <label>Page <input type="number" value="${page}" min="1" max="${pages}" aria-label="Page number"></label> of ${pages}
    <button data-page="${page+1}" ${page >= pages ? "disabled" : ""}>Next →</button></nav>`;
}
async function renderTable(restore = false) {
  clearTimeout(tableTimer);
  const version = ++tableVersion, kind = tableKind, params = tableParams(), query = (params.get("q") || "").trim();
  const first = kind === "agencies" && !params.toString();
  const status = $("table-statusline"), box = $("table-results");
  status.textContent = "Loading results…";
  box.inert = true;
  box.setAttribute("aria-busy","true");
  const exact = kind === "agencies" && exactLookup(query,params);
  let related;
  if (kind === "agencies" && !exact) {
    const box = $("party-results");
    if (params.has("related") || /^(?:[op]\d{8,10}|[A-Z2-7]{16})$/i.test(query)) {
      related = relatedMatches(query,version);
    } else if (query.length >= 3) {
      const all = new URLSearchParams(params);
      all.set("related","1");
      box.innerHTML = `<a class="button" href="#/agencies?${esc(all.toString())}">Search companies, person codes and addresses for “${esc(query)}”</a>`;
    } else box.replaceChildren();
  }
  if (exact) {
    const all = new URLSearchParams(params);
    all.set("partial","1");
    $("party-results").innerHTML = `<p>Exact identifier · <a href="#/agencies?${esc(all.toString())}">Include partial matches and other fields</a></p>`;
  }
  try {
    const rows = first ? (tableFirst ||= await tableData("agencies-first")) : await filteredTable(kind,params);
    if (version !== tableVersion) return;
    tableFiltered = rows;
    const total = first ? tableMeta.count : rows.length;
    const page = Math.max(1,Math.min(Math.ceil(total/TABLE_SIZE),parseInt(params.get("page"),10) || 1));
    tablePage = page;
    const displayed = rows.slice((page-1)*TABLE_SIZE,page*TABLE_SIZE);
    const {key,desc} = tableSort(kind,params);
    if (kind === "agencies") $("table-sort").querySelector("select").value = key + (desc ? "-desc" : "-asc");
    const headers = TABLE_COLS[kind].map(([k,label])=> k ?
      `<th scope="col" ${k === key ? `aria-sort="${desc ? "descending" : "ascending"}"` : ""}><button data-sort="${k}">${esc(label)}${k === key ? desc ? " ↓" : " ↑" : ""}</button></th>` :
      `<th scope="col">${esc(label)}</th>`).join("");
    const summary = kind === "agencies" ? `enrollments · ${totalsText(first ? tableMeta.payments : paymentSummary(rows))}` :
      kind === "addresses" ? "addresses or buildings" : `comparisons · ${changeCounts(rows,params.get("event"))}`;
    status.innerHTML = `<div><strong>${total.toLocaleString()}</strong> ${esc(summary)}</div>${pager(total,page)}`;
    box.innerHTML = total ? `<div class="table-scroll"><table class="data-table ${kind}"><thead><tr>${headers}</tr></thead>
      <tbody>${displayed.map(n=>tableRowHTML(kind,n,query)).join("")}</tbody></table></div>${pager(total,page,"below")}` :
      `<p class="empty">No ${kind === "agencies" ? "enrollments" : kind} match. <a href="#/${kind}">Clear filters</a></p>`;
    caseRefresh();
    if (params.get("open") && kind === "addresses") {
      const button = [...box.querySelectorAll("[data-address]")].find(b=>b.dataset.address === params.get("open"));
      if (button) await expandAddress(button,true);
    }
    if (version !== tableVersion) return;
    box.inert = false;
    const returned = restore && tableReturn?.hash === location.hash;
    if (returned) history.replaceState(tableReturn,"",location.href);
    tableReturn = null;
    const saved = restore && history.state;
    if (saved?.focus && related) await related;
    if (version !== tableVersion) return;
    let target;
    if (kind === "agencies" && saved?.batch) {
      $("batch").open = true;
      $("batch-ids").value = saved.batch.lookup;
      if (saved.batch.lookup) await batchLookup();
      if (version !== tableVersion) return;
      $("batch-ids").value = saved.batch.text;
      const batch = $("batch-results");
      batch.scrollTop = saved.batch.offset;
      target = batch.querySelectorAll("[data-open-agency]")[saved.batch.index];
      if (target?.dataset.openAgency !== saved.focus) target = null;
    }
    target ||= saved?.focus && [...box.querySelectorAll("[data-open-agency],[data-filing]")].find(a=>
      (a.dataset.openAgency || a.dataset.filing) === saved.focus);
    if (target) {
      target.focus({preventScroll:true}); $("tableview").scrollTop = saved.offset || 0;
      target.scrollIntoView({block:"nearest"});
    } else $("tableview").scrollTop = 0;
  } catch {
    if (version !== tableVersion) return;
    status.textContent = ""; showFailure(box,"Could not load these results. Check the release or reset the filters.",()=>renderTable());
  } finally {
    if (version === tableVersion) { box.inert = false; box.removeAttribute("aria-busy"); }
  }
}

function tenantMatrix(rows,selected,together) {
  const subject = rows.find(r=>r.id === selected);
  const showing = together && subject ? rows.filter(r=>sharedDates(r.dates,subject.dates).length) : rows;
  const dates = INDEX.releases;
  const seen = new Set(INDEX.files.map(f=>f.ds + "/" + f.rel));
  const body = showing.map(r => {
    const common = subject && subject !== r ? sharedDates(r.dates,subject.dates) : [];
    const marks = dates.map(date=>{
      const identity = identityAt(r,INDEX.files,date);
      const match = r.dates.includes(date), exists = seen.has(fileKind(identity || r) + "/" + date);
      const label = esc([(match ? "Listed" : exists ? "Absent from file" : "No file"),date,
        match && identity?.name,match && identity?.ccn && "CCN " + identity.ccn].filter(Boolean).join(" · "));
      const mark = match ? `<a aria-label="${label}" href="${agencyHash(r,date)}" data-open-agency="${esc(r.id)}">●</a>` : exists ? "–" : "×";
      return `<td class="${match ? common.includes(date) ? "same" : "observed" : exists ? "" : "gap"}" title="${label}">${mark}</td>`;
    }).join("");
    return `<tr class="${r.id === selected ? "chosen" : ""}"><th scope="row">${enrollmentAnchor(r)} <small>${esc(r.id)} · Latest filing · CCN ${esc(r.ccn || "—")}</small>
      <details><summary>CMS spellings (${r.variants.length})</summary>${r.variants.map(v=>
        `<p>${esc(v.address)}<br>${v.files.map(i=>{
          const x = identityForFile(r,i);
          return sourceLink(enrollmentUrl(INDEX.files,i,r.id),INDEX.files[i].rel) +
            (x !== r ? " · " + esc([x.name,x.ccn && "CCN " + x.ccn].filter(Boolean).join(" · ")) : "");
        }).join("<br>")}</p>`).join("")}</details>
      ${subject && subject !== r ? `<a href="${esc(compareHash(subject.id,r.id))}">Compare · ${common.length} shared dates</a>` : ""}</th>${marks}</tr>`;
  }).join("");
  return `<p>${showing.length} enrollments · ● listed · – absent · × no enrollment file. A shared date alone cannot establish co-occupancy.</p>
    <div class="matrix-scroll"><table class="matrix"><thead><tr><th>Enrollment</th>${dates.map(d=>`<th>${d.slice(0,4)}<br>${d.slice(5)}</th>`).join("")}</tr></thead><tbody>${body}</tbody></table></div>`;
}
async function expandAddress(button,restore = false) {
  const id = button.dataset.address, params = tableParams();
  const close = button.getAttribute("aria-expanded") === "true";
  for (const other of document.querySelectorAll("[data-address]")) other.setAttribute("aria-expanded","false");
  document.querySelectorAll(".address-detail").forEach(row=>row.remove());
  if (!restore) {
    for (const key of ["open","tenant","together"]) params.delete(key);
    if (!close) params.set("open",id);
    updateTableURL(params);
  }
  if (close) return;
  const extra = document.createElement("tr"); extra.className = "address-detail";
  const box = document.createElement("td"); box.colSpan = TABLE_COLS.addresses.length;
  button.closest("tr").after(extra); extra.append(box); button.setAttribute("aria-expanded","true");
  box.textContent = "Loading listings…";
  try {
    const [list] = await Promise.all([shardItem("a",id),loadIndex()]);
    const variants = new Map();
    for (const v of list) {
      if (!variants.has(v.id)) variants.set(v.id,[]);
      variants.get(v.id).push(v);
    }
    const ids = [...variants.keys()];
    const people = ids.length > 60 ? (await tableData("agencies")).filter(n=>variants.has(n.id)) : await mapLimited(ids,id=>lookupAgency(id));
    const rows = people.map(n=>({...n,variants:variants.get(n.id),
      dates:[...new Set(variants.get(n.id).flatMap(v=>v.files.map(i=>INDEX.files[i].rel)))].sort()}));
    if (!box.isConnected) return;
    box.innerHTML = `<div class="actions"><label>Compare with <select id="tenant">
      ${tableOption("","Choose an agency")}${rows.map(n=>tableOption(n.id,titleOf(n) + " · " + n.id)).join("")}</select></label>
      <label><input id="together" type="checkbox"> Only agencies listed together</label>
      <button id="tenant-csv">Export listing rows</button><button id="tenant-link">Copy matrix link</button></div><div id="matrix"></div>`;
    const tenant = $("tenant"), together = $("together");
    tenant.value = params.get("tenant") || ""; together.checked = params.has("together");
    const render = () => {
      together.disabled = !tenant.value; if (together.disabled) together.checked = false;
      $("matrix").innerHTML = tenantMatrix(rows,tenant.value,together.checked);
    };
    tenant.onchange = together.onchange = () => {
      render();
      if (tenant.value) params.set("tenant",tenant.value); else params.delete("tenant");
      if (together.checked) params.set("together","1"); else params.delete("together");
      updateTableURL(params);
    };
    $("tenant-link").onclick = () => copyText(location.href);
    $("tenant-csv").onclick = () => {
      const selected = rows.find(r=>r.id === tenant.value);
      const out = [["Enrollment ID","Agency","CCN","Raw address","Release","File","CMS query","Original file","Shared with selected enrollment","Selected enrollment","Type","NPI","Latest agency","Latest CCN","Build"]];
      for (const n of rows) {
        if (selected && together.checked && !sharedDates(n.dates,selected.dates).length) continue;
        for (const v of n.variants) for (const i of v.files) {
          const f = INDEX.files[i], filing = identityForFile(n,i);
          out.push([n.id,filing.name,filing.ccn,v.address,f.rel,f.name,enrollmentUrl(INDEX.files,i,n.id),f.csv,
            selected && selected !== n ? selected.dates.includes(f.rel) : "",selected?.id,filing.kind,filing.npi,n.name,n.ccn,buildID()]);
        }
      }
      downloadCSV(out,"caregraph-address-"+id+".csv");
    };
    render();
  } catch {
    showFailure(box,"Could not load every tenant.",()=>{ button.setAttribute("aria-expanded","false"); expandAddress(button,true); });
  }
}
const exportLabel = kind => kind === "changes" ? "Export all events in matching comparisons" : "Export filtered CSV";
async function exportTable() {
  const button = $("table-csv"), kind = tableKind, params = tableParams();
  button.disabled = true; button.textContent = "Preparing all results…";
  let exporting = true;
  try {
    const rows = await filteredTable(kind,params), lines = [];
    if (kind === "agencies") {
      const seen = new Set(), keys = Object.keys(tableMeta.metrics);
      lines.push(["Enrollment ID","Name","DBA","Type","City","State","Address","CCN","NPI","Latest status","2024 Medicare paid once","2024 CCN amount (non-additive)","Attribution","2024 patients","First seen","Last seen","Network","Indicators for review","Indicators unavailable","Assessment",
        ...keys.flatMap(k=>[tableMeta.metrics[k].label,tableMeta.metrics[k].label+" (national percentile)"]),"Search","Match","Build"]);
      const query = params.get("q") || "";
      let completed = 0;
      const progress = () => { button.textContent = `Exporting ${completed.toLocaleString()} of ${rows.length.toLocaleString()}…`; };
      progress();
      const records = await mapLimited(rows,async n=>{
        const rec = await loadMetrics(n);
        if (exporting && (++completed % 100 === 0 || completed === rows.length)) progress();
        return rec;
      });
      rows.forEach((n,i)=>{
        const rec = records[i];
        lines.push([n.id,n.name,n.dba,n.kind,n.city,n.state,n.address,n.ccn,n.npi,agencyStatus(n),countedPayment(n,seen),n.paid,paymentContext(n),
          n.benes_2024,n.first_seen,n.last_seen,n.group,agencyInd(n).map(indLabel).join(" | "),(rec.ind_na || []).map(indLabel).join(" | "),assessmentText(n,rec),
          ...keys.flatMap(k=>rec.m?.[k] || ["",""]),query,enrollmentMatch(n,query),buildID()]);
      });
    } else if (kind === "changes") {
      const filter = params.get("event");
      lines.push(["Enrollment ID","Agency","State","CCN","Dataset","Before","Release","Change","Party","Code",
        "Old rows (role, share, association, optional code)","New rows (role, share, association, optional code)","Detail",
        "Role coincides with enrollment","Possibly related enrollment release","Previous dataset","Continuing party codes",
        "Before agency","Before state","Before CCN","Enrollment coverage","Reference release","Reference agency","Reference state",
        "Reference CCN","Reference enrollment","Change filter","Event relevance","Comparison","Build"]);
      for (const n of rows) for (const e of n.events) lines.push([n.id,n.right?.name,n.right?.state,n.right?.ccn,e.ds,n.before,n.release,e.event,e.party,e.code,
        JSON.stringify(e.old),JSON.stringify(e.new),e.detail,!!e.transition,e.related_release,e.old_ds,(e.shared_parties || []).join(" | "),
        n.left?.name,n.left?.state,n.left?.ccn,comparisonCoverage(n),n.reference?.date,n.reference?.name,n.reference?.state,n.reference?.ccn,
        n.reference ? homeURL(agencyHash(n,n.reference.date)) : "",
        filter,!filter || filter === e.event ? "Match" : "Context",homeURL(filingHash(n)),buildID()]);
    } else {
      lines.push(["Address","Match","Ever listed","Latest","Revoked","Enrollments listed in 2024",
        "2024 payments to providers listed here in 2024","Distinct paid providers listed in 2024",
        "2024 payments to providers ever listed here","Distinct paid providers ever listed","Payment scope","Labels","Listed together","Build"]);
      rows.forEach(n=>lines.push([n.address,addressKind(n),n.ever,n.current,n.revoked,n.listed_2024,n.paid,n.paid_providers,
        n.paid_ever,n.paid_providers_ever,"Provider-wide · overlapping addresses cannot be added",n.flags.join(" | "),formatDates(n.overlap),buildID()]));
    }
    downloadCSV(lines,"caregraph-"+kind+".csv"); button.textContent = exportLabel(kind);
  } catch { button.textContent = "Could not export · Retry CSV"; }
  finally { exporting = false; button.disabled = false; }
}
function agencyTimeline(n, edges) {
  return '<ol>' + timelineEvents(n, edges, G.byId).map(e => `<li><time>${esc(e.date)}</time> · ${esc(e.label)}${sourceLink(e.url)}</li>`).join("") + '</ol>';
}
function timelineEvents(n, edges, byId) {
  const events = [], add = (date, label, url) => { if (date && date !== "None") events.push({date, label, url}); };
  const fs = [...(n.ef || [])].sort((a, b) => INDEX.files[a].rel.localeCompare(INDEX.files[b].rel));
  if (fs.length) {
    add(INDEX.files[fs[0]].rel, "First enrollment-file release seen", enrollmentUrl(INDEX.files, fs[0], n.id));
    add(INDEX.files[fs.at(-1)].rel, "Last enrollment-file release seen", enrollmentUrl(INDEX.files, fs.at(-1), n.id));
  }
  add(n.certified, "CMS certification date (event date)", careCompareUrl(n));
  for (const e of edges) for (const r of e.recs || []) {
    const indexes = [...r.f].sort((a, b) => INDEX.files[a].rel.localeCompare(INDEX.files[b].rel));
    if (!indexes.length) continue;
    const other = byId[e.from === n.id ? e.to : e.from], label = `${r.role || roles(e)} · ${r.addr || other?.name || other?.id}`;
    add(INDEX.files[indexes[0]].rel, "First release seen: " + label, recordUrl(INDEX.files, indexes[0], e, r));
    add(INDEX.files[indexes.at(-1)].rel, "Last release seen: " + label, recordUrl(INDEX.files, indexes.at(-1), e, r));
  }
  add(n.rev_date, "CMS revocation effective date (event date)" + (n.rev_bar ? " · Re-enrollment bar: " + n.rev_bar : ""), revocationUrl(INDEX.files, INDEX.ext, n.id));
  events.sort((a, b) => timelineDateKey(a.date).localeCompare(timelineDateKey(b.date)));
  return events;
}

// Remember the result itself. Pixel offsets alone break when a table or matrix changes height.
function rememberResult(id,anchor) {
  tableBack = location.hash || "#/agencies";
  tableOrigin = {focus:id,offset:$("tableview").scrollTop};
  // Keep the pasted list in this history entry only, never in the shared URL.
  if ($("batch")?.open) {
    const box = $("batch-results");
    tableOrigin.batch = {text:$("batch-ids").value,lookup:box.dataset.lookup || "",offset:box.scrollTop,
      index:[...box.querySelectorAll("[data-open-agency]")].indexOf(anchor)};
  }
  history.replaceState(tableOrigin,"",location.href);
}
function sortResults(key,dir) {
  const params = tableParams();
  params.set("sort",key); params.set("dir",dir);
  for (const field of ["page","open","tenant","together"]) params.delete(field);
  updateTableURL(params); renderTable();
}
function changePage(page) {
  const params = tableParams();
  params.set("page",page);
  for (const key of ["open","tenant","together"]) params.delete(key);
  updateTableURL(params); renderTable();
}
addEventListener("DOMContentLoaded",()=>{
  $("tableview").addEventListener("change",ev=>{
    if (ev.target.matches(".pager input") && ev.target.checkValidity()) changePage(ev.target.value);
  });
  $("tableview").addEventListener("click",ev=>{
    const sort = ev.target.closest("[data-sort]"), page = ev.target.closest("[data-page]"), address = ev.target.closest("[data-address]");
    if (page) return changePage(page.dataset.page);
    if (sort) {
      const old = tableSort(tableKind,tableParams());
      return sortResults(sort.dataset.sort,old.key === sort.dataset.sort && !old.desc ? "desc" : "asc");
    }
    const back = ev.target.closest("a[data-return]");
    if (back && !ev.ctrlKey && !ev.metaKey && !ev.shiftKey && !ev.altKey)
      tableReturn = {...tableOrigin,hash:back.hash,focus:back.dataset.return};
    if (address) return expandAddress(address);
    if (ev.ctrlKey || ev.metaKey || ev.shiftKey || ev.altKey || !Object.hasOwn(TABLE_COLS,document.body.dataset.section)) return;
    const a = ev.target.closest("a");
    if (a) {
      if (a.hash && !a.classList.contains("reset")) rememberResult(a.dataset.openAgency || a.dataset.filing || "",a);
    } else if (!ev.target.closest("button,input,select") && !window.getSelection()?.toString()) {
      ev.target.closest("tr[data-agency]")?.querySelector("[data-open-agency]")?.click();
    }
  });
});
