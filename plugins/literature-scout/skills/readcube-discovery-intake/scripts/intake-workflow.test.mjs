import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {doi,keys,mergeCandidates,prepare,plan,validateEvent,writeNew,checkpoint,loadEvents,validatePreparedInputs} from './intake-workflow.mjs';
import {createHash} from 'node:crypto';
const row={doi:'10.48550/arxiv.2604.17745',title:'Scientific agent evaluation',abstract:'Expert evaluation of reproducibility',source:'fixture_source',date:null};
const profile={schema_version:1,feedback:[{doi:row.doi,verdict:'interesting'}],themes:[{id:'evaluation',basis:'inferred_from_positive_examples',terms:['expert','reproducibility']}]};
const batch=rows=>({source_runs:[{source:'fixture_source',status:'error',coverage_complete:false}],candidates:rows});
const discovery={lookback_months:24};
const central=JSON.parse(fs.readFileSync(new URL('../workflow-settings.example.json',import.meta.url),'utf8'));
const input=()=>({library:{complete:true,observationTime:'2026-10-04T12:00:00Z',papers:[]},batches:[batch([row])],profile,events:[],start:'2024-10-04',end:'2026-10-04',runId:'test_run',settings:structuredClone(central),request:{kind:'discovery'}});
const event=status=>({schema_version:1,event_id:'e1',run_id:'run1',title:row.title,keys:keys(row),status,resolves:[],pending_files:[],record_id:'p1',library_id:'l1',intake_list_id:'intake'});
const paper={id:'p1',collection_id:'l1',deleted:false,article:{title:row.title},ext_ids:{doi:row.doi},list_ids:['intake'],files:[]};
const policy=structuredClone(central);
const review={decision:'select',reason:'Relevant evaluation',identity_verified:true,related_versions_checked:true,first_publication_date:'2026-04-20',date_source:'https://arxiv.org/abs/2604.17745',access:'open_access',access_source:'https://arxiv.org/abs/2604.17745'};
test('new intake plans explicitly select reading-list tagging',()=>{const p=prepare(input());p.candidates[0].review=review;assert.equal(plan(p,policy)[0].intake_tag,'reading-list');});
test('tag-based saved evidence is independent of old folder membership',()=>{
  const e={...event('saved'),intake_tag:'reading-list'};delete e.intake_list_id;
  const tagged={...paper,list_ids:[],user_data:{tags:['other','reading-list']}};
  assert.equal(validateEvent(e,tagged),e);
  for(const tags of [undefined,[],['Reading-List'],['other']])assert.throws(()=>validateEvent(e,{...paper,user_data:{tags}}),/tag_mismatch/);
  assert.throws(()=>validateEvent({...e,intake_list_id:'intake'},tagged),/tag_mismatch/);
  for(const intake_tag of [null,'','other'])assert.throws(()=>validateEvent({...e,intake_tag},tagged),/tag_mismatch/);
  assert.equal(validateEvent(event('saved'),paper).intake_list_id,'intake');
  assert.throws(()=>validateEvent(event('saved'),tagged),/readback_mismatch/);
  const i=input();i.events=[e];assert.equal(prepare(i).candidates[0].status,'previously_saved');
});
test('DOI normalization preserves suffix punctuation and non-ASCII case',()=>{assert.equal(doi('https://doi.org/10.1234/AbC%28X%29'),'10.1234/abc(x)');assert.equal(doi('10.1234/ÄA'),'10.1234/Äa');});
test('arxiv DOI and versioned arxiv IDs match',()=>{assert.ok(keys(row).includes('arxiv:2604.17745'));assert.equal(mergeCandidates([batch([row,{...row,doi:null,arxiv_id:'2604.17745v2'}])]).length,1);});
test('merging retains every source observation',()=>{const g=mergeCandidates([batch([row]),batch([{...row,source:'second'}])]);assert.equal(g[0].observations.length,2);});
test('same title different DOI is not merged',()=>assert.equal(mergeCandidates([batch([row,{...row,doi:'10.1234/other'}])]).length,2));
test('incomplete library cannot establish absence',()=>{const i=input();i.library.complete=false;assert.throws(()=>prepare(i));});
test('source errors and profile reasons survive; no automatic selection',()=>{const p=prepare(input());assert.equal(p.source_runs[0].status,'error');assert.equal(p.candidates[0].review,null);assert.equal(p.candidates[0].interest_signals.length,1);assert.equal(plan(p,policy)[0].action,'hold');});
test('missing identifiers retained for review',()=>{const i=input();i.batches=[batch([{...row,doi:null}])];assert.equal(prepare(i).candidates[0].status,'needs_identifier');});
test('repeated identifier-less titles retain separate observations with deterministic unique IDs',()=>{
  const i=input(),unresolved={...row,doi:null,arxiv_id:null};
  i.batches=[batch([unresolved]),batch([structuredClone(unresolved),row])];
  const first=prepare(i),second=prepare(i);
  assert.equal(first.candidates.length,3);
  assert.equal(new Set(first.candidates.map(c=>c.candidate_id)).size,3);
  assert.deepEqual(first.candidates.map(c=>c.candidate_id),second.candidates.map(c=>c.candidate_id));
  assert.deepEqual(first.candidates.slice(0,2).map(c=>c.observations),[[unresolved],[unresolved]]);
  assert.ok(first.candidates.slice(0,2).every(c=>c.keys.length===0&&c.status==='needs_identifier'));
  assert.equal(first.candidates[2].candidate_id,prepare(input()).candidates[0].candidate_id,'Known-identity IDs are unchanged');
  assert.ok(plan(first,policy).every(a=>a.action==='hold'));
});
test('planner rejects duplicated reviewed IDs before producing guarded-save actions',()=>{
  const p=prepare(input());p.candidates[0].review=review;
  p.candidates.push(structuredClone(p.candidates[0]));
  assert.throws(()=>plan(p,policy),/duplicate_candidate_id_reprepare/);
  for(const c of p.candidates)c.status='previously_saved';
  assert.throws(()=>plan(p,policy),/duplicate_candidate_id_reprepare/,'Old collision-bearing preparations must be rebuilt even when held');
});
test('saved history suppresses a paper absent from current library',()=>{const i=input();i.events=[event('saved')];assert.equal(prepare(i).candidates[0].status,'previously_saved');});
test('same title but distinct current DOI is version review, not proof of a duplicate',()=>{
  const i=input();i.library.papers=[{...paper,ext_ids:{doi:'10.1234/other-version'}}];
  const p=prepare(i),c=p.candidates[0];c.review=review;
  assert.equal(c.status,'related_version_review');assert.deepEqual(c.library_record_ids,[]);assert.deepEqual(c.related_record_ids,['p1']);
  assert.equal(plan(p,policy)[0].action,'hold');
});
test('title-only current matches remain held when either side lacks an identifier',()=>{
  for(const missing of ['candidate','library','both']){
    const i=input();i.library.papers=[missing==='library'||missing==='both'?{...paper,ext_ids:{}}:paper];
    if(missing==='candidate'||missing==='both')i.batches=[batch([{...row,doi:null}])];
    const p=prepare(i),c=p.candidates[0];
    assert.equal(c.status,'related_version_review',missing);assert.deepEqual(c.library_record_ids,[]);assert.deepEqual(c.related_record_ids,['p1']);
    assert.equal(plan(p,policy)[0].action,'hold');
  }
});
test('known DOI/arxiv current aliases retain suppression without matching titles',()=>{
  const i=input();i.library.papers=[{...paper,article:{title:'Changed title'},ext_ids:{arxiv:'2604.17745v4'}}];
  const c=prepare(i).candidates[0];assert.equal(c.status,'already_in_library');assert.deepEqual(c.library_record_ids,['p1']);
});
test('same-title saved history with another DOI is version review and cannot inherit file tasks',()=>{
  const i=input();i.events=[{...event('saved'),keys:['doi:10.1234/other-version'],pending_files:[{name:'other.pdf',reason:'pending'}]}];
  const p=prepare(i),c=p.candidates[0];c.review=review;
  assert.equal(c.status,'related_version_review');assert.deepEqual(c.history_event_ids,['e1']);assert.deepEqual(c.pending_file_tasks,[]);
  assert.equal(plan(p,policy)[0].action,'hold');
});
test('identifier-less candidate cannot treat matching saved history as confirmed identity',()=>{
  const i=input();i.batches=[batch([{...row,doi:null}])];i.events=[event('saved')];
  const p=prepare(i);assert.equal(p.candidates[0].status,'related_version_review');assert.equal(plan(p,policy)[0].action,'hold');
});
test('removed intake membership cannot reintroduce an exact saved identity',()=>{
  const i=input();i.events=[event('saved')];i.library.papers=[{...paper,list_ids:[]}];
  const p=prepare(i);assert.equal(p.candidates[0].status,'previously_saved');assert.equal(plan(p,policy)[0].action,'hold');
});
test('dismissal stays suppressed exactly and same-title distinct identity stays held for review',()=>{
  for(const exact of [true,false]){
    const i=input();i.events=[{...event('dismissed'),keys:exact?keys(row):['doi:10.1234/other-version'],user_evidence:'Explicit synthetic dismissal'}];
    const p=prepare(i);p.candidates[0].review=review;
    assert.equal(p.candidates[0].status,exact?'previously_dismissed':'related_version_review');assert.equal(plan(p,policy)[0].action,'hold');
  }
});
test('same-title unknown and pending histories remain reconciliation blocks despite distinct identifiers',()=>{
  for(const status of ['outcome_unknown','pending']){
    const i=input();i.events=[{...event(status),keys:['doi:10.1234/other-version']}];i.library.papers=[paper];
    const p=prepare(i);p.candidates[0].review=review;
    assert.equal(p.candidates[0].status,'reconcile_before_write',status);assert.equal(plan(p,policy)[0].action,'hold');
  }
});
test('same-title saved event cannot resolve uncertainty for a different identifier',()=>{
  const i=input();i.events=[{...event('outcome_unknown'),keys:['doi:10.1234/other-version']},{...event('saved'),event_id:'e2',resolves:['e1']}];
  assert.equal(prepare(i).candidates[0].status,'reconcile_before_write');
});
test('verified alias resolution clears only uncertainty and leaves title-only version review',()=>{
  const i=input();i.batches=[batch([{...row,doi:'10.1234/new-version'}])];
  i.events=[{...event('outcome_unknown'),keys:['arxiv:2604.17745']},{...event('saved'),event_id:'e2',title:'Changed saved title',keys:['doi:'+row.doi],resolves:['e1']}];
  const p=prepare(i);assert.equal(p.candidates[0].status,'related_version_review');assert.equal(plan(p,policy)[0].action,'hold');
});
test('transitive observation identity bridge retains all observations and exact history suppression',()=>{
  const i=input();i.batches=[batch([{...row,doi:'10.1234/bridge',title:'First title'},{...row,doi:null,arxiv_id:'2604.17745v2',title:'Second title'},{...row,doi:'10.1234/bridge',arxiv_id:'2604.17745',title:'Bridge title'}])];
  i.events=[{...event('saved'),title:'Unrelated saved title',keys:['doi:'+row.doi]}];
  const p=prepare(i);assert.equal(p.candidates.length,1);assert.equal(p.candidates[0].observations.length,3);
  assert.equal(p.candidates[0].status,'previously_saved');assert.equal(plan(p,policy)[0].action,'hold');
});
test('unknown write blocks even when a matching library record exists',()=>{const i=input();i.events=[event('outcome_unknown')];i.library.papers=[paper];assert.equal(prepare(i).candidates[0].status,'reconcile_before_write');});
test('resolved unknown write needs exact saved resolution link',()=>{const i=input();i.events=[event('outcome_unknown'),{...event('saved'),event_id:'e2',resolves:['e1']}];assert.equal(prepare(i).candidates[0].status,'previously_saved');});
test('unassessed omission is not negative feedback',()=>{const i=input();i.profile={...profile,feedback:[]};const c=prepare(i).candidates[0];assert.deepEqual(c.explicit_feedback,[]);assert.equal(c.status,'needs_semantic_review');});
test('explicit related version held for review',()=>{const i=input();i.library.papers=[{...paper,ext_ids:{doi:'10.1234/published'},article:{title:'Other title'}}];i.batches=[batch([{...row,related_doi:'10.1234/published'}])];assert.equal(prepare(i).candidates[0].status,'related_version_review');});
test('OA plan reuses guarded save and never purchases',()=>{const p=prepare(input());p.candidates[0].review=review;const a=plan(p,policy)[0];assert.equal(a.action,'guarded_save_with_documents');assert.equal(a.purchase_allowed,false);});
test('non-OA and unknown access remain bibliography only',()=>{for(const access of ['not_open_access','unknown']){const p=prepare(input());p.candidates[0].review={...review,access};assert.equal(plan(p,policy)[0].action,'guarded_bibliographic_save_pdf_pending');}});
test('invalid or old first date blocks save',()=>{for(const date of ['2026-02-30','2024-10-03']){const p=prepare(input());p.candidates[0].review={...review,first_publication_date:date};assert.throws(()=>plan(p,policy));}});
test('central window is enforced at preparation and planning',()=>{const i=input();i.start='2025-10-04';assert.throws(()=>prepare(i),/conflicts_with_request/);const p=prepare(input());p.window.start='2025-10-04';assert.throws(()=>plan(p,policy),/changed_workflow|changed_request_window/);assert.throws(()=>prepare({...input(),settings:undefined}),/explicit_composition/);});
test('new preparation requires explicit request and shared vocabulary; historical plans remain readable',()=>{
 const i=input();delete i.request;assert.throws(()=>prepare(i),/explicit_workflow_request/);
 const p=prepare(input());assert.ok(p.topic_vocabulary.sha256);p.candidates[0].review=review;
 delete p.workflow;delete p.topic_vocabulary;assert.equal(plan(p,policy)[0].intake_tag,'reading-list');
});
test('ordinary-list destination is a separate guarded and separately verified followup',()=>{
 const i=input();i.request.destination={intake_tag:'reading-list',list_id:'ordinary-list'};
 const p=prepare(i);p.candidates[0].review=review;const action=plan(p,policy)[0];
 assert.equal(action.after_intake_save[0].operation,'add-list-items');assert.equal(action.after_intake_save[0].list_id,'ordinary-list');assert.match(action.after_intake_save[0].verification,/does not verify/);assert.deepEqual(action.after_intake_save[0].preserve,['tags','read_state','other_list_memberships']);
});
test('addition excludes recency and requires no misleading start window',()=>{
 const i=input();i.request={kind:'addition'};assert.throws(()=>prepare(i),/input_window/);i.start=null;assert.equal(prepare(i).window,null);
});
test('inclusive month-window boundaries and future dates gate final selection',()=>{for(const [date,allowed] of [['2024-10-04',true],['2026-10-04',true],['2026-10-05',false]]){const p=prepare(input());p.candidates[0].review={...review,first_publication_date:date};if(allowed)assert.equal(plan(p,policy)[0].action,'guarded_save_with_documents');else assert.throws(()=>plan(p,policy),/outside_window/);}});
test('missing policy fails closed',()=>assert.throws(()=>plan(prepare(input()),{})));
test('saved checkpoint requires exact record library identifier and intake',()=>{validateEvent(event('saved'),paper);for(const p of [{...paper,id:'wrong'},{...paper,collection_id:'wrong'},{...paper,list_ids:[]},{...paper,deleted:true}])assert.throws(()=>validateEvent(event('saved'),p));});
test('dismissal requires explicit user evidence',()=>assert.throws(()=>validateEvent(event('dismissed'),{})));
test('checkpoint cannot overwrite, evidence tampering blocks read',()=>{const dir=fs.mkdtempSync(path.join(os.tmpdir(),'intake-test-'));const journal=path.join(dir,'events');fs.mkdirSync(journal,{mode:0o700});const evidence=path.join(dir,'paper.json');writeNew(evidence,paper);checkpoint(event('saved'),evidence,journal);assert.equal(loadEvents(journal).length,1);assert.throws(()=>checkpoint(event('saved'),evidence,journal));fs.writeFileSync(evidence,'{}');assert.throws(()=>loadEvents(journal));fs.rmSync(dir,{recursive:true});});
test('unrelated event cannot be resolved',()=>{const dir=fs.mkdtempSync(path.join(os.tmpdir(),'intake-test-'));const evidence=path.join(dir,'paper.json'),journal=path.join(dir,'events');fs.mkdirSync(journal);writeNew(evidence,paper);assert.throws(()=>checkpoint({...event('saved'),resolves:['missing']},evidence,journal));fs.rmSync(dir,{recursive:true});});
test('DOI-only history suppresses a changed-title arxiv-only candidate',()=>{const i=input();i.events=[{...event('saved'),keys:['doi:'+row.doi]}];i.batches=[batch([{...row,title:'Changed title',doi:null,arxiv_id:'2604.17745v3'}])];assert.equal(prepare(i).candidates[0].status,'previously_saved');});
test('pending file task retains exact existing record',()=>{const i=input();i.events=[{...event('saved'),pending_files:[{name:'supplement.pdf',reason:'unavailable'}]}];const c=prepare(i).candidates[0];assert.equal(c.pending_file_tasks[0].record_id,'p1');assert.equal(plan(prepare(i),policy)[0].action,'hold');});
test('resolved file tasks do not reappear',()=>{const i=input();i.events=[{...event('saved'),pending_files:[{name:'supplement.pdf',reason:'pending'}]},{...event('saved'),event_id:'e2',resolves:['e1']}];assert.deepEqual(prepare(i).candidates[0].pending_file_tasks,[]);});
test('identical title with distinct candidate identities requires review',()=>{const i=input();i.batches=[batch([row,{...row,doi:'10.1234/alternate'}])];assert.ok(prepare(i).candidates.every(c=>c.status==='related_candidate_review'));});
test('changed source input and new history invalidate prepared plan',()=>{const dir=fs.mkdtempSync(path.join(os.tmpdir(),'intake-test-'));const journal=path.join(dir,'events');fs.mkdirSync(journal);const digest=s=>createHash('sha256').update(s).digest('hex');const files=['library','profile','batch'].map(n=>path.join(dir,n+'.json'));files.forEach(p=>writeNew(p,{}));const binding={input_bindings:files.map(p=>({path:p,sha256:digest(fs.readFileSync(p))})),history_binding:{path:journal,sha256:digest('[]')}};validatePreparedInputs(binding);const evidence=path.join(dir,'paper.json');writeNew(evidence,paper);checkpoint(event('saved'),evidence,journal);assert.throws(()=>validatePreparedInputs(binding),/changed_history/);binding.history_binding.sha256=digest(JSON.stringify(loadEvents(journal)));fs.writeFileSync(files[0],'{"changed":true}');assert.throws(()=>validatePreparedInputs(binding),/changed_prepared/);fs.rmSync(dir,{recursive:true});});
