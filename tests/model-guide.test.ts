import test from "node:test";
import assert from "node:assert/strict";
import { previewManifest } from "../app/preview/manifest";
import { publicManifest } from "../lib/public-manifest";
import { modelGuide } from "../lib/model-guide";
import type { Manifest } from "../lib/types";

test("guide separates broad section advice from specific input instructions", () => {
  const safe=publicManifest(previewManifest as unknown as Manifest);
  assert.equal(safe.version,"2.3.0-candidate.1");
  assert.equal(safe.fields.length,202);
  const reservoir=safe.fields.filter(f=>f.group==="reservoir");
  assert.equal(reservoir.length,22);
  assert.equal(reservoir.some(f=>f.help),false);
  assert.match(safe.groups.find(g=>g.id==="reservoir")!.help!.body,/Primary Fluid & Reservoir Parameters/);
  assert.match(safe.groups.find(g=>g.id==="reservoir")!.help!.body,/Production Forecast Parameters/);
  const notes=safe.fields.filter(f=>f.help);
  assert.equal(notes.length,173);
  const discount=safe.fields.find(f=>f.label==="Discount rate")!;
  assert.equal(discount.help!.title,"Discount rate");
  assert.match(discount.help!.body,/0\.15 represents 15%/);
  const acquisition=notes.filter(f=>f.label==="Seismic acquisition spending");
  assert.equal(acquisition.length,3);
  assert.notEqual(acquisition[0].help!.title,acquisition[1].help!.title);
  assert.match(acquisition[0].help!.body,/USD MM, not whole USD/);
  for (const field of safe.fields) {
    const preview=previewManifest.fields.find(f=>f.id===field.id)!;
    assert.deepEqual(field.help,"help" in preview?preview.help:undefined);
    assert.equal(field.default,preview.default);
    assert.equal(field.type,preview.type);
  }
});

test("current preview manifest keeps its 2.3 input and output contract intact", () => {
  const safe=publicManifest(previewManifest as unknown as Manifest);
  const ids=new Set(safe.fields.map(field=>field.id));
  assert.equal(ids.size,safe.fields.length,"field IDs must remain unique");

  for (const field of safe.fields) {
    if (field.dependsOn) assert.ok(ids.has(field.dependsOn),`${field.label} has a current dependency`);
  }
  for (const rule of safe.inputRules?.ascending ?? []) {
    for (const fieldId of rule.fields) assert.ok(ids.has(fieldId),`${rule.label} references a current field`);
  }

  const byLabel=(label:string)=>{
    const matches=safe.fields.filter(field=>field.label===label);
    assert.equal(matches.length,1,`expected one field named ${label}`);
    return matches[0];
  };
  assert.equal(byLabel("In-place volume unit").default,"m3(gas)");
  assert.equal(byLabel("Petroleum initially in place (PIIP)").default,2_890_000_000);
  assert.equal(byLabel("Initial flow-rate unit").default,"m3(gas)");
  assert.equal(byLabel("Initial flow rate per well").default,744_000);
  assert.equal(byLabel("Discount rate").default,0.19);

  assert.deepEqual(safe.outputViews?.map(({id,name,sheet})=>({id,name,sheet})),[
    {id:"detailed-annual-results",name:"Detailed Annual Results",sheet:"MODEL CF-Summ-GRF OUTPUT"},
    {id:"executive-dashboard",name:"Executive Dashboard",sheet:"MODEL Dashboard-GRF OUTPUT"},
  ]);
});

test("guide correction leaves other released models untouched",()=>{
  const fallback={title:"Original",body:"Original note"};
  assert.deepEqual(modelGuide("other","2.0.0-candidate.1","fields","x",fallback),fallback);
  assert.deepEqual(modelGuide("state-rent","1.0.0-candidate.1","fields","x",fallback),fallback);
});
