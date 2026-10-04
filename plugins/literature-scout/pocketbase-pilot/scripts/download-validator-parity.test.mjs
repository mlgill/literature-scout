import test from 'node:test';
import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import fs from 'node:fs';
import vm from 'node:vm';
import path from 'node:path';
import {pathToFileURL} from 'node:url';
const sandbox={module:{exports:{}}};
vm.runInNewContext(fs.readFileSync(new URL('../pb_hooks/lib/download-history.js',import.meta.url),'utf8'),sandbox);
const server=sandbox.module.exports;
const source=process.env.READCUBE_TEST_COORDINATOR_DIRECTORY;
assert.ok(typeof source==='string'&&path.isAbsolute(source),'Set READCUBE_TEST_COORDINATOR_DIRECTORY explicitly');
const client=await import(pathToFileURL(path.join(source,'download-history.mjs')));
const digest=value=>createHash('sha256').update(value).digest('hex');
const now='2026-10-05T00:00:00Z';
const observation={schema_version:1,event_id:'source',observed_at:'2026-10-04T12:00:00Z',origin:'https://example.test',role:'primary',method:'direct',outcome:'verified',reason:'verified_file',evidence_path:'/private/proof.json',evidence_sha256:'a'.repeat(64)};
function row(event){const content=JSON.stringify(event);return{event_id:event.event_id,content,sha256:digest(content),outcome:event.outcome,role:event.role,method:event.method};}
const accepted=fn=>{try{fn();return true;}catch{return false;}};
test('new observation origin acceptance agrees across client/server, including numeric aliases and IPv6',()=>{
 const origins=['https://arxiv.org','https://pubs.acs.org','https://example.test.','https://a_b.test','https://localhost','https://127.0.0.1','https://0.0.0.0:0','https://[::1]','https://[2001:db8::1]:8443','https://[1:2:3:4:5:6:0:8]','https://1','https://127.1','https://0x7f000001','https://0177.0.0.1','https://127.0.0.01','https://127.0.0.1.','https://256.1.1.1','https://a.1','https://example.test:443','https://example.test:08443','https://example.test:65536','https://[::::]','https://[0:0:0:0:0:0:0:1]','https://[1:2:3:4:5:6::8]','https://[1:2:3:4:5:6:7:8:9]','https://user@example.test','https://example.test/?token=x','https://xn--invalid-'];
 for(const origin of origins){
  const event={...observation,origin};
  assert.equal(accepted(()=>client.validateNewEvent(event,now)),accepted(()=>server.validateRows([row(event)],digest,[event.event_id],now)),origin);
  assert.equal(client.canonicalNewOrigin(origin),server.canonicalNewOrigin(origin),origin);
 }
});
test('correction relationship and timestamp acceptance agrees across client and server',()=>{
 const target=row(observation),{observed_at,...metadata}=observation;
 const base={...metadata,schema_version:2,event_kind:'observation_correction',event_id:'fix',target_event_id:observation.event_id,target_event_sha256:target.sha256,corrected_observed_at:null,recorded_at:'2026-10-04T15:00:00Z'};
 for(const changes of [{},{corrected_observed_at:'2026-10-04T10:00:00Z'},{target_event_sha256:'b'.repeat(64)},{target_event_id:'missing'},{origin:'https://other.test'},{method:'desktop'},{role:'supplement'},{outcome:'failed'},{reason:'other'},{recorded_at:'2999-01-01T00:00:00Z'},{corrected_observed_at:'2026-10-05T00:00:00Z'},{extra:'disallowed'}]){
  const fix={...base,...changes};
  assert.equal(accepted(()=>{client.validateNewEvent(fix,now);client.validateHistory([client.parseEvent(target.content),fix]);}),accepted(()=>server.validateRows([target,row(fix)],digest,[fix.event_id],now)),JSON.stringify(changes));
 }
});
