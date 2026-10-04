import {test} from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {createHash} from 'node:crypto';
import {record,readHistory,recommend,validate,parseEvent,validateHistory,validateNewEvent,canonicalNewOrigin} from './download-history.mjs';
const event={schema_version:1,event_id:'one',observed_at:'2026-10-04T12:00:00Z',origin:'https://arxiv.org',role:'primary',method:'direct',outcome:'verified',reason:'verified_file',evidence_path:'/private/receipt.json',evidence_sha256:'a'.repeat(64)};
test('source and role are isolated; no success invented for Playwright',()=>{
 assert.equal(recommend([event],event.origin,'primary',['direct','playwright'],'2026-10-05').preferred,'direct');
 assert.equal(recommend([event],event.origin,'supplement',['direct','playwright'],'2026-10-05').preferred,null);
 assert.equal(recommend([event],'https://pubs.rsc.org','primary',['direct','playwright'],'2026-10-05').preferred,null);
});
test('later failure supersedes success; desktop cannot leak into allowed choices',()=>{
 const fail={...event,event_id:'two',observed_at:'2026-10-04T13:00:00Z',outcome:'blocked',reason:'challenge'};
 assert.equal(recommend([event,fail],event.origin,'primary',['direct','playwright'],'2026-10-05').preferred,null);
 assert.equal(recommend([{...event,method:'desktop'}],event.origin,'primary',['direct','playwright'],'2026-10-05').preferred,null);
});
test('signed URLs and arbitrary fields cannot enter route history',()=>{
 assert.throws(()=>validate({...event,origin:event.origin+'/pdf?token=secret'}));
 assert.throws(()=>validate({...event,cookies:'secret'}));
});
test('history is non-overwriting and evidence bound',()=>{
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'download-history-test-'));
 try{
 const evidence=path.join(dir,'proof.txt');fs.writeFileSync(evidence,'verified');
 const input={...event,evidence_path:evidence};delete input.evidence_sha256;
 record(dir,input);assert.equal(readHistory(dir).length,1);assert.throws(()=>record(dir,input));
 fs.writeFileSync(evidence,'altered');assert.throws(()=>readHistory(dir));
 }finally{fs.rmSync(dir,{recursive:true});}
});

test('visible Playwright success remains distinct from blocked headless mode',()=>{
 const allowed=['direct','playwright-headless','playwright-visible'];
 const blocked={...event,method:'playwright-headless',outcome:'blocked',reason:'challenge'};
 const visible={...event,event_id:'visible',method:'playwright-visible'};
 const r=recommend([blocked,visible],event.origin,'primary',allowed,'2026-10-05');
 assert.equal(r.preferred,'playwright-visible');
 assert.deepEqual(r.fallback_order,allowed);
 assert.equal(r.observations.find(o=>o.method==='playwright-headless').latest.outcome,'blocked');
 assert.equal(recommend([{...event,method:'playwright'}],event.origin,'primary',allowed,'2026-10-05').preferred,null);
});

test('authorized desktop remains last resort, never promoted over browser options',()=>{
 const allowed=['direct','playwright-headless','playwright-visible','desktop'];
 const desktop={...event,method:'desktop',observed_at:'2026-10-04T15:00:00Z'};
 const visible={...event,event_id:'visible',method:'playwright-visible'};
 assert.equal(recommend([desktop,visible],event.origin,'primary',allowed,'2026-10-05').preferred,'playwright-visible');
 const onlyDesktop=recommend([desktop],event.origin,'primary',allowed,'2026-10-05');
 assert.equal(onlyDesktop.preferred,null);
 assert.equal(onlyDesktop.fallback_order.at(-1),'desktop');
});

