import assert from 'node:assert/strict';
import { readdir } from 'node:fs/promises';
import test from 'node:test';
import { findMissingMigrations, REQUIRED_MIGRATIONS } from './preflight-migrations.ts';

test('preflight checklist matches the migration runner filenames', async () => {
  const names = (await readdir(new URL('../migrations/', import.meta.url)))
    .filter((name) => /^\d+_[a-z0-9_-]+\.sql$/.test(name))
    .sort();

  assert.deepEqual([...REQUIRED_MIGRATIONS], names);
  assert.deepEqual(findMissingMigrations(names), []);
});

test('preflight rejects missing migrations even when unrelated versions are present', () => {
  const missing = REQUIRED_MIGRATIONS[1];
  const applied = REQUIRED_MIGRATIONS.filter((migration) => migration !== missing);

  assert.deepEqual(findMissingMigrations([...applied, '0002_domain_constraints.sql']), [missing]);
  assert.deepEqual(findMissingMigrations([]), [...REQUIRED_MIGRATIONS]);
});
