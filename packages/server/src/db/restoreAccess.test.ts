import Database from 'better-sqlite3';
import { copyFileSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, expect, it } from 'vitest';
import { backupsDir } from './backupFile.js';
import { createDatabase, migrateThrough24 } from './db.js';
import { applyPendingRestore, RESTORE_MARKER } from './restorePending.js';
import { rotateEpoch } from './migrations/027_catalog.js';
import { AccessPinRepository } from '../repositories/accessPinRepository.js';
import { AuthSessionRepository } from '../repositories/authSessionRepository.js';
import { ProfileSessionRepository } from '../repositories/profileSessionRepository.js';
import { ProfileRepository } from '../repositories/profileRepository.js';

const roots: string[] = [];
function directory() {
  const root = mkdtempSync(join(tmpdir(), 'ottlib-restore-access-'));
  roots.push(root);
  return root;
}
afterEach(() => roots.splice(0).forEach(root => rmSync(root, { recursive: true, force: true })));

const pin = { pinHash: 'stored-pin-hash', streamSecret: 'a'.repeat(64) };
function seed(db: Database.Database) {
  const owner = new ProfileRepository(db).getOwner()!.id;
  new AccessPinRepository(db).set(pin);
  new AuthSessionRepository(db).add('device');
  new ProfileSessionRepository(db).create('viewer', owner, null);
}

function check(path: string, revoked: boolean) {
  const db = new Database(path, { readonly: true });
  try {
    expect(new AuthSessionRepository(db).exists('device')).toBe(!revoked);
    expect(!!new ProfileSessionRepository(db).find('viewer')).toBe(!revoked);
    const current = new AccessPinRepository(db).get()!;
    expect(current.pinHash).toBe(pin.pinHash);
    expect(current.streamSecret).toMatch(/^[a-f0-9]{64}$/);
    expect(current.streamSecret === pin.streamSecret).toBe(!revoked);
    return current.streamSecret;
  } finally { db.close(); }
}

it.each(['legacy', 'current'])('revokes restored %s credentials without modifying the backup or PIN', version => {
  const root = directory();
  const live = join(root, 'library.sqlite');
  const db = version === 'legacy' ? new Database(live) : createDatabase(root);
  try {
    if (version === 'legacy') migrateThrough24(db);
    seed(db);
  } finally { db.close(); }

  mkdirSync(backupsDir(root), { recursive: true });
  const name = 'manual-20260101-120000.sqlite';
  const backup = join(backupsDir(root), name);
  copyFileSync(live, backup);
  writeFileSync(join(root, RESTORE_MARKER), JSON.stringify({ name }));
  expect(applyPendingRestore(root)).toBe(name);
  const rotated = check(live, true);
  check(backup, false);
  createDatabase(root).close();
  expect(check(live, true)).toBe(rotated);
});

it('preserves credentials during upgrade and restart but revokes them on a detected clone', () => {
  const root = directory();
  const path = join(root, 'library.sqlite');
  const legacy = new Database(path);
  try { migrateThrough24(legacy); seed(legacy); } finally { legacy.close(); }
  createDatabase(root).close();
  check(path, false);
  createDatabase(root).close();
  check(path, false);

  const clone = directory();
  const copy = join(clone, 'library.sqlite');
  copyFileSync(path, copy);
  createDatabase(clone).close();
  const rotated = check(copy, true);
  createDatabase(clone).close();
  expect(check(copy, true)).toBe(rotated);
  check(path, false);
});

it('rolls back session invalidation and epoch changes if secret rotation fails', () => {
  const root = directory();
  const path = join(root, 'library.sqlite');
  const db = createDatabase(root);
  const epoch = db.prepare('SELECT epoch FROM installation_state').pluck().get();
  try {
    seed(db);
    db.exec("CREATE TRIGGER reject_rotation BEFORE UPDATE ON access_pin BEGIN SELECT RAISE(ABORT, 'blocked'); END");
  } finally { db.close(); }
  expect(() => rotateEpoch(path)).toThrow('blocked');
  check(path, false);
  const reopened = new Database(path, { readonly: true });
  try { expect(reopened.prepare('SELECT epoch FROM installation_state').pluck().get()).toBe(epoch); }
  finally { reopened.close(); }
});
