import test from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { loadTopicVocabulary, reviewTopicVocabulary } from './topic-vocabulary.mjs';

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
