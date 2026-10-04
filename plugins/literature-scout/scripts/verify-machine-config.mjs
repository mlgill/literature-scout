// Read-only validation of the named Mac configuration. Never reads credentials.
import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath,pathToFileURL} from 'node:url';
const directory=fileURLToPath(new URL('../config/example-mac/',import.meta.url));
const check=(ok,code)=>{if(!ok)throw new Error(code);};
const literal=value=>input=>input===value;
const oneOf=values=>input=>values.includes(input);
const reference=input=>typeof input==='string'&&/^[a-z0-9]{26}$/.test(input);
const absolute=input=>typeof input==='string'&&path.isAbsolute(input)&&path.normalize(input)===input;
const text=input=>typeof input==='string'&&input.trim().length>0;
const origin=input=>{try{const u=new URL(input);return !u.username&&!u.password&&u.origin===input&&(u.protocol==='https:'||(u.protocol==='http:'&&['127.0.0.1','localhost'].includes(u.hostname)));}catch{return false;}};
function object(fields){return input=>input!==null&&typeof input==='object'&&!Array.isArray(input)&&Object.keys(input).length===Object.keys(fields).length&&Object.entries(fields).every(([key,valid])=>Object.hasOwn(input,key)&&valid(input[key]));}
const array=valid=>input=>Array.isArray(input)&&input.length>0&&input.every(valid);
const bool=input=>typeof input==='boolean';
const workflowSchema=object({
  schema_version:literal(1),discovery:object({lookback_months:n=>Number.isSafeInteger(n)&&n>0}),
  downloads:object({history:absolute,allowed_methods:array(oneOf(['direct','playwright-headless','playwright-visible','desktop'])),desktop_requires_explicit_request:bool,desktop_policy:literal('last_resort_for_authorized_paper_downloads')}),
  workflow_state:object({storage:object({backend:literal('pocketbase'),base_url:origin,auth_collection:literal('discovery_workflows'),onepassword_vault_id:reference,onepassword_item_id:reference,identity_field:literal('username'),password_field:literal('password')}),profile:absolute,history:absolute,runs:absolute,accepted_baseline:absolute}),
  intake:object({import_relevant_open_access_on_requested_run:bool,attach_available_open_access_documents:bool,non_open_access_mode:literal('bibliographic_only_no_purchase')}),
  scite_recommendations:object({onepassword_vault_id:reference,onepassword_item_id:reference,credential_field:literal('credential'),required_title_capability:literal('Recommend')}),
  acquisition:object({provider:literal('article-galaxy'),allow_paid_acquisition:bool,require_purchase_confirmation:bool}),
  credential_reader:object({op_binary:absolute,security_binary:absolute,keychain_service:literal('readcube-vault-reader')}),
});
const deploymentSchema=object({schema_version:literal(1),provision:absolute,binary:absolute,data:absolute,hooks:absolute,migrations:absolute,public:absolute,logs:absolute,working_directory:absolute,plist:absolute,settings:absolute,skill_directory:absolute,uid:n=>Number.isSafeInteger(n)&&n>=0,port:n=>Number.isInteger(n)&&n>=1024&&n<=65535,label:s=>typeof s==='string'&&/^[a-zA-Z][a-zA-Z0-9.-]+$/.test(s),origins:array(origin),additional_state:array(object({name:s=>typeof s==='string'&&/^[a-z][a-z0-9-]+$/.test(s),path:absolute}))});
const provisionSchema=object({schema_version:literal(1),vault_id:reference,admin_item_id:reference,op_binary:absolute,email:s=>typeof s==='string'&&/^[^\s@]+@[^\s@]+$/.test(s),workflow_title:text,base_url:origin,tailnet_url:origin});
function noSecretMaterial(value){
  if(typeof value==='string')return !/(?:ops_|Bearer\s|-----BEGIN [A-Z ]*PRIVATE KEY|eyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.)/.test(value);
  if(value&&typeof value==='object')return Object.values(value).every(noSecretMaterial);
  return true;
}
export function validateMachineConfig(config){
  check(object({workflow:workflowSchema,deployment:deploymentSchema,provision:provisionSchema})(config),'unexpected_or_invalid_config_field');
  check(noSecretMaterial(config),'secret_material_not_allowed');
  const {workflow:w,deployment:d,provision:p}=config;
  check(w.workflow_state.storage.base_url===`http://127.0.0.1:${d.port}`&&p.base_url===w.workflow_state.storage.base_url,'config_endpoint_drift');
  check(d.origins.includes(p.base_url)&&d.origins.includes(p.tailnet_url),'config_origin_drift');
  check(w.workflow_state.storage.onepassword_vault_id===p.vault_id&&w.scite_recommendations.onepassword_vault_id===p.vault_id&&w.credential_reader.op_binary===p.op_binary,'config_credential_reference_drift');
  check(d.settings===path.join(d.skill_directory,'workflow-settings.json')&&d.provision===path.join(d.working_directory,'provision.local.json'),'config_runtime_path_drift');
  check(new Set(d.additional_state.map(s=>s.name)).size===d.additional_state.length,'duplicate_state_directory');
  for(const source of [w.workflow_state.runs,w.workflow_state.history,w.downloads.history,w.workflow_state.accepted_baseline])check(d.additional_state.filter(s=>source===s.path||source.startsWith(s.path+path.sep)).length===1,'config_state_backup_drift');
  return config;
}
export function readAuthoritativeConfig(){return validateMachineConfig(Object.fromEntries(['workflow','deployment','provision'].map(name=>[name,JSON.parse(fs.readFileSync(path.join(directory,name+'.json'),'utf8'))])));}
export function assertRuntimeBytes(expected,actual){
  check(['workflow','deployment','provision'].every(name=>Buffer.isBuffer(expected[name])&&Buffer.isBuffer(actual[name])&&expected[name].equals(actual[name])),'runtime_config_drift');
}
export function verifyRuntimeConfig(){
  const config=readAuthoritativeConfig(),d=config.deployment;
  const runtime={workflow:d.settings,deployment:path.join(d.working_directory,'deployment.local.json'),provision:d.provision};
  assertRuntimeBytes(Object.fromEntries(Object.keys(runtime).map(name=>[name,fs.readFileSync(path.join(directory,name+'.json'))])),Object.fromEntries(Object.entries(runtime).map(([name,file])=>[name,fs.readFileSync(file)])));
  return {status:'verified',machine:'example-mac',config_files:3,comparison:'byte_exact',credential_values_read:false};
}
if(process.argv[1]&&import.meta.url===pathToFileURL(path.resolve(process.argv[1])).href){
  try{check(process.argv.length===3&&process.argv[2]==='check-runtime','explicit_check_runtime_command_required');console.log(JSON.stringify(verifyRuntimeConfig()));}catch{console.error('machine_config_verification_failed; inspect named configuration and runtime copies privately');process.exitCode=1;}
}
