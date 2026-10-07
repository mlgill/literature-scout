import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {readAuthoritativeConfig,validateMachineConfig,assertRuntimeBytes} from './verify-machine-config.mjs';
import {resolveWorkflowRequest} from '../skills/readcube-discovery-intake/scripts/workflow-request.mjs';
import {validateWorkflowSettings} from '../skills/readcube-discovery-intake/scripts/workflow-settings-schema.mjs';
test('machine checks and request resolution consume the same canonical composition contract',()=>{
  const config=readAuthoritativeConfig();
  assert.equal(validateWorkflowSettings(config.workflow),config.workflow);
  assert.equal(config.workflow.topic_vocabulary_path,'references/topic-vocabulary.json');
  const before=JSON.stringify(config);
  const resolved=resolveWorkflowRequest(config.workflow,{kind:'discovery'},'2026-10-07');
  assert.deepEqual(resolved.effective.metadata,config.workflow.composition.metadata);
  assert.equal(JSON.stringify(config),before);
  for(const change of [c=>delete c.metadata,c=>c.collector.page_size=101,c=>c.processing.topic_tags='true',c=>c.metadata.fields.push('invented'),c=>c.maintenance.extra=true]){
    const altered=structuredClone(config);change(altered.workflow.composition);
    assert.throws(()=>validateMachineConfig(altered));
    assert.throws(()=>resolveWorkflowRequest(altered.workflow,{kind:'discovery'},'2026-10-07'));
  }
  for(const value of [undefined,null,'',42]){
    const altered=structuredClone(config);altered.workflow.topic_vocabulary_path=value;
    assert.throws(()=>validateMachineConfig(altered));
  }
});
test('named Mac policy and deployment are explicit, complete and mutually consistent',()=>{
  const c=readAuthoritativeConfig();
  assert.equal(c.workflow.discovery.lookback_months,24);
  assert.equal(c.workflow.acquisition.allow_paid_acquisition,false);
  assert.equal(c.workflow.acquisition.require_purchase_confirmation,true);
  assert.equal(c.deployment.uid,501);assert.equal(c.deployment.port,8091);
  assert.equal(c.deployment.label,'com.example.pocketbase-pilot');
  assert.deepEqual(c.workflow.downloads.allowed_methods,['direct','playwright-headless','playwright-visible','desktop']);
});
test('missing and unexpected fields including credentials fail closed at every object depth',()=>{
  function visit(value,route){
    if(value===null||typeof value!=='object')return;
    if(!Array.isArray(value)){
      for(const field of ['password','token','api_key','unexpected']){
        const c=readAuthoritativeConfig();let target=c;for(const step of route)target=target[step];target[field]='synthetic-test-secret';assert.throws(()=>validateMachineConfig(c));
      }
      for(const field of Object.keys(value)){
        const c=readAuthoritativeConfig();let target=c;for(const step of route)target=target[step];delete target[field];assert.throws(()=>validateMachineConfig(c));
      }
    }
    for(const [key,child]of Object.entries(value))visit(child,[...route,key]);
  }
  visit(readAuthoritativeConfig(),[]);
});
test('secret-like material in allowed string fields and changed reference shapes is rejected',()=>{
  for(const value of ['ops_synthetic_fixture','Bearer synthetic','-----BEGIN PRIVATE KEY-----','eyJabc.def.ghi']){
    const c=readAuthoritativeConfig();c.provision.workflow_title=value;assert.throws(()=>validateMachineConfig(c),/secret_material/);
  }
  const c=readAuthoritativeConfig();c.workflow.workflow_state.storage.onepassword_item_id='synthetic-password-not-a-reference';assert.throws(()=>validateMachineConfig(c));
});
test('cross-file endpoint, vault and backup coverage drift is rejected',()=>{
  for(const change of [c=>c.deployment.port++,c=>c.provision.vault_id='a'.repeat(26),c=>c.deployment.additional_state.pop(),c=>c.deployment.settings='/different/settings.json']){
    const c=readAuthoritativeConfig();change(c);assert.throws(()=>validateMachineConfig(c));
  }
});
test('runtime comparison rejects semantic, formatting and missing-copy drift without accessing live state',()=>{
  const source=Object.fromEntries(['workflow','deployment','provision'].map(name=>[name,fs.readFileSync(new URL('../config/example-mac/'+name+'.json',import.meta.url))]));
  assert.doesNotThrow(()=>assertRuntimeBytes(source,source));
  for(const name of Object.keys(source))assert.throws(()=>assertRuntimeBytes(source,{...source,[name]:Buffer.concat([source[name],Buffer.from('\n')])}),/runtime_config_drift/);
  assert.throws(()=>assertRuntimeBytes(source,{...source,workflow:Buffer.from('{}')}),/runtime_config_drift/);
  assert.throws(()=>assertRuntimeBytes(source,{...source,workflow:undefined}),/runtime_config_drift/);
});
