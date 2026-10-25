// Consume the reviewed browser-only payload from its immutable source commit.
// Runtime verification uses bundled files only; Git is needed only for source updates.
import fs from 'node:fs';
import path from 'node:path';
import {createHash} from 'node:crypto';
import {execFileSync} from 'node:child_process';
import {pathToFileURL} from 'node:url';

const repository='mlgill/mlgill-agent-plugins';
const sourceRoot='plugins/agent-access';
const prefix='skills/browser-access/';
export const browserFiles=['SKILL.md','references/browser-access.md','references/browser-access-tricks.md','references/browser-access-cases.md'];
const check=(ok,code)=>{if(!ok)throw new Error(code);};
const digest=value=>createHash('sha256').update(value).digest('hex');
const directory=skill=>path.join(skill,'references/agent-access');
function filesAt(root){
  const files=[];
  function visit(dir){for(const item of fs.readdirSync(dir,{withFileTypes:true})){
    check(!item.isSymbolicLink(),'shared_access_symlink_refused');
    const file=path.join(dir,item.name);
    if(item.isDirectory())visit(file);else{check(item.isFile(),'shared_access_file_required');files.push(path.relative(root,file));}
  }}
  visit(root);return files.sort();
}
export function verifySharedAccess(skill){
  check(path.isAbsolute(skill),'absolute_skill_directory_required');
  const root=directory(skill),lock=JSON.parse(fs.readFileSync(path.join(root,'source.json'),'utf8'));
  check(lock.schema===1&&lock.repository===repository&&lock.sourceRoot===sourceRoot&&
    /^[a-f0-9]{40}$/.test(lock.commit)&&/^[a-f0-9]{64}$/.test(lock.manifest_sha256)&&
    lock.files&&Object.keys(lock.files).sort().join('\n')===[...browserFiles].sort().join('\n'),'invalid_shared_access_lock');
  check(filesAt(root).join('\n')===[...browserFiles,'source.json'].sort().join('\n'),'unexpected_shared_access_file');
  for(const file of browserFiles)check(digest(fs.readFileSync(path.join(root,file)))===lock.files[file],'shared_access_hash_mismatch');
  return {status:'verified',repository,commit:lock.commit,files:browserFiles.length};
}
export function syncSharedAccess(source,commit,skill){
  check(path.isAbsolute(source)&&path.isAbsolute(skill)&&/^[a-f0-9]{40}$/.test(commit),'explicit_source_commit_and_skill_required');
  const git=(...args)=>execFileSync('git',['-C',source,...args],{encoding:'utf8'});
  check(['git@github.com:mlgill/mlgill-agent-plugins.git','https://github.com/mlgill/mlgill-agent-plugins.git'].includes(git('remote','get-url','origin').trim()),'shared_access_source_repository_mismatch');
  const read=file=>execFileSync('git',['-C',source,'show',`${commit}:${sourceRoot}/${file}`]);
  const manifestBytes=read('source-manifest.json'),manifest=JSON.parse(manifestBytes);
  check(manifest.schema===1&&Array.isArray(manifest.groups?.browser)&&
    [...manifest.groups.browser].sort().join('\n')===browserFiles.map(f=>prefix+f).sort().join('\n'),'shared_access_browser_group_mismatch');
  const payload=new Map();
  for(const file of browserFiles){
    const bytes=read(prefix+file);
    check(digest(bytes)===manifest.files?.[prefix+file],'shared_access_source_hash_mismatch');payload.set(file,bytes);
  }
  const root=directory(skill);
  if(fs.existsSync(root))verifySharedAccess(skill);
  const lock={schema:1,repository,sourceRoot,commit,manifest_sha256:digest(manifestBytes),
    files:Object.fromEntries([...payload].map(([file,bytes])=>[file,digest(bytes)]))};
  // All source and prior-copy checks finish before the first write.
  for(const [file,bytes] of payload){fs.mkdirSync(path.dirname(path.join(root,file)),{recursive:true});fs.writeFileSync(path.join(root,file),bytes);}
  fs.writeFileSync(path.join(root,'source.json'),JSON.stringify(lock,null,2)+'\n');
  return verifySharedAccess(skill);
}
if(process.argv[1]&&import.meta.url===pathToFileURL(path.resolve(process.argv[1])).href){
  try{
    const [command,...args]=process.argv.slice(2);
    check(command==='verify'&&args.length===1||command==='sync'&&args.length===3,'use_verify_skill_or_sync_source_commit_skill');
    console.log(JSON.stringify(command==='verify'?verifySharedAccess(args[0]):syncSharedAccess(...args)));
  }catch(error){console.error(error instanceof Error&&/^[a-z_]+$/.test(error.message)?error.message:'shared_access_verification_failed');process.exitCode=1;}
}
