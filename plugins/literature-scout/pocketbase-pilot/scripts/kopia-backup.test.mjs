import {backupService} from './backup-service.mjs';
import {serviceArgs} from './deployment.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {spawnSync} from 'node:child_process';
import {randomBytes} from 'node:crypto';
import {validateBackupConfig,kopiaClient,runBackup,removeOwnedRun,restartMarker,waitForRestart} from './kopia-backup.mjs';

function fixture(t){
  const root=fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(),'readcube-kopia-test-')));
  t.after(()=>fs.rmSync(root,{recursive:true}));
  const c=JSON.parse(fs.readFileSync(new URL('../readcube-backup.example.json',import.meta.url)));
  c.execution_host='example-mac';c.lan_machine='example-mac';
  c.deployment_config=path.join(root,'deployment.json');c.staging_root=path.join(root,'staging');c.reports_root=path.join(root,'reports');
  for(const dir of [c.staging_root,c.reports_root])fs.mkdirSync(dir,{mode:0o700});
  c.repository.password_reference=`op://${'a'.repeat(26)}/${'b'.repeat(26)}/password`;c.repository.unique_id='abcdef';
  c.repository.access_key_reference=c.repository.password_reference;c.repository.secret_key_reference=c.repository.password_reference;c.repository.lan_endpoint='192.0.2.44:443';c.repository.tailscale_endpoint='198.51.100.96:443';
  const d={schema_version:1,uid:process.getuid(),port:18091,label:'test.service',origins:['http://127.0.0.1:18091'],additional_state:[]};
  for(const key of ['binary','data','hooks','migrations','public','logs','working_directory','plist','settings','skill_directory','provision'])d[key]=path.join(root,'service',key);
  fs.writeFileSync(c.deployment_config,JSON.stringify(d));
  let saved,creates=0;
  const dep={hostname:'example-mac',credentials:()=>({password:'TEST_SECRET',access_key:'TEST_ACCESS_KEY',secret_key:'TEST_SECRET_KEY'}),state:async()=>({head:1}),verify:()=>({files:[{path:'fixture'}]}),backup:(_,dest)=>{saved=path.dirname(dest);fs.mkdirSync(dest,{mode:0o700});fs.writeFileSync(path.join(dest,'fixture'),'verified bytes');},client:()=>({connect(){},policy(){},unpin(){return 'def456';},create(){creates++;return {id:'abc123',rootEntry:{obj:'k123abc'}};},restore:(_,dest)=>fs.cpSync(saved,dest,{recursive:true})})};
  dep.restartMarker=()=>({fixture:true});dep.waitForRestart=async()=>{};c.maintenance.owner='fixture@test';
  return {root,c,dep,creates:()=>creates};
}

test('strict explicit config and no schedule/retention defaults',t=>{
  const {c}=fixture(t);assert.equal(validateBackupConfig(c),c);
  for(const key of ['schedule','retention','lan_machine','execution_host']){const changed=structuredClone(c);delete changed[key];assert.throws(()=>validateBackupConfig(changed));}
  assert.throws(()=>validateBackupConfig({...c,schedule:'daily'}));
  assert.throws(()=>validateBackupConfig({...c,unknown:true}));
  assert.throws(()=>validateBackupConfig({...c,repository:{...c.repository,tls:null}}),/explicit_transport_tls/);
});

test('execution host mismatch blocks before filesystem preflight, credentials or mutations',async t=>{
  const {c,dep}=fixture(t);fs.unlinkSync(c.deployment_config);
  const dependencies=new Proxy({...dep,hostname:'Another-Mac.local'},{get(target,key){if(key!=='hostname')throw new Error('dependencies_must_not_be_accessed');return target[key];}});
  await assert.rejects(runBackup(c,dependencies),/^Error: backup_execution_host_mismatch$/);
  assert.deepEqual(fs.readdirSync(c.staging_root),[]);assert.deepEqual(fs.readdirSync(c.reports_root),[]);
});

