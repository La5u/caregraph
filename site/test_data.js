"use strict";
// Exercise the browser's actual lookup, export and date projection rules against every public shard.
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const {paymentSummary, countedPayment, projectEdge, enrollmentMatch, shardKey} = require("./graph_logic.js");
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
    const tenants = [...new Set(rows.map(r => r.id))].map(id => agencies.get(id));
    checkPayments(tenants, addresses.get(id));
    addresses.delete(id);
  }
}
assert.equal(addresses.size, 0);
for (const file of fs.readdirSync(path.join(data, "g"))) {
  const records = read("r/" + file);
  for (const [id, graph] of Object.entries(read("g/" + file))) {
    assert.equal(file, shardKey(id) + ".json");
    if (groups.has(id)) {
      checkPayments(graph.nodes.filter(n => agencies.has(n.id)), groups.get(id));
      groups.delete(id);
    }
    for (const [i, edge] of graph.edges.entries()) {
      edge.recs = records[id][i];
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
console.log(`test_data: passed (${sets} payment sets, ${ids} identifiers, ${present} present and ${absent} absent link dates)`);
