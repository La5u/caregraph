"use strict";
// Run with node site/test_case.js. Exercise the browser handlers with synthetic data.
const assert = require("node:assert/strict"), fs = require("node:fs"), vm = require("node:vm");
const path = require("node:path");
const date = "2025-01-01", agency = {id:"A1",revision:"one"}, key = "A1//" + date;
const events = {}, elements = new Map(), storage = new Map();
const listen = (type,fn) => { events[type] = fn; };
function $(id) {
  if (!elements.has(id)) elements.set(id,{
    dataset:{}, addEventListener:listen, insertAdjacentHTML(){}, setAttribute(){}, focus(){},
    contains:()=>false, querySelectorAll:()=>[], replaceChildren(){ this.innerHTML = ""; },
    get childElementCount() { return this.innerHTML ? 1 : 0; }
  });
  return elements.get(id);
}
const app = vm.createContext({
  $, PRIVATE_VIEW:false, LATEST:date, buildID:()=>"test", retrieved:()=>date, addEventListener:listen,
  localStorage:{getItem:k=>storage.get(k) ?? null, setItem:(k,v)=>storage.set(k,v), removeItem:k=>storage.delete(k)},
  document:{body:$("body"),getElementById:$,querySelectorAll:()=>[],addEventListener:listen},
  lookupAgency:()=>agency, titleOf:n=>n.id, agencyHash:()=>"#", compareHash:()=>"#",
  paymentSummary:()=>0, totalsText:()=>"", esc:v=>String(v ?? "").replaceAll("<","&lt;")
});
for (const file of ["tables.js","case.js"])
  vm.runInContext(fs.readFileSync(path.join(__dirname,file),"utf8"),app,{filename:file});
let renders = 0;
app.renderTable = () => { renders++; };
events.DOMContentLoaded();
const preview = $("case-preview"), filing = $("filing-reviewed");
filing.dataset = {key,revision:"pair"};
const backup = () => JSON.parse(vm.runInContext("JSON.stringify(privateData())",app));
const show = d => app.previewImport(app.parseBackup(JSON.stringify(d)));
const accept = action => preview.onclick({target:{dataset:{import:action}}});
const card = {dataset:{caseItem:agency.id,get revision(){ return agency.revision; }}};
function mark(value) {
  events.input({target:{value,dataset:{},closest:()=>card,matches:s=>s === "[data-case-mark]"}});
}
function recheck() {
  const button = {hasAttribute:k=>k === "data-case-recheck",closest:()=>card};
  events.click({target:{closest:()=>button}});
}
async function test() {
  $("casetray").open = true;
  app.addToCase(agency.id);
  mark("reviewed");
  for (const priority of ["follow","referred","","reviewed"]) {
    const last = backup().notes.A1.last;
    agency.revision += "x";
    mark(priority);
    assert.deepEqual(backup().notes.A1.last,last);
    $("changed-only").checked = true;
    await app.caseDraw();
    assert.equal($("changed-count").textContent,"1");
    assert.match($("casebody").innerHTML,/data-case-recheck.*Mark rechecked/);
    recheck();
    assert.equal(backup().notes.A1.mark,priority);
    assert.equal(backup().notes.A1.last.revision,agency.revision);
    assert.equal(app.changedSince(agency),false);
  }
  $("changed-only").checked = false;
  const local = {case:["A1"],notes:{A1:{note:"private"}}}; // legacy sparse note
  app.loadCase(app.parseBackup(JSON.stringify({case:["A1"],notes:{}})));
  events.input({target:{dataset:{note:"note"},value:"private",closest:()=>card,matches:()=>false}});
  show(backup());
  assert.doesNotMatch(preview.innerHTML,/data-import="replace"/);
  accept("cancel");
  show({case:["A1"],notes:{A1:{next:"check"}}});
  assert.doesNotMatch(preview.innerHTML,/data-import="replace"/);
  accept("keep");
  assert.equal(backup().notes.A1.note,"private");
  assert.equal(backup().notes.A1.next,"check");

  local.notes.A1.next = "mine";
  for (const action of ["keep","replace"]) {
    app.loadCase(app.parseBackup(JSON.stringify(local)));
    show({case:["A1"],notes:{A1:{note:"different",alternative:"theirs"}}});
    assert.match(preview.innerHTML,/A1 · Observation/);
    assert.doesNotMatch(preview.innerHTML,/Alternative explanation|Next check/);
    accept(action);
    const note = backup().notes.A1;
    assert.equal(note.note,action === "keep" ? "private" : "different");
    assert.equal(note.next,"mine");
    assert.equal(note.alternative,"theirs");
  }

  app.loadCase(app.parseBackup(JSON.stringify({case:["A1"],notes:{}})));
  app.setReview(agency,date,true,key,"pair");
  const checked = backup();
  show(checked);
  assert.doesNotMatch(preview.innerHTML,/data-import="replace"/);
  accept("cancel");
  app.setReview(agency,date,false,key,"pair");
  assert.ok(!backup().notes.A1.last);
  $("body").dataset.section = "changes";
  show(checked);
  accept("keep");
  assert.equal(filing.checked,true);
  assert.equal(renders,1);
  assert.equal(backup().notes.A1.last.filing,key);
  assert.equal($("casebtn").textContent,"Case (1)");
  assert.ok(!("notes" in app.publicData()) && !("reviews" in app.publicData()));

  show(checked);
  mark("follow");
  assert.equal(preview.childElementCount,0);
  assert.equal(backup().notes.A1.last.filing,key);
  const changed = backup();
  changed.notes.A1.last.revision = "previous";
  changed.notes.A1.mark = "referred";
  changed.notes.A1.next = "verify";
  show(changed);
  assert.match(preview.innerHTML,/Last checked \(revision\)/);
  assert.match(preview.innerHTML,/Review mark/);
  accept("keep");
  assert.equal(backup().notes.A1.mark,"follow");
  assert.equal(backup().notes.A1.last.revision,agency.revision);
  assert.equal(backup().notes.A1.next,"verify");

  const newer = backup();
  newer.reviews[key].revision = "other";
  show(newer);
  assert.match(preview.innerHTML,/Filing review \(revision\)/);
  const storageKey = "caregraph-workspace-v2";
  storage.set(storageKey,JSON.stringify(newer));
  events.storage({key:storageKey});
  assert.equal(preview.childElementCount,0);
  assert.equal(filing.checked,false);
  assert.equal(renders,3);
  console.log("Case marks, rechecks, backup merges, review refresh and cross-tab sync passed.");
}
test().catch(error=>{ console.error(error); process.exitCode = 1; });
