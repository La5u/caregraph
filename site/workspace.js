"use strict";
// Navigate by stable CMS and public party identifiers. Loading a map is optional.
const compareHash = (a,b = "",date = "") => hrefQuery("#/compare/" + [a,b].filter(Boolean).map(encodeURIComponent).join("/"),{date});
const partyHash = (id,date = "",via = "") => hrefQuery("#/party/" + encodeURIComponent(id),{date,via});
const pathHash = (from,to,when = "together",strong = true,via = "") =>
  hrefQuery("#/path",{from,to,when,strong:strong ? "1" : "0",via});
const compactDate = date => date || "All releases";
const partyKey = e => publicId(e.from);
const responsible = e => ["owner","control"].includes(e.cat);
const isAddress = e => e.cat === "address";
const dateOptions = selected => INDEX.releases.slice().reverse().map(d =>
  `<option ${d === selected ? "selected" : ""}>${esc(d)}</option>`).join("");
const dateMenu = date => `<label>Release <select id="filing-date">${tableOption("","All releases")}${dateOptions(date)}</select></label>`;
const aside = (caption,text) => `<div class="fact"><small>${esc(caption)}</small>${text}</div>`;
const openRecord = (n,date = "",party = "") => `<a href="${esc(agencyHash(n,date,party))}">${esc(titleOf(n))}</a>`;
const backTo = (href,label) => `<a class="back" href="${esc(href)}">← ${esc(label)}</a>`;
const timelineHTML = c => `<details class="block"><summary>${c.date ? "Rows on " + esc(c.date) : "Timeline"} · ${c.timeline.length}</summary>
  <ol class="timeline">${c.timeline.map(t=>`<li><time>${esc(t.date)}</time> ${esc(t.label)} ${sourceLink(t.url)}</li>`).join("")}</ol></details>`;
