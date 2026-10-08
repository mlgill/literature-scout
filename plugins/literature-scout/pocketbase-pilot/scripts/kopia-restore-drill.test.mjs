import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import net from 'node:net';
import {restoreDrill,checkPort} from './kopia-restore-drill.mjs';

function fixture(t){
  const root=fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(),'readcube-drill-test-')));t.after(()=>fs.rmSync(root,{recursive:true}));
  const c=JSON.parse(fs.readFileSync(new URL('../readcube-backup.example.json',import.meta.url)));
  c.execution_host='fixture';
  c.deployment_config=path.join(root,'deployment.json');c.staging_root=path.join(root,'staging');c.reports_root=path.join(root,'reports');c.restore_drill.root=path.join(root,'drills');
  for(const dir of [c.staging_root,c.reports_root,c.restore_drill.root])fs.mkdirSync(dir,{mode:0o700});
  for(const key of ['password_reference','access_key_reference','secret_key_reference'])c.repository[key]=`op://${'a'.repeat(26)}/${'b'.repeat(26)}/password`;
  c.repository.unique_id='abcdef';c.repository.lan_endpoint='192.0.2.44:9100';c.repository.tailscale_endpoint='198.51.100.96:9100';
  const d={schema_version:1,uid:process.getuid(),port:8091,label:'test.service',origins:['http://127.0.0.1:8091'],additional_state:[]};
  for(const key of ['binary','data','hooks','migrations','public','logs','working_directory','plist','settings','skill_directory','provision'])d[key]=path.join(root,'source',key);
  fs.writeFileSync(c.deployment_config,JSON.stringify(d));
  const events=[];
  const dependencies={hostname:'fixture',credentials:()=>({}),checkPort:async()=>{},client:()=>({connect(){events.push('connect');},restore(id,bundle){events.push('restore:'+id);fs.mkdirSync(bundle,{mode:0o700});}}),verifyBundle:()=>events.push('verify-bundle'),restoreCopy:(backup,clone,port,label)=>{events.push('clone');assert.notEqual(port,d.port);assert.ok(label.startsWith(c.restore_drill.label_prefix+'.'));fs.mkdirSync(clone,{mode:0o700});},verifyApplication:(config,backup,expected,report)=>{events.push('verify-application');assert.ok(expected.endsWith('/bundle/expected-state.json'));fs.writeFileSync(report,JSON.stringify({status:'verified'}));return {status:0};}};
  return {c,dependencies,events};
}

test('drill restores exact root, verifies application and retains evidence without promotion',async t=>{
  const {c,dependencies,events}=fixture(t);const result=await restoreDrill(c,'kabcdef',dependencies);
  assert.equal(result.status,'verified');assert.equal(result.clone_promoted,false);assert.ok(fs.existsSync(result.report));
  assert.deepEqual(events,['connect','restore:kabcdef','verify-bundle','clone','verify-application','verify-bundle']);
});

test('wrong-host drill rejects before filesystem, credentials, port checks or repo access',async t=>{
  const {c}=fixture(t);fs.unlinkSync(c.deployment_config);
  const dependencies=new Proxy({hostname:'another-host'},{get(target,key){if(key!=='hostname')throw new Error('dependencies_must_not_be_accessed');return target[key];}});
  await assert.rejects(restoreDrill(c,'kabcdef',dependencies),/^Error: backup_execution_host_mismatch$/);
  assert.deepEqual(fs.readdirSync(c.restore_drill.root),[]);
});

test('application failure preserves all evidence and never promotes',async t=>{
  const {c,dependencies}=fixture(t);dependencies.verifyApplication=()=>({status:1,stderr:'private failure'});
  await assert.rejects(restoreDrill(c,'kabcdef',dependencies),/evidence_retained/);
  const dirs=fs.readdirSync(c.restore_drill.root);assert.equal(dirs.length,1);
  const receipt=fs.readFileSync(path.join(c.restore_drill.root,dirs[0],'attention-required.json'),'utf8');assert.doesNotMatch(receipt,/private failure/);
});

test('unsafe root, production port and unknown snapshot rejected before restore',async t=>{
  const {c,dependencies,events}=fixture(t);
  await assert.rejects(restoreDrill(c,'latest',dependencies),/exact_kopia/);
  await assert.rejects(restoreDrill({...c,restore_drill:{...c.restore_drill,port:8091}},'kabcdef',dependencies),/port_must_differ/);
  await assert.rejects(restoreDrill({...c,restore_drill:{...c.restore_drill,root:c.staging_root}},'kabcdef',dependencies),/isolated_clone/);
  assert.deepEqual(events,[]);
});

test('occupied loopback port fails without disturbing existing listener',async()=>{
  const server=net.createServer();await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
  try{await assert.rejects(checkPort(server.address().port),/unavailable/);assert.ok(server.listening);}finally{await new Promise(resolve=>server.close(resolve));}
});
