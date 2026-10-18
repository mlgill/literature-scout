import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {pathToFileURL} from 'node:url';
import {installSkill} from './install-discovery-skill.mjs';

test('installed discovery client uses explicit remote settings without a PocketBase host package or local service', async t => {
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'readcube-remote-client-'));
  fs.chmodSync(root,0o700);t.after(()=>fs.rmSync(root,{recursive:true}));
  const source=new URL('../skills/readcube-discovery-intake/',import.meta.url).pathname.replace(/\/$/,'');
  const config=JSON.parse(fs.readFileSync(path.join(source,'workflow-settings.example.json'),'utf8'));
  const remote='https://readcube-home.example.test';
  config.workflow_state.storage.base_url=remote;
  for(const field of ['profile','history','runs','accepted_baseline'])config.workflow_state[field]=path.join(root,field);
  config.downloads.history=path.join(root,'downloads');
  const settings=path.join(root,'client-settings.json'),installed=path.join(root,'installed');
  const bytes=JSON.stringify(config,null,2)+'\n';fs.writeFileSync(settings,bytes);
  installSkill(source,installed,settings,path.join(root,'previous'));
  assert.equal(fs.readFileSync(path.join(installed,'workflow-settings.json'),'utf8'),bytes);
  const {PocketBaseStore,digest}=await import(pathToFileURL(path.join(installed,'scripts/pocketbase-store.mjs')));
  const profile=JSON.stringify({schema_version:1,themes:[],feedback:[]});
  const snapshot={schema_version:1,head:{version:1,history_version:0,profile_sha256:digest(profile)},profile:{path:'/remote/provenance/profile.json',content:profile,sha256:digest(profile)},evidence:[],intake_events:[],download_events:[]};
  const requests=[];
  const store=new PocketBaseStore({config:config.workflow_state.storage,credentials:async()=>({identity:'fixture',password:'fixture'}),fetch:async(url,options)=>{
    assert.equal(url.origin,remote);assert.equal(options.redirect,'error');requests.push([url.pathname,options.method]);
    const data=url.pathname.endsWith('auth-with-password')?{token:'fixture-token',record:{collectionName:'discovery_workflows',active:true}}:snapshot;
    return {ok:true,status:200,json:async()=>data};
  }});
  assert.deepEqual(await store.snapshot(),snapshot);
  assert.deepEqual(requests,[['/api/collections/discovery_workflows/auth-with-password','POST'],['/api/readcube/workflow/snapshot','GET']]);
  for(const entry of ['pocketbase-pilot','pb_data','node_modules'])assert.equal(fs.existsSync(path.join(installed,entry)),false);
  for(const field of ['profile','history','runs','accepted_baseline'])assert.equal(fs.existsSync(config.workflow_state[field]),false);
});