function missingHTML(c) {
  return c.filesMissing.map(ds=>{
    const f = nearestFile(ds,c.date);
    return `<p class="warning">${esc(ds)} · No file for this date. ${f ? `<a href="${esc(agencyHash(c.agency,f.rel))}">Nearest file · ${esc(f.rel)}</a>` : ""}</p>`;
  }).join("");
}
function filingIdentity(c) {
  const x = c.identity;
  if (!x) return "<p>No enrollment identity observed on this date.</p>";
  return `<p>${esc([x.name,x.dba && x.dba !== x.name ? x.dba : "",typeLabel(x),x.ccn && "CCN " + x.ccn,
    x.npi && "NPI " + x.npi,x.city,x.state].filter(Boolean).join(" · "))} ${sourceLink(nppesUrl(x),"Registry")}</p>`;
}
function identityNote(c) {
  const n = c.agency;
  if (!c.date) return "";
  if (!c.identity) return '<p class="warning">No enrollment row on this date. The agency name and identifiers shown here come from its latest enrollment filing.</p>';
  if (c.identity === n) return "";
  return `<p class="notice-line">Identifiers from ${esc(c.date)}. Latest filing · ${esc([titleOf(n),"CCN " + (n.ccn || "—"),"NPI " + (n.npi || "—")].join(" · "))}. Payments and metrics use the latest provider identifiers.</p>`;
}
function enrollmentFiles(c) {
  const n = c.agency;
  const fs = (n.ef || []).filter(i=>!c.date || INDEX.files[i].rel === c.date);
  return `<details class="block"><summary>Enrollment source files · ${fs.length}</summary>
    ${fs.slice().reverse().map(i=>{
      const s = sourceData(n,null,null,i);
      return `<div class="source-row"><div class="actions"><a href="${esc(agencyHash(n,s.release))}">${esc(s.release)}</a>${fileLinks(n.id,i)}${copyButton(citation(s))}</div>
        ${n.prior ? filingIdentity({identity:identityAt(n,INDEX.files,s.release)}) : ""}</div>`;
    }).join("") || esc(releaseStatus(n,c.date))}</details>`;
}
function roleSummary(e,date = "") {
  const d = date || linkDates(e,INDEX.files).at(-1);
  return e.recs.filter(r=>rowDates(r,INDEX.files).includes(d)).map(r=>
    [r.addr || nice(r.role),r.pct != null && r.pct !== "" ? r.pct + "%" : ""].filter(Boolean).join(" · ")).join(" / ");
}
// Trading names can be identical even on opposite ends of one path.
function enrollmentLabel(n,date = "") {
  const filing = identityAt(n,INDEX.files,date);
  return filing ? titleOf(filing) + " · " + n.id : n.id;
}
function sideOfLink(n,e,date) {
  const id = partyKey(e), target = agencyHash(n,date,id);
  const citations = sourceRows({agency:n,links:[e]}).map(citation);
  const bookmark = makeBookmark("Link",titleOf(e.party) + " · " + enrollmentLabel(n,date) + " · " + compactDate(date),target,[n.id],citations);
  return `<div class="actions"><a href="${esc(partyHash(id,date,n.id))}">All agencies with this ${isAddress(e) ? "address" : "party"} →</a>
    ${copyButton(homeURL(target),"Copy link")}${saveButton(bookmark,"Save link")}</div>
    <p>${esc(strengthText(e))} · ${esc(id)}</p>${recordList(n,e)}`;
}
// Do not materialize hundreds of source controls until a reader opens the corresponding link.
let detailLinks = [];
function linkDetails(n,e,date,selected = false,focusRow = "") {
  const index = detailLinks.push({n,e,date}) - 1;
  const latest = linkDates(e,INDEX.files).at(-1);
  const row = focusRow && e.recs.find(r=>rowIdentity(r) === focusRow);
  const highlight = row ? `<p class="notice-line">Selected CMS row · ${esc(rowLabel(row))}</p>` :
    focusRow ? '<p class="warning">The saved row has changed or is no longer available. Check the original citation in Case.</p>' : "";
  return `<details class="link-detail" data-link-detail="${index}" ${selected ? "open" : ""}>
    <summary><span><b>${esc(titleOf(e.party))}</b> ${e.party.n_enrollments > 1 ? `<small>${e.party.n_enrollments} enrollments</small>` : ""}
      <span class="role-summary">${esc(roleSummary(e,latest))}</span></span>
      <span class="date-stamp">${date ? "" : "Last listed "}${esc(latest)}</span></summary>${highlight}<div class="link-body"></div></details>`;
}
function linkGroups(c,party,row) {
  const sections = new Map(), n = c.agency;
  const selected = c.links.find(e=>partyKey(e) === party);
  for (const e of c.links) {
    if (e === selected) continue;
    const latest = c.date ? e : projectEdge(e,INDEX.files,LATEST);
    const group = !latest ? "Earlier listings" : e.party.building ? "Building matches" :
      isAddress(latest) ? "Practice addresses" : responsible(latest) ? "Owners and controllers" : "Officers and other roles";
    if (!sections.has(group)) sections.set(group,[]);
    sections.get(group).push(e);
  }
  let html = selected ? `<h2>Selected link</h2>${linkDetails(n,selected,c.date,true,row)}` : party ?
    `<p class="warning">Party ${esc(party)} is unavailable here. <a href="${esc(agencyHash(n,"",party,row))}">Check all releases</a>. Saved citations remain in Case.</p>` : "";
  for (const label of ["Owners and controllers","Practice addresses","Officers and other roles","Earlier listings","Building matches"]) {
    const links = sections.get(label);
    if (!links) continue;
    const heading = `${label} <small>${links.length}</small>`;
    const list = links.map(e=>linkDetails(n,e,c.date)).join("");
    html += ["Earlier listings","Building matches","Officers and other roles"].includes(label) ?
      `<details class="block"><summary>${heading}</summary>${list}</details>` : `<h2>${heading}</h2>${list}`;
  }
  if (!c.links.length) html += "<p>No links observed for this selection.</p>";
  return html;
}
function recordNavigation(kind,currentKey) {
  if (!tableBack) return backTo("#/" + kind,kind === "changes" ? "Changes" : "Agencies");
  const i = kind === tableKind && !(tableOrigin?.batch?.index >= 0) ? tableFiltered.findIndex(n=>(n.key || n.id) === currentKey) : -1;
  let hash = tableBack;
  if (i >= 0 && Math.floor(i/TABLE_SIZE)+1 !== tablePage) {
    const params = new URLSearchParams(tableBack.split("?")[1]);
    params.set("page",Math.floor(i/TABLE_SIZE)+1);
    hash = "#/" + kind + "?" + params;
  }
  const back = `<a class="back" data-return="${esc(i >= 0 ? currentKey : tableOrigin?.focus)}" href="${esc(hash)}">← Results</a>`;
  const jump = (n,label) => n ? `<a class="button" href="${esc(kind === "changes" ? filingHash(n) : agencyHash(n))}">${label}</a>` : "";
  if (i < 0) return back;
  const more = kind === "agencies" && tableFiltered === tableFirst && i === tableFiltered.length-1 && tableMeta.count > tableFirst.length;
  return `${back}${jump(tableFiltered[i-1],"Previous")}${more ? '<button id="next-result">Next</button>' : jump(tableFiltered[i+1],"Next")}`;
}
function revocationHTML(n,date = "") {
  if (n.status !== "revoked") return n.status === "active" ? "" : '<p class="note">Missing from the latest enrollment file. Closure is unconfirmed.</p>';
  const file = INDEX.files[INDEX.ext.rev];
  return `<div class="warning"><b>${date && date < timelineDateKey(n.rev_date) ? "Later revocation" : "Revocation"} · effective ${esc(n.rev_date)}</b>
    <p>${esc(n.rev_reason)} ${n.rev_bar ? `Re-enrollment bar · ${esc(n.rev_bar)}` : ""}</p>
    <p>CMS extract observed ${esc(file.rel)}. Applies to this enrollment and can be appealed or reversed. ${sourceLink(revocationUrl(INDEX.files,INDEX.ext,n.id),"CMS record")} ${sourceLink(file.csv,"Original file")}</p></div>`;
}
async function relatedCCNs(n,box) {
  if (!n.shared_ccn || !box) return;
  try {
    const byCCN = await tableData("shared-ccns");
    const rows = await mapLimited(byCCN[n.kind + "/" + n.ccn].filter(id=>id !== n.id),id=>lookupAgency(id));
    box.innerHTML = `<h3>Other enrollments using this CCN</h3>${rows.map(other=>{
      const previous = other.last_seen < n.first_seen, next = other.first_seen > n.last_seen;
      return `<p>${esc(titleOf(other))}<br>${esc(other.id)} · ${esc(other.first_seen)} – ${esc(other.last_seen)}<br>
      <a href="${esc(previous ? compareHash(other.id,n.id) : compareHash(n.id,other.id))}">Compare ${previous ? "previous" : next ? "next" : "other"} enrollment</a></p>`;
    }).join("")}`;
  } catch { showFailure(box,"Could not load other enrollments.",()=>relatedCCNs(n,box)); }
}
async function showAgency(id,params,version) {
  const date = params.get("date") || "", party = params.get("party") || "";
  const c = await agencyEvidence(await lookupAgency(id),date);
  if (version !== routeVersion) return;
  const n = c.agency, identity = c.identity || n;
  const i = latestFile(INDEX.files,(n.ef || []).filter(i=>!date || INDEX.files[i].rel === date));
  $("tableview").innerHTML = `<div class="page workspace">
    <div class="actions record-nav">${recordNavigation("agencies",id)}<span class="spacer"></span>${dateMenu(date)}</div>
    <div class="pin-actions"><h1>${esc(titleOf(identity))}</h1>
      <div class="actions"><button data-case-toggle="${esc(id)}" data-date="${esc(date)}">Save</button>
      <a class="button" href="${esc(compareHash(id,"",date))}">Compare</a>${copyButton(agencyCitations(c).join("\n"))}
      <button id="agency-md">Export Markdown</button><a class="button" href="${esc(mapHash(n,date))}">View ${n.group ? "network #" + n.group : "map"}</a></div>
    </div>
    <p class="subline">${esc([identity.dba && nice(identity.name),typeLabel(identity),nice(identity.city),identity.state,releaseStatus(n,date)].filter(Boolean).join(" · "))} ${i == null ? "" : sourceLink(enrollmentUrl(INDEX.files,i,n.id),"CMS filing")}</p>
    <div class="facts">${aside("Enrollment ID",esc(n.id))}${aside("CCN",esc(identity.ccn || "Unavailable") + (identity.ccn === n.ccn && n.shared_ccn ? " · shared" : ""))}
    ${aside("Agency NPI",esc(identity.npi || "Unavailable") + " " + sourceLink(nppesUrl(identity),"Registry"))}
    ${aside("Medicare",esc(paymentText(n)))}</div>
    ${missingHTML(c)}${identityNote(c)}<div class="columns"><section>
      <p class="note">${date ? "Showing roles and addresses from the selected date." : "Latest role on each link. Expand for original rows and every observed release."} A listing alone cannot establish control or wrongdoing.</p>
      ${linkGroups(c,party,params.get("row"))}</section>
      <aside><div class="block summary-card"><h2>Enrollment history</h2>
      <p>${esc(n.first_seen)} – ${esc(n.last_seen)} · ${esc(agencyStatus(n))} in latest files</p>
      ${!n.group ? '<p>Agency found · outside the published hospice networks. Open a party to see its other agencies.</p>' : ""}
      ${revocationHTML(n,date)}${paymentContext(n) ? `<p>${esc(paymentContext(n))}</p>` : ""}
      <div id="related-ccns"></div>
      <div class="actions"><a href="${esc(hrefQuery("#/changes",{q:id,release:"all"}))}">Review changes</a>
      <a href="${esc(pathHash(id,"",date || "together"))}">Find a connection</a></div></div>
      <div id="agency-extra" role="status">Loading metrics…</div>
      ${enrollmentFiles(c)}${timelineHTML(c)}
      <p class="note">Agency identifiers and annual measures are provider history. Check dated filings for changes. <a href="about.html">Methods</a></p></aside>
    </div></div>`;
  $("filing-date").onchange = ev=>{ location.hash = agencyHash(n,ev.target.value,party); };
  $("agency-md").onclick = ev=>exportAgency(n,date,ev.currentTarget);
  if ($("next-result")) $("next-result").onclick = async () => {
    try {
      tableFiltered = await tableData("agencies");
      if (version === routeVersion) location.hash = agencyHash(tableFiltered[TABLE_SIZE]);
    } catch { announce("Could not load next result. Try again."); }
  };
  fillAgencyExtra(n,panelVersion);
  relatedCCNs(n,$("related-ccns"));
}

