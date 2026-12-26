"use strict";
// Exercise the browser's actual lookup, export and date projection rules against every public shard.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const vm = require("node:vm");
const {paymentSummary, countedPayment, projectEdge, enrollmentMatch, shardKey, identityForFile} = require("./graph_logic.js");
const dist = process.argv[2] || path.join(__dirname, "dist");
const versions = fs.readdirSync(path.join(dist, "data"));
assert.equal(versions.length, 1, "Expected one complete public build");
const data = path.join(dist, "data", versions[0]);
const read = file => JSON.parse(fs.readFileSync(path.join(data, file), "utf8"));
const keyed = rows => new Map(rows.map(n => [String(n.id), n]));
const agencies = keyed(read("agencies.json")), addresses = keyed(read("addresses.json"));
const index = read("index.json"), groups = keyed(index.groups);
let sets = 0, ids = 0, present = 0, absent = 0;

function checkPayments(rows, expected) {
  const total = paymentSummary(rows), seen = new Set();
  assert.equal(total.paid, expected.paid ?? null);
  assert.equal(total.paid_providers, expected.paid_providers);
  const cents = rows.reduce((sum, n) => sum + Math.round(Number(countedPayment(n, seen)) * 100), 0);
  assert.equal(cents / 100, total.paid ?? 0, "CSV counted a different set of payments");
  sets++;
}

checkPayments([...agencies.values()], read("tables.json").payments);
for (const n of agencies.values()) {
  for (const r of [n, ...(n.prior || [])]) {
    for (const k of ["id", "ccn", "npi"]) if (r[k]) {
      assert.ok(enrollmentMatch(n, r[k], true), `Missing ${k} match for ${n.id}`);
      ids++;
    }
  }
}

for (const file of fs.readdirSync(path.join(data, "a"))) {
  for (const [id, rows] of Object.entries(read("a/" + file))) {
    assert.equal(file, shardKey(id) + ".json");
    const address = addresses.get(id);
    const all = [], inYear = [];
    for (const r of rows) for (const i of r.files) {
      const n = agencies.get(r.id);
      assert(n.ef.includes(i));
      const x = identityForFile(n,i);
      all.push(x);
      if (index.files[i].rel.startsWith("2024-")) inYear.push(x);
    }
    assert.equal(new Set(inYear.map(n=>n.id)).size,address.listed_2024);
    checkPayments(inYear,address);
    checkPayments(all,{paid:address.paid_ever,paid_providers:address.paid_providers_ever});
    addresses.delete(id);
  }
}
assert.equal(addresses.size, 0);
// Retain the graph rows for non-overlapping pairs so we can inspect the proof
// produced by the real Compare view, independent of the selected release.
const pairs = Object.values(read("shared-ccns.json")).filter(ids=>ids.length === 2)
  .map(ids=>ids.map(id=>agencies.get(id)).sort((a,b)=>a.first_seen.localeCompare(b.first_seen)))
  .filter(([a,b])=>a.last_seen < b.first_seen);
const recordsById = new Map(pairs.flat().map(n=>[n.id, {agency:n,all:[]}]));
for (const file of fs.readdirSync(path.join(data, "g"))) {
  const records = read("r/" + file);
  for (const [id, graph] of Object.entries(read("g/" + file))) {
    assert.equal(file, shardKey(id) + ".json");
    if (groups.has(id)) {
      checkPayments(graph.nodes.filter(n => agencies.has(n.id)), groups.get(id));
      groups.delete(id);
    }
    const nodes = keyed(graph.nodes);
    for (const [i, edge] of graph.edges.entries()) {
      edge.recs = records[id][i];
      recordsById.get(edge.to)?.all.push({...edge,party:nodes.get(edge.from)});
      const dates = new Set(edge.fs.map(f => index.files[f].rel));
      for (const date of index.releases) {
        const link = projectEdge(edge, index.files, date);
        if (!dates.has(date)) {
          assert.equal(link, null);
          absent++;
          continue;
        }
        assert.ok(link?.recs?.length);
        const codes = new Set();
        for (const r of link.recs) {
          codes.add(r.code);
          assert.ok(r.f.length && r.f.every(f => index.files[f].rel === date));
        }
        assert.equal(link.cat === "owner", ["34", "35", "38"].some(c => codes.has(c)));
        present++;
      }
    }
  }
}
assert.equal(groups.size, 0);
const view = vm.createContext({INDEX:index, DATA:"data/"+versions[0], location:{href:"http://localhost/"},
  document:{addEventListener(){}}, URLSearchParams, esc:String, nice:String, sourceLink:()=>""});
for (const file of ["graph_logic.js","evidence.js","workspace.js"])
  vm.runInContext(fs.readFileSync(path.join(__dirname,file),"utf8"),view,{filename:file});
let shared = 0, roles = 0;
for (const [a,b] of pairs) {
  const proof = [];
  const html = view.boundaryHTML(recordsById.get(a.id),recordsById.get(b.id),proof);
  const parties = [a,b].map(n=>{
    const date = n === a ? a.last_seen : b.first_seen;
    const prefix = date + " · enrollment " + n.id;
    assert.ok(proof.some(s=>s.includes(" Enrollments · ") && s.includes(prefix)),prefix);
    const listed = new Set();
    for (const edge of recordsById.get(n.id).all) for (const r of edge.recs) {
      if (!["34","35","38","43"].includes(r.code) || !r.f.some(i=>index.files[i].rel === date)) continue;
      const party = String(edge.from).split("@")[0];
      assert.ok(proof.some(s=>s.includes(prefix) && s.includes("CareGraph party code " + party + " · ") &&
        s.includes("code " + r.code + " · ")), `Missing ${prefix} ${party} ${r.code}`);
      listed.add(party);
      roles++;
    }
    return listed;
  });
  const both = [...parties[0]].filter(p=>parties[1].has(p));
  if (both.length) {
    shared++;
    for (const p of both) {
      assert.ok(html.includes(p));
      assert.ok(proof.some(s=>s.startsWith("Enrollment boundary") && s.includes(p)));
    }
  }
}
console.log(`test_data: verified ${roles} role citations at ${pairs.length} enrollment boundaries (${shared} with shared parties)`);
console.log(`test_data: passed (${sets} payment sets, ${ids} identifiers, ${present} present and ${absent} absent link dates)`);
