import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadTopicVocabulary, reviewTopicVocabulary, validateTopicVocabulary } from './topic-vocabulary.mjs';

const root = fileURLToPath(new URL('..', import.meta.url));
const configuredPath = 'references/topic-vocabulary.json';

test('live revalidation excludes absent, unknown, retired tags and workflow markers from topics', () => {
  const vocabulary = loadTopicVocabulary(configuredPath, root);
  const result = reviewTopicVocabulary(vocabulary, {complete:true,tags:['llm','nms','brand-new','reading-list']});
  assert.deepEqual(result.eligibleTopics.map(t=>t.name), ['llm']);
  assert.deepEqual(result.unknownLiveTags, ['brand-new']);
  assert.deepEqual(result.retiredLiveTags.map(t=>t.name), ['nms']);
  assert(result.absentDefinedTags.includes('nmr'));
  assert.deepEqual(result.workflowMarkers.map(t=>t.name), ['reading-list']);
  assert.throws(()=>reviewTopicVocabulary(vocabulary,{tags:['llm']}), /explicit_live/);
});

test('actual MCP partial inventory preserves positive evidence without asserting global absence',()=>{
  const vocabulary=loadTopicVocabulary(configuredPath,root);
  const result=reviewTopicVocabulary(vocabulary,{scanComplete:true,complete:false,unknownTagRecordIds:['legacy-paper'],tags:[{name:'llm',count:2,paperIds:['a','b']},{name:'new-unknown',count:1,paperIds:['c']}]});
  assert.deepEqual(result.eligibleTopics.map(t=>t.name),['llm']);
  assert.deepEqual(result.absentDefinedTags,[]);
  assert(result.unobservedDefinedTags.includes('nmr'));
  assert.deepEqual(result.unknownTagRecordIds,['legacy-paper']);
  assert.deepEqual(result.unknownLiveTags,['new-unknown']);
  assert.equal(result.inventoryComplete,false);
});

test('one maintained definition update is visible to every caller without caching or profile writes', t => {
  const dir=fs.mkdtempSync(path.join(os.tmpdir(),'readcube-taxonomy-'));
  t.after(()=>fs.rmSync(dir,{recursive:true,force:true}));
  const vocabulary=loadTopicVocabulary(configuredPath,root);
  const location=path.join(dir,'topics.json');
  fs.writeFileSync(location,JSON.stringify(vocabulary));
  const profile=path.join(dir,'profile.json'); fs.writeFileSync(profile,'{"interests":[]}');
  const before=fs.readFileSync(profile);
  const live={complete:true,tags:['new-approved-topic']};
  for(const useCase of ['discovery','paper-addition','maintenance']) {
    assert.deepEqual(reviewTopicVocabulary(loadTopicVocabulary(location,root),live).eligibleTopics,[],useCase);
  }
  vocabulary.topics.push({name:'new-approved-topic',kind:'topic',include:'Approved substantive topic evidence.',exclude:'Incidental mentions.'});
  fs.writeFileSync(location,JSON.stringify(vocabulary));
  for(const useCase of ['discovery','paper-addition','maintenance']) {
    assert.equal(reviewTopicVocabulary(loadTopicVocabulary(location,root),live).eligibleTopics[0].name,'new-approved-topic',useCase);
  }
  assert.deepEqual(fs.readFileSync(profile),before);
});

test('missing paths and conflicting definitions fail closed',()=>{
  assert.throws(()=>loadTopicVocabulary(undefined,root),/explicit_topic/);
  const vocabulary=loadTopicVocabulary(configuredPath,root);
  vocabulary.topics.push({...vocabulary.topics[0]});
  assert.throws(()=>validateTopicVocabulary(vocabulary),/duplicate/);
});
