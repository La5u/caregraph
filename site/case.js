"use strict";
// A single write keeps marks, notes and evidence together if storage runs out.
const CASE_KEY = "caregraph-workspace-v2", MARKS = {"":"No mark",follow:"Follow up",referred:"Referred",reviewed:"Reviewed"};
let sessionOnly = false, caseConflict = false, unsavedCase = false;
function getPreference(key) {
  try { return localStorage.getItem(key); } catch { sessionOnly = true; return null; }
}
function storePreference(key,value) {
  try { localStorage.setItem(key,value); return true; }
  catch { sessionOnly = true; storageWarning(); return false; }
}
function storageWarning() {
  const box = document.getElementById("storage-warning");
  if (!box) return;
  box.hidden = !sessionOnly;
  if (caseConflict) box.textContent = "Case changed in another tab. Session only here. Download a private backup, reload, then merge your edits.";
}
function readLocal(key,fallback,raw = getPreference(key)) {
  try { return JSON.parse(raw) ?? fallback; }
  catch { sessionOnly = true; return fallback; }
}
let caseCheckpoint = getPreference(CASE_KEY);
const localCase = readLocal(CASE_KEY,null,caseCheckpoint);
let caseItems = localCase?.case || readLocal("caregraph-case",[]),
    caseNotes = Object.assign(Object.create(null),localCase?.notes || readLocal("caregraph-notes",{})),
    caseBookmarks = localCase?.evidence || [], caseDates = localCase?.dates || {},
    reviews = localCase?.reviews || {}, caseDrawVersion = 0;