function anchorSearch(input,box,find,choose) {
  let seq = 0;
  input.oninput = async () => {
    const current = ++seq, value = input.value.trim();
    if (value.length < 3) { box.textContent = "Enter at least three characters."; return; }
    box.textContent = "Finding records…";
    try {
      const results = await find(value);
      if (current !== seq || !box.isConnected) return;
      box.innerHTML = results.length ? results.slice(0,20).map((x,i)=>
        `<button type="button" data-result="${i}">${esc(x.label)}</button>`).join("") +
        (results.length > 20 ? "<small>Showing the first 20. Refine the query for more.</small>" : "") : "No match. Try an enrollment ID or CCN.";
      box.onclick = ev => {
        const button = ev.target.closest("[data-result]");
        if (button) { seq++; choose(results[+button.dataset.result]); box.replaceChildren(); }
      };
    } catch { if (current === seq) showFailure(box,"Could not load search.",()=>input.oninput()); }
  };
  input.onkeydown = ev=>{
    if (ev.key === "Enter" && box.querySelectorAll("button").length === 1) {
      ev.preventDefault(); box.querySelector("button").click();
    }
  };
}
async function comparisonChooser(a,date,version) {
  const others = await caseRows(caseItems.filter(id=>id !== a.id));
  if (version !== routeVersion) return;
  $("tableview").innerHTML = `<div class="page chooser">${backTo(agencyHash(a,date),"Agency")}
    <h1>Compare ${esc(titleOf(a))}</h1><p>${esc(a.id)} · ${esc(compactDate(date))}</p>
    <label>Second enrollment<input id="second" type="search" placeholder="Agency, enrollment ID, CCN, NPI or address"></label>
    <div id="second-results" class="suggestions" role="status"></div><div id="related-ccns"></div>
    ${others.length ? "<h2>In your case</h2>" : ""}${others.filter(n=>!n.missing).map(n=>
      `<p><a href="${esc(compareHash(a.id,n.id,date))}">${esc(titleOf(n))} · ${esc(n.id)}</a></p>`).join("")}</div>`;
  relatedCCNs(a,$("related-ccns"));
  anchorSearch($("second"),$("second-results"),async value=>(await filteredTable("agencies",new URLSearchParams({q:value})))
    .filter(n=>n.id !== a.id).map(n=>({id:n.id,label:[titleOf(n),n.id,n.state,n.ccn].filter(Boolean).join(" · ")})),
    n=>{ location.hash = compareHash(a.id,n.id,date); });
  $("second").focus();
}
function compareColumn(c,shared) {
  const n = c.agency, identity = c.identity || n;
  const parties = c.links.filter(e=>!isAddress(e)), addresses = c.links.filter(isAddress);
  const primary = e=>responsible(projectEdge(e,INDEX.files,linkDates(e,INDEX.files).at(-1)));
  return `<section class="compare-column"><h2>${openRecord(identity,c.date)}</h2>
    <p>${esc([n.id,typeLabel(identity),identity.state,releaseStatus(n,c.date)].join(" · "))}</p>
    <p>CCN ${esc(identity.ccn || "—")} · NPI ${esc(identity.npi || "—")} ${sourceLink(nppesUrl(identity),"Registry")}</p>${identityNote(c)}
    <p>${esc(n.first_seen)} – ${esc(n.last_seen)} · ${esc(agencyStatus(n))} in latest files</p>${missingHTML(c)}
    ${shared ? "" : `<p>${esc(paymentText(n))} ${esc(paymentContext(n))}</p>`}
    <h3>Reported addresses</h3>${addresses.map(e=>linkDetails(n,e,c.date)).join("") || "<p>No observed addresses.</p>"}
    <h3>Owners and controllers${c.date ? "" : " at last listing"}</h3>${parties.filter(primary).map(e=>linkDetails(n,e,c.date)).join("") || "<p>No qualifying roles observed.</p>"}
    <details class="block"><summary>Other roles and earlier ownership</summary>${parties.filter(e=>!primary(e)).map(e=>linkDetails(n,e,c.date)).join("") || "None observed"}</details>
    <div id="metrics-${esc(n.id)}">Loading metrics…</div>${enrollmentFiles(c)}${revocationHTML(n,c.date)}</section>`;
}
function compareShared(a,b,proof) {
  const right = new Map(b.links.map(e=>[partyKey(e),e]));
  const matches = a.links.filter(e=>right.has(partyKey(e))).sort((x,y)=>Number(isAddress(x))-Number(isAddress(y)));
  if (!matches.length) return "<p>No matching public parties or addresses in this selection. Missing files and spelling differences can hide matches.</p>";
  return matches.map(e=>{
    const f = right.get(partyKey(e)), common = sharedDates(linkDates(e,INDEX.files),linkDates(f,INDEX.files));
    const jointRoles = sharedDates(linkDates(e,INDEX.files,true),linkDates(f,INDEX.files,true));
    const date = jointRoles.at(-1) || common.at(-1);
    const limits = [...new Set([e,f].filter(x=>x.weak || x.party.building).map(x=>strengthText(x)))];
    if (!common.length) limits.push("Different releases only");
    else if (!jointRoles.length && !isAddress(e)) limits.push("No shared date with ownership or control on both filings");
    const shared = isAddress(e) ? e.party.building ? "Same building" : partyKey(e).includes(" #") ? "Same suite" : "Same address · suite unspecified" : titleOf(e.party);
    proof.push([shared,partyKey(e),common.length ? "Listed together · " + formatDates(common) : "Different releases only",
      jointRoles.length && "Ownership or control on both · " + formatDates(jointRoles),...limits].filter(Boolean).join(" · "));
    const side = (c,edge) => {
      const d = date || linkDates(edge,INDEX.files).at(-1);
      const at = projectEdge(edge,INDEX.files,d);
      // Retain every joint release claimed above, not only the sample expanded on screen.
      const listed = new Set(common.length ? common : [d]);
      proof.push(...sourceRows({agency:c.agency,links:[edge]},true).filter(s=>listed.has(s.release)).map(citation));
      const identity = identityAt(c.agency,INDEX.files,d) || {id:c.agency.id};
      return `<section><b>${openRecord(identity,d,partyKey(edge))} · ${esc(d)}</b><p>${esc(roleSummary(at,d))}</p>${recordList(c.agency,at)}</section>`;
    };
    return `<details class="block pair"><summary>${esc(shared)} · ${common.length ? `${common.length} shared releases` : "different dates"}
      ${limits.length ? `<small>${esc(limits.join(" · "))}</small>` : ""}</summary>
      <p>Listed together · ${common.length ? common.map(d=>`<a href="${esc(compareHash(a.agency.id,b.agency.id,d))}">${d}</a>`).join(" ") : "No common release"}</p>
      ${jointRoles.length ? `<p>Ownership or control on both · ${esc(formatDates(jointRoles))}</p>` : ""}
      <div class="split">${side(a,e)}${side(b,f)}</div></details>`;
  }).join("");
}
function boundaryHTML(c1,c2,proof) {
  const [a,b] = [c1,c2].sort((a,b)=>a.agency.first_seen.localeCompare(b.agency.first_seen));
  const before = a.agency.last_seen, after = b.agency.first_seen;
  if (before >= after) return "<p>The observed enrollment periods overlap. Check the release rows for gaps.</p>";
  const left = identityAt(a.agency,INDEX.files,before), right = identityAt(b.agency,INDEX.files,after);
  const files = INDEX.files.filter(f=>f.ds === fileKind(left || a.agency)).map(f=>f.rel).sort();
  const adjacent = left?.kind === right?.kind && files.includes(before) && files[files.indexOf(before)+1] === after;
  const rolesAt = (c,d) => new Map(c.all.map(e=>projectEdge(e,INDEX.files,d)).filter(e=>e && responsible(e)).map(e=>[partyKey(e),e]));
  const old = rolesAt(a,before), recent = rolesAt(b,after);
  const links = (ids,n,date) => ids.map(id=>`<a href="${esc(agencyHash(n,date,id))}">${esc(id)}</a>`).join(", ") || "None observed";
  const observed = old.size && recent.size;
  const missing = [];
  for (const [c,identity,date,roles] of [[a,left,before,old],[b,right,after,recent]]) {
    const n = c.agency;
    const i = (n.ef || []).find(i=>INDEX.files[i].rel === date);
    if (i != null) proof.push(citation(sourceData(n,null,null,i)));
    if (!INDEX.files.some(f=>f.ds === fileKind(identity || n,true) && f.rel === date)) missing.push(date);
    proof.push(...sourceRows({agency:n,links:[...roles.values()]},true).map(citation));
  }
  const both = [...old.keys()].filter(k=>recent.has(k));
  proof.push(`Enrollment boundary · ${before} → ${after} · ` + (observed ?
    `Owner or controller on both boundaries · ${both.join(", ") || "None observed"}` :
    "Continuity unknown · " + (missing.length ? "No owner file for " + formatDates(missing) : "No qualifying roles on at least one boundary")));
  return `<div class="block"><h3>Enrollment boundary · ${adjacent ? "consecutive files" : "gap between files"}</h3>
    <div class="split">${[[left,before],[right,after]].map(([x,date])=>`<div>${x ? openRecord(x,date) : ""} · ${date}
      ${filingIdentity({identity:x})}</div>`).join("")}</div>
    <p>Agency NPI ${!left?.npi || !right?.npi ? "unavailable" : left.npi === right.npi ? "unchanged" : "changed"}.
    ${left?.ccn !== right?.ccn || left?.kind !== right?.kind ? "The CCN or provider type differed at this boundary. Payment history uses latest identifiers." : ""}
    Check continuity against both filings before inferring succession.</p>
    ${observed ? `<p>Owner or controller on both boundaries · ${links(both,b.agency,after)}</p>
      <p>Newly listed · ${links([...recent.keys()].filter(k=>!old.has(k)),b.agency,after)}</p>
      <p>Earlier only · ${links([...old.keys()].filter(k=>!recent.has(k)),a.agency,before)}</p>` :
      `<p>Continuity unknown · ${missing.length ? "No owner file for " + esc(formatDates(missing)) : "No qualifying owner or control records on at least one boundary"}. Check the nearest available files separately.</p>`}</div>`;
}
async function compareAgencies(ids,date,version) {
  const [first,second] = await Promise.all(ids.map(id=>lookupAgency(id)));
  if (!second) return comparisonChooser(first,date,version);
  if (first.id === second.id) throw new Error("Choose distinct records");
  const pair = await Promise.all([first,second].map(n=>agencyEvidence(n,date)));
  if (version !== routeVersion) return;
  const [a,b] = pair, shared = !!first.ccn && paymentKey(first) === paymentKey(second);
  const title = pair.map(c=>enrollmentLabel(c.agency,date)).join(" and ") + " · " + compactDate(date);
  const href = compareHash(first.id,second.id,date);
  const proof = pair.flatMap(c=>[...agencyCitations(c),...sourceRows(c).map(citation)]);
  // Collect the exact rows displayed by both views before serializing the bookmark.
  const matches = compareShared(a,b,proof);
  const boundary = shared ? boundaryHTML(a,b,proof) : "";
  $("tableview").innerHTML = `<div class="page workspace">
    <div class="actions record-nav">${backTo(agencyHash(first,date),"Agency")}<a href="${esc(compareHash(first.id,"",date))}">Change second agency</a><span class="spacer"></span>${dateMenu(date)}</div>
    <div class="pin-actions"><h1>Compare enrollments</h1><div class="actions">
      ${saveButton(makeBookmark("Agency comparison",title,href,ids,[...new Set(proof)]),"Save comparison")}${copyButton(homeURL(href),"Copy link")}
      <a class="button" href="${esc(pathHash(first.id,second.id,date || "together"))}">Find a connection</a></div></div>
    <h2>What connects the agencies?</h2>${matches}
    <p>${esc(totalsText(paymentSummary([first,second])))}. ${shared ? "Same provider type and CCN. This payment history is counted once." : "Check the payment-year operator."}</p>
    ${shared ? boundary + '<div id="shared-history"></div>' : ""}
    <div class="split">${pair.map(c=>compareColumn(c,shared)).join("")}</div></div>`;
  $("filing-date").onchange = ev=>{ location.hash = compareHash(first.id,second.id,ev.target.value); };
  for (const n of [first,second]) {
    const box = $("metrics-" + n.id);
    const fill = () => loadMetrics(n).then(rec=>{
      if (version !== routeVersion) return;
      box.innerHTML = metricsHTML(n,rec,!shared) + indicatorsHTML(n,rec);
      if (shared) $("shared-history").innerHTML = historyHTML(rec);
    }).catch(()=>showFailure(box,"Could not load metrics.",fill));
    fill();
  }
}

