// Explicit local installation. Preserve the previous skill in a new backup;
// never overwrite private settings or an unrelated installed resource.
import fs from 'node:fs';
import path from 'node:path';
import {pathToFileURL} from 'node:url';
import {inventory,copyTree,digest,writeNew,absolute,privateDirectory} from '../pocketbase-pilot/scripts/deployment.mjs';
import {validateStorage} from '../skills/readcube-discovery-intake/scripts/pocketbase-store.mjs';
import {validateDiscovery} from '../skills/readcube-discovery-intake/scripts/discovery-window.mjs';
import {unreplacedPlaceholders} from '../skills/readcube-discovery-intake/scripts/workflow-settings-schema.mjs';
import {validateComposition} from '../skills/readcube-discovery-intake/scripts/workflow-request.mjs';
import {loadTopicVocabulary} from '../skills/readcube-discovery-intake/scripts/topic-vocabulary.mjs';
const check=(ok,code)=>{if(!ok)throw new Error(code);};
export function installSkill(source,destination,settingsPath,backup){
  [source,destination,settingsPath,backup].forEach(absolute);
  check(source!==destination&&!destination.startsWith(source+path.sep)&&!backup.startsWith(destination+path.sep)&&backup!==destination,'independent_install_paths_required');
  check(!fs.existsSync(backup),'backup_must_be_new');privateDirectory(path.dirname(backup));
  const parent=fs.lstatSync(path.dirname(destination));check(parent.isDirectory()&&!parent.isSymbolicLink()&&parent.uid===process.getuid()&&(parent.mode&0o022)===0,'owned_install_parent_required');
  const settingsBytes=fs.readFileSync(settingsPath),settings=JSON.parse(settingsBytes);
  const left=unreplacedPlaceholders(settings);check(left.length===0,`placeholder_not_replaced: ${left.join(', ')}`);
  validateDiscovery(settings);validateComposition(settings);validateStorage(settings);
  loadTopicVocabulary(settings.topic_vocabulary_path,source);
  check(settings.credential_reader&&['op_binary','security_binary'].every(k=>typeof settings.credential_reader[k]==='string'&&path.isAbsolute(settings.credential_reader[k]))&&typeof settings.credential_reader.keychain_service==='string'&&settings.credential_reader.keychain_service,'explicit_credential_reader_required');
  const sources=inventory(source);check(sources.some(f=>f.path==='SKILL.md')&&!sources.some(f=>f.path==='workflow-settings.json'),'source_skill_with_no_private_settings_required');
  const existed=fs.existsSync(destination);
  if(existed){
    const allowed=new Set([...sources.map(f=>f.path),'workflow-settings.json','installation-manifest.json']);
    check(inventory(destination).every(f=>allowed.has(f.path)),'unexpected_installed_files_preserve_and_review');
  }
  const staging=fs.mkdtempSync(path.join(path.dirname(destination),'.discovery-install-'));fs.chmodSync(staging,0o700);
  const stagedSkill=path.join(staging,'skill');copyTree(source,stagedSkill);
  writeNew(path.join(stagedSkill,'workflow-settings.json'),settingsBytes,0o600);
  const manifest={schema_version:1,installed_at:new Date().toISOString(),source,source_files:sources,settings_sha256:digest(settingsBytes),previous_installation:existed?backup:null};
  writeNew(path.join(stagedSkill,'installation-manifest.json'),JSON.stringify(manifest,null,2)+'\n',0o600);
  if(existed){fs.renameSync(destination,backup);fs.chmodSync(backup,0o700);}
  try{fs.renameSync(stagedSkill,destination);}catch(error){if(existed)fs.renameSync(backup,destination);throw error;}
  fs.rmdirSync(staging); // Known empty staging directory only.
  const installed=inventory(destination).filter(f=>!['workflow-settings.json','installation-manifest.json'].includes(f.path));
  check(JSON.stringify(installed)===JSON.stringify(sources),'installed_source_mismatch');
  check(digest(fs.readFileSync(path.join(destination,'workflow-settings.json')))===digest(settingsBytes),'installed_settings_mismatch');
  return {status:'verified',source_files:sources.length,previous_installation:manifest.previous_installation,destination};
}
if(process.argv[1]&&import.meta.url===pathToFileURL(path.resolve(process.argv[1])).href){try{check(process.argv.length===6,'four_absolute_paths_required');console.log(JSON.stringify(installSkill(...process.argv.slice(2))));}catch(error){console.error(error instanceof Error&&/^[a-z_]+(?:: [a-z0-9_., ]+)?$/.test(error.message)?error.message:'skill_install_failed; inspect preserved directories');process.exitCode=1;}}