test('explicit scheduler metadata allows either backend without installing or altering one-shot behavior',async t=>{
  const {c,dep}=fixture(t);
  const schedule={kind:'launchd',hour:4,minute:30,time_zone:'Etc/UTC',enabled:false,automation_id:null};
  for(const kind of ['launchd','codex-heartbeat'])assert.doesNotThrow(()=>validateBackupConfig({...c,schedule:{...schedule,kind}}));
  for(const change of [{kind:'cron'},{hour:24},{minute:60},{time_zone:'not/a/zone'},{kind:'codex-heartbeat',enabled:true}])assert.throws(()=>validateBackupConfig({...c,schedule:{...schedule,...change}}));
  const absent={...schedule};delete absent.hour;assert.throws(()=>validateBackupConfig({...c,schedule:absent}));
  const result=await runBackup({...c,schedule:{...schedule,kind:'codex-heartbeat'}},dep);assert.equal(result.status,'verified');
});

test('readiness requires fresh log and changed running PID; failures reject without deadline',async t=>{
  const {root}=fixture(t),deployment={logs:root,uid:process.getuid(),label:'test.service',port:18091},log=path.join(root,'stdout.log');
  fs.writeFileSync(log,'old Server started at http://127.0.0.1:18091\n');
  const active=()=>({status:0,stdout:'state = running\npid = 123\n'});
  const marker=restartMarker(deployment,active);let calls=0;
  const run=()=>{calls++;if(calls===2)fs.appendFileSync(log,'Server started at http://127.0.0.1:18091\n');return {status:0,stdout:`state = running\npid = ${calls<3?123:456}\n`};};
  await waitForRestart(deployment,marker,{probe_interval_ms:1},run);assert.equal(calls,3);
  await assert.rejects(waitForRestart(deployment,marker,{probe_interval_ms:1},()=>({status:0,stdout:'last exit code = 1\n'})),/service_failed/);
  fs.writeFileSync(log,'');await assert.rejects(waitForRestart(deployment,marker,{probe_interval_ms:1},active),/truncated/);
});

test('successful full restore releases only owned staging, retaining reports',async t=>{
  const {c,dep}=fixture(t),original=dep.client,events=[];
  dep.client=(...args)=>{const client=original(...args),create=client.create;
    client.create=(directory,id)=>{assert.deepEqual(JSON.parse(fs.readFileSync(path.join(directory,'readcube-backup.json'))),c);assert.deepEqual(JSON.parse(fs.readFileSync(path.join(directory,'expected-state.json'))),{head:1});assert.ok(fs.existsSync(path.join(directory,'bundle-manifest.json')));events.push('create');return create(directory,id);};
    const restore=client.restore;client.restore=(...args)=>{restore(...args);events.push('restored');};client.unpin=()=>{events.push('unpin');return 'def456';};return client;
  };
  const result=await runBackup(c,dep);
  assert.equal(result.staging_removed,true);assert.deepEqual(fs.readdirSync(c.staging_root),[]);
  assert.deepEqual(events,['create','restored','unpin']);
  assert.ok(fs.readdirSync(c.reports_root).some(f=>f.endsWith('-complete.json')));
});

for(const failure of ['backup','create','restore','parity','manifest','ambiguous','unpin'])test(`${failure} failure retains lock and snapshot; next run blocked`,async t=>{
  const {c,dep,creates}=fixture(t);
  if(failure==='backup')dep.backup=()=>{throw new Error('private failure');};
  if(failure==='parity'){let count=0;dep.state=async()=>({head:count++});}
  if(failure==='manifest'){let count=0;dep.verify=()=>({files:count++?[{path:'changed'}]:[]});}
  if(['create','restore','ambiguous','unpin'].includes(failure)){const original=dep.client;dep.client=(...args)=>{const client=original(...args);if(failure==='ambiguous')client.create=()=>({});else client[failure]=()=>{throw new Error('secret must never escape');};return client;};}
  await assert.rejects(runBackup(c,dep),/staging_and_lock_retained/);
  if(failure==='parity')assert.equal(creates(),0,'restart parity failure must be noticed before upload');
  assert.ok(fs.existsSync(path.join(c.staging_root,'backup.lock')));
  assert.ok(fs.readdirSync(c.staging_root).some(f=>f.startsWith('run-')));
  const count=creates();await assert.rejects(runBackup(c,dep));assert.equal(creates(),count);
  for(const file of fs.readdirSync(c.reports_root))assert.doesNotMatch(fs.readFileSync(path.join(c.reports_root,file),'utf8'),/TEST_SECRET|secret must never escape/);
});

test('reject overlapping and symlinked roots before acquiring lock',async t=>{
  const {root,c,dep}=fixture(t);
  await assert.rejects(runBackup({...c,reports_root:c.staging_root},dep),/isolated_clone/);
  const link=path.join(root,'link');fs.symlinkSync(c.staging_root,link);
  await assert.rejects(runBackup({...c,staging_root:link},dep),/private_owned/);
});