const bookmarkKey = b => b.type + "|" + b.href;
const noteKey = b => "evidence/" + bookmarkKey(b);
const hasNote = note => Object.values(note || {}).some(Boolean);
const caseHas = id => caseItems.includes(id);
const privateData = () => ({format:"caregraph-backup-2",case:caseItems,notes:caseNotes,evidence:caseBookmarks,dates:caseDates,reviews});
function pauseCaseWrites() {
  caseConflict = sessionOnly = true;
  storageWarning();
  return false;
}
function clearImportPreview(message) {
  const box = $("case-preview");
  if (!box?.childElementCount) return;
  box.replaceChildren();
  box.onclick = null;
  $("casestatus").textContent = message;
}
function caseSave() {
  clearImportPreview("Case changed. Preview your import again.");
  // A background tab may wake up and write before receiving the storage event.
  if (caseConflict || getPreference(CASE_KEY) !== caseCheckpoint) return pauseCaseWrites();
  const raw = JSON.stringify(privateData());
  const ok = storePreference(CASE_KEY,raw);
  unsavedCase = !ok;
  if (ok) {
    caseCheckpoint = raw;
    // Migrate only after a successful write so erased legacy notes cannot reappear.
    try { localStorage.removeItem("caregraph-case"); localStorage.removeItem("caregraph-notes"); } catch { /* read-only */ }
  }
  return ok;
}
function syncCase() {
  const raw = getPreference(CASE_KEY);
  if (caseConflict || raw === caseCheckpoint) return;
  if (unsavedCase) return pauseCaseWrites();
  let incoming;
  try {
    incoming = raw === null ? {case:[],notes:{},dates:{},reviews:{},evidence:[]} : parseBackup(raw);
  } catch { return pauseCaseWrites(); }
  // Never replace an active text field or apply an import preview to a different case.
  const active = document.activeElement, field = active?.dataset.note;
  const id = active?.closest("[data-case-item]")?.dataset.caseItem;
  if (field && active.value !== (incoming.notes[id]?.[field] || "")) return pauseCaseWrites();
  clearImportPreview("Case changed in another tab. Preview your import again.");
  caseCheckpoint = raw;
  loadCase(incoming);
  refreshCaseReviews();
}
function loadCase(data) {
  caseItems = data.case;
  caseNotes = Object.assign(Object.create(null),data.notes);
  caseDates = data.dates;
  caseBookmarks = data.evidence;
  reviews = data.reviews;
}
function refreshCaseReviews() {
  caseRefresh();
  const check = $("filing-reviewed");
  if (check) check.checked = isReviewed(check.dataset);
  if (document.body.dataset.section === "changes" && $("table-results")) renderTable();
}
addEventListener("storage",ev=>{ if (ev.key === CASE_KEY || ev.key === null) syncCase(); });
addEventListener("pageshow",ev=>{ if (ev.persisted) syncCase(); });
function applyFilingReview(id) {
  // Review can precede Save. Use the evidence revision from that build and keep any manual mark.
  const note = caseNotes[id];
  if (note?.last && !note.last.filing) return;
  const latest = Object.entries(reviews).filter(([key,r])=>key.startsWith(id + "/") && r.agencyRevision)
    .sort(([,a],[,b])=>b.at.localeCompare(a.at) || b.date.localeCompare(a.date))[0];
  if (latest) {
    const [filing,{at,date,build,agencyRevision}] = latest;
    const target = caseNotes[id] ||= {};
    target.last = {filing,at,date,build,revision:agencyRevision};
    target.mark ||= "reviewed";
  } else if (note?.last?.filing) {
    delete note.last;
    if (note.mark === "reviewed") note.mark = "";
  }
}
function addToCase(id,date = "") {
  if (caseHas(id)) return;
  caseItems.push(id);
  caseDates[id] = date;
  applyFilingReview(id);
}
function caseToggle(id,date = "") {
  const removing = caseHas(id);
  if (removing) {
    caseItems = caseItems.filter(x => x !== id);
    delete caseDates[id];
  } else addToCase(id,date);
  const ok = caseSave();
  caseRefresh();
  announce(removing ? "Removed from agency list. Notes and separately saved evidence stay in the case." :
    ok ? "Saved to case" : "Session only · download a backup");
}
function evidenceDates(item,agency,byId) {
  const q = new URLSearchParams(item.href.split("?")[1]);
  if (q.has("before")) return [q.get("before"),q.get("release")];
  const date = q.get("date") || q.get("when");
  // A separate extract is exported once, without changing an explicit filing range.
  if (!date && item.href.startsWith("#/filing/") && q.has("release")) return [];
  if (!date || !/^\d{4}-\d\d-\d\d$/.test(date)) return [""];
  // A dated view may also show an earlier/later boundary for a shared CCN.
  if (item.href.startsWith("#/compare/") && agency?.ccn) {
    const other = byId.get(item.ids.find(id=>id !== agency.id));
    if (other && paymentKey(agency) === paymentKey(other)) {
      if (agency.last_seen < other.first_seen) return [date,agency.last_seen];
      if (other.last_seen < agency.first_seen) return [date,agency.first_seen];
    }
  }
  return [date];
}
function saveEvidence(item) {
  const existing = caseBookmarks.find(b => bookmarkKey(b) === bookmarkKey(item));
  if (!existing) caseBookmarks.push(item);
  // A bookmark has its own date. Only an explicit agency selection sets export scope.
  for (const id of item.ids) addToCase(id);
  const ok = caseSave();
  caseRefresh();
  announce(!ok ? "Session only · download a backup" : existing ? "Already saved · original citation retained" : "Evidence saved to case");
}
function setReview(n,date,checked,key = "",revision = n.revision) {
  const review = {date,at:retrieved(),build:buildID(),revision:n.revision};
  if (key) {
    if (checked) reviews[key] = {...review,revision,agencyRevision:n.revision}; else delete reviews[key];
    if (caseHas(n.id) || caseNotes[n.id]?.last?.filing) applyFilingReview(n.id);
  } else {
    const note = caseNotes[n.id] ||= {};
    if (checked) {
      if (!note.last) note.mark ||= "reviewed";
      note.last = review;
    } else {
      if (note.mark === "reviewed") note.mark = "";
      delete note.last;
    }
  }
  caseSave();
}
function reviewCaseItem(item) {
  const {caseItem:id,revision} = item.dataset;
  setReview({id,revision},caseDates[id] || tableMeta?.latest || LATEST,true);
  caseDraw();
}
function changedSince(n) {
  const last = caseNotes[n.id]?.last;
  return !!last && (last.revision ? last.revision !== n.revision : n.changed > last.date);
}
function caseRefresh() {
  document.querySelectorAll("[data-case-toggle]").forEach(b => {
    const inCase = caseHas(b.dataset.caseToggle);
    b.textContent = inCase ? b.closest("#casetray") ? "Remove" : "Saved" : b.closest(".pin-actions") ? "Save to case" : "Save";
    b.title = inCase ? "Remove from case" : "Save to case";
    b.setAttribute("aria-label", (inCase ? "Remove from case " : "Save to case ") + b.dataset.caseToggle);
    b.setAttribute("aria-pressed",String(inCase));
  });
  const button = $("casebtn");
  if (button) {
    button.textContent = `Case (${caseItems.length + caseBookmarks.length})`;
    button.setAttribute("aria-expanded",String($("casetray").open));
  }
  storageWarning();
  if ($("casetray")?.open) caseDraw();
}
async function caseRows(ids = [...caseItems]) {
  const result = await mapLimited(ids,async id => {
    try { return await lookupAgency(id); }
    catch { return {id,name:id,missing:true}; }
  });
  return result;
}
const fields = [["note","Observation"],["alternative","Alternative explanation"],["next","Next check"]];
function noteFields(id) {
  const note = caseNotes[id] || {};
  return `<details class="private-fields"><summary>Private notes${fields.some(([k]) => note[k]) ? " · recorded" : ""}</summary>
    ${fields.map(([key,label]) => `<label>${label}<textarea rows="2" data-note="${key}">${esc(note[key])}</textarea></label>`).join("")}
    <button data-erase-note="${esc(id)}">Erase private notes and mark</button></details>`;
}
function savedCard(b,index) {
  const id = noteKey(b);
  return `<article class="caseitem" data-case-item="${esc(id)}">
    <small>${esc(b.type)} · saved ${esc(b.saved)}${b.build !== buildID() ? " · earlier build, verify the current record" : ""}</small>
    <a class="item-title" data-case-open href="${esc(b.href)}">${esc(b.title)}</a>
    <div class="actions">${copyButton(homeURL(b.href),"Copy link")} <button data-remove-evidence="${index}">Remove evidence</button></div>
    <details><summary>Original citations · ${b.citations.length}</summary>${b.citations.map(s=>`<p>${esc(s)}</p>`).join("")}</details>
    ${noteFields(id)}</article>`;
}
async function caseDraw() {
  const box = $("casebody"), version = ++caseDrawVersion;
  const [rows,index] = await Promise.all([caseRows(),caseItems.length ? loadIndex().catch(()=>null) : null]);
  if (version !== caseDrawVersion || !$("casetray").open) return;
  const editor = document.activeElement;
  const editing = box.contains(editor) && editor.matches("[data-note]");
  const expanded = new Set([...box.querySelectorAll(".private-fields[open]")].map(el=>el.closest("[data-case-item]").dataset.caseItem));
  const control = box.contains(editor) && editor.matches("[data-case-mark],[data-case-recheck],[data-case-date]");
  const activeId = (editing || control) && editor.closest("[data-case-item]").dataset.caseItem;
  const changed = rows.filter(changedSince);
  const onlyChanged = $("changed-only").checked;
  const visible = onlyChanged ? changed : rows;
  const ids = new Set(visible.map(n=>n.id));
  const evidence = caseBookmarks.map((b,i)=>!onlyChanged || b.ids.some(id=>ids.has(id)) ? savedCard(b,i) : "").join("");
  $("changed-count").textContent = String(changed.length);
  const archived = Object.keys(caseNotes).filter(id => !caseHas(id) && !caseBookmarks.some(b => noteKey(b) === id) && hasNote(caseNotes[id]));
  $("case-total").textContent = rows.length ? `${rows.length} enrollment${rows.length === 1 ? "" : "s"} · ${totalsText(paymentSummary(rows))}${rows.some(r=>r.missing) ? " · incomplete" : ""}` : "";
  for (const b of document.querySelectorAll("[data-public-export]")) b.disabled = !rows.length && !(caseBookmarks.length && ["casepublic","caseprint"].includes(b.id));
  box.innerHTML = (rows.length || caseBookmarks.length ? "" : '<p>Save an agency, link or comparison, or import a case below.</p>') +
    visible.map(n => {
      const note = caseNotes[n.id] || {}, date = caseDates[n.id] || "";
      const filing = date && index && identityAt(n,index.files,date), shown = filing || n;
      const dates = [...(index?.releases || [])].reverse();
      if (date && !dates.includes(date)) dates.unshift(date);
      return `<article class="caseitem" data-case-item="${esc(n.id)}" data-revision="${esc(n.revision)}">
        <a class="item-title" data-case-open href="${esc(agencyHash(n,date))}">${esc(titleOf(shown))}</a>
        <small>${esc([n.id,shown.state,shown.ccn && "CCN " + shown.ccn,date && filing ? date : "Latest filing"].filter(Boolean).join(" · "))}</small>
        ${date && index && !n.missing && !filing ? `<small>${esc(releaseStatus(n,date))} · showing latest identifiers</small>` : ""}
        ${filing && filing !== n ? `<small>Latest filing · ${esc(titleOf(n))} · CCN ${esc(n.ccn || "unavailable")}</small>` : ""}
        ${!index ? '<p role="alert">Filing dates unavailable. <button data-case-retry>Retry</button></p>' :
          `<label>Export range <select data-case-date aria-label="Export range for ${esc(n.id)}">
          <option value="">All releases</option>${dates.map(d=>`<option${date === d ? " selected" : ""}>${esc(d)}</option>`).join("")}</select></label>`}
        ${n.missing ? '<p role="alert">Enrollment unavailable in this build or download failed. <button data-case-retry>Retry</button></p>' : ""}
        <div class="actions"><select data-case-mark aria-label="Review mark for ${esc(n.id)}">${Object.entries(MARKS).map(([k,v])=>`<option value="${k}"${note.mark === k ? " selected" : ""}${n.missing && k === "reviewed" ? " disabled" : ""}>${v}</option>`).join("")}</select>
        ${(note.last || note.mark === "reviewed") && !n.missing ? `<button data-case-recheck aria-label="Mark rechecked for ${esc(n.id)}">Mark rechecked</button>` : ""}
        <button data-case-toggle="${esc(n.id)}">Remove</button>
        ${n.missing ? "" : `<a data-case-open href="${esc(compareHash(n.id))}">Compare</a>`}</div>
        ${note.last ? `<small>${note.last.filing ? "Reviewed comparison ending" : "Reviewed through"} ${esc(note.last.date)} on ${esc(note.last.at)}${changedSince(n) ? " · evidence changed" : ""}</small>` : ""}
        ${noteFields(n.id)}</article>`;
    }).join("") + (evidence ? `<h3>Saved evidence</h3>${evidence}` : "") +
    (onlyChanged && !visible.length ? "<p>No reviewed enrollments have changed.</p>" : "") +
    (!onlyChanged && archived.length ? `<details><summary>Notes kept after removal (${archived.length})</summary>${archived.map(id =>
      `<article class="caseitem" data-case-item="${esc(id)}">${esc(id)}${noteFields(id)}</article>`).join("")}</details>` : "");
  if (control && !ids.has(activeId)) $("changed-only").focus();
  for (const article of box.querySelectorAll("[data-case-item]")) {
    const id = article.dataset.caseItem;
    if (expanded.has(id)) article.querySelector(".private-fields").open = true;
    if (id !== activeId) continue;
    if (editing) {
      const target = article.querySelector(`[data-note="${editor.dataset.note}"]`);
      target.focus({preventScroll:true});
      target.setSelectionRange(editor.selectionStart,editor.selectionEnd);
    } else if (ids.has(id)) {
      const recheck = editor.matches("[data-case-recheck]") && article.querySelector("[data-case-recheck]");
      const date = editor.matches("[data-case-date]") && article.querySelector("[data-case-date]");
      (date || recheck || article.querySelector("[data-case-mark]")).focus({preventScroll:true});
    }
  }
}
const caseDisclaimer = () => "CMS listings, payments and indicators are leads. Verify the records before drawing conclusions. " +
  (PRIVATE_VIEW ? "Private local build with real names." : "People appear as public codes.") +
  " A revocation may be appealed or reversed and applies to the enrollment.";
