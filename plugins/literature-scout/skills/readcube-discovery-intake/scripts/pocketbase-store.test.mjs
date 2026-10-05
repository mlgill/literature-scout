import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {PocketBaseStore,digest,validateStorage,validateSnapshot,snapshotBinding,eventRow} from './pocketbase-store.mjs';
import {checkpointStored,prepareStored,validateStoredInputs,writeNew} from './intake-workflow.mjs';
import {recordStored,readStoredHistory,recommend} from './download-history.mjs';
const config={backend:'pocketbase',base_url:'http://127.0.0.1:8091',auth_collection:'discovery_workflows',onepassword_vault_id:'test_vault',onepassword_item_id:'test_item',identity_field:'username',password_field:'password'};
const settings={...JSON.parse(fs.readFileSync(new URL('../workflow-settings.example.json',import.meta.url),'utf8')),workflow_state:{storage:config}};
const profile={schema_version:1,feedback:[],themes:[]};
const row=(content,p)=>({content,path:p,sha256:digest(content)});
function empty(){const p=row(JSON.stringify(profile),'/private/profile.json');return {schema_version:1,head:{version:1,history_version:0,profile_sha256:p.sha256},profile:p,evidence:[],intake_events:[],download_events:[]};}
function fixture(mode){
  let state=empty(),writes=0,auths=0;
  const fetch=async(url,options)=>{
    assert.equal(options.redirect,'error');
    const response=(status,value)=>({ok:status>=200&&status<300,status,json:async()=>structuredClone(value)});
    if(url.pathname.endsWith('auth-with-password')){auths++;return response(200,{token:'private_test_token',record:{collectionName:'discovery_workflows',active:true}});}
    assert.equal(options.headers.Authorization,'private_test_token');
    if(url.pathname.endsWith('/snapshot')){
      if(mode==='unavailable')throw new Error('sensitive upstream content');
      if(mode==='expired')return response(401,{message:'token'});
      if(writes===1&&['profile_change_after_ack','profile_change_after_lost_ack'].includes(mode)&&state.head.version===1){
        state.profile=row(JSON.stringify({...profile,themes:[{id:'new_preference',basis:'explicit',terms:['other']}] }),state.profile.path);
        state.head.version++;state.head.profile_sha256=state.profile.sha256;
      }
      return response(200,state);
    }
    writes++;
    const body=JSON.parse(options.body);
    if(mode==='rejected')return response(409,{message:'private server message'});
    if(mode==='lost_before')throw new Error('connection failed');
    if(url.pathname.endsWith('/append')){
      if(body.expected_profile_version!==state.head.version||body.expected_history_version!==state.head.history_version)return response(409,{});
      for(const evidence of body.evidence){const old=state.evidence.find(row=>row.sha256===evidence.sha256);if(old)assert.deepEqual(evidence,old);else state.evidence.push(evidence);}
      state.intake_events.push(...body.intake_events);state.download_events.push(...body.download_events);state.head.history_version++;
    }else if(url.pathname.endsWith('/profile')){
      if(body.expected_version!==state.head.version||body.expected_profile_sha256!==state.profile.sha256)return response(409,{});
      state.profile=body.profile;state.head.version++;state.head.profile_sha256=body.profile.sha256;
    }
    if(mode==='lost_after'||mode==='profile_change_after_lost_ack')throw new Error('ack lost');
    return response(200,{schema_version:1,head:state.head});
  };
  const store=new PocketBaseStore({config,fetch,credentials:async()=>({identity:'test@example.invalid',password:'test_secret'})});
  return {store,state,writes:()=>writes,auths:()=>auths};
}
function bundle(){
  const evidence={...row('{}','/private/evidence.json'),byte_length:2};
  const e={schema_version:1,event_id:'unknown_1',run_id:'run1',title:'Agent paper',keys:['doi:10.1234/agent'],status:'outcome_unknown',resolves:[],pending_files:[],evidence_path:evidence.path,evidence_sha256:evidence.sha256};
  return {schema_version:1,expected_profile_version:1,expected_history_version:0,evidence:[evidence],intake_events:[eventRow(e,'/private/events','intake')],download_events:[]};
}
test('snapshot fingerprint is independent of JSON object key ordering',()=>{
  const a=empty(),b=empty();b.head={profile_sha256:b.head.profile_sha256,history_version:b.head.history_version,version:b.head.version};assert.deepEqual(snapshotBinding(a),snapshotBinding(b));
});
test('storage mode and credential references are explicit; no insecure remote URL or admin auth',()=>{
  assert.throws(()=>validateStorage({}),/explicit_storage/);
  for(const changes of [{base_url:'http://10.0.0.2:8091'},{auth_collection:'_superusers'},{password_field:undefined}])assert.throws(()=>validateStorage({workflow_state:{storage:{...config,...changes}}}));
});
test('unavailable server fails closed with sanitized errors and no writes',async()=>{
  const f=fixture('unavailable');await assert.rejects(f.store.snapshot(),/^Error: pocketbase_transport_failed$/);assert.equal(f.writes(),0);
});
test('expired token does not refresh or retry a mutation',async()=>{
  const f=fixture('expired');await assert.rejects(f.store.append(bundle()),/pocketbase_http_401/);assert.equal(f.writes(),0);assert.equal(f.auths(),1);
});
test('append requires explicit versions and verifies exact durable readback',async()=>{
  const f=fixture('normal'),b=bundle();delete b.expected_history_version;
  await assert.rejects(f.store.append(b),/explicit_append_versions/);assert.equal(f.writes(),0);
  const after=await f.store.append(bundle());assert.equal(after.append_outcome,'confirmed_in_this_call');assert.equal(after.intake_events.length,1);assert.equal(f.writes(),1);
});
test('lost acknowledgement after commit reconciles exact event without retry',async()=>{
  const f=fixture('lost_after');const after=await f.store.append(bundle());assert.equal(after.append_outcome,'reconciled_in_this_call');assert.equal(f.writes(),1);
});
for(const mode of ['profile_change_after_ack','profile_change_after_lost_ack'])test(`durable checkpoint cannot adopt concurrently changed preferences: ${mode}`,async()=>{
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'pb-profile-race-test-'));
  try{
    const evidence=path.join(dir,'evidence.json');writeNew(evidence,{});
    const f=fixture(mode),event=JSON.parse(bundle().intake_events[0].content),input={event,evidence_path:evidence,storage_binding:snapshotBinding(f.state)};
    await assert.rejects(checkpointStored(input,path.join(dir,'uncreated-history'),settings,f.store),/checkpoint_durable_profile_changed_reconcile_before_dispatch/);
    assert.equal(f.writes(),1);assert.equal(f.state.intake_events.length,1);assert.equal(f.state.head.version,2);
    assert.equal(fs.existsSync(path.join(dir,'uncreated-history')),false);
    // A later process must reconcile the durable unknown, not repeat the dispatch.
    await assert.rejects(checkpointStored(input,path.join(dir,'uncreated-history'),settings,f.store),/existing_checkpoint_requires_external_reconciliation/);
    assert.equal(f.writes(),1);
  }finally{fs.rmSync(dir,{recursive:true});}
});
test('lost acknowledgement before commit blocks and never retries',async()=>{
  const f=fixture('lost_before');await assert.rejects(f.store.append(bundle()),/append_outcome_unknown/);assert.equal(f.writes(),1);assert.equal(f.state.intake_events.length,0);
});
test('HTTP conflict stays a conflict, not a replay',async()=>{const f=fixture('rejected');await assert.rejects(f.store.append(bundle()),/pocketbase_http_409/);assert.equal(f.writes(),1);});
test('exact immutable replay is distinct; changed body under same ID is rejected',async()=>{
  const f=fixture('normal');await f.store.append(bundle());const replay=await f.store.append(bundle());assert.equal(replay.append_outcome,'already_present');assert.equal(f.writes(),1);
  const changed=bundle();const e=JSON.parse(changed.intake_events[0].content);e.title='Changed';changed.intake_events=[eventRow(e,'/private/events','intake')];await assert.rejects(f.store.append(changed),/immutable_event_conflict/);
});
test('stale caller versions are never replaced by fresh snapshot versions',async()=>{
  const f=fixture('normal');await f.store.append(bundle());const second=bundle();const e=JSON.parse(second.intake_events[0].content);e.event_id='second';second.intake_events=[eventRow(e,'/private/events','intake')];await assert.rejects(f.store.append(second),/stale_storage_reprepare/);assert.equal(f.writes(),1);
});
test('snapshot content, evidence, and saved provider identity are independently verified',()=>{
  const s=empty();s.profile.content='{}';assert.throws(()=>validateSnapshot(s),/hash_mismatch/);
  const b=bundle(),good={...empty(),...b};assert.doesNotThrow(()=>validateSnapshot(good));
  const e=JSON.parse(b.intake_events[0].content);e.status='saved';good.intake_events=[eventRow(e,'/private/events','intake')];assert.throws(()=>validateSnapshot(good),/saved_readback_mismatch/);
  good.intake_events=b.intake_events;good.evidence=[];assert.throws(()=>validateSnapshot(good),/missing_checkpoint_evidence/);
});
test('profile CAS verifies committed content after lost acknowledgement',async()=>{
  const f=fixture('lost_after');const next=row(JSON.stringify({...profile,feedback:[{doi:'10.1234/agent',verdict:'interesting'}]}),'/private/profile.json');
  const after=await f.store.updateProfile(next,{...f.state.head});assert.equal(after.profile.sha256,next.sha256);assert.equal(f.writes(),1);
  await assert.rejects(f.store.updateProfile(row(JSON.stringify(profile),'/private/profile.json'),{version:1,profile_sha256:empty().profile.sha256}),/http_409/);
});
test('PocketBase checkpoint never writes file history and replay cannot permit external dispatch',async()=>{
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'pb-storage-test-'));
  try{
    const evidence=path.join(dir,'evidence.json');writeNew(evidence,{});
    const f=fixture('normal'),event=JSON.parse(bundle().intake_events[0].content),input={event,evidence_path:evidence,storage_binding:snapshotBinding(f.state)};
    const result=await checkpointStored(input,path.join(dir,'uncreated-history'),settings,f.store);
    assert.equal(result.storage_binding.expected_history_version,1);assert.equal(fs.existsSync(path.join(dir,'uncreated-history')),false);
    await assert.rejects(checkpointStored(input,path.join(dir,'uncreated-history'),settings,f.store),/existing_checkpoint_requires_external_reconciliation/);assert.equal(f.writes(),1);
  }finally{fs.rmSync(dir,{recursive:true});}
});
test('identical checkpoint evidence reuses its canonical path without changing bytes or version guards',async()=>{
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'pb-evidence-reuse-'));
  try{
    const first=path.join(dir,'first.json'),second=path.join(dir,'second.json');writeNew(first,{});writeNew(second,{});
    const f=fixture('normal'),event=JSON.parse(bundle().intake_events[0].content);
    const a=await checkpointStored({event,evidence_path:first,storage_binding:snapshotBinding(f.state)},path.join(dir,'history'),settings,f.store);
    const next={...event,event_id:'unknown_2',keys:['doi:10.1234/another']};
    await assert.rejects(checkpointStored({event:next,evidence_path:second,storage_binding:{...a.storage_binding,expected_history_version:0}},path.join(dir,'history'),settings,f.store),/stale_storage_reprepare/);
    const b=await checkpointStored({event:next,evidence_path:second,storage_binding:a.storage_binding},path.join(dir,'history'),settings,f.store);
    assert.equal(b.event.evidence_path,first);assert.equal(f.state.evidence.length,1);assert.equal(f.writes(),2);
    assert.equal(fs.readFileSync(first,'utf8'),fs.readFileSync(second,'utf8'));
  }finally{fs.rmSync(dir,{recursive:true});}
});
test('preparation reads PocketBase, never old profile/history, and changed storage invalidates plan',async()=>{
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'pb-prepare-test-'));
  try{
    const library=path.join(dir,'library.json'),batch=path.join(dir,'batch.json');writeNew(library,{complete:true,observationTime:'2026-10-04T12:00:00Z',papers:[]});writeNew(batch,{source_runs:[],candidates:[]});
    const f=fixture('normal'),input={library,batches:[batch],profile:'/not/present',history:'/not/present',start:'2024-10-04',end:'2026-10-04',run_id:'test',request:{kind:'discovery'}};
    const prepared=await prepareStored(input,settings,f.store);assert.deepEqual(prepared.profile,profile);await validateStoredInputs(prepared,settings,f.store);
    await f.store.append(bundle());await assert.rejects(validateStoredInputs(prepared,settings,f.store),/changed_storage_reprepare/);
  }finally{fs.rmSync(dir,{recursive:true});}
});
test('download observations use same authoritative storage without local event writes',async()=>{
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'pb-download-test-'));
  try{
    const evidence=path.join(dir,'evidence.json');writeNew(evidence,{});const f=fixture('normal');
    const input={schema_version:1,event_id:'download1',observed_at:'2026-10-04T12:00:00Z',origin:'https://example.org',role:'primary',method:'direct',outcome:'blocked',reason:'http_denied',evidence_path:evidence,storage_binding:snapshotBinding(f.state)};
    await recordStored(path.join(dir,'uncreated-history'),input,settings,f.store);const state=await readStoredHistory('/not/present',settings,f.store);assert.equal(state.events.length,1);assert.equal(fs.existsSync(path.join(dir,'uncreated-history')),false);
  }finally{fs.rmSync(dir,{recursive:true});}
});

