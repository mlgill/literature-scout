import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import {execFileSync} from 'node:child_process';
import {createHash} from 'node:crypto';
import {browserFiles,syncSharedAccess,verifySharedAccess} from '../skills/readcube-discovery-intake/scripts/shared-access.mjs';

function fixture(t){
  const root=fs.mkdtempSync(path.join(os.tmpdir(),'readcube-shared-access-'));t.after(()=>fs.rmSync(root,{recursive:true}));
  const source=path.join(root,'source'),skill=path.join(root,'skill');fs.mkdirSync(source);fs.mkdirSync(skill);
  const git=(...args)=>execFileSync('git',['-C',source,...args],{encoding:'utf8'}).trim();
  git('init','--quiet');git('remote','add','origin','git@github.com:mlgill/mlgill-agent-plugins.git');
  const payload=path.join(source,'plugins/agent-access');
  const manifest={schema:1,groups:{browser:browserFiles.map(f=>'skills/browser-access/'+f),credentials:['scripts/onepassword-reader.mjs']},files:{}};
  for(const file of [...manifest.groups.browser,...manifest.groups.credentials]){
    const bytes=`fixture for ${file}\n`;fs.mkdirSync(path.dirname(path.join(payload,file)),{recursive:true});fs.writeFileSync(path.join(payload,file),bytes);
    manifest.files[file]=createHash('sha256').update(bytes).digest('hex');
  }
  const save=()=>fs.writeFileSync(path.join(payload,'source-manifest.json'),JSON.stringify(manifest));
  const commit=()=>{git('add','.');git('-c','user.name=Fixture','-c','user.email=fixture@example.test','commit','--quiet','-m','Fixture payload');return git('rev-parse','HEAD');};
  save();return {source,skill,manifest,save,commit,sha:commit()};
}

test('bundled access policy matches its pinned browser-only payload',()=>{
  const skill=new URL('../skills/readcube-discovery-intake/',import.meta.url).pathname;
  assert.equal(verifySharedAccess(skill).files,4);
});
test('source sync uses committed bytes and excludes credential tooling',t=>{
  const f=fixture(t);fs.writeFileSync(path.join(f.source,'plugins/agent-access/skills/browser-access/SKILL.md'),'uncommitted change');
  assert.equal(syncSharedAccess(f.source,f.sha,f.skill).commit,f.sha);
  const root=path.join(f.skill,'references/agent-access');
  assert.equal(fs.readFileSync(path.join(root,'SKILL.md'),'utf8'),'fixture for skills/browser-access/SKILL.md\n');
  assert.equal(fs.existsSync(path.join(root,'scripts')),false);
  assert.equal(verifySharedAccess(f.skill).status,'verified');
  fs.appendFileSync(path.join(root,'references/browser-access.md'),'modified');
  assert.throws(()=>verifySharedAccess(f.skill),/shared_access_hash_mismatch/);
  assert.throws(()=>syncSharedAccess(f.source,f.sha,f.skill),/shared_access_hash_mismatch/);
});
test('source sync refuses extra policy files or invalid source hashes before writing',t=>{
  const f=fixture(t);f.manifest.groups.browser.push('scripts/onepassword-reader.mjs');f.save();
  assert.throws(()=>syncSharedAccess(f.source,f.commit(),f.skill),/shared_access_browser_group_mismatch/);
  assert.equal(fs.existsSync(path.join(f.skill,'references')),false);
  f.manifest.groups.browser.pop();f.manifest.files[f.manifest.groups.browser[0]]='0'.repeat(64);f.save();
  assert.throws(()=>syncSharedAccess(f.source,f.commit(),f.skill),/shared_access_source_hash_mismatch/);
  assert.equal(fs.existsSync(path.join(f.skill,'references')),false);
});
test('runtime verification refuses unexpected files and symbolic links',t=>{
  const f=fixture(t);syncSharedAccess(f.source,f.sha,f.skill);
  const root=path.join(f.skill,'references/agent-access'),extra=path.join(root,'unexpected');fs.writeFileSync(extra,'extra');
  assert.throws(()=>verifySharedAccess(f.skill),/unexpected_shared_access_file/);fs.unlinkSync(extra);
  fs.symlinkSync('SKILL.md',extra);
  assert.throws(()=>verifySharedAccess(f.skill),/shared_access_symlink_refused/);
});
