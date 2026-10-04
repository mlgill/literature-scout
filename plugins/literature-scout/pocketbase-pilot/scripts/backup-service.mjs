// Briefly unload one verified LaunchAgent, take a stopped copy, and reload it.
// No force kills, retries, database replacement, or credential operations.
import fs from 'node:fs';
import path from 'node:path';
import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {pathToFileURL} from 'node:url';
import {validateConfig,serviceArgs,backupStopped,absolute,privateDirectory} from './deployment.mjs';
const check=(ok,code)=>{if(!ok)throw new Error(code);};
export function backupService(config,destination,run,backup){
  const c=validateConfig(config);absolute(destination);privateDirectory(path.dirname(destination));
  check(!fs.existsSync(destination),'backup_destination_exists');
  const parsed=run('/usr/bin/plutil',['-convert','json','-o','-',c.plist],{encoding:'utf8'});
  check(!parsed.error&&parsed.status===0,'launchagent_read_failed');
  const definition=JSON.parse(parsed.stdout);
  assert.deepEqual(definition.ProgramArguments,serviceArgs(c),'launchagent_arguments_mismatch');
  check(definition.Label===c.label&&definition.WorkingDirectory===c.working_directory&&definition.KeepAlive===true&&definition.RunAtLoad===true,'launchagent_identity_mismatch');
  const target=`gui/${c.uid}/${c.label}`;
  const active=run('/bin/launchctl',['print',target],{encoding:'utf8'});
  check(!active.error&&active.status===0&&/state = running/.test(active.stdout),'expected_running_service_required');
  const argumentsBlock=active.stdout.match(/^\s*arguments = \{\r?\n([\s\S]*?)^\s*\}/m);
  check(argumentsBlock!==null,'loaded_launchagent_arguments_unavailable');
  assert.deepEqual(argumentsBlock[1].split(/\r?\n/).map(line=>line.trim()).filter(Boolean),serviceArgs(c),'loaded_launchagent_arguments_mismatch');
  const working=active.stdout.match(/^\s*working directory = (.+)$/m);
  check(working!==null&&working[1].trim()===c.working_directory,'loaded_launchagent_working_directory_mismatch');
  const stopped=run('/bin/launchctl',['bootout',target],{encoding:'utf8'});
  check(!stopped.error&&stopped.status===0,'service_stop_failed_check_status_before_retry');
  let result,problem;
  try{result=backup(c,destination);}catch(error){problem=error;}
  finally{
    const restarted=run('/bin/launchctl',['bootstrap',`gui/${c.uid}`,c.plist],{encoding:'utf8'});
    check(!restarted.error&&restarted.status===0,'service_restart_failed_manual_attention_required');
  }
  if(problem)throw new Error('backup_failed_service_reload_dispatched_verify_health');
  return {...result,service_reload:'dispatched',health:'requires_readback'};
}
if(process.argv[1]&&import.meta.url===pathToFileURL(path.resolve(process.argv[1])).href){
  try{check(process.argv.length===4,'deployment_config_and_new_backup_required');console.log(JSON.stringify(backupService(JSON.parse(fs.readFileSync(absolute(process.argv[2]),'utf8')),absolute(process.argv[3]),spawnSync,backupStopped)));}
  catch(error){console.error(error instanceof Error&&/^[a-z_]+$/.test(error.message)?error.message:'backup_preflight_failed');process.exitCode=1;}
}