test('cleanup rejects replaced identity and symlinks without touching target',t=>{
  const {root,c}=fixture(t),directory=path.join(c.staging_root,'run-owned');fs.mkdirSync(directory,{mode:0o700});
  const stat=fs.lstatSync(directory);
  assert.throws(()=>removeOwnedRun(directory,c.staging_root,{ino:stat.ino+1,dev:stat.dev}),/identity/);
  fs.symlinkSync(root,path.join(directory,'escape'));
  assert.throws(()=>removeOwnedRun(directory,c.staging_root,stat),/symlink/);
  assert.ok(fs.existsSync(root));
});

test('Kopia isolates credentials/config, chooses correct host, and pins stable series',t=>{
  const {root,c}=fixture(t),calls=[];
  const run=(binary,args,options)=>{calls.push({binary,args,options});if(args.includes('connect'))fs.writeFileSync(args[args.indexOf('--config-file')+1],'{}');return {status:0,stdout:JSON.stringify(args.includes('maintenance')?{owner:c.maintenance.owner,quick:{enabled:false},full:{enabled:false}}:{uniqueIDHex:'abcdef',contentFormat:{encryption:'AES256-GCM-HMAC-SHA256'}})};};
  const credentials={password:'TEST_SECRET',access_key:'TEST_ACCESS_KEY',secret_key:'TEST_SECRET_KEY'};
  const client=kopiaClient(c,path.join(root,'writer.config'),path.join(root,'cache'),'example-mac',credentials,run,{PATH:'/bin',USER:'test',KOPIA_CONFIG_PATH:'/wrong',OP_SERVICE_ACCOUNT_TOKEN:'never-forward'});
  client.connect();client.create('/snapshot','testid');
  assert.ok(calls[0].args.includes('192.0.2.44:443'));
  assert.equal(calls[0].options.env.KOPIA_PASSWORD,'TEST_SECRET');
  assert.equal(calls[0].options.env.OP_SERVICE_ACCOUNT_TOKEN,undefined);
  assert.equal(calls[0].options.env.KOPIA_CONFIG_PATH,undefined);
  assert.ok(calls.at(-1).args.includes(c.source_identity));assert.ok(calls.at(-1).args.includes('readcube-testid'));
  assert.doesNotMatch(JSON.stringify(calls.map(c=>c.args)),/TEST_SECRET/);
  assert.ok(calls[0].args.includes('--access-key='));assert.ok(calls[0].args.includes('--secret-access-key='));
  kopiaClient(c,path.join(root,'other.config'),path.join(root,'cache2'),'elsewhere',credentials,run,{PATH:'/bin',USER:'test'}).connect();
  assert.ok(calls.at(-3).args.includes('198.51.100.96:443'));
});

test('unpin readback requires one complete unpinned exact root/run and returns replacement ID',t=>{
  const {root,c}=fixture(t),match={id:'def456',description:'readcube-fixture',rootEntry:{obj:'k123abc'}};
  let listed=[match];
  const run=()=>({status:0,stdout:JSON.stringify(listed)});
  const client=kopiaClient(c,path.join(root,'unused.config'),path.join(root,'cache'),'example-mac',{password:'TEST_SECRET',access_key:'TEST_ACCESS_KEY',secret_key:'TEST_SECRET_KEY'},run,{});
  assert.equal(client.unpin('abc123','fixture','k123abc'),'def456');
  for(const invalid of [[],[match,match],[{...match,pins:['readcube-fixture']}],[{...match,incomplete:'failure'}],[{...match,rootEntry:{obj:'kother'}}],[{...match,description:'other'}]]){
    listed=invalid;assert.throws(()=>client.unpin('abc123','fixture','k123abc'),/unpin_readback_mismatch/);
  }
});

for(const status of [0,1])test(`secret-bearing new config removed even when connect exits ${status}`,t=>{
  const {root,c}=fixture(t),config=path.join(root,'secret.config'),keep=path.join(root,'unrelated.config');
  fs.writeFileSync(keep,'preserve');
  const credentials={password:'TEST_SECRET',access_key:'TEST_ACCESS_KEY',secret_key:'TEST_SECRET_KEY'};
  const run=()=>{fs.writeFileSync(config,JSON.stringify({secretAccessKey:credentials.secret_key}));return {status,stdout:'',stderr:'private output'};};
  const client=kopiaClient(c,config,path.join(root,'cache'),'example-mac',credentials,run,{});
  assert.throws(()=>client.connect(),/new_kopia_config_removed/);assert.equal(fs.existsSync(config),false);assert.equal(fs.readFileSync(keep,'utf8'),'preserve');
});