async function caseRecords() {
  const dates = {...caseDates}, rows = await caseRows();
  if (rows.some(n => n.missing)) throw new Error("Missing enrollment");
  return mapLimited(rows,n => caseRecord(n,dates[n.id] || ""));
}
async function mapLimited(items,fn,limit = 6) {
  let index = 0;
  const results = [];
  await Promise.all(Array.from({length:Math.min(items.length,limit)},async () => {
    while (index < items.length) {
      const i = index++;
      try { results[i] = await fn(items[i],i); }
      catch (error) { index = items.length; throw error; }
    }
  }));
  return results;
}
function downloadCSV(lines,name) { downloadFile("\ufeff" + csvRows(lines),"text/csv;charset=utf-8",name); }
async function caseCSV() {
  const recs = await caseRecords(), seen = new Set();
  const lines = [["Enrollment ID","Latest name","Latest DBA","Latest type","Latest city","Latest state","Latest CCN","Latest NPI","Selected filing","Filing name","Filing CCN","Filing NPI","Filing type","Listing","Latest status","2024 Medicare paid once","2024 CCN amount (non-additive)","Attribution","2024 patients","Network","Links and observed releases","Metrics and national percentiles","Triggered","Not assessed","File gaps","Citation","Build","Caveat"]];
  for (const c of recs) {
    const n = c.agency;
    lines.push([n.id,n.name,n.dba,n.kind,n.city,n.state,n.ccn,n.npi,c.date || "All",c.identity?.name,c.identity?.ccn,c.identity?.npi,c.identity?.kind,releaseStatus(n,c.date),agencyStatus(n),
      countedPayment(n,seen),n.paid,paymentContext(n),n.benes_2024,n.group,
      c.links.map(e => e.party.name + " · " + e.recs.map(r => rowLabel(r) + " [" + formatDates(rowDates(r,INDEX.files)) + "]").join(", ")).join(" | "),
      c.metrics.map(m => `${m.label} ${m.value} (${m.pct == null ? "percentile unavailable" : "p"+m.pct})`).join(" | "),c.indicators.map(i=>i.label).join(" | "),
      c.notAssessed.join(" | "),c.filesMissing.join(" | "),agencyCitations(c).join(" | "),buildID(),caseDisclaimer()]);
  }
  downloadCSV(lines,"caregraph-case.csv");
}
// Include both sides of saved comparisons, even if the enrollment was pinned to a different
// release. The evidence JSON and print view also retain the original citations across builds.
async function caseSources() {
  const saved = [...caseBookmarks], dates = {...caseDates}, records = await caseRows();
  const keys = ["enrollment","agency","kind","ccn","npi","party","party_name","dataset","file","release","role","code","percentage","association","address","strength","observed","filter","query","csv","dataset_page","retrieved","build","link","coverage",
    "reference_release","reference_kind","reference_agency","reference_npi","reference_ccn","reference_query",
    "revocation_effective","revocation_reason","revocation_bar","party_code_system","grouped_company","csv_rows","csv_row_numbering"];
  const rows = [keys];
  const byId = new Map(records.map(n=>[n.id,n]));
  const evidence = await mapLimited(records,async n => {
    if (n.missing) throw new Error("Missing enrollment");
    const chosen = new Set([dates[n.id] || ""]);
    for (const b of saved.filter(b => b.ids.includes(n.id))) {
      for (const date of evidenceDates(b,n,byId)) chosen.add(date);
    }
    const selected = chosen.has("") ? [""] : [...chosen];
    return Promise.all(selected.map(date=>agencyEvidence(n,date)));
  });
  const extracts = new Set();
  for (const c of evidence.flat()) {
    const sources = sourceRows(c,true);
    for (const i of c.agency.ef || []) if (!c.date || INDEX.files[i].rel === c.date)
      sources.push(sourceData(c.agency,null,null,i));
    // A separate revocation extract must never hide an empty selected release.
    if (!sources.length && c.date) {
      const expected = [fileKind(c.agency),fileKind(c.agency,true)];
      INDEX.files.forEach((f,i)=>{
        if (f.rel !== c.date || !expected.includes(f.ds)) return;
        const s = sourceData(c.agency,null,null,i);
        s.observed = "";
        s.coverage = ["No observed rows",s.coverage,...c.filesMissing.map(ds=>"No file · " + ds)].filter(Boolean).join(" | ");
        sources.push(s);
      });
      if (!sources.length) sources.push({enrollment:c.agency.id,release:c.date,build:buildID(),coverage:"No file for this date"});
    }
    if (c.agency.status === "revoked" && !extracts.has(c.agency.id)) {
      sources.push(sourceData(c.agency,null,null,INDEX.ext.rev));
      extracts.add(c.agency.id);
    }
    if (!sources.length) sources.push({enrollment:c.agency.id,release:c.date,build:buildID(),coverage:"No observed rows"});
    for (const s of sources) {
      if (!s.coverage) s.coverage = c.filesMissing.map(ds=>"No file · " + ds).join(" | ");
      if (s.party) s.party_code_system = "CareGraph";
      if (s.csv_rows) {
        s.grouped_company = "Yes";
        s.csv_row_numbering = "Original file · first record after header is 1";
      }
      rows.push(keys.map(k=>s[k]));
    }
  }
  downloadCSV(rows,"caregraph-source-rows.csv");
}
async function casePrint() {
  const saved = [...caseBookmarks], recs = await caseRecords();
  const doc = recs.map(c => `<section><h2>${esc(titleOf(c.identity || c.agency))}</h2>${identityNote(c)}<p>${esc(c.agency.id)} · CCN ${esc((c.identity || c.agency).ccn)} · ${esc(paymentText(c.agency))} · ${esc(releaseStatus(c.agency,c.date))}</p>
    <p>${esc(agencyCitations(c).join(" "))}</p><p>${esc(paymentContext(c.agency))} ${esc(c.filesMissing.map(ds=>"No file · " + ds).join(", "))}</p>
    <h3>Metrics and indicators</h3><p>${esc(assessmentText(c.agency,c.rec))} · ${esc(c.indicators.map(i=>i.label).join(", "))}</p>
    <p>Unavailable checks · ${esc(c.notAssessed.join(", ") || "—")}</p>${metricsHTML(c.agency,c.rec)}
    <h3>Links and sources</h3>${sourceRows(c).map(s=>`<p>${esc(s.party_name)} · ${esc(s.observed)} · ${esc(citation(s))}</p>`).join("")}
    <h3>Timeline</h3><ol>${c.timeline.map(t=>`<li>${esc(t.date)} · ${esc(t.label)} ${esc(t.url)}</li>`).join("")}</ol></section>`).join("");
  const html = `<!doctype html><html lang="en"><meta charset="utf-8"><title>CareGraph evidence</title><style>body{font:12px/1.45 system-ui;overflow-wrap:anywhere}h2{border-top:1px solid}p,li,tr{break-inside:avoid}td,th{padding:3px;text-align:left}details>*{display:block}</style>
    <body><h1>CareGraph · evidence</h1><p>${esc(caseDisclaimer())}</p><p>${esc(totalsText(paymentSummary(recs.map(c=>c.agency))))}</p>
    ${saved.map(b=>`<h2>${esc(b.title)}</h2><p>${esc(homeURL(b.href))}</p>${b.citations.map(s=>`<p>${esc(s)}</p>`).join("")}`).join("")}${doc}</body></html>`;
  const frame = document.createElement("iframe");
  frame.title = "Printable evidence";
  frame.style.cssText = "position:fixed;width:0;height:0;border:0;right:0;bottom:0";
  document.body.append(frame);
  frame.contentDocument.open(); frame.contentDocument.write(html); frame.contentDocument.close();
  frame.contentDocument.querySelectorAll("details").forEach(d => d.open = true);
  frame.contentWindow.focus(); frame.contentWindow.print();
  setTimeout(() => frame.remove(),60000);
}

