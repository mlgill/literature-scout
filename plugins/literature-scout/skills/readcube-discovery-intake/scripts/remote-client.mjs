// Offline verification of an explicitly selected remote discovery client.
// Never requests credentials, connects to PocketBase, or provisions local state.
import fs from 'node:fs';
import path from 'node:path';
import {createHash} from 'node:crypto';
import {pathToFileURL} from 'node:url';
import {validateWorkflowSettings} from './workflow-settings-schema.mjs';
import {loadTopicVocabulary} from './topic-vocabulary.mjs';
import {verifySharedAccess} from './shared-access.mjs';

const check=(ok,code)=>{if(!ok)throw new Error(code);};
const digest=bytes=>createHash('sha256').update(bytes).digest('hex');
function remoteOrigin(value){
  let url;try{url=new URL(value);}catch{throw new Error('explicit_remote_https_origin_required');}
  const host=url.hostname.replace(/\.$/,'');
  check(url.origin===value&&url.protocol==='https:'&&!url.username&&!url.password&&
    !['localhost','0.0.0.0','[::]','[::1]','[::ffff:0:0]'].includes(host)&&
    !host.endsWith('.localhost')&&!host.startsWith('127.')&&!/^\[::ffff:7f[0-9a-f]{2}:/.test(host),
  'explicit_remote_https_origin_required');
  return value;
}
export function verifyRemoteClient(skillDirectory,expectedServiceOrigin){
  check(typeof skillDirectory==='string'&&path.isAbsolute(skillDirectory),'absolute_installed_skill_required');
  remoteOrigin(expectedServiceOrigin);
  const settingsBytes=fs.readFileSync(path.join(skillDirectory,'workflow-settings.json'));
  const settings=JSON.parse(settingsBytes);
  check(settings?.workflow_state?.storage?.backend==='pocketbase','remote_pocketbase_backend_required');
  remoteOrigin(settings.workflow_state.storage.base_url);
  check(settings.workflow_state.storage.base_url===expectedServiceOrigin,'remote_service_origin_mismatch');
  validateWorkflowSettings(settings);
  loadTopicVocabulary(settings.topic_vocabulary_path,skillDirectory);
  const manifest=JSON.parse(fs.readFileSync(path.join(skillDirectory,'installation-manifest.json'),'utf8'));
  check(manifest.schema_version===1&&Array.isArray(manifest.source_files)&&manifest.source_files.length>0&&
    manifest.settings_sha256===digest(settingsBytes),'installed_client_manifest_mismatch');
  const seen=new Set();
  for(const file of manifest.source_files){
    check(typeof file.path==='string'&&!path.isAbsolute(file.path)&&path.normalize(file.path)===file.path&&
      !file.path.split(path.sep).includes('..')&&!seen.has(file.path),'invalid_installed_client_path');
    seen.add(file.path);
    const target=path.join(skillDirectory,file.path);
    check(fs.lstatSync(target).isFile()&&digest(fs.readFileSync(target))===file.sha256,'installed_client_source_mismatch');
  }
  for(const name of ['SKILL.md','scripts/pocketbase-store.mjs','scripts/onepassword-reader.mjs'])
    check(seen.has(name),'installed_client_resource_missing');
  verifySharedAccess(skillDirectory);
  for(const name of ['op_binary','security_binary']){
    const binary=settings.credential_reader[name];
    check(fs.statSync(binary).isFile(),'credential_executable_unavailable');
    fs.accessSync(binary,fs.constants.X_OK);
  }
  return {status:'verified',mode:'remote-client',source_files:seen.size,settings:'unchanged',
    credential_values_read:false,network_requests:0,service_started:false,connectivity:'not-tested'};
}
if(process.argv[1]&&import.meta.url===pathToFileURL(path.resolve(process.argv[1])).href){
  try{
    check(process.argv.length===4,'installed_skill_and_expected_service_origin_required');
    console.log(JSON.stringify(verifyRemoteClient(...process.argv.slice(2))));
  }catch(error){
    console.error(error instanceof Error&&/^[a-z_]+(?:: [a-z0-9_., ]+)?$/.test(error.message)?error.message:'remote_client_verification_failed; inspect local settings and installation');
    process.exitCode=1;
  }
}