test('maintenance runs only after restore/unpin and failure retains staging',async t=>{
  const {c,dep}=fixture(t),events=[],original=dep.client;c.maintenance.enabled=true;
  dep.client=(...args)=>{const client=original(...args),restore=client.restore;client.restore=(...a)=>{restore(...a);events.push('restore');};client.unpin=()=>{events.push('unpin');return 'def456';};client.maintenance=()=>{events.push('maintenance');throw new Error('maintenance_failed');};return client;};
  await assert.rejects(runBackup(c,dep),/staging_and_lock_retained/);
  assert.deepEqual(events,['restore','unpin','maintenance']);assert.ok(fs.existsSync(path.join(c.staging_root,'backup.lock')));
});

test('native full maintenance requires exact owner and disabled automatic cycles; never force',t=>{
  const {root,c}=fixture(t),calls=[];c.maintenance.enabled=true;
  let info={owner:c.maintenance.owner,quick:{enabled:false},full:{enabled:false}};
  const run=(binary,args)=>{calls.push(args);return {status:0,stdout:JSON.stringify(info)};};
  const client=kopiaClient(c,path.join(root,'unused.config'),path.join(root,'cache'),'example-mac',{password:'TEST_SECRET',access_key:'TEST_ACCESS_KEY',secret_key:'TEST_SECRET_KEY'},run,{});
  client.maintenance();assert.ok(calls.at(-1).includes('--full'));assert.ok(calls.at(-1).includes('--safety=full'));assert.ok(!calls.flat().includes('--force'));
  for(const invalid of [{...info,owner:'other@host'},{...info,quick:{enabled:true}},{...info,full:{enabled:true}}]){info=invalid;const before=calls.length;assert.throws(()=>client.maintenance(),/maintenance_owner/);assert.equal(calls.length,before+1);}
  c.maintenance.enabled=false;assert.throws(()=>client.maintenance(),/not_enabled/);
});

test('real Kopia CLI snapshot, fresh-cache restore and changed-ID unpin', {skip:!process.env.READCUBE_KOPIA_TEST_BINARY},async t=>{
  const {root,c,dep}=fixture(t),binary=process.env.READCUBE_KOPIA_TEST_BINARY,password=randomBytes(32).toString('hex');
  const config=path.join(root,'setup.config'),repo=path.join(root,'repository');
  const common=['--config-file',config,'--no-persist-credentials','--no-use-keychain','--disable-file-logging','--disable-content-log','--no-progress'];
  const options={encoding:'utf8',env:{PATH:process.env.PATH,HOME:root,USER:'fixture',KOPIA_PASSWORD:password}};
  const call=args=>{const result=spawnSync(binary,[...common,...args],options);assert.equal(result.status,0,'fixture Kopia command failed (output suppressed)');return result.stdout;};
  call(['repository','create','filesystem','--path',repo,'--cache-directory',path.join(root,'setup-cache'),'--no-check-for-updates']);
  call(['maintenance','set','--enable-quick=false','--enable-full=false']);
  c.kopia_binary=binary;c.repository.unique_id=JSON.parse(call(['repository','status','--json'])).uniqueIDHex;
  c.maintenance.owner=JSON.parse(call(['maintenance','info','--json'])).owner;
  dep.credentials=()=>({password,access_key:'TEST_ACCESS_KEY',secret_key:'TEST_SECRET_KEY'});
  const localOnly=(exe,args,opts)=>{
    const index=args.indexOf('repository');
    if(index>=0&&args[index+1]==='connect'){
      // Only replace the transport in this disposable acceptance test.
      const cache=args[args.indexOf('--cache-directory')+1];
      args=[...args.slice(0,index),'repository','connect','filesystem','--path',repo,'--cache-directory',cache,'--no-check-for-updates','--no-enable-actions'];
    }
    return spawnSync(exe,args,opts);
  };
  dep.client=(...args)=>kopiaClient(...args,localOnly,{PATH:process.env.PATH,HOME:root,USER:'fixture'});
  const result=await runBackup(c,dep);assert.equal(result.status,'verified');assert.match(result.snapshot_id,/^[a-f0-9]+$/);
  const snapshots=JSON.parse(call(['snapshot','list',c.source_identity,'--all','--json']));
  assert.equal(snapshots.length,1);assert.equal(snapshots[0].id,result.snapshot_id);assert.equal(snapshots[0].rootEntry.obj,result.root_id);assert.ok(!snapshots[0].pins?.length);
});