const hash=text=>createHash('sha256').update(text).digest('hex');
const raw=value=>JSON.stringify(value,null,2)+'\n';
function correction(targetContent,changes){
 const target=JSON.parse(targetContent);
 return {schema_version:2,event_kind:'observation_correction',event_id:'correction_'+target.event_id,target_event_id:target.event_id,target_event_sha256:hash(targetContent),origin:target.origin,role:target.role,method:target.method,outcome:target.outcome,reason:target.reason,corrected_observed_at:null,recorded_at:'2026-10-04T14:00:00Z',evidence_path:'/private/correction.json',evidence_sha256:'b'.repeat(64),...changes};
}
test('correction binds exact immutable bytes, not reconstructed JSON or a mutable parsed object',()=>{
 const text=JSON.stringify(event);const target=parseEvent(text),fix=correction(text,{});
 assert.doesNotThrow(()=>validateHistory([target,fix]));
 assert.throws(()=>validateHistory([parseEvent(raw(event)),fix]),/target_hash/);
 assert.throws(()=>validateHistory([{...event},fix]),/target_hash/);
 target.outcome='blocked';target.reason='challenge';
 assert.throws(()=>validateHistory([target,{...fix,outcome:'blocked',reason:'challenge'}]),/target_hash/);
});
test('unknown-time correction never revives old success and is isolated by source role and method',()=>{
 const old={...event,event_id:'old',observed_at:'2026-10-04T10:00:00Z'};
 const failed=raw({...event,event_id:'bad_time',observed_at:'2026-10-04T15:00:00Z',outcome:'blocked',reason:'challenge'});
 const fix=correction(failed,{}),visible={...event,event_id:'visible_new',method:'playwright-visible'};
 const events=[old,parseEvent(failed),fix,visible];
 const r=recommend(events,event.origin,'primary',['direct','playwright-visible'],'2026-10-04T16:00:00Z');
 assert.equal(r.preferred,'playwright-visible');assert.equal(r.excluded.length,1);assert.equal(r.uncertain.length,1);
 assert.equal(r.observations[0].chronology_uncertain,true);assert.equal(r.observations[0].latest.event_id,'old');
 assert.deepEqual(r.untried,[]);
 assert.equal(recommend(events,event.origin,'supplement',['direct'],'2026-10-04T16:00:00Z').uncertain.length,0);
 assert.equal(recommend(events,'https://other.example','primary',['direct'],'2026-10-04T16:00:00Z').uncertain.length,0);
});
test('strictly newer trusted observation after correction restores ordering; equal or older never does',()=>{
 const text=raw({...event,event_id:'unknown_failure',outcome:'blocked',reason:'challenge'}),fix=correction(text,{});
 const base=[parseEvent(text),fix];
 for(const observed_at of ['2026-10-04T13:59:59Z','2026-10-04T14:00:00Z']){
  const r=recommend([...base,{...event,event_id:'new',observed_at}],event.origin,'primary',['direct'],'2026-10-05');
  assert.equal(r.preferred,null);assert.equal(r.uncertain.length,1);
 }
 for(const outcome of ['verified','failed']){
  const next={...event,event_id:'later',observed_at:'2026-10-04T14:00:01Z',outcome};
  const r=recommend([...base,next],event.origin,'primary',['direct'],'2026-10-05');
  assert.equal(r.preferred,outcome==='verified'?'direct':null);assert.equal(r.uncertain.length,0);assert.equal(r.excluded.length,1);
 }
});
test('known corrected timestamp changes ordering without becoming another success; historical asOf respects recorded_at',()=>{
 const text=raw({...event,event_id:'bad_time',observed_at:'2026-10-04T15:00:00Z'});
 const fix=correction(text,{corrected_observed_at:'2026-10-04T10:00:00Z'});
 const failure={...event,event_id:'failure',observed_at:'2026-10-04T12:00:00Z',outcome:'failed',reason:'network_error'};
 const r=recommend([parseEvent(text),fix,failure],event.origin,'primary',['direct'],'2026-10-05');
 assert.equal(r.preferred,null);assert.equal(r.observations[0].verified_count,1);
 const before=recommend([parseEvent(text),fix],event.origin,'primary',['direct'],'2026-10-04T13:00:00Z');
 assert.equal(before.preferred,null);assert.equal(before.excluded.length,0);
 const after=recommend([parseEvent(text),fix],event.origin,'primary',['direct'],'2026-10-04T14:00:00Z');
 assert.equal(after.preferred,'direct');assert.equal(after.observations[0].latest.correction_event_id,fix.event_id);
});
test('correction graph rejects missing targets, self, chains, cycles, duplicate corrections and changed scope',()=>{
 const text=raw(event),target=parseEvent(text),fix=correction(text,{});
 assert.throws(()=>validateHistory([fix]),/target_must/);
 assert.throws(()=>validate({...fix,target_event_id:fix.event_id}),/invalid_correction_target/);
 assert.throws(()=>validateHistory([target,fix,{...fix,event_id:'another'}]),/conflicting_download/);
 const chain=correction(raw(fix),{event_id:'chain'});
 assert.throws(()=>validateHistory([target,parseEvent(raw(fix)),chain]),/target_must/);
 const cycleA={...fix,event_id:'a',target_event_id:'b'},cycleB={...fix,event_id:'b',target_event_id:'a'};
 assert.throws(()=>validateHistory([cycleA,cycleB]),/target_must/);
 for(const [key,value] of [['origin','https://other.example'],['role','supplement'],['method','desktop'],['outcome','failed'],['reason','other']])assert.throws(()=>validateHistory([target,{...fix,[key]:value}]),/scope_mismatch/);
});
test('new observations reject future or non-UTC times while legacy history stays readable',()=>{
 const future={...event,observed_at:'2999-01-01T00:00:00Z'};
 assert.doesNotThrow(()=>validate(future));
 assert.throws(()=>validateNewEvent(future,'2026-10-04T16:00:00Z'),/future_download_time/);
 assert.doesNotThrow(()=>validate({...event,observed_at:'2026-10-04'}));
 assert.throws(()=>validateNewEvent({...event,observed_at:'2026-10-04'},'2026-10-04T16:00:00Z'),/explicit_utc/);
 const fix=correction(raw(event),{recorded_at:'2999-01-01T00:00:00Z'});
 assert.throws(()=>validateNewEvent(fix,'2026-10-04T16:00:00Z'),/future_download_time/);
 assert.throws(()=>validate({...fix,corrected_observed_at:'2999-01-02T00:00:00Z'}),/corrected_time_after/);
 assert.throws(()=>validate({...fix,corrected_observed_at:'2026-02-30T00:00:00Z'}),/invalid_corrected_time/);
 assert.throws(()=>validate({...fix,observed_at:'2026-10-04T12:00:00Z'}),/unexpected_field/);
});
test('new origins are canonical ASCII domains or canonical IPv4/IPv6, never numeric aliases',()=>{
 for(const origin of ['https://arxiv.org','https://pubs.acs.org','https://example.test.','https://a_b.test','https://localhost','https://127.0.0.1','https://0.0.0.0:0','https://[::1]','https://[2001:db8::1]:8443','https://[1:2:3:4:5:6:0:8]']){
  assert.equal(canonicalNewOrigin(origin),true,origin);assert.equal(new URL(origin).origin,origin);
  assert.doesNotThrow(()=>validateNewEvent({...event,origin},'2026-10-05T00:00:00Z'));
 }
 for(const origin of ['https://1','https://127.1','https://0x7f000001','https://0177.0.0.1','https://127.0.0.01','https://127.0.0.1.','https://256.1.1.1','https://a.1','https://example.test:443','https://example.test:08443','https://example.test:65536','https://[::::]','https://[0:0:0:0:0:0:0:1]','https://[1:2:3:4:5:6::8]','https://[1:2:3:4:5:6:7:8:9]','https://user@example.test','https://example.test/?token=x','https://xn--invalid-']){
  assert.equal(canonicalNewOrigin(origin),false,origin);assert.throws(()=>validateNewEvent({...event,origin},'2026-10-05T00:00:00Z'));
 }
 // Existing internationalized origins remain readable rather than rewritten.
 assert.doesNotThrow(()=>validate({...event,origin:'https://xn--bcher-kva.example'}));
});
test('file correction preserves original bytes, verifies evidence, rejects conflicts and concurrent lock',()=>{
 const dir=fs.mkdtempSync(path.join(os.tmpdir(),'download-correction-test-'));
 try{
  const proof=path.join(dir,'evidence.txt');fs.writeFileSync(proof,'verified evidence');
  const original={...event,evidence_path:proof,observed_at:'2020-01-01T00:00:00Z'};delete original.evidence_sha256;
  record(dir,original);const originalPath=path.join(dir,event.event_id+'.json'),before=fs.readFileSync(originalPath,'utf8');
  const fix=correction(before,{recorded_at:'2020-01-02T00:00:00Z',evidence_path:proof});delete fix.evidence_sha256;
  record(dir,fix);assert.equal(fs.readFileSync(originalPath,'utf8'),before);assert.equal(readHistory(dir).length,2);
  assert.equal(recommend(readHistory(dir),event.origin,'primary',['direct'],'2026-10-05').preferred,null);
  assert.throws(()=>record(dir,{...fix,event_id:'conflict'}),/conflicting_download/);
  const lock=path.join(dir,'.download-history-write.lock');fs.mkdirSync(lock);
  assert.throws(()=>record(dir,{...original,event_id:'concurrent'}),/EEXIST/);fs.rmdirSync(lock);
  fs.writeFileSync(proof,'changed');assert.throws(()=>readHistory(dir),/changed_evidence/);
 }finally{fs.rmSync(dir,{recursive:true});}
});
