// One local acceptance entrypoint. No production credentials or library calls.
import fs from 'node:fs';
import path from 'node:path';
import {spawnSync} from 'node:child_process';
import {fileURLToPath} from 'node:url';
import {absolute,verifyBinary,newDirectory,writeNew,inventory,digest} from './deployment.mjs';
const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'../../../..');
const pkg=path.join(root,'plugins/readcube'),pilot=path.join(pkg,'pocketbase-pilot'),skill=path.join(pkg,'skills/readcube-discovery-intake');
const [binary,output,...extra]=process.argv.slice(2);
if(extra.length||!binary||!output)throw new Error('explicit_binary_and_new_private_output_directory_required');
absolute(binary);absolute(output);verifyBinary(binary);newDirectory(output);
const env={};for(const key of ['PATH','HOME','USER','LOGNAME','SHELL','LANG','LC_ALL','TERM','TMPDIR','TZ'])if(Object.hasOwn(process.env,key))env[key]=process.env[key];
env.READCUBE_TEST_POCKETBASE_BINARY=binary;env.READCUBE_TEST_COORDINATOR_DIRECTORY=path.join(skill,'scripts');
const tests=dir=>fs.readdirSync(dir).filter(n=>n.endsWith('.test.mjs')).sort().map(n=>path.join(dir,n));
const checks=[
  ['coordinator',process.execPath,['--test',...tests(path.join(skill,'scripts'))],root],
  ['machine-configuration',process.execPath,['--test','plugins/readcube/scripts/verify-machine-config.test.mjs'],root],
  ['pocketbase',process.execPath,['--test',...tests(path.join(pilot,'scripts'))],root],
  ['offline-migrations',process.execPath,[path.join(pilot,'scripts/offline-test.mjs'),'test-offline',binary],root],
  ['collectors-and-baseline',process.execPath,['--test','scripts/dimensions-pilot.test.ts','plugins/readcube/scripts/save-intake-baseline.test.mjs','plugins/readcube/scripts/install-discovery-skill.test.mjs'],root],
  ['ranking','uv',['run','plugins/readcube/scripts/test-discovery-rank.py'],root],
  ['legacy-feeds','uv',['run','plugins/readcube/scripts/test-discovery-feeds.py'],root],
  ['mcp-typecheck','npm',['run','check'],pkg],
  ['mcp-tests','npm',['test'],pkg],
  ['mcp-build','npm',['run','build'],pkg],
];
const results=[];
for(const [name,command,args,cwd]of checks){
  const result=spawnSync(command,args,{cwd,env,encoding:'utf8',maxBuffer:32*1024*1024});
  const log=String(result.stdout??'')+'\n'+String(result.stderr??'');
  writeNew(path.join(output,name+'.log'),log,0o600);
  const row={name,status:result.error?'launch-failed':result.status===0?'pass':'fail',exit_code:result.status,log_sha256:digest(log)};
  results.push(row);console.log(JSON.stringify(row));
  if(row.status!=='pass')break;
}
const source_files=[...inventory(pilot).map(r=>({...r,path:'plugins/readcube/pocketbase-pilot/'+r.path})),...inventory(skill).map(r=>({...r,path:'plugins/readcube/skills/readcube-discovery-intake/'+r.path}))];
source_files.push(...inventory(path.join(pkg,'config')).map(r=>({...r,path:'plugins/readcube/config/'+r.path})));
for(const relative of ['plugins/readcube/scripts/verify-machine-config.mjs','plugins/readcube/scripts/verify-machine-config.test.mjs']){const bytes=fs.readFileSync(path.join(root,relative));source_files.push({path:relative,bytes:bytes.length,sha256:digest(bytes)});}
for(const relative of ['scripts/dimensions-pilot.ts','scripts/dimensions-pilot.test.ts','plugins/readcube/scripts/discovery-rank.py','plugins/readcube/scripts/test-discovery-rank.py','plugins/readcube/scripts/discovery-feeds.py','plugins/readcube/scripts/test-discovery-feeds.py','plugins/readcube/scripts/save-intake-baseline.mjs','plugins/readcube/scripts/save-intake-baseline.test.mjs','plugins/readcube/scripts/install-discovery-skill.mjs','plugins/readcube/scripts/install-discovery-skill.test.mjs']){
  const bytes=fs.readFileSync(path.join(root,relative));source_files.push({path:relative,bytes:bytes.length,sha256:digest(bytes)});
}
source_files.sort((a,b)=>a.path.localeCompare(b.path));
const pass=results.length===checks.length&&results.every(r=>r.status==='pass');
writeNew(path.join(output,'verification.json'),JSON.stringify({schema_version:1,verified_at:new Date().toISOString(),status:pass?'pass':'fail',node:process.version,pocketbase_binary_sha256:digest(fs.readFileSync(binary)),results,source_files},null,2)+'\n',0o600);
if(!pass)process.exitCode=1;
