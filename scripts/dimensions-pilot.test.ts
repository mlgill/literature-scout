import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {project,paginationDistinct,datedQuery,repositoryEvidence,recommendationParams,validateRecommendationLists,collectorWorkflow,collectorRequestUrl,collectPages} from './dimensions-pilot.ts';
test('actual request builder and page runner honor custom query/window and bounded budget without subscriptions',async()=>{
 const settings=JSON.parse(fs.readFileSync(new URL('../plugins/readcube/skills/readcube-discovery-intake/workflow-settings.example.json',import.meta.url),'utf8'));
 settings.composition.collector.page_size=17;settings.composition.collector.max_pages=3;
 const before=JSON.stringify(settings),topic={topic:'custom NMR',query:'(NMR AND diffusion)',list:null};
 const w=collectorWorkflow(settings,{kind:'discovery',topics:[topic],desired_count:1,window:{start:'2010-01-01',end:'2026-01-01'}},'2026-10-05');
 const url=collectorRequestUrl(settings,w,'library',topic,'search')!;
 assert.equal(url.searchParams.get('query'),'(NMR AND diffusion) AND publication_date:[2010-01-01 TO 2026-01-01]');assert.equal(url.searchParams.get('size'),'17');assert.equal(collectorRequestUrl(settings,w,'library',topic,'recommended'),null);
 const calls:string[]=[],candidates:any[]=[],progress={count:0,pages:0,providerTotal:null,pageIdentities:[]};
 await collectPages(url,w.effective.collector.max_pages,r=>project(r,'test',topic.topic,w.effective.window.start,w.effective.window.end),async u=>{calls.push(u.href);return {results:[{doi:`10.1234/${calls.length}`,title:'NMR result'}],total:20,scroll_id:`cursor${calls.length}`};},candidates,progress);
 assert.equal(calls.length,3);assert.equal(candidates.length,3,'Target count is selection request, not premature collection cutoff');assert.equal(progress.pages,3);assert.ok(calls.every(u=>u.startsWith('https://services.readcube.com/articles/search?')));assert.equal(new URL(calls[2]).searchParams.get('scroll_id'),'cursor2');assert.equal(JSON.stringify(settings),before);assert.equal(w.persistent_interest_update,false);
 const rec=collectorRequestUrl(settings,w,'library',{...topic,list:'seed'},'recommended')!;assert.equal(rec.searchParams.has('from_date'),false,'Custom date ranges request all years before exact screening');
});
test('arbitrary collector topic and budgets resolve from request and central settings without mutation',()=>{
 const settings=JSON.parse(fs.readFileSync(new URL('../plugins/readcube/skills/readcube-discovery-intake/workflow-settings.example.json',import.meta.url),'utf8'));
 settings.composition.collector.page_size=25;settings.composition.collector.max_pages=4;
 const before=JSON.stringify(settings),request={kind:'discovery',topics:[{topic:'custom',query:'protein NMR',list:null}],desired_count:7};
 const w=collectorWorkflow(settings,request,'2026-10-05');assert.deepEqual(w.effective.topics,request.topics);assert.equal(w.effective.collector.page_size,25);assert.equal(w.effective.collector.max_pages,4);assert.equal(w.effective.desired_count,7);assert.equal(JSON.stringify(settings),before);
 assert.throws(()=>collectorWorkflow(settings,{kind:'maintenance'},'2026-10-05'),/discovery_request_required/);
});
test('retired or wrong-library recommendation lists fail; explicit none needs no list',()=>{
 validateRecommendationLists([],'library',['none','none']);
 validateRecommendationLists([{id:'current',collection_id:'library',deleted:false}],'library',['current','none']);
 for(const rows of [[],[{id:'old',collection_id:'library',deleted:true}],[{id:'old',collection_id:'other',deleted:false}]])assert.throws(()=>validateRecommendationLists(rows,'library',['old','none']));
});
test('native recommendation last-year or anytime range derives from explicit central months',()=>{
 for(const months of [1,6,12])assert.deepEqual(recommendationParams({discovery:{lookback_months:months}},'library','list','2026-10-04'),{collection_id:'library',list_id:'list',from_date:'2025-10-04T00:00:00.000Z'});
 for(const months of [13,24])assert.deepEqual(recommendationParams({discovery:{lookback_months:months}},'library','list','2026-10-04'),{collection_id:'library',list_id:'list'});
 assert.throws(()=>recommendationParams({},'library','list','2026-10-04'));
});
test('ChemRxiv DOI preserves missing journal and provides explicit source inference',()=>{
 const r=project({doi:'10.26434/chemrxiv-2024-3d5f7'},'s','t','2025-10-03','2026-10-03');
 assert.equal(r.journal,null);assert.equal(r.repository,'ChemRxiv');assert.equal(r.repository_basis,'doi');
});
test('observed repository takes precedence and shared DOI prefixes stay unresolved',()=>{
 assert.deepEqual(repositoryEvidence({journal:'bioRxiv',doi:'10.64898/example'}),{repository:'bioRxiv',repository_basis:'journal'});
 assert.deepEqual(repositoryEvidence({doi:'10.1101/example'}),{repository:null,repository_basis:null});
 assert.deepEqual(repositoryEvidence({doi:'10.64898/example'}),{repository:null,repository_basis:null});
});
test('query expresses both exact date boundaries',()=>{
 assert.equal(datedQuery('(retrosynthesis)','2025-10-03','2026-10-03'),'(retrosynthesis) AND publication_date:[2025-10-03 TO 2026-10-03]');
});
test('month-only dates stay unknown, no first-day invention',()=>{
 const r=project({year:'2026',month:'2',title:'Paper'},'source','topic','2025-10-03','2026-10-03');
 assert.equal(r.date,null);assert.equal(r.date_kind,'unknown');assert.equal(r.window_status,'unknown');
});
test('exact dates checked inclusively, future and old excluded',()=>{
 for(const [date,expected] of [['2025-10-03','within'],['2026-10-03','within'],['2026-10-04','outside'],['2025-10-02','outside']]){
  assert.equal(project({publication_date:date},'s','t','2025-10-03','2026-10-03').window_status,expected);
 }
});
test('pagination reports duplicate identity rather than silently dropping it',()=>{
 assert.equal(paginationDistinct([['a']]),null);assert.equal(paginationDistinct([['a'],['b']]),true);assert.equal(paginationDistinct([['a'],['a']]),false);
});
test('projection excludes response secrets, signed URLs and arbitrary fields',()=>{
 const r=project({title:'P',auth_token:'secret',cookie:'secret',url:'https://example.com/?signature=secret',download_url:'secret',user:{email:'secret'}},'s','t','2025-10-03','2026-10-03');
 assert.ok(!JSON.stringify(r).includes('secret'));assert.equal(r.url,null);
});
