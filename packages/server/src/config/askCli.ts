import { askLimits } from './ask.js';

/** Provider processes are short-lived. These limits also cover malformed CLI output. */
export const cliBounds = {
  discoveryMs: askLimits.probeMs,
  runMs: askLimits.runMs,
  idleMs: askLimits.idleMs as number,
  terminateMs: 2_000,
  promptBytes: 128 * 1024,
  responseLineBytes: 512 * 1024,
  stdoutBytes: 4 * 1024 * 1024,
  stderrBytes: 256 * 1024,
  modelPages: 12,
  modelPageSize: 50
};

export const cliEnvironment = [
  'SystemRoot', 'WINDIR', 'ProgramFiles', 'ProgramFiles(x86)', 'ProgramData',
  'APPDATA', 'LOCALAPPDATA', 'USERPROFILE', 'HOMEDRIVE', 'HOMEPATH', 'USERNAME',
  'HOME', 'USER', 'LOGNAME', 'LANG', 'LC_ALL', 'TZ',
  'XDG_CONFIG_HOME', 'XDG_DATA_HOME', 'XDG_STATE_HOME', 'XDG_RUNTIME_DIR',
  'DBUS_SESSION_BUS_ADDRESS'
];

export const cliNames = { codex: 'codex', claude: 'claude', antigravity: 'agy' } as const;
export const cliHomeVariables = { codex: ['CODEX_HOME'], claude: ['CLAUDE_CONFIG_DIR'], antigravity: [] } as const;

// Codex must report ordinary access and no usable credits itself. It has no operator override.
export const includedOnlyVariables = {
  claude: 'OTTLIB_ASK_CLAUDE_INCLUDED_ONLY',
  antigravity: 'OTTLIB_ASK_ANTIGRAVITY_INCLUDED_ONLY'
} as const;