function downloadBundle(state,value){
 const evidence={...row('{}','/private/download-evidence.json'),byte_length:2};
 const bound={...value,evidence_path:evidence.path,evidence_sha256:evidence.sha256};
 return {schema_version:1,expected_profile_version:state.head.version,expected_history_version:state.head.history_version,evidence:state.evidence.some(e=>e.sha256===evidence.sha256)?[]:[evidence],intake_events:[],download_events:[eventRow(bound,'/private/downloads','download')]};
}
const downloadValue={schema_version:1,event_id:'download_original',observed_at:'2020-01-01T00:00:00Z',origin:'https://example.org',role:'primary',method:'direct',outcome:'failed',reason:'http_denied'};
function downloadCorrection(target){
 const value=JSON.parse(target.content);
 const {observed_at,...metadata}=value;
 return {...metadata,schema_version:2,event_kind:'observation_correction',event_id:'download_fix',target_event_id:value.event_id,target_event_sha256:target.sha256,corrected_observed_at:null,recorded_at:'2020-01-02T00:00:00Z'};
}
test('PocketBase correction exact durable readback survives lost acknowledgement without another dispatch',async()=>{
 const f=fixture('lost_after');await f.store.append(downloadBundle(f.state,downloadValue));
 const original=structuredClone(f.state.download_events[0]);
 const correction=downloadBundle(f.state,downloadCorrection(original));
 const result=await f.store.append(correction);
 assert.equal(result.append_outcome,'reconciled_in_this_call');assert.equal(f.writes(),2);
 assert.deepEqual(result.download_events[0],original);
 const state=await readStoredHistory('/not/a/file/store',settings,f.store);
 const route=recommend(state.events,downloadValue.origin,'primary',['direct'],'2026-10-05');
 assert.equal(route.uncertain.length,1);assert.equal(route.preferred,null);
 assert.equal((await f.store.append(correction)).append_outcome,'already_present');assert.equal(f.writes(),2);
});
test('client append rejects invalid correction targets and future observations before network mutation',async()=>{
 const f=fixture('normal');await f.store.append(downloadBundle(f.state,downloadValue));
 const original=f.state.download_events[0],fix=downloadCorrection(original);
 for(const changes of [{target_event_sha256:'f'.repeat(64)},{target_event_id:'missing'},{role:'supplement'},{recorded_at:'2999-01-01T00:00:00Z'}])await assert.rejects(f.store.append(downloadBundle(f.state,{...fix,...changes})));
 await assert.rejects(f.store.append(downloadBundle(f.state,{...downloadValue,event_id:'future',observed_at:'2999-01-01T00:00:00Z'})),/future_download_time/);
 assert.equal(f.writes(),1);assert.equal(f.state.download_events.length,1);
 await f.store.append(downloadBundle(f.state,fix));
 await assert.rejects(f.store.append(downloadBundle(f.state,{...fix,event_id:'conflicting_fix'})),/conflicting_download_corrections/);
 assert.equal(f.writes(),2);
});
test('snapshot validates correction graph without dereferencing source evidence or rejecting old future timestamps',()=>{
 const s=empty(),b=downloadBundle(s,{...downloadValue,observed_at:'2999-01-01T00:00:00Z'});s.evidence=b.evidence;s.download_events=b.download_events;
 assert.doesNotThrow(()=>validateSnapshot(s));
 const fix=downloadCorrection(s.download_events[0]);
 s.download_events.push(...downloadBundle(s,fix).download_events);assert.doesNotThrow(()=>validateSnapshot(s));
 const corrupt=structuredClone(s),v=JSON.parse(corrupt.download_events[1].content);v.target_event_sha256='f'.repeat(64);corrupt.download_events[1]=eventRow(v,'/private/downloads','download');
 assert.throws(()=>validateSnapshot(corrupt),/target_hash/);
});