function publicData() {
  // Explicit allowlist. Keep saved citations even when the live files change.
  return {format:"caregraph-evidence-2",build:buildID(),case:[...caseItems],dates:{...caseDates},
    evidence:caseBookmarks.map(({type,title,href,ids,citations,build,saved})=>({type,title,href,ids,citations,build,saved}))};
}
function parseBackup(text) {
  return normalizeBackup(JSON.parse(text));
}
function normalizeBackup(d) {
  const validId = id => typeof id === "string" && /^[A-Z0-9-]+$/i.test(id);
  const check = valid => { if (!valid) throw new Error("Unrecognized backup"); };
  const dateOK = value => !value || /^\d{4}-\d\d-\d\d$/.test(value);
  check(Array.isArray(d?.case) && d.case.every(validId));
  check(["caregraph-evidence-2","caregraph-backup-2"].includes(d.format) || !d.format && d.notes);
  const dates = Object.create(null), notes = Object.create(null), reviews = Object.create(null);
  for (const id of d.case) { check(dateOK(d.dates?.[id])); dates[id] = d.dates?.[id] || ""; }
  const evidence = (d.evidence || []).map(({type,title,href,ids,citations,build,saved}) => {
    check([type,title,href,build,saved].every(s => typeof s === "string") &&
      /^#\/(agency|compare|filing|party|path|addresses)(\/|\?|$)/.test(href) &&
      Array.isArray(ids) && ids.every(validId) && Array.isArray(citations) && citations.every(s=>typeof s === "string"));
    return {type,title,href,ids,citations,build,saved};
  });
  const cleanReview = v => {
    check(v && dateOK(v.date) && dateOK(v.at));
    const review = {date:String(v.date || ""),at:String(v.at || ""),build:String(v.build || ""),revision:String(v.revision || "")};
    if (v.filing) review.filing = String(v.filing);
    if (v.agencyRevision) review.agencyRevision = String(v.agencyRevision);
    return review;
  };
  for (const [id,v] of Object.entries(d.notes || {})) {
    check((validId(id) || id.startsWith("evidence/")) && v && typeof v === "object");
    const note = notes[id] = {mark:Object.hasOwn(MARKS,v.mark) ? String(v.mark) : ""};
    for (const [k] of fields) note[k] = String(v[k] || "");
    if (v.last) note.last = cleanReview(v.last);
  }
  for (const [id,v] of Object.entries(d.reviews || {})) {
    check(/^[A-Z0-9-]+\/[\d-]*\/[\d-]+$/i.test(id));
    reviews[id] = cleanReview(v);
  }
  return {case:[...new Set(d.case)],notes,evidence,dates,reviews};
}
function mergeBackup(d,replace = false) {
  const data = normalizeBackup(privateData());
  const clashes = [];
  function resolve(id,label,mine,incoming) {
    clashes.push(id + " · " + label);
    return replace ? incoming : mine;
  }
  // A review or citation snapshot must describe one build. Compare its fields,
  // but never splice together two revisions or their source lists.
  function snapshot(id,label,mine,incoming) {
    if (!mine || !incoming) return mine || incoming;
    const keys = new Set([...Object.keys(mine),...Object.keys(incoming)]);
    const changed = [...keys].filter(k => {
      const a = mine[k], b = incoming[k];
      return Array.isArray(a) ? a.length !== b.length || a.some((v,i)=>v !== b[i]) : a !== b;
    });
    return changed.length ? resolve(id,label + " (" + changed.join(", ") + ")",mine,incoming) : mine;
  }
  data.case = [...new Set([...data.case,...d.case])];
  for (const [id,note] of Object.entries(d.notes)) {
    const target = data.notes[id] ||= {};
    for (const [key,label] of [["mark","Review mark"],...fields]) {
      if (!note[key]) continue;
      target[key] = target[key] && target[key] !== note[key] ?
        resolve(id,label,target[key],note[key]) : note[key];
    }
    if (note.last) target.last = snapshot(id,"Last checked",target.last,note.last);
  }
  for (const [id,date] of Object.entries(d.dates)) {
    const current = data.dates[id];
    // The empty date explicitly selects all releases.
    data.dates[id] = current !== undefined && current !== date ? resolve(id,"Selected filing",current,date) : date;
  }
  for (const [key,review] of Object.entries(d.reviews))
    data.reviews[key] = snapshot(key,"Filing review",data.reviews[key],review);
  const saved = new Map(data.evidence.map(b=>[bookmarkKey(b),b]));
  for (const item of d.evidence) {
    const key = bookmarkKey(item);
    saved.set(key,snapshot(key,"Saved evidence",saved.get(key),item));
  }
  data.evidence = [...saved.values()];
  return {data,clashes};
}
function previewImport(d) {
  const box = $("case-preview");
  const {data,clashes} = mergeBackup(d);
  box.innerHTML = `<h3>Review import</h3>${d.case.length} enrollments · ${d.evidence.length} saved items · ${Object.keys(d.notes).length} notes or marks
    ${clashes.length ? `<p>Conflicts on the following fields. Other changes will be merged.</p>
      <ul>${clashes.map(s=>`<li>${esc(s)}</li>`).join("")}</ul>` : "<p>No conflicts. Existing entries will be kept.</p>"}
    <div class="actions"><button data-import="keep">${clashes.length ? "Merge, keep mine" : "Import"}</button>
    ${clashes.length ? '<button data-import="replace">Merge, use incoming</button>' : ""}<button data-import="cancel">Cancel</button></div>`;
  box.onclick = ev => {
    const action = ev.target.dataset.import;
    if (!action) return;
    clearImportPreview("");
    $("casenotesin").focus();
    if (action === "cancel") return;
    loadCase(action === "replace" ? mergeBackup(d,true).data : data);
    $("casestatus").textContent = caseSave() ? "Imported into this browser" : "Imported for this session only";
    refreshCaseReviews();
  };
}
function runCaseExport(button,fn) {
  return async () => {
    button.disabled = true;
    const status = $("casestatus");
    status.textContent = "Preparing complete records…";
    try { await fn(); status.textContent = ""; }
    catch {
      showFailure(status,"Download failed. No incomplete export was created.",button.onclick);
    } finally { button.disabled = false; }
  };
}
addEventListener("DOMContentLoaded", () => {
  $("topnav").insertAdjacentHTML("beforeend",`<button id="casebtn" aria-controls="casetray">Case (0)</button>`);
  document.body.insertAdjacentHTML("beforeend", `<div id="storage-warning" hidden role="alert">Session only · download a backup from Case</div>
    <details id="casetray"><summary>Close case</summary><section aria-label="Saved case">
    <p class="note">Stored in this browser. Removing an item keeps its notes. Erase notes separately. ${PRIVATE_VIEW ? "Private build · contains real names." : ""}</p>
    <div id="case-total"></div>
    <label><input id="changed-only" type="checkbox"> Changed since I last checked (<span id="changed-count">0</span>)</label>
    <details class="caseactions"><summary>Share evidence</summary>
      <p>Exports the whole case. Excludes private notes, marks and review history. ${PRIVATE_VIEW ? "Includes real names." : "People appear as public codes."}</p>
      <p>Agency CSV uses each enrollment’s export range. Source CSV also includes saved evidence dates and separate revocation extracts. Print includes timelines and saved citations.</p>
      <div class="actions"><button data-public-export id="casecsv">Agency CSV</button><button data-public-export id="casesources">Source CSV</button>
      <button data-public-export id="caseprint">Print / PDF</button></div>
      <p>Open in CareGraph with the enrollment IDs, dates, saved evidence and original citations.</p>
      <button data-public-export id="casepublic">Evidence JSON</button>
    </details>
    <details class="caseactions"><summary>Private backup &amp; import</summary>
      <p>Includes all notes, even for removed items, marks, reviews and saved evidence. Keep this file private.</p>
      <button id="casenotesout">Back up private notes</button>
      <label>Import evidence or backup <input id="casenotesin" type="file" accept="application/json,.json"></label><div id="case-preview" aria-live="polite"></div>
    </details>
    <div id="casestatus" role="status"></div><div id="casebody"></div></section></details>`);
  const tray = $("casetray");
  $("casebtn").onclick = () => { tray.open = !tray.open; if (tray.open) tray.querySelector("summary").focus(); };
  tray.addEventListener("toggle",()=>{
    if (!tray.open) for (const fields of tray.querySelectorAll(".private-fields[open]")) fields.open = false;
    caseRefresh();
  });
  $("changed-only").onchange = caseDraw;
  for (const [id,fn] of [["casecsv",caseCSV],["caseprint",casePrint],["casesources",caseSources]]) $(id).onclick = runCaseExport($(id),fn);
  $("casepublic").onclick = () => downloadFile(JSON.stringify(publicData(),null,1),"application/json","caregraph-evidence.json");
  $("casenotesout").onclick = () => downloadFile(JSON.stringify(privateData(),null,1),"application/json","caregraph-private-backup.json");
  $("casenotesin").onchange = async ev => {
    const file = ev.target.files[0]; ev.target.value = "";
    if (!file) return;
    clearImportPreview(""); $("casestatus").textContent = "";
    try { previewImport(parseBackup(await file.text())); }
    catch { $("casestatus").textContent = "Could not read this CareGraph file. Nothing imported."; }
  };
  document.addEventListener("keydown",ev => {
    if (ev.key === "Escape" && tray.open && !$("copy-dialog").open) { ev.stopPropagation(); tray.open = false; $("casebtn").focus(); }
  },true);
  document.addEventListener("click", ev => {
    const t = ev.target.closest("button,a");
    if (!t) return;
    if (t.hasAttribute("data-case-toggle")) {
      ev.preventDefault();
      caseToggle(t.dataset.caseToggle,t.dataset.date || (document.body.dataset.section === "networks" ? graphDate() : ""));
    }
    if (t.hasAttribute("data-case-open")) tray.open = false;
    if (t.hasAttribute("data-case-recheck")) {
      const item = t.closest("[data-case-item]");
      reviewCaseItem(item);
      $("casestatus").textContent = "Rechecked " + item.dataset.caseItem + (sessionOnly ? " · session only" : "");
    }
    if (t.hasAttribute("data-remove-evidence")) { caseBookmarks.splice(+t.dataset.removeEvidence,1); caseSave(); caseRefresh(); }
    if (t.hasAttribute("data-erase-note")) {
      if (!confirm("Erase the private notes and mark for this item?")) return;
      delete caseNotes[t.dataset.eraseNote]; caseSave(); caseRefresh();
    }
    if (t.hasAttribute("data-case-retry")) caseDraw();
  });
  $("casebody").addEventListener("input",ev => {
    const item = ev.target.closest("[data-case-item]");
    if (!item) return;
    const id = item.dataset.caseItem;
    if (ev.target.matches("[data-case-date]")) {
      caseDates[id] = ev.target.value;
      caseSave();
      caseDraw();
      return;
    }
    const note = caseNotes[id] ||= {};
    if (ev.target.matches("[data-case-mark]")) {
      note.mark = ev.target.value;
      // Only the first Reviewed selection records a check. Later mark changes
      // must not acknowledge changed evidence without an explicit recheck.
      if (note.mark === "reviewed" && !note.last) return reviewCaseItem(item);
    }
    if (ev.target.dataset.note) note[ev.target.dataset.note] = ev.target.value;
    caseSave();
  });
  caseRefresh();
});
