import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';
import { spawnFixtureServer } from './fixture-server.mjs';

test('fixture server rejects an actual database without a superuser before spawning', t => {
  const data = fs.mkdtempSync(path.join(os.tmpdir(), 'readcube-empty-admin-'));
  t.after(() => fs.rmSync(data, { recursive: true }));
  const database = new DatabaseSync(path.join(data, 'data.db'));
  database.exec('CREATE TABLE _superusers (id TEXT PRIMARY KEY)');
  database.close();
  // An invalid executable would fail differently if the spawn were reached.
  assert.throws(() => spawnFixtureServer('/nonexistent-fixture-server', ['serve'], {}, data),
    /fixture_superuser_required_before_serve/);
});