function filingSubject(e) {
  if (e.party) return e.party;
  if (/^(Address |New enrollment|Enrollment no longer listed|Provider file series changed)/.test(e.event)) return "address";
  return "";
}
// Keep a slot for a party on both sides, including the side where its listing is missing.
function filingSide(c,events,subjects) {
  const n = c.agency;
  const datasets = [...new Set(events.flatMap(g=>{
    const ds = c.date === g.before && g.old_ds || g.ds;
    return g.shared_parties?.length ? [ds,ds.replace(" Enrollments"," All Owners")] : [ds];
  }))];
  const files = datasets.map(ds=>INDEX.files.findIndex(f=>f.ds === ds && f.rel === c.date)).filter(i=>i >= 0);
  const proof = files.map(i=>citation(sourceData(n,null,null,i)));
  const byParty = new Map();
  for (const e of c.links) {
    if (e.party.building) continue;
    const key = isAddress(e) ? "address" : partyKey(e);
    if (!byParty.has(key)) byParty.set(key,[]);
    byParty.get(key).push(e);
  }
  const lines = subjects.map((key,i)=>{
    const rows = byParty.get(key) || [];
    proof.push(...sourceRows({...c,links:rows},true).map(citation));
    const label = key === "address" ? "Practice address" : key;
    return `<section class="filing-line" data-line="${i}" tabindex="-1">
      <h3>${esc(label)} · ${esc(c.date)}</h3>
      ${rows.map(e=>`${isAddress(e) ? "" : `<p>${esc(titleOf(e.party))}</p>`}${e.recs.map(r=>sourceControls(n,e,r)).join("")}`).join("") ||
        (files.some(i=>INDEX.files[i].ds.endsWith(key === "address" ? " Enrollments" : " All Owners")) ?
          "<p>No matching listing in this file. Absence does not establish a departure.</p>" : "<p>No file for this date.</p>")}</section>`;
  }).join("");
  const html = `<section class="compare-column">
    <div class="filing-line" data-line="-1" tabindex="-1"><h2><a href="${esc(agencyHash(n,c.date))}">${esc(c.date)}</a></h2>
    <p>${esc(releaseStatus(n,c.date))}</p>${filingIdentity(c)}${missingHTML(c)}
    ${files.map(i=>`<p>${esc(INDEX.files[i].ds)} · ${fileLinks(n.id,i)}</p>`).join("")}</div>${lines}</section>`;
  return {proof,html};
}
function filingValues(e) {
  function observed(rows,date,ds) {
    const file = INDEX.files.find(f=>f.ds === ds && f.rel === date);
    if (!file) return date + " · " + ds + " · No file for this date";
    const text = rows.length ? rows.map(([role,pct,assoc,code])=>
      [role,"code " + (code || e.code),pct !== "" ? pct + "%" : "share unavailable",
        assoc ? "associated " + assoc : "association date unavailable"].join(" · ")).join(", ") :
      "No matching role in this file. Absence does not establish a departure.";
    return date + " · " + ds + " · " + text;
  }
  return observed(e.old,e.before,e.old_ds || e.ds) + " → " + observed(e.new,e.release,e.ds);
}
function filingSummary(e) {
  return [e.event,e.id,e.before,e.release,e.party,e.detail,e.party && filingValues(e),
    e.shared_parties && "Qualifying on both filings · " + (e.shared_parties.join(", ") || "none observed"),
    e.transition && "Coincides with an enrollment entry or exit",
    e.related_release && "Possibly related enrollment change · " + e.related_release].filter(Boolean).join(" · ");
}
function difference(e,subjects) {
  const jump = subjects.length || e.before ?
    `<button data-jump-line="${subjects.indexOf(filingSubject(e))}">View rows</button>` : "";
  if (!e.party) return `<li><strong>${esc(e.event)}</strong> · ${esc(e.detail)} ${jump}
    ${e.shared_parties ? `<div>${e.shared_parties.length} parties with qualifying roles in both filing series. Check each role and share below.</div>` : ""}</li>`;
  return `<li><strong>${esc(e.event)}</strong> · <a href="${esc(partyHash(e.party,"",e.id))}">${esc(e.party)}</a> · ${esc(e.detail)} ${jump}
    <div>${esc(filingValues(e))}</div></li>`;
}
async function showFiling(id,params,version) {
  const before = params.get("before") || "", release = params.get("release");
  const [rows,n] = await Promise.all([loadChanges(pairKey([before,release]),id),lookupAgency(id),loadIndex()]);
  const g = rows.find(g=>g.id === id);
  if (!g) throw new Error("Missing filing comparison");
  const dates = before ? [before,release] : [""];
  const records = await Promise.all(dates.map(date=>agencyEvidence(n,date)));
  if (version !== routeVersion) return;
  const wanted = new URLSearchParams(tableBack?.split("?")[1]).get("event");
  const events = [...g.events].sort((a,b)=>Number(b.event === wanted)-Number(a.event === wanted));
  const subjects = [...new Set(events.flatMap(e=>[filingSubject(e),...(e.shared_parties || [])]).filter(Boolean))];
  const sides = before ? records.map(c=>filingSide(c,events,subjects)) : [];
  const title = [g.name && titleOf(g),g.id,pairLabel([before,release]),!g.right && g.identityDate && "Enrollment " + g.identityDate].filter(Boolean).join(" · ");
  const href = filingHash(g);
  const sources = before ? sides.flatMap(side=>side.proof) :
    [citation(sourceData(records[0].agency,null,null,INDEX.ext.rev))];
  const proof = [...new Set([...events.map(filingSummary),...sources])];
  $("tableview").innerHTML = `<div class="page workspace">
    <div class="actions record-nav">${recordNavigation("changes",g.key)}<span class="spacer"></span>
      <a href="${esc(agencyHash(g,g.identityDate))}">${g.identityDate ?
        (g.right || g.left ? "Enrollment" : "Separate enrollment") + " · " + esc(g.identityDate) : "Agency record"}</a></div>
    <div class="pin-actions"><h1>${esc(titleOf(g))}</h1><div class="actions">
    <label class="review"><input type="checkbox" id="filing-reviewed" data-key="${esc(g.key)}" data-revision="${esc(g.revision)}" ${isReviewed(g) ? "checked" : ""}> Reviewed</label>
    ${saveButton(makeBookmark("Filing comparison",title,href,[n.id],proof),"Save comparison")}${copyButton(homeURL(href),"Copy link")}</div></div>
    <p>${esc(n.id)} · ${esc(pairLabel([before,release]))} · ${g.events.length} change${g.events.length === 1 ? "" : "s"}${!g.right ? " · " + esc(comparisonCoverage(g)) : ""}</p>
    ${g.transition ? '<p class="warning">A role change coincides with this enrollment entering or leaving the filing. Verify the enrollment history first.</p>' : ""}
    ${g.related_release ? `<p class="warning">Possibly related enrollment change. Owners were published on ${esc(release)} and enrollments on
      <a href="${esc(filingHash({...g,release:g.related_release}))}">${esc(g.related_release)}</a>. Both comparisons start on ${esc(before)}. Verify both releases.</p>` : ""}
    <ol class="differences">${events.map(e=>difference(e,subjects)).join("")}</ol>
    ${before ? `<p>Compare the reported rows below. A correction or missing listing can look like a transfer. Blank shares are unknown.</p>
      <p class="note">CMS queries return the enrollment’s rows. Match the role code, share, association date or address.</p>
      <div class="split filing-columns" style="--lines:${subjects.length+1}">${sides.map(side=>side.html).join("")}</div>` :
      `<p>This is an extract observation. Its effective date can precede publication.</p>${revocationHTML(records[0].agency)}`}</div>`;
  for (const button of document.querySelectorAll("[data-jump-line]")) button.onclick = ()=>{
    const lines = document.querySelectorAll(".filing-line");
    let target;
    for (const line of lines) {
      const match = line.dataset.line === button.dataset.jumpLine;
      line.classList.toggle("highlight",match);
      if (match) target ||= line;
    }
    target.focus({preventScroll:true});
    target.scrollIntoView({block:"start"});
  };
  $("filing-reviewed").onchange = ev=>{
    setReview(n,release,ev.target.checked,g.key,g.revision);
    announce(sessionOnly ? "Session only · download a backup" : ev.target.checked ? "Reviewed · " + release : "Review mark removed");
  };
}
function peopleIndex(p) {
  return pathAdj.all ||= buildAdjacency(p);
}
function availableDates(mask,p) { return p.releases.filter((d,i)=>mask & (1 << i)); }
async function pathRecord(p,i,date) {
  const [a,b,g,k] = p.edges.slice(4*i,4*i+4), id = p.ids[b];
  const d = await loadRecords(g || "solo-" + id);
  const raw = d.edges[k];
  if (!raw || raw.to !== id || partyKey(raw) !== p.ids[a]) throw new Error("Changed endpoints");
  const edge = projectEdge(raw,INDEX.files,date);
  if (!edge) throw new Error("Changed evidence");
  return {agency:d.byId[id],edge:{...edge,party:d.byId[raw.from]},dates:availableDates(p.seen[i],p)};
}
function largePartyNote(p,i) {
  const count = peopleIndex(p)[i].length, limit = p.limits[p.kinds[i]];
  return count > limit ? `Default paths exclude this ${p.kinds[i] === "o" ? "company" : "person"} because it appears on ${count} enrollments (limit ${limit}).` : "";
}
async function showParty(id,params,version) {
  const [p] = await Promise.all([loadPaths(true),loadIndex()]);
  const center = p.index.get(id), date = params.get("date") || "", via = params.get("via");
  if (center == null || "hH".includes(p.kinds[center])) throw new Error("Missing party");
  const edges = Array.from(peopleIndex(p)[center]), warning = largePartyNote(p,center);
  const selected = edges.filter(i=>!date || availableDates(p.seen[i],p).includes(date));
  const original = edges.find(i=>p.ids[p.edges[4*i+1]] === via);
  if (original != null) selected.sort((x,y)=>Number(y===original)-Number(x===original));
  if (version !== routeVersion) return;
  $("tableview").innerHTML = `<div class="page workspace">
    <div class="actions record-nav">${via ? backTo(agencyHash({id:via},date,id),"Agency") : backTo("#/agencies","Agencies")}
    <span class="spacer"></span>${dateMenu(date)}</div>
    <div class="pin-actions"><h1>${esc(p.names[center])}</h1>${copyButton(location.href,"Copy link")}</div>
    <p>${esc(id)} · ${selected.length} of ${edges.length} listed enrollment${edges.length === 1 ? "" : "s"} · includes agencies outside numbered networks.</p>
    ${warning ? `<p class="note">${esc(warning)} Filed roles still count below.</p>` : ""}
    <p class="note">${date ? "Names and locations use the latest filing for each enrollment. " : ""}Expand a listing for role, share and original files. Shared names and addresses alone cannot establish control.</p>
    <div id="party-list"></div><button id="party-more">Show more agencies</button></div>`;
  $("filing-date").onchange = ev=>{ location.hash = partyHash(id,ev.target.value,via); };
  let start = 0;
  const more = $("party-more"), box = $("party-list");
  more.onclick = () => {
    const next = selected.slice(start,start+100);
    box.insertAdjacentHTML("beforeend",next.map(i=>{
      const node = p.edges[4*i+1], eid = p.ids[node];
      const dates = availableDates(p.seen[i],p);
      const joint = masks=>original == null ? [] : availableDates(masks[i] & masks[original],p).filter(d=>!date || date === d);
      const common = joint(p.seen), qualifying = joint(p.qualifying);
      const role = date ? "Dated listing" : pathCats[p.cat[i]] + " · across all releases";
      const together = common.length ? common.length + " shared date" + (common.length === 1 ? "" : "s") : "No shared dates";
      const both = p.kinds[center] === "a" ? (common.length ? "Both listed here · " + formatDates(common) : "No simultaneous listing here") :
        qualifying.length ? "Ownership or control on both · " + formatDates(qualifying) : "No shared date with ownership or control on both";
      return `<article class="listing"><div><b>${openRecord({id:eid,name:p.names[node]},date,id)}</b> · ${esc(p.sub[node])} · ${esc(eid)}
        <p>${esc(role)} · ${esc(date || formatDates(dates))}</p>
        ${original != null && eid !== via ? `<small>${esc(both)}</small>` : ""}</div>
        ${original != null && eid !== via ? `<a class="button" href="${esc(compareHash(via,eid,date))}">Compare · ${together}</a>` : ""}
        <details data-party-record="${i}"><summary>Role and source rows</summary><div></div></details></article>`;
    }).join(""));
    start += next.length;
    more.hidden = start >= selected.length;
  };
  box.addEventListener("toggle",async ev=>{
    const d = ev.target;
    if (!d.open || !d.hasAttribute("data-party-record")) return;
    const target = d.querySelector("div");
    const fill = async () => {
      target.textContent = "Reading this filing…";
      try {
        const {agency,edge} = await pathRecord(p,+d.dataset.partyRecord,date);
        target.innerHTML = sideOfLink(agency,edge,date);
      } catch { showFailure(target,"Could not load this link.",fill); }
    };
    if (!target.textContent) fill();
  },true);
  more.click();
  if (!selected.length) box.innerHTML = "<p>No listing observed on this date. Check all releases for available files.</p>";
}

