import { access, readFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { isAbsolute, relative } from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { cliBounds } from '../../config/askCli.js';
import { childEnvironment, cliCandidates } from './cliDiscovery.js';
import { capture, launchOptions, openCli } from './cliProcess.js';
import { nativeRuntime } from './cliSupport.js';
import { signal } from './fakeCli.js';

describe('native CLI discovery', () => {
  it('keeps operator confirmation local to one provider and ignores the old global switch', () => {
    try {
      vi.stubEnv('OTTLIB_ASK_INCLUDED_ONLY', '1');
      vi.stubEnv('OTTLIB_ASK_CLAUDE_INCLUDED_ONLY', undefined);
      vi.stubEnv('OTTLIB_ASK_ANTIGRAVITY_INCLUDED_ONLY', undefined);
      expect(nativeRuntime.includedOnly('claude')).toBe(false);
      expect(nativeRuntime.includedOnly('antigravity')).toBe(false);
      vi.stubEnv('OTTLIB_ASK_CLAUDE_INCLUDED_ONLY', '1');
      expect(nativeRuntime.includedOnly('claude')).toBe(true);
      expect(nativeRuntime.includedOnly('antigravity')).toBe(false);
      vi.stubEnv('OTTLIB_ASK_CLAUDE_INCLUDED_ONLY', '0');
      vi.stubEnv('OTTLIB_ASK_ANTIGRAVITY_INCLUDED_ONLY', '1');
      expect(nativeRuntime.includedOnly('claude')).toBe(false);
      expect(nativeRuntime.includedOnly('antigravity')).toBe(true);
    } finally { vi.unstubAllEnvs(); }
  });

  it('finds npm native Codex in paths with spaces and ignores relative folders, shares and script shims', () => {
    const candidates = cliCandidates('codex', '.;bin;C:relative;\\\\host\\share;"C:\\Program Files\\npm"', 'D:\\User', 'win32', 'x64');
    expect(candidates[0]).toBe('C:\\Program Files\\npm\\codex.exe');
    expect(candidates).toContain('C:\\Program Files\\npm\\node_modules\\@openai\\codex\\node_modules\\@openai\\' +
      'codex-win32-x64\\vendor\\x86_64-pc-windows-msvc\\bin\\codex.exe');
    expect(candidates.every(path => /^[CD]:\\.*codex\.exe$/.test(path))).toBe(true);
    expect(candidates.join(' ')).not.toMatch(/relative|host|\.cmd|\.bat|\.ps1/);
  });

  it('includes native Unix and Windows per-user installation paths', () => {
    expect(cliCandidates('claude', '/opt/tools', '/home/user', 'linux', 'x64'))
      .toEqual(['/opt/tools/claude', '/home/user/.local/bin/claude']);
    expect(cliCandidates('antigravity', '', 'D:\\User', 'win32', 'arm64')).toContain('D:\\User\\AppData\\Local\\agy\\bin\\agy.exe');
    expect(cliCandidates('codex', '/usr/local/bin', '/home/user', 'darwin', 'arm64').join(' '))
      .toContain('codex-darwin-arm64/vendor/aarch64-apple-darwin/bin/codex');
  });

  it('passes only native login locations and OS essentials to the selected CLI', () => {
    const source = {
      HOME: '/user', CODEX_HOME: '/codex', CLAUDE_CONFIG_DIR: '/claude', SECRET: 'secret',
      OPENAI_API_KEY: 'secret', CODEX_API_KEY: 'secret', ANTHROPIC_API_KEY: 'secret', GEMINI_API_KEY: 'secret',
      GOOGLE_APPLICATION_CREDENTIALS: 'secret', ANTHROPIC_BASE_URL: 'secret', OPENAI_BASE_URL: 'secret',
      HTTPS_PROXY: 'secret', PATH: 'secret', NODE_OPTIONS: 'secret', LD_PRELOAD: 'secret', BASH_ENV: 'secret'
    };
    const env = childEnvironment('codex', '/temporary', source);
    expect(env).toMatchObject({ HOME: '/user', CODEX_HOME: '/codex', TEMP: '/temporary', CI: '1' });
    expect(env.CLAUDE_CONFIG_DIR).toBeUndefined();
    expect(JSON.stringify(env)).not.toContain('secret');
    expect(childEnvironment('claude', '/temporary', source)).toMatchObject({
      CLAUDE_CONFIG_DIR: '/claude', CLAUDE_CODE_SAFE_MODE: '1', DISABLE_AUTOUPDATER: '1'
    });
    expect(childEnvironment('claude', '/temporary', source).CODEX_HOME).toBeUndefined();
    expect(launchOptions('codex', '/temporary')).toMatchObject({
      windowsHide: true, shell: false, detached: process.platform !== 'win32', stdio: ['pipe', 'pipe', 'pipe']
    });
  });
});

// Test programs are fixed, console-free Node children. No installed provider or native shell is invoked.
const child = (source: string, stop = signal) => openCli('codex', process.execPath, ['-e', source], stop);

describe('private bounded pipes', () => {
  it('frames fragmented UTF-8, blank lines and an unterminated last record and removes each private working folder', async () => {
    const first = await child(
      "const bytes = Buffer.from('film 🎥\\r\\n\\nlast'); process.stdout.write(bytes.subarray(0, 6));" +
      "setTimeout(() => process.stdout.end(bytes.subarray(6)), 50)"
    );
    const second = await child("process.stdout.write('another')");
    try {
      expect(second.cwd).not.toBe(first.cwd);
      const path = relative(tmpdir(), first.cwd);
      expect(isAbsolute(path)).toBe(false);
      expect(path).toMatch(/^ottlib-ask-[a-zA-Z0-9]+$/);
      expect(await first.lines.next()).toEqual({ done: false, value: 'film 🎥' });
      expect(await first.lines.next()).toEqual({ done: false, value: 'last' });
      expect((await first.lines.next()).done).toBe(true);
    } finally { await Promise.all([first.close(), second.close()]); }
    await expect(access(first.cwd)).rejects.toThrow();
    await expect(access(second.cwd)).rejects.toThrow();
  });

  it('sends the exact multiline request over stdin and excludes stderr', async () => {
    const cli = await child(
      "process.stderr.write('ignored'); process.stdin.setEncoding('utf8');" +
      "process.stdin.once('data', v => process.stdout.write(JSON.stringify(v) + '\\n'))"
    );
    try {
      const request = 'viewer says $(...) | &\' héllo\nsecond line';
      cli.write(request);
      cli.end();
      expect(JSON.parse((await cli.lines.next()).value)).toBe(request);
      expect((await cli.lines.next()).done).toBe(true);
    } finally { await cli.close(); }
  });

  it.each([
    ["process.stderr.write('private error');process.exit(2)", 'provider_failed'],
    ["process.stdout.end(Buffer.from([255, 10]))", 'provider_failed'],
    ["process.stdout.write('x'.repeat(524289))", 'protocol_error'],
    ["process.stderr.write('x'.repeat(262145))", 'protocol_error'],
    ["process.stdout.write(('x'.repeat(65535)+'\\n').repeat(65))", 'protocol_error']
  ])('rejects oversized, failed or malformed output without leaking it (%#)', async (source, code) => {
    await expect(capture(openCli, 'codex', process.execPath, ['-e', source], signal)).rejects.toMatchObject({ message: code });
  });

  it('does not start a cancelled request or forward system paths in errors', async () => {
    await expect(child('process.exit(1)', AbortSignal.abort())).rejects.toThrow('cancelled');
    await expect(capture(openCli, 'codex', '/nonexistent/secret-ask-cli', [], signal))
      .rejects.toMatchObject({ message: 'unavailable' });
  });

  it('interrupts and reaps a stalled child, even while waiting on the next line', async () => {
    const controller = new AbortController();
    const cli = await child('console.log(process.pid); setInterval(() => {}, 1000)', controller.signal);
    try {
      const pid = Number((await cli.lines.next()).value);
      expect(pid).toBeGreaterThan(1);
      const next = cli.lines.next();
      controller.abort();
      await expect(next).rejects.toThrow('cancelled');
      await cli.close();
      expect(() => process.kill(pid, 0)).toThrow();
      await expect(access(cli.cwd)).rejects.toThrow();
    } finally { await cli.close(); }
  });

  it('terminates the stalled child and its own hidden descendants', async () => {
    const controller = new AbortController();
    const cli = await child(
      "const {spawn} = require('node:child_process');" +
      "const nested = spawn(process.execPath, ['-e', 'setTimeout(() => {}, 8000)'], " +
      "{ windowsHide: true, detached: false, shell: false, stdio: 'ignore' });" +
      "process.stdin.resume(); process.stdin.once('end', () => process.exit(0));" +
      "nested.once('spawn', () => console.log(nested.pid))",
      controller.signal
    );
    try {
      const pid = Number((await cli.lines.next()).value);
      expect(pid).toBeGreaterThan(1);
      controller.abort();
      await cli.close();
      // We can wait on the direct child, but the OS reaps its orphaned child.
      // Linux still answers kill(pid, 0) while that process is a zombie.
      await vi.waitFor(async () => {
        if (process.platform !== 'linux') {
          expect(() => process.kill(pid, 0)).toThrow();
          return;
        }
        try {
          const stat = await readFile(`/proc/${pid}/stat`, 'utf8');
          expect(stat[stat.lastIndexOf(')') + 2]).toMatch(/^[ZX]$/);
        } catch (error) {
          if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
        }
      });
    } finally { await cli.close(); }
  });

  it('times out a silent child and closes cleanly after a second stop', async () => {
    const original = cliBounds.idleMs;
    cliBounds.idleMs = 150;
    try {
      const cli = await child('setInterval(() => {}, 1000)');
      try { await expect(cli.lines.next()).rejects.toThrow('timeout'); }
      finally { await Promise.all([cli.close(), cli.close()]); }
      await expect(access(cli.cwd)).rejects.toThrow();
    } finally { cliBounds.idleMs = original; }
  });
});
