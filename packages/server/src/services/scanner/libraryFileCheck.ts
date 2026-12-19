import { lstatSync, realpathSync, type BigIntStats } from 'node:fs';
import { lstat, realpath } from 'node:fs/promises';
import { relative, resolve } from 'node:path';
import { fileIdentity, fileMtimeMs } from './fileIdentity.js';
import { isWithinRoot } from './walker.js';

function fileVersion(details: BigIntStats) {
  if (!details.isFile()) return undefined;
  return {
    identity: fileIdentity(details), mtimeMs: fileMtimeMs(details), size: Number(details.size),
    singleLink: details.nlink === 1n
  };
}

function canonicalMatch(root: string, subpath: string, path: string): boolean {
  return relative(resolve(root, subpath), path) === '' && isWithinRoot(root, path);
}

export function checkedFileSync(root: string, path: string) {
  const subpath = relative(resolve(root), resolve(path));
  if (!subpath || !isWithinRoot(root, path)) return undefined;
  try {
    if (!canonicalMatch(realpathSync(root), subpath, realpathSync(path))) return undefined;
    return fileVersion(lstatSync(path, { bigint: true }));
  } catch {
    return undefined;
  }
}

export async function checkedFile(root: string, path: string) {
  const subpath = relative(resolve(root), resolve(path));
  if (!subpath || !isWithinRoot(root, path)) return undefined;
  try {
    if (!canonicalMatch(await realpath(root), subpath, await realpath(path))) return undefined;
    return fileVersion(await lstat(path, { bigint: true }));
  } catch {
    return undefined;
  }
}