// Resolve saved steps using their public endpoints. A rebuilding of the graph may reorder
// the edge list or change the shortest path, but it must never silently change a saved path.
function savedPath(p,adj,from,to,via,when,strong) {
  const keys = JSON.parse(via);
  if (!Array.isArray(keys) || keys[0] !== from || keys.at(-1) !== to || keys.length < 2) return null;
  let common = -1;
  const edges = [], mask = strong ? p.strong : p.seen;
  for (let j = 1; j < keys.length; j++) {
    const a = p.index.get(keys[j-1]), b = p.index.get(keys[j]);
    if (a == null || b == null || a === b) return null;
    const i = adj[a].find(i=>[p.edges[4*i],p.edges[4*i+1]].includes(b) && mask[i]);
    if (i == null) return null;
    common &= mask[i]; edges.push(i);
  }
  const dates = availableDates(common,p);
  if (when !== "any" && !dates.includes(when)) return null;
  return {edges,common:dates,date:when === "any" ? "" : when};
}
function pathForm(names,from,to,when,strong) {
  const label = id => {
    const i = id ? names.ids.indexOf(id) : -1;
    return i < 0 ? id || "" : names.names[i];
  };
  return `<form id="lookup-path" class="block">
    <div class="split">${[["from",from,"From"],["to",to,"To"]].map(([key,id,title])=>
      `<div><label>${title}<input id="lookup-${key}" type="search" value="${esc(label(id))}" placeholder="Agency, CCN, NPI, address or public code"></label>
      <small id="lookup-${key}-id">${esc(id)}</small><div class="suggestions" id="lookup-${key}-results"></div></div>`).join("")}</div>
    <div class="actions"><label>Dates <select id="lookup-when">${tableOption("together","Listed together")}${tableOption("any","Any time")}${dateOptions(when)}</select></label>
    <label><input id="lookup-strong" type="checkbox" ${strong ? "checked" : ""}> Only links used to join networks</label>
    <button class="primary">Find path</button></div><div role="status" id="lookup-status"></div></form>`;
}
// Shared control is a filing fact even for chains too large to join a network.
function excludedRoles(p,adj,start,target,when,date) {
  if (![start,target].every(i=>"hH".includes(p.kinds[i]))) return "";
  const first = new Map(Array.from(adj[start],i=>[p.edges[4*i],i])), items = [];
  for (const j of adj[target]) {
    const node = p.edges[4*j], i = first.get(node);
    if (i == null || !p.qualifying[i] || !p.qualifying[j] || (p.strong[i] && p.strong[j])) continue;
    const dates = availableDates(p.qualifying[i] & p.qualifying[j],p).filter(d=>!date || d === date);
    if (when !== "any" && !dates.length) continue;
    const role = dates.length > 1 ?
      `<details><summary>${dates.length} shared dates</summary>${esc(formatDates(dates))}</details>` :
      dates.length ? esc(dates[0]) : "Different times only";
    const count = adj[node].length, limit = p.limits[p.kinds[node]];
    items.push(`<tr><td><a href="${esc(partyHash(p.ids[node],date,p.ids[start]))}">${esc(p.names[node])}</a>
      <small>${esc(p.ids[node])}</small></td><td>${role}</td>
      <td>${count > limit ? `${count} enrollments · limit ${limit}` : "Link outside network"}</td></tr>`);
  }
  return items.length ? `<section class="block excluded-roles">
    <div class="page-intro"><h3>${items.length} shared ${items.length === 1 ? "party" : "parties"} excluded from default paths</h3>
      <div class="actions"><a href="${esc(compareHash(p.ids[start],p.ids[target],date))}">Compare the filings</a>
      <a href="${esc(pathHash(p.ids[start],p.ids[target],when,false))}">Include secondary and weak links</a></div></div>
    <div class="table-scroll"><table class="data-table"><thead><tr><th>Party</th><th>Ownership or control on both</th>
      <th>Reason for exclusion</th></tr></thead><tbody>${items.join("")}</tbody></table></div></section>` : "";
}
async function showPath(params,version) {
  const from = params.get("from"), to = params.get("to"), when = params.get("when") || "together";
  const strong = params.get("strong") !== "0", via = params.get("via");
  const [names] = await Promise.all([from || to ? loadPaths() : null,loadIndex()]);
  if (version !== routeVersion) return;
  $("tableview").innerHTML = `<div class="page workspace">${backTo("#/agencies","Agencies")}
    <h1>Find a connection</h1><p>Search all filings, including agencies outside numbered networks. Listed together requires every step to appear on one date. Default paths use qualifying ownership, control and shared addresses. They exclude large chains and other weak links.</p>
    ${pathForm(names,from,to,when,strong)}<div id="path-results" role="status"></div></div>`;
  $("lookup-when").value = when;
  for (const key of ["from","to"]) {
    const input = $("lookup-" + key), id = $("lookup-" + key + "-id");
    input.addEventListener("input",()=>{id.textContent = "";});
    anchorSearch(input,$("lookup-" + key + "-results"),async value=>{
      const p = await loadPaths();
      return matchNames(p,value,21).map(i=>({id:p.ids[i],name:p.names[i],
        label:[p.names[i],pathKinds[p.kinds[i]],p.sub[i],p.ids[i]].filter(Boolean).join(" · ")}));
    },n=>{input.value = n.name; id.textContent = n.id;});
  }
  $("lookup-path").onsubmit = ev=>{
    ev.preventDefault();
    const a = $("lookup-from-id").textContent, b = $("lookup-to-id").textContent;
    if (!a || !b || a === b) { $("lookup-status").textContent = "Choose two different records from the suggestions."; return; }
    const hash = pathHash(a,b,$("lookup-when").value,$("lookup-strong").checked);
    if (hash === location.hash) route(); else location.hash = hash;
  };
  if (!from || !to) return;
  const box = $("path-results");
  box.textContent = "Checking dated paths…";
  const p = await loadPaths(true);
  if (version !== routeVersion) return;
  const adj = peopleIndex(p), start = p.index.get(from), target = p.index.get(to);
  if (start == null || target == null || start === target) throw new Error("Missing endpoints");
  const date = ["any","together"].includes(when) ? "" : when;
  const result = via ? savedPath(p,adj,from,to,via,when,strong) :
    datedPath(adj,p,start,target,{date,together:when !== "any",strong});
  const excluded = strong ? excludedRoles(p,adj,start,target,when,date) : "";
  if (!result) {
    box.innerHTML = (via ? `<p class="warning">A saved step or release is missing. Original citations remain in Case.
      <a href="${esc(pathHash(from,to,when,strong))}">Run a new search</a></p>` :
      `<p>No path under these conditions. ${when !== "any" ? `<a href="${esc(pathHash(from,to,"any",strong))}">Check any time</a>` : ""}
      ${strong && !excluded ? `<a href="${esc(pathHash(from,to,when,false))}">Include secondary and weak links</a>` : ""}</p>`) + excluded;
    return;
  }
  const records = await mapLimited(result.edges,i=>pathRecord(p,i,result.date));
  if (version !== routeVersion) return;
  const nodes = [start];
  for (const i of result.edges) {
    const a = p.edges[i*4], b = p.edges[i*4+1];
    nodes.push(a === nodes.at(-1) ? b : a);
  }
  const stable = pathHash(from,to,result.date || "any",strong,JSON.stringify(nodes.map(i=>p.ids[i])));
  history.replaceState(history.state,"",stable);
  const proof = records.flatMap(({agency,edge})=>sourceRows({agency,links:[edge]}).map(citation));
  const labels = new Map(records.map(({agency})=>[agency.id,enrollmentLabel(agency,result.date)]));
  const endpoint = i=>labels.get(p.ids[i]) || p.names[i];
  const title = endpoint(start) + " → " + endpoint(target) + " · " + (result.date || "Any time");
  const item = makeBookmark("Path",title,stable,records.map(r=>r.agency.id),proof);
  const steps = records.map(({agency,edge,dates},j)=>{
    const effective = strong ? availableDates(p.strong[result.edges[j]],p) : dates;
    const observed = result.date || effective.at(-1);
    const at = projectEdge(edge,INDEX.files,observed);
    return `<details class="block path-step"><summary>${j+1}. ${esc(endpoint(nodes[j]))} → ${esc(endpoint(nodes[j+1]))}
      <small>${esc(roleSummary(at,observed))} · ${esc(observed)} · ${esc(strengthText(at))}</small></summary>
      <p>${esc(agency.id)} lists ${esc(titleOf(edge.party))} ${isAddress(edge) ? "as a practice location" : "in the reported roles below"}.
        ${edge.weak ? "This link alone does not join the published networks." : ""}</p>
      <p>${strong ? "Qualifying" : "Observed"} releases · ${esc(formatDates(effective))}</p>
      <a href="${esc(agencyHash(agency,result.date,partyKey(edge)))}">Open agency evidence</a>${sideOfLink(agency,edge,result.date)}</details>`;
  }).join("");
  box.innerHTML = `<div class="pin-actions"><h2>${result.edges.length} step${result.edges.length === 1 ? "" : "s"} · ${esc(result.date || "Any time")}</h2>
    <div class="actions">${saveButton(item,"Save path")}${copyButton(homeURL(stable),"Copy path link")}</div></div>
    ${result.common.length ? `<p>All steps listed together · ${result.common.map(d=>
      `<a href="${esc(pathHash(from,to,d,strong,JSON.stringify(nodes.map(i=>p.ids[i]))))}">${d}</a>`).join(" ")}</p>` :
      '<p class="warning">No shared release. These links were observed at different times.</p>'}
    <p class="note">A chain of filings cannot establish common control. Expand each step to verify it.</p>${steps}${excluded}`;
}
async function workspaceRoute(version) {
  const m = /^#\/(agency|party|compare|filing|path)(?:\/([^?]*))?(?:\?.*)?$/.exec(location.hash);
  if (!m) return false;
  const kind = m[1], params = tableParams();
  enterPage(kind,kind === "filing" ? "changes" : "agencies");
  detailLinks = [];
  $("tableview").innerHTML = '<p role="status">Reading CMS records…</p>';
  try {
    const ids = m[2] ? m[2].split("/").map(decodeURIComponent) : [];
    tableMeta ||= await tableData("tables");
    if (version !== routeVersion) return true;
    if (params.get("date") && !(await loadIndex()).releases.includes(params.get("date"))) throw new Error("Missing release");
    if (kind === "agency") await showAgency(ids[0],params,version);
    if (kind === "party") await showParty(ids[0],params,version);
    if (kind === "compare") await compareAgencies(ids,params.get("date") || "",version);
    if (kind === "filing") await showFiling(ids[0],params,version);
    if (kind === "path") await showPath(params,version);
    if (version !== routeVersion) return true;
    caseRefresh();
    const opened = $("tableview").querySelector("details[data-link-detail][open]");
    if (opened) drawLink(opened);
  } catch (error) {
    if (version === routeVersion) {
      const field = params.get("date") || params.get("release") || m[2] || params.get("from") || "";
      showFailure($("tableview"),`Could not resolve this ${kind} ${field}. A download failed or this record changed. Saved citations stay in Case.`,route);
      $("tableview").insertAdjacentHTML("beforeend",' <a href="#/agencies">Search agencies</a>');
      console.warn("Record unavailable",error);
    }
  }
  return true;
}
function drawLink(d) {
  const item = detailLinks[+d.dataset.linkDetail], box = d.querySelector(".link-body");
  if (item && box && !box.childElementCount) box.innerHTML = sideOfLink(item.n,item.e,item.date);
}
document.addEventListener("toggle",ev=>{
  if (ev.target.open && ev.target.matches("[data-link-detail]") && ev.target.isConnected) drawLink(ev.target);
},true);