// Exercise the real lifecycle wrapper inside runBackup, replacing only native commands
// and stopped-copy I/O. No launchd, credentials, network or production service is used.
for(const scenario of ['delayed','copy','combined','identity','inspection','pause','saved','readiness'])test(`wrapper-to-runBackup ${scenario}`,async t=>{
  const {c,dep,creates}=fixture(t);
  const d=JSON.parse(fs.readFileSync(c.deployment_config));
  const definition={Label:d.label,ProgramArguments:serviceArgs(d),WorkingDirectory:d.working_directory,KeepAlive:true,RunAtLoad:true};
  let stopped=false,absent=false,prints=0,reloads=0,copies=0,ready=false;
  const describe=()=>`state = running\narguments = {\n${serviceArgs(d).join('\n')}\n}\nworking directory = ${d.working_directory}\npid = 123\n`;
  const run=(exe,args)=>{
    if(exe.endsWith('plutil'))return {status:0,stdout:JSON.stringify(scenario==='saved'&&stopped?{...definition,Label:'other'}:definition)};
    if(exe.endsWith('sleep'))return {status:scenario==='pause'?1:0};
    if(args[0]==='bootout'){stopped=true;return {status:0};}
    if(args[0]==='bootstrap'){assert.ok(absent);reloads++;return {status:scenario==='combined'?5:0,stderr:'TEST_SECRET private path'};}
    if(!stopped)return {status:0,stdout:describe()};
    if(absent)return {status:113,stderr:'Could not find service'};
    prints++;
    assert.equal(copies,0);assert.equal(reloads,0);
    if(scenario==='inspection')return {status:1,stderr:'permission denied TEST_SECRET'};
    if(scenario==='identity')return {status:0,stdout:describe().replace(d.binary,'/another/service')};
    if(prints<=3)return {status:0,stdout:describe()};
    absent=true;return {status:113,stderr:'Could not find service'};
  };
  const original=dep.backup;
  dep.backup=(config,dest)=>backupService(config,dest,run,(...args)=>{
    assert.ok(absent);assert.equal(reloads,0);copies++;
    if(['copy','combined'].includes(scenario))throw new Error('TEST_SECRET raw copy failure');
    return original(...args);
  });
  const originalClient=dep.client;
  dep.client=(...args)=>{const client=originalClient(...args),create=client.create;client.create=(...a)=>{assert.ok(ready);return create(...a);};return client;};
  dep.waitForRestart=async()=>{assert.equal(reloads,1);assert.equal(creates(),0);if(scenario==='readiness')throw new Error('readiness_failed');ready=true;};
  if(scenario==='delayed'){
    assert.equal((await runBackup(c,dep)).status,'verified');assert.equal(prints,4);assert.equal(creates(),1);return;
  }
  await assert.rejects(runBackup(c,dep),/staging_and_lock_retained/);
  assert.equal(creates(),0);assert.ok(fs.existsSync(path.join(c.staging_root,'backup.lock')));
  assert.ok(fs.readdirSync(c.staging_root).some(name=>name.startsWith('run-')));
  const report=JSON.parse(fs.readFileSync(path.join(c.reports_root,fs.readdirSync(c.reports_root).find(f=>f.endsWith('attention-required.json')))));
  assert.doesNotMatch(JSON.stringify(report),/TEST_SECRET|raw copy failure/);
  if(['copy','combined'].includes(scenario)){
    assert.equal(report.service_outcomes.primary.category,'copy_failed');
    assert.deepEqual(report.service_outcomes.reload,{category:scenario==='combined'?'nonzero_exit':'succeeded',status:scenario==='combined'?5:0});
  }
  if(['identity','inspection','pause'].includes(scenario)){assert.equal(copies,0);assert.equal(reloads,0);assert.equal(report.service_outcomes.reload.category,'not_attempted');}
  if(scenario==='saved'){assert.equal(reloads,0);assert.equal(report.service_outcomes.reload.category,'saved_identity_changed');}
  const before=prints;await assert.rejects(runBackup(c,dep));assert.equal(prints,before);
});
