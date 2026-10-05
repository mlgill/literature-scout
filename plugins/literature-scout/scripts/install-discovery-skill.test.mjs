import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {installSkill} from './install-discovery-skill.mjs';
function fixture(t){const root=fs.mkdtempSync(path.join(os.tmpdir(),'discovery-install-test-'));t.after(()=>fs.rmSync(root,{recursive:true}));fs.chmodSync(root,0o700);const source=path.join(root,'source'),dest=path.join(root,'installed'),backup=path.join(root,'previous'),settings=path.join(root,'settings.json');fs.mkdirSync(source,{mode:0o700});fs.writeFileSync(path.join(source,'SKILL.md'),'synthetic skill');fs.mkdirSync(path.join(source,'references'));fs.copyFileSync(new URL('../skills/readcube-discovery-intake/references/topic-vocabulary.json',import.meta.url),path.join(source,'references/topic-vocabulary.json'));const config=JSON.parse(fs.readFileSync(new URL('../skills/readcube-discovery-intake/workflow-settings.example.json',import.meta.url)));config.workflow_state.storage={backend:'files'};fs.writeFileSync(settings,JSON.stringify(config));return {root,source,dest,backup,settings};}
test('fresh install then upgrade retains exact old code and private configuration',t=>{
  const f=fixture(t);installSkill(f.source,f.dest,f.settings,f.backup);
  assert.equal(fs.existsSync(f.backup),false);
  fs.writeFileSync(path.join(f.source,'SKILL.md'),'updated skill');
  const result=installSkill(f.source,f.dest,path.join(f.dest,'workflow-settings.json'),f.backup);
  assert.equal(result.status,'verified');assert.equal(fs.readFileSync(path.join(f.backup,'SKILL.md'),'utf8'),'synthetic skill');
  assert.equal(fs.readFileSync(path.join(f.dest,'SKILL.md'),'utf8'),'updated skill');
  assert.deepEqual(fs.readFileSync(path.join(f.dest,'workflow-settings.json')),fs.readFileSync(f.settings));
  assert.throws(()=>installSkill(f.source,f.dest,f.settings,f.backup),/backup_must_be_new/);
});
test('unknown resources and invalid settings block before moving the installed skill',t=>{
  const f=fixture(t);installSkill(f.source,f.dest,f.settings,f.backup);fs.writeFileSync(path.join(f.dest,'user-file.txt'),'preserve');
  assert.throws(()=>installSkill(f.source,f.dest,f.settings,f.backup),/unexpected_installed_files/);
  assert.equal(fs.existsSync(f.backup),false);assert.equal(fs.readFileSync(path.join(f.dest,'user-file.txt'),'utf8'),'preserve');
});
test('explicit named machine config installs unchanged without reading credentials or runtime state',t=>{
  const f=fixture(t),settings=new URL('../config/example-mac/workflow.json',import.meta.url);
  installSkill(f.source,f.dest,settings.pathname,f.backup);
  assert.deepEqual(fs.readFileSync(path.join(f.dest,'workflow-settings.json')),fs.readFileSync(settings));
});
test('incomplete composition or missing taxonomy blocks before modifying an installation',t=>{
  const f=fixture(t);installSkill(f.source,f.dest,f.settings,f.backup);
  const config=JSON.parse(fs.readFileSync(f.settings));delete config.composition.metadata;
  fs.writeFileSync(f.settings,JSON.stringify(config));
  assert.throws(()=>installSkill(f.source,f.dest,f.settings,f.backup),/unknown_request_field|metadata/);
  assert.equal(fs.existsSync(f.backup),false);
  assert.equal(fs.readFileSync(path.join(f.dest,'SKILL.md'),'utf8'),'synthetic skill');
});
