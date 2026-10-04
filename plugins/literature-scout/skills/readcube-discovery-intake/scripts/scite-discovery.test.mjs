import test from 'node:test';
import assert from 'node:assert/strict';
import {projectPaper,parseMcp,collectionPlan} from './scite-discovery.mjs';
const seed={doi:'10.1234/seed',title:'Seed',topic:'test'};
test('MCP-only collection cannot dispatch direct API recommendations',()=>{
  assert.deepEqual(collectionPlan('mcp-only'),[{source:'scite_incoming_citations',transport:'mcp'}]);
});
test('API fallback requires an explicit reason and does not repeat MCP calls',()=>{
  assert.deepEqual(collectionPlan('api-recommendations',' Needed seed recommendations unavailable in MCP '),[
    {source:'scite_recommendations',transport:'api',api_fallback_reason:'Needed seed recommendations unavailable in MCP'}
  ]);
  for(const reason of [undefined,'','   '])assert.throws(()=>collectionPlan('api-recommendations',reason));
});
test('no silent transport default or unsupported combined collection mode',()=>{
  for(const mode of [undefined,'','both','api'])assert.throws(()=>collectionPlan(mode));
  assert.throws(()=>collectionPlan('mcp-only','unneeded API reason'));
});
test('seed itself excluded after normalization',()=>assert.equal(projectPaper({doi:'https://doi.org/10.1234/SEED'},seed,'s','r'),null));
test('projection preserves provenance, not credentials or signed links; date remains unverified',()=>{
  const p=projectPaper({doi:'10.1234/new',title:'New',date:'2026-01-01',url:'secret',access:{url:'secret'},isOa:true},seed,'s','r');
  assert.equal(p.trigger_doi,seed.doi);assert.equal(p.date,null);assert.equal(p.raw_date,'2026-01-01');assert.equal(p.is_oa,true);assert.ok(!JSON.stringify(p).includes('secret'));
});
test('JSON and SSE MCP results decode without accepting errors',()=>{
 const body=JSON.stringify({result:{content:[{type:'text',text:'{"edges":[]}'}]}});
 assert.deepEqual(parseMcp(body),{edges:[]});assert.deepEqual(parseMcp(`event: message\ndata: ${body}\n`),{edges:[]});
 assert.throws(()=>parseMcp('{"error":{"message":"hidden"}}'));
});
