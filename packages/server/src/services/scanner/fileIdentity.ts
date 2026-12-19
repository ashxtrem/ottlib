import type { BigIntStats } from 'node:fs';

export function fileIdentity(details: BigIntStats): string | null {
  return details.ino === 0n ? null : [details.dev, details.ino, details.birthtimeNs].join(':');
}

export function fileMtimeMs(details: BigIntStats): number {
  return Number(details.mtimeNs / 1_000_000n) + Number(details.mtimeNs % 1_000_000n) / 1_000_000;
}
