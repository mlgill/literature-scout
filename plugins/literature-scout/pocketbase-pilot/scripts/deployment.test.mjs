import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {spawnSync} from 'node:child_process';
import {inventory,copyTree,digest,validateConfig,plist,initializeCopy,backupStopped,verifyBackup,restoreCopy,canonicalPath,assertSeparatePaths,restoredSettings} from './deployment.mjs';
import {validateProvisionConfig} from './provision-workflow-account.mjs';
import {bootstrapAdmin} from './bootstrap-admin.mjs';
import {recoveryInputs} from './verify-restored-copy.mjs';
function fixture(t){const root=fs.mkdtempSync(path.join(os.tmpdir(),'readcube-deployment-test-'));fs.chmodSync(root,0o700);t.after(()=>fs.rmSync(root,{recursive:true}));return root;}
test('private copy rejects symlinks and occupied destinations; hashes detect changes',t=>{
  const root=fixture(t),source=path.join(root,'source'),dest=path.join(root,'copy');fs.mkdirSync(source,{mode:0o700});fs.writeFileSync(path.join(source,'data'),'fixture');
  copyTree(source,dest);assert.deepEqual(inventory(source),inventory(dest));assert.throws(()=>copyTree(source,dest));
  fs.writeFileSync(path.join(dest,'data'),'changed');assert.notDeepEqual(inventory(source),inventory(dest));
  fs.symlinkSync(path.join(source,'data'),path.join(source,'link'));assert.throws(()=>inventory(source),/symlink/);
});
test('provisioning requires explicit identities and a loopback target',()=>{
  const c={schema_version:1,vault_id:'a'.repeat(26),admin_item_id:'b'.repeat(26),op_binary:'/test/op',email:'admin@example.test',workflow_title:'Fixture',base_url:'http://127.0.0.1:8091',tailnet_url:null};
  assert.deepEqual(validateProvisionConfig(c),c);
  for(const changes of [{tailnet_url:undefined},{base_url:'https://outside.test'},{op_binary:'op'},{vault_id:undefined}])assert.throws(()=>validateProvisionConfig({...c,...changes}));
});
test('canonical isolation rejects direct and ancestor aliases, including absent paths',t=>{
  const root=fixture(t),original=path.join(root,'original'),alias=path.join(root,'alias');
  fs.mkdirSync(original);fs.symlinkSync(original,alias);
  assert.throws(()=>assertSeparatePaths(original,alias),/isolated_clone/);
  assert.throws(()=>assertSeparatePaths(path.join(original,'lost','data'),path.join(alias,'lost','data')),/isolated_clone/);
  assert.throws(()=>assertSeparatePaths(original,path.join(alias,'child')),/isolated_clone/);
  assert.equal(canonicalPath(path.join(alias,'lost')),path.join(fs.realpathSync(original),'lost'));
  assertSeparatePaths(original,path.join(root,'separate'));
});
test('recovery settings require unique explicit mappings',t=>{
  const root=fixture(t),runs=path.join(root,'runs'),settings={workflow_state:{runs,accepted_baseline:path.join(runs,'baseline.json')}};
  assert.throws(()=>restoredSettings(settings,{additional_state:[]},path.join(root,'copy')),/unique_backup_mapping/);
  assert.throws(()=>restoredSettings(settings,{additional_state:[{name:'all',path:root},{name:'runs',path:runs}]},path.join(root,'copy')),/unique_backup_mapping/);
  const mapped=restoredSettings(settings,{additional_state:[{name:'runs',path:runs}]},path.join(root,'copy'));
  assert.equal(mapped.workflow_state.accepted_baseline,path.join(root,'copy/state-runs/baseline.json'));
});
test('pinned fresh initialization, stdin-only admin bootstrap and stopped backup restore are reproducible',t=>{
  const root=fixture(t),binary=process.env.READCUBE_TEST_POCKETBASE_BINARY;
  assert.ok(typeof binary==='string'&&path.isAbsolute(binary),'Explicit binary required');
  const content=JSON.stringify({schema_version:1,feedback:[],themes:[]});
  const manifest=path.join(root,'manifest.json');fs.writeFileSync(manifest,JSON.stringify({schema_version:1,profile:{path:path.join(root,'profile.json'),content,sha256:digest(content)},evidence:[],intake_events:[],download_events:[]}));
  const service=path.join(root,'service');initializeCopy(binary,manifest,service,18091,'test.readcube.'+process.pid);
  const c=JSON.parse(fs.readFileSync(path.join(service,'deployment.json'),'utf8'));
  fs.mkdirSync(c.skill_directory,{mode:0o700});fs.writeFileSync(path.join(c.skill_directory,'SKILL.md'),'fixture');
  const runs=path.join(service,'runs'),baseline=path.join(runs,'baseline.json');fs.mkdirSync(runs,{mode:0o700});fs.writeFileSync(baseline,JSON.stringify({member_count:0,papers:[],tag_assignments:0}));
  c.additional_state=[{name:'runs',path:runs}];
  fs.writeFileSync(c.settings,JSON.stringify({workflow_state:{runs,accepted_baseline:baseline,storage:{backend:'pocketbase',base_url:'http://127.0.0.1:18091'}}}));
  assert.equal(validateConfig(c),c);assert.match(plist(c),/127\.0\.0\.1:18091/);assert.match(plist(c),/--automigrate=0/);
  assert.ok(!fs.existsSync(path.join(c.migrations,'1700000002_export_snapshot.js')),'No export side effects at startup');
  const p={schema_version:1,vault_id:'a'.repeat(26),admin_item_id:'b'.repeat(26),op_binary:'/synthetic/op',email:'admin@example.test',workflow_title:'Fixture',base_url:'http://127.0.0.1:18091',tailnet_url:null};
  fs.writeFileSync(c.provision,JSON.stringify(p));
  const password='synthetic-not-a-real-secret-'.repeat(2);let migrationInput;
  const run=(exe,args,options)=>{
    if(exe==='/synthetic/op')return {status:0,stdout:JSON.stringify({id:p.admin_item_id,vault:{id:p.vault_id},category:'LOGIN',fields:[{purpose:'USERNAME',value:p.email},{purpose:'PASSWORD',value:password}]})};
    migrationInput=options.input;assert.ok(!JSON.stringify(args).includes(password));assert.ok(!JSON.stringify(options.env).includes(password));const result=spawnSync(exe,args,options);assert.equal(result.status,0,(result.stdout+'\n'+result.stderr).replaceAll(password,'[synthetic secret]'));return result;
  };
  assert.equal(bootstrapAdmin(c,p,run).status,'bootstrap_migration_completed');assert.equal(JSON.parse(migrationInput).password,password);
  assert.throws(()=>bootstrapAdmin(c,p,run),/already_present/);
  const backup=path.join(root,'backup');assert.equal(backupStopped(c,backup).status,'verified');verifyBackup(backup);
  const restored=path.join(root,'restored');assert.equal(restoreCopy(backup,restored,18092,'test.restore.'+process.pid).status,'restored-stopped-copy');
  assert.deepEqual(inventory(path.join(restored,'data')),inventory(c.data));
  const restoredSettings=JSON.parse(fs.readFileSync(path.join(restored,'workflow-settings.json'),'utf8'));assert.equal(restoredSettings.workflow_state.storage.base_url,'http://127.0.0.1:18092');
  fs.renameSync(service,path.join(root,'original-unavailable'));
  assert.equal(recoveryInputs(path.join(restored,'deployment.json'),backup).baselineBytes.toString(),JSON.stringify({member_count:0,papers:[],tag_assignments:0}));
  const badConfig=JSON.parse(fs.readFileSync(path.join(backup,'deployment.json')));badConfig.additional_state=[];
  fs.writeFileSync(path.join(backup,'deployment.json'),JSON.stringify(badConfig));
  const backupManifest=JSON.parse(fs.readFileSync(path.join(backup,'backup-manifest.json')));backupManifest.files=inventory(backup).filter(row=>row.path!=='backup-manifest.json');fs.writeFileSync(path.join(backup,'backup-manifest.json'),JSON.stringify(backupManifest));
  const rejected=path.join(root,'unmapped-restore');assert.throws(()=>restoreCopy(backup,rejected,18093,'test.unmapped'),/unique_backup_mapping/);assert.equal(fs.existsSync(rejected),false);
  fs.writeFileSync(path.join(backup,'data','unexpected'),'tampering');assert.throws(()=>verifyBackup(backup),/backup_hash_or_scope_mismatch/);
});
