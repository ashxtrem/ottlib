import { constants } from 'node:fs';
import { access, realpath, stat } from 'node:fs/promises';
import { homedir } from 'node:os';
import { posix, win32 } from 'node:path';
import type { AskProviderId } from '@ottlib/shared/ask';
import { cliEnvironment, cliHomeVariables, cliNames } from '../../config/askCli.js';
import { ProviderError } from './RecommendationProvider.js';

type Platform = 'win32' | 'linux' | 'darwin';
const platforms = { win32: 'pc-windows-msvc', linux: 'unknown-linux-musl', darwin: 'apple-darwin' };

/** The executable is selected by the server's installation environment, never by HTTP input. */
export function cliCandidates(
  id: AskProviderId, paths: string, home: string, platform: Platform, arch: string, localAppData?: string
): string[] {
  const windows = platform === 'win32';
  const path = windows ? win32 : posix;
  const file = cliNames[id] + (windows ? '.exe' : '');
  const dirs = new Set([...paths.split(path.delimiter), path.join(home, '.local', 'bin')]);
  if (id === 'antigravity' && windows) {
    dirs.add(path.join(localAppData ?? path.join(home, 'AppData', 'Local'), 'agy', 'bin'));
  }
  const candidates: string[] = [];
  for (const raw of dirs) {
    const dir = raw.trim().replace(/^"([^"]+)"$/, '$1');
    if (!path.isAbsolute(dir) || (windows && !/^[A-Z]:[\\/]/i.test(dir))) continue;
    candidates.push(path.join(dir, file));
    if (id !== 'codex' || !['arm64', 'x64'].includes(arch)) continue;
    // npm's script shims are not executable with shell:false on Windows. Find the bundled native binary.
    const target = (arch === 'arm64' ? 'aarch64' : 'x86_64') + '-' + platforms[platform];
    const pkg = 'codex-' + platform + '-' + arch;
    const roots = windows ? [dir] : [path.resolve(dir, '../lib'), path.resolve(dir, '..')];
    for (const root of roots) {
      const modules = path.join(root, 'node_modules', '@openai');
      const codex = path.join(modules, 'codex');
      for (const base of [path.join(codex, 'node_modules', '@openai', pkg), path.join(modules, pkg), codex]) {
        const targetDir = path.join(base, 'vendor', target);
        candidates.push(path.join(targetDir, 'bin', file), path.join(targetDir, 'codex', file));
      }
    }
  }
  return [...new Set(candidates)];
}

export async function discoverCli(id: AskProviderId): Promise<string> {
  const platform = process.platform;
  if (platform !== 'win32' && platform !== 'darwin' && platform !== 'linux') throw new ProviderError('unavailable');
  const candidates = cliCandidates(id, process.env.PATH ?? '', homedir(), platform, process.arch, process.env.LOCALAPPDATA);
  for (const candidate of candidates) {
    try {
      const resolved = await realpath(candidate);
      if (platform === 'win32' && (!/^[A-Z]:\\/i.test(resolved) || !/\.exe$/i.test(resolved))) continue;
      if (/\.(?:ps1|bat|cmd|sh|c?js|mjs)$/i.test(resolved)) continue;
      if (!(await stat(resolved)).isFile()) continue;
      await access(resolved, constants.X_OK);
      return resolved;
    } catch { /* Missing or inaccessible candidates may precede a usable native installation. */ }
  }
  throw new ProviderError('not_installed');
}

/** Preserve only native login locations and OS essentials. Omit credentials and scripting/loader overrides. */
export function childEnvironment(id: AskProviderId, dir: string, source: NodeJS.ProcessEnv = process.env): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = {
    CI: '1', NO_COLOR: '1', TERM: 'dumb', TMPDIR: dir, TEMP: dir, TMP: dir,
    PATH: process.platform === 'win32' ? win32.join(source.SystemRoot ?? 'C:\\Windows', 'System32') : '/usr/bin:/bin'
  };
  for (const key of [...cliEnvironment, ...cliHomeVariables[id]]) {
    const value = source[key];
    if (value) env[key] = value;
  }
  if (id === 'claude') {
    env.DISABLE_AUTOUPDATER = '1';
    env.CLAUDE_CODE_SAFE_MODE = '1';
    env.CLAUDE_CODE_DISABLE_ARTIFACT = '1';
    env.CLAUDE_CODE_ARTIFACT_AUTO_OPEN = '0';
    env.CLAUDE_CODE_DISABLE_NONESSENTIAL_TRAFFIC = '1';
    env.CLAUDE_CODE_SKIP_PROMPT_HISTORY = '1';
  }
  return env;
}
