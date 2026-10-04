import test from 'node:test';
import assert from 'node:assert/strict';
import {project,paginationDistinct,datedQuery,repositoryEvidence,recommendationParams,validateRecommendationLists} from './dimensions-pilot.ts';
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
