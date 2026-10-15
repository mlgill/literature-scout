import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {fileURLToPath} from 'node:url';
import test from 'node:test';
import {verificationChecks,verifyReproducibility} from './test-reproducibility.mjs';
const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'../../../..');

test('full gate requires an explicit Kopia binary before any output or PocketBase execution',()=>{
  const previous=process.env.READCUBE_KOPIA_TEST_BINARY;
  delete process.env.READCUBE_KOPIA_TEST_BINARY;
  try{assert.throws(()=>verifyReproducibility('/explicit/pocketbase','/explicit/new-output'),/normalized_absolute_path_required/);}
  finally{if(previous!==undefined)process.env.READCUBE_KOPIA_TEST_BINARY=previous;}
});

test('canonical verification builds the bundle before tests and covers every offline test directory',()=>{
  const checks=verificationChecks('/explicit/test/pocketbase');
  assert.deepEqual(checks.slice(0,3).map(([name])=>name),['mcp-typecheck','mcp-build','mcp-tests']);
  for(const [name,directory]of [['research-brief','plugins/readcube/skills/readcube-research-brief/scripts'],['coordinator','plugins/readcube/skills/readcube-discovery-intake/scripts'],['project-scripts','plugins/readcube/scripts'],['repository-scripts','scripts'],['pocketbase','plugins/readcube/pocketbase-pilot/scripts']]){
    const actual=checks.find(([label])=>label===name)[2].slice(1);
    const expected=fs.readdirSync(path.join(root,directory)).filter(file=>/\.test\.(?:mjs|ts)$/.test(file)).sort().map(file=>path.join(root,directory,file));
    assert.ok(expected.length>0);assert.deepEqual(actual,expected);
  }
  assert.equal(checks.find(([name])=>name==='offline-migrations')[2].at(-1),'/explicit/test/pocketbase');
  const python=checks.filter(([,command])=>command==='uv').map(([, ,args])=>path.basename(args.at(-1))).sort();
  assert.deepEqual(python,fs.readdirSync(path.join(root,'plugins/readcube/scripts')).filter(file=>/^test-.*\.py$/.test(file)).sort());
  const pkg=JSON.parse(fs.readFileSync(path.join(root,'plugins/readcube/package.json'),'utf8'));
  assert.equal(pkg.scripts.verify,'node pocketbase-pilot/scripts/test-reproducibility.mjs');
});
