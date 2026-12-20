import { createHash } from 'node:crypto';
import type { BigIntStats } from 'node:fs';

export interface ScannedVersion { identity:string; size:number; mtimeMs:number }

export function versionKey({identity,size,mtimeMs}:ScannedVersion) {
  return createHash('sha256').update(JSON.stringify([identity,size,mtimeMs])).digest('hex');
}

export function matchesVersion(details:BigIntStats,version:ScannedVersion) {
  return details.isFile() && fileIdentity(details)===version.identity &&
    Number(details.size)===version.size && fileMtimeMs(details)===version.mtimeMs;
}

export function fileIdentity(details: BigIntStats): string | null {
  return details.ino === 0n ? null : [details.dev, details.ino, details.birthtimeNs].join(':');
}

export function fileMtimeMs(details: BigIntStats): number {
  return Number(details.mtimeNs / 1_000_000n) + Number(details.mtimeNs % 1_000_000n) / 1_000_000;
}
