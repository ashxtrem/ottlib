import { lstat, realpath } from 'node:fs/promises';
import { relative, resolve } from 'node:path';
import { fileIdentity, fileMtimeMs } from './fileIdentity.js';
import { isWithinRoot } from './walker.js';

export async function checkedFile(root: string, path: string) {
  const subpath = relative(resolve(root), resolve(path));
  if (!subpath || !isWithinRoot(root, path)) return undefined;
  try {
    const canonicalRoot = await realpath(root);
    const expected = resolve(canonicalRoot, subpath);
    const canonicalPath = await realpath(path);
    if (relative(expected, canonicalPath) !== '' || !isWithinRoot(canonicalRoot, canonicalPath)) return undefined;
    const details = await lstat(path, { bigint: true });
    if (!details.isFile()) return undefined;
    return {
      identity: fileIdentity(details), mtimeMs: fileMtimeMs(details), size: Number(details.size),
      singleLink: details.nlink === 1n
    };
  } catch {
    return undefined;
  }
}
