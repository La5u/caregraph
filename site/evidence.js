"use strict";
// Public records are resolved by enrollment and release, independent of the selected graph.
// All export formats consume these same objects. Private case fields never enter them.
const buildID = () => DATA.split("/")[1];
const retrieved = () => new Date().toISOString().slice(0, 10);
const typeLabel = n => n.kind === "hha" ? "Home health" : "Hospice";
const titleOf = n => nice(n.dba || n.name || n.id);
const homeURL = hash => location.href.split("#")[0] + hash;
const hrefQuery = (path, params = {}) => {
  const q = new URLSearchParams(Object.entries(params).filter(([,v]) => v != null && v !== "")).toString();
  return path + (q ? "?" + q : "");
};
function agencyHash(n, date = "", party = "", row = "") {
  return hrefQuery("#/agency/" + encodeURIComponent(n.id), {date,party,row});
}
function mapHash(n, date = "") {
  return hrefQuery("#" + (n.group || "solo-" + n.id) + "/" + encodeURIComponent(n.id), {date});
}
function announce(message) {
  const box = $("notice");
  if (!box) return;
  box.textContent = message;
  clearTimeout(announce.timer);
  announce.timer = setTimeout(() => { box.textContent = ""; }, 4600);
}
async function copyText(text) {
  try {
    await navigator.clipboard.writeText(text);
    announce("Copied to clipboard");
  } catch {
    const box = $("copy-dialog");
    box.querySelector("textarea").value = text;
    box.showModal();
    box.querySelector("textarea").select();
  }
}
function showFailure(target, message, retry) {
  target.innerHTML = `<span role="alert">${esc(message)}</span> <button type="button">Retry</button>`;
  target.querySelector("button").onclick = retry;
}
function paymentText(n) {
  return n.paid == null ? "2024 payment unavailable" : `${fmt$(n.paid)} · 2024${historyOnly(n) ? " CCN history" : ""}`;
}
function totalsText({paid,paid_providers}) {
  return `${paid == null ? "No amount published" : fmt$(paid)} in 2024 · ${paid_providers.toLocaleString()} distinct paid provider${paid_providers === 1 ? "" : "s"}`;
}
function fileKind(n, owner = false) {
  return (n.kind === "hha" ? "HHA" : "Hospice") + (owner ? " All Owners" : " Enrollments");
}
function filingType(f) {
  return f.ds.startsWith("HHA ") ? "hha" : f.ds.startsWith("Hospice ") ? "hospice" : "";
}
function nearestFile(ds, date) {
  return INDEX.files.filter(f => f.ds === ds).sort((a,b) =>
    Math.abs(Date.parse(a.rel)-Date.parse(date)) - Math.abs(Date.parse(b.rel)-Date.parse(date)))[0];
}
function releaseStatus(n, date) {
  if (!date) return agencyStatus(n) + " · latest files";
  if ((n.ef || []).some(i => INDEX.files[i].rel === date)) return "Listed on " + date;
  return INDEX.files.some(f => f.ds === fileKind(n) && f.rel === date) ? "Not listed on " + date : "No enrollment file on " + date;
}
function missingFiles(n, date, links = []) {
  if (!date) return [];
  const ownerFile = links.flatMap(e=>e.fs).map(i=>INDEX.files[i]).find(f=>f.ds.endsWith(" All Owners"));
  const type = identityAt(n,INDEX.files,date) || (ownerFile ? {kind:filingType(ownerFile)} : n);
  return [fileKind(type),fileKind(type,true)].filter(ds => !INDEX.files.some(f => f.ds === ds && f.rel === date));
}
function paymentContext(n) {
  if (!historyOnly(n)) return "";
  const why = n.shared_ccn ? "More than one enrollment uses this CCN." :
    n.first_seen > "2024-12-31" ? "This enrollment first appears after 2024." : "The provider identifiers or type changed.";
  return why + " Verify the operator for the payment year.";
}
async function lookupAgency(id) {
  const row = tableRows.agencies?.find(n => n.id === id) || tableFirst?.find(n => n.id === id);
  return row || await shardItem("u", id);
}
async function loadMetrics(n) {
  const [rec,meta] = await Promise.all([shardItem("m",n.id), tableMeta || tableData("tables")]);
  tableMeta ||= meta;
  if (rec.k !== n.kind) throw new Error("Metric type mismatch");
  return rec;
}
async function agencyEvidence(row, date = "") {
  const gid = groupFor(row);
  const [d] = await Promise.all([loadRecords(gid), loadIndex()]);
  if (!d.byId[row.id] || date && !INDEX.releases.includes(date)) throw new Error("Enrollment or release unavailable");
  const agency = {...d.byId[row.id], ...row};
  const all = d.edges.filter(e => e.to === row.id).map(e => ({...e,party:d.byId[e.from]}));
  const links = all.map(e => projectEdge(e, INDEX.files, date)).filter(Boolean);
  const timeline = date ? links.flatMap(e => e.recs.map(r => ({date,label:rowLabel(r) + " · " + e.party.name,
    url:recordUrl(INDEX.files,r.f[0],e)}))) : timelineEvents(agency,links,d.byId);
  return {agency,identity:identityAt(agency,INDEX.files,date),links,timeline,date,gid,all,filesMissing:missingFiles(agency,date,links)};
}
async function caseRecord(row, date = "") {
  const [c,rec] = await Promise.all([agencyEvidence(row,date),loadMetrics(row)]);
  c.rec = rec;
  c.metrics = Object.entries(rec.m || {}).map(([k,[value,pct]]) => ({label:tableMeta.metrics[k]?.label || k,value,pct}));
  c.indicators = (rec.ind || []).map(k => ({label:indLabel(k), means:indMeans(k,rec)}));
  c.notAssessed = (rec.ind_na || []).map(indLabel);
  return c;
}
function rowLabel(r) {
  return [r.addr || r.role, r.code && "code " + r.code, r.pct != null && r.pct !== "" ? r.pct + "%" : "",
    r.assoc && "association " + r.assoc].filter(Boolean).join(" · ");
}
function rowIdentity(r) {
  return JSON.stringify([r.code || "",r.role || "",r.pct ?? "",r.assoc || "",r.addr || ""]);
}
function locator(r,i) {
  return r?.csv_rows?.[i]?.join(", ") || "";
}
function locatorText(rows) {
  return rows ? "Grouped company · original CSV data row" + (rows.includes(",") ? "s " : " ") + rows + " (header excluded)" : "";
}
function sourceData(n, e, r, i) {
  const f = INDEX.files[i], party = e ? publicId(e.from) : "", rev = f.ds.includes("Revoked");
  const filter = rev ? {ENRLMT_ID:n.id} :
    f.ds.includes("Utilization") ? {PRVDR_ID:n.ccn,SMRY_CTGRY:"PROVIDER"} : {"ENROLLMENT ID":n.id};
  // Keep the exact filing columns empty if CMS did not publish a matching row.
  const kind = filingType(f);
  const filing = (n.ef || []).includes(i) ? identityForFile(n,i) : rev ? null : identityAt(n,INDEX.files,f.rel,kind);
  const ref = filing ? null : latestFile(INDEX.files,n.ef);
  const reference = ref == null ? null : identityForFile(n,ref);
  const enrollmentDS = fileKind(kind ? {kind} : n);
  const coverage = filing ? "" : rev ? "Separate revocation extract · no enrollment identity joined" :
    (INDEX.files.some(file=>file.ds === enrollmentDS && file.rel === f.rel) ?
      "No matching enrollment row" : "No enrollment file") + " on " + f.rel + " · " + enrollmentDS;
  return {enrollment:n.id,kind:filing?.kind || kind,ccn:filing?.ccn || "",npi:filing?.npi || "",
    agency:filing?.name || "",party,party_name:e?.party?.name || "",csv_rows:locator(r,i),
    dataset:f.ds,file:f.name || "",release:f.rel,role:r?.role || "",code:r?.code || "",percentage:r?.pct ?? "",
    association:r?.assoc || "",address:r?.addr || "",strength:e ? strengthText(e,r) : "",
    observed:r ? formatDates(rowDates(r,INDEX.files)) : f.rel,coverage,
    reference_release:INDEX.files[ref]?.rel || "",reference_kind:reference?.kind || "",
    reference_agency:reference?.name || "",reference_npi:reference?.npi || "",reference_ccn:reference?.ccn || "",
    reference_query:reference ? enrollmentUrl(INDEX.files,ref,n.id) : "",
    revocation_effective:rev ? n.rev_date : "",revocation_reason:rev ? n.rev_reason : "",revocation_bar:rev ? n.rev_bar : "",
    filter:JSON.stringify(filter),query:apiUrl(f,filter),csv:f.csv,dataset_page:f.page,
    retrieved:retrieved(),build:buildID(),link:homeURL(agencyHash(n,INDEX.releases.includes(f.rel) ? f.rel : "",party,r ? rowIdentity(r) : ""))};
}
function citation(s) {
  const reference = s.reference_release && ["Separate enrollment reference",s.reference_release,s.reference_agency,
    s.reference_ccn && "CCN " + s.reference_ccn,s.reference_npi && "NPI " + s.reference_npi,s.reference_query].filter(Boolean).join(" · ");
  return [s.dataset,s.file,s.release,"enrollment " + s.enrollment,s.agency,s.ccn && "CCN " + s.ccn,s.npi && "NPI " + s.npi,
    s.coverage,reference,s.party && "CareGraph party code " + s.party,s.party_name,locatorText(s.csv_rows),
    s.role,s.code && "code " + s.code,s.percentage !== "" && s.percentage + "%",s.association && "association " + s.association,
    s.revocation_effective && "Revocation effective " + s.revocation_effective,s.revocation_reason,s.revocation_bar,
    s.address,s.strength,"CMS filter " + s.filter,"retrieved " + s.retrieved,"CareGraph " + s.build,s.query,s.csv,s.link].filter(Boolean).join(" · ");
}
function agencyCitations(c) {
  const n = c.agency;
  const i = latestFile(INDEX.files,(n.ef || []).filter(i => !c.date || INDEX.files[i].rel === c.date));
  const e = c.links[0], r = e?.recs[0];
  const proof = [i != null ? citation(sourceData(n,null,null,i)) :
    r ? citation(sourceData(n,e,r,latestFile(INDEX.files,r.f))) :
    `${n.id} · ${releaseStatus(n,c.date)} · CareGraph ${buildID()} · ${homeURL(agencyHash(n,c.date))}`];
  if (n.status === "revoked") proof.push(citation(sourceData(n,null,null,INDEX.ext.rev)));
  return proof;
}
function strengthText(e,r = null) {
  const cat = r ? roleCategory(r) : e.cat;
  const role = cat === "address" ? e.party?.building ? "Building only · suites may differ" : "Practice address" :
    ["owner","control"].includes(cat) ? "Qualifying ownership or control" : "Secondary role";
  if (e.party?.weak_reason) return role + " · Excluded from network · " + e.party.weak_reason;
  return e.weak ? role + " · Does not join a network" : role;
}
function sourceRows(c,byFile = false) {
  return c.links.flatMap(e => e.recs.flatMap(r => {
    const files = byFile ? [...new Set(r.f)] : [latestFile(INDEX.files,r.f)];
    return files.map(i => sourceData(c.agency,e,r,i));
  }));
}
function makeBookmark(type,title,href,ids,citations) {
  return {type,title,href,ids:[...new Set(ids)],citations,build:buildID(),saved:retrieved()};
}
function saveButton(item, label = "Save evidence") {
  return `<button type="button" data-save-evidence="${esc(JSON.stringify(item))}">${esc(label)}</button>`;
}
function copyButton(text,label = "Copy citation") {
  return `<button type="button" data-copy="${esc(text)}">${esc(label)}</button>`;
}
function sourceControls(n,e,r) {
  const fs = [...r.f].sort((a,b) => INDEX.files[b].rel.localeCompare(INDEX.files[a].rel));
  const raw = {id:n.id,kind:n.kind,ccn:n.ccn,name:n.name,npi:n.npi,ef:n.ef,prior:n.prior,from:e.from,weak:e.weak,cat:e.cat,party:{name:e.party?.name,
    building:!!e.party?.building,weak_reason:e.party?.weak_reason},r};
  return `<div class="source-row" data-source-row="${esc(JSON.stringify(raw))}">
    <b>${esc(rowLabel(r))}</b>
    ${r.csv_rows ? `<small>CareGraph party code ${esc(publicId(e.from))} · <span data-locator>${esc(locatorText(locator(r,fs[0])))}</span></small>` : ""}
    <div class="actions"><select aria-label="Source release">${fs.map(i => tableOption(i, INDEX.files[i].rel)).join("")}</select>
    <span data-file-links>${fileLinks(n.id,fs[0])}</span><button data-source-copy>Copy citation</button>
    <button data-source-save>Save row</button></div></div>`;
}
function fileLinks(id,i) {
  const f = INDEX.files[i];
  return sourceLink(enrollmentUrl(INDEX.files,i,id),"CMS rows") + " " + sourceLink(f.csv,"Original file") + " " + sourceLink(f.page,"Dataset");
}
function recordList(n,e) {
  return `<p class="note">CMS queries return this enrollment’s rows. Match the role code, share, association date or address. Each date is an observed release.</p>` +
    e.recs.map(r => sourceControls(n,e,r)).join("");
}
document.addEventListener("change", ev => {
  const box = ev.target.closest?.("[data-source-row]");
  if (!box) return;
  const {id,r} = JSON.parse(box.dataset.sourceRow);
  box.querySelector("[data-file-links]").innerHTML = fileLinks(id,+ev.target.value);
  const label = box.querySelector("[data-locator]");
  if (label) label.textContent = locatorText(locator(r,+ev.target.value));
});
document.addEventListener("click", ev => {
  const target = ev.target.closest?.("[data-source-copy],[data-source-save],[data-copy],[data-save-evidence]");
  if (!target) return;
  if (target.hasAttribute("data-copy")) return void copyText(target.dataset.copy);
  if (target.hasAttribute("data-save-evidence")) return saveEvidence(JSON.parse(target.dataset.saveEvidence));
  const box = target.closest("[data-source-row]"), i = +box.querySelector("select").value;
  const {id,kind,ccn,name,npi,ef,prior,from,weak,cat,party,r} = JSON.parse(box.dataset.sourceRow);
  const n = {id,kind,ccn,name,npi,ef,prior}, e = {to:id,from,weak,cat,party,recs:[r]}, s = sourceData(n,e,r,i);
  if (target.hasAttribute("data-source-copy")) return void copyText(citation(s));
  saveEvidence(makeBookmark("Source row",id + " · " + s.release + " · " + rowLabel(r),agencyHash(n,s.release,s.party,rowIdentity(r)),[id],[citation(s)]));
});
function recordMarkdown(c) {
  const n = c.agency, date = c.date, identity = c.identity || n;
  const facts = [
    ["Enrollment",n.id],["Identifiers from",date && c.identity ? date : "Latest enrollment filing"],
    ["CCN",identity.ccn],["NPI",identity.npi,nppesUrl(identity)],["Listing",releaseStatus(n,date)],
    ["Payment and metrics CCN",n.ccn],
    ["Address in latest enrollment record",n.address],["2024 Medicare",paymentText(n),paymentsUrl(INDEX.files,INDEX.ext,n)],
    ["2024 patients",n.benes_2024],["Revocation extract 2026-10-21",n.rev_date && [n.rev_date,n.rev_reason,n.rev_bar].filter(Boolean).join(" · "),revocationUrl(INDEX.files,INDEX.ext,n.id)],
    ["Indicators",assessmentText(n,c.rec)],["Triggered",c.indicators.map(i=>i.label).join(", ")],
    ["Unavailable",c.notAssessed.join(", ")], ...c.metrics.map(m => [m.label,`${m.value} · national percentile ${m.pct ?? "unavailable"}`])
  ].filter(([,v]) => v != null && v !== "").map(([label,value,url]) => ({label,value,url}));
  const notes = [...agencyCitations(c),paymentContext(n),...c.filesMissing.map(ds => "No file for this date · " + ds),
    "Metrics cover 2024 billing and 2023–24 Care Compare. Status and annual metrics are separate from the selected filing.",caseDisclaimer()].filter(Boolean);
  return nodeMarkdown({name:titleOf(identity),kind:typeLabel(identity),date:retrieved(),dataDate:date || LATEST,notes,facts,timeline:c.timeline,
    connections:c.links.map(e => ({name:titleOf(e.party),role:strengthText(e),first:e.first,last:e.last,
      rows:e.recs.map(r => ({label:rowLabel(r) + " · listed " + formatDates(rowDates(r,INDEX.files)) + " · " +
        citation(sourceData(n,e,r,latestFile(INDEX.files,r.f)))}))}))});
}
async function exportAgency(n,date,button) {
  const label = button.dataset.exportLabel ||= button.textContent;
  button.disabled = true; button.textContent = "Preparing…";
  try {
    const c = await caseRecord(await lookupAgency(n.id),date);
    downloadFile(recordMarkdown(c),"text/markdown;charset=utf-8",`caregraph-${n.id}${date ? "-" + date : ""}.md`);
    button.textContent = label;
  } catch {
    button.textContent = "Retry export";
    announce("Could not load the complete evidence and metrics. Retry export.");
  } finally { button.disabled = false; }
}
