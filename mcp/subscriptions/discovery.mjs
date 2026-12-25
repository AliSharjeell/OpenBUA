// Adapted from AliSharjeell/bring-your-own-subscription 2aa2377 (MIT) and extended for full T3 Code BYOS roster.
import { constants as fsConstants } from 'node:fs';
import { access } from 'node:fs/promises';
import { delimiter, extname, join } from 'node:path';
import spawn from 'cross-spawn';

export const PROVIDERS = {
  codex: {
    id: 'codex',
    label: 'ChatGPT / Codex',
    shortLabel: 'Codex',
    command: 'codex',
    loginCommand: 'codex login',
    protocol: 'codex-app-server',
    supportsEffort: true,
    effortLevels: ['low', 'medium', 'high', 'xhigh'],
    supportsVision: true,
    fallbackModels: ['gpt-6-luna', 'gpt-6.3-astra', 'gpt-6.2-sol', 'gpt-6.2-astra', 'gpt-5.4'],
  },
  claude: {
    id: 'claude',
    label: 'Claude Code',
    shortLabel: 'Claude',
    command: 'claude',
    loginCommand: 'claude auth login',
    protocol: 'claude-cli',
    supportsEffort: true,
    effortLevels: ['low', 'medium', 'high', 'max'],
    supportsVision: true,
    fallbackModels: ['sonnet', 'haiku', 'opus'],
  },
  antigravity: {
    id: 'antigravity',
    label: 'Antigravity (Gemini)',
    shortLabel: 'Antigravity',
    command: 'agy',
    loginCommand: 'agy acp --login',
    protocol: 'acp',
    supportsEffort: true,
    effortLevels: ['low', 'medium', 'high'],
    supportsVision: true,
    fallbackModels: [
      'Gemini Neon (Medium)',
      'Gemini Neon (High)',
      'Gemini Helium (Medium)',
      'Gemini Helium (High)',
      'Gemini Carbon (Medium)',
    ],
  },
  cursor: {
    id: 'cursor',
    label: 'Cursor',
    shortLabel: 'Cursor',
    command: 'cursor-agent',
    loginCommand: 'cursor-agent login',
    protocol: 'acp',
    supportsEffort: false,
    effortLevels: [],
    supportsVision: true,
    fallbackModels: ['auto', 'composer-2.5', 'sonnet-4.5'],
  },
  opencode: {
    id: 'opencode',
    label: 'OpenCode',
    shortLabel: 'OpenCode',
    command: 'opencode',
    loginCommand: 'opencode auth login',
    protocol: 'acp',
    supportsEffort: true,
    effortLevels: ['low', 'medium', 'high'],
    supportsVision: true,
    fallbackModels: ['opencode/big-pickle', 'opencode/mimo-v2.5-free', 'opencode/glm-5.3-flash-free'],
  },
  grok: {
    id: 'grok',
    label: 'Grok',
    shortLabel: 'Grok',
    command: 'grok',
    loginCommand: 'grok auth login',
    protocol: 'acp',
    supportsEffort: false,
    effortLevels: [],
    supportsVision: false,
    fallbackModels: ['grok-4.7', 'grok-build-0.1', 'grok-4.6'],
  },
  kiro: {
    id: 'kiro',
    label: 'Kiro',
    shortLabel: 'Kiro',
    command: 'kiro-cli',
    loginCommand: 'kiro-cli login',
    protocol: 'acp',
    supportsEffort: false,
    effortLevels: [],
    supportsVision: false,
    fallbackModels: ['auto', 'claude-sonnet-4.5', 'claude-haiku-4.5'],
  },
  pi: {
    id: 'pi',
    label: 'Pi',
    shortLabel: 'Pi',
    command: 'pi',
    loginCommand: 'pi login',
    protocol: 'pi-cli',
    supportsEffort: true,
    effortLevels: ['low', 'medium', 'high'],
    supportsVision: false,
    fallbackModels: ['default'],
  },
};

export const PROVIDER_IDS = Object.keys(PROVIDERS);

export const DISCOVERY_ARGS = {
  codex: [
    ['app-server', '--listen', 'stdio://'],
    ['app-server'],
  ],
  antigravity: [['acp']],
  opencode: [['acp']],
  cursor: [['acp']],
  grok: [['--no-auto-update', 'agent', 'stdio']],
  kiro: [['acp']],
};

export async function resolveCommandPath(command, env = process.env) {
  if (!command || typeof command !== 'string') return null;
  const pathEnv = env.PATH || env.Path || '';
  const dirs = pathEnv.split(delimiter).filter(Boolean);
  const isWin = process.platform === 'win32';
  const hasExt = Boolean(extname(command));
  const rawExts = isWin
    ? (env.PATHEXT || '.COM;.EXE;.BAT;.CMD;.PS1').split(';').filter(Boolean)
    : [''];
  const exts = hasExt ? [''] : isWin ? ['', ...rawExts, ...rawExts.map((e) => e.toLowerCase())] : [''];
  const accessMode = isWin ? fsConstants.F_OK : fsConstants.X_OK;

  for (const dir of dirs) {
    for (const ext of exts) {
      const candidate = join(dir, command + ext);
      try {
        await access(candidate, accessMode);
        return candidate;
      } catch {
        // continue scanning PATH
      }
    }
  }
  return null;
}

export function openRpc(command, args, options = {}) {
  const child = spawn(command, args, {
    cwd: options.cwd,
    env: options.env,
    windowsHide: true,
    stdio: ['pipe', 'pipe', 'pipe'],
  });
  const pending = new Map();
  let buffer = '';
  let nextId = 1;
  let closed = false;

  const rejectAll = (error) => {
    for (const waiter of pending.values()) waiter.reject(error);
    pending.clear();
  };

  child.stdout.on('data', (chunk) => {
    buffer += chunk.toString('utf8');
    let newline;
    while ((newline = buffer.indexOf('\n')) >= 0) {
      const line = buffer.slice(0, newline).trim();
      buffer = buffer.slice(newline + 1);
      if (!line || !line.startsWith('{')) continue;
      let message;
      try {
        message = JSON.parse(line);
      } catch {
        continue;
      }
      if (message?.id !== undefined && pending.has(message.id)) {
        const waiter = pending.get(message.id);
        pending.delete(message.id);
        if (message.error) {
          waiter.reject(new Error(String(message.error?.message ?? 'The vendor CLI refused the request.')));
        } else {
          waiter.resolve(message.result);
        }
        continue;
      }
      if (typeof options.onNotification === 'function' && message?.method) {
        try {
          options.onNotification(message);
        } catch {
          // ignore listener errors
        }
      }
    }
  });

  if (child.stderr) {
    child.stderr.resume();
  }

  child.on('error', (error) => {
    closed = true;
    rejectAll(error);
  });

  child.on('close', (code) => {
    closed = true;
    if (pending.size > 0) {
      rejectAll(new Error(`Vendor CLI exited prematurely (code ${code ?? 'unknown'}).`));
    }
  });

  return {
    child,
    request(method, params) {
      if (closed) return Promise.reject(new Error('RPC connection is closed.'));
      const id = nextId++;
      const payload = options.jsonrpc ? { jsonrpc: '2.0', id, method, params } : { id, method, params };
      return new Promise((resolve, reject) => {
        pending.set(id, { resolve, reject });
        try {
          child.stdin.write(JSON.stringify(payload) + '\n');
        } catch (error) {
          pending.delete(id);
          reject(error);
        }
      });
    },
    notify(method, params) {
      if (closed) return;
      const payload = options.jsonrpc ? { jsonrpc: '2.0', method, params } : { method, params };
      try {
        child.stdin.write(JSON.stringify(payload) + '\n');
      } catch {
        // ignore write failure on closed pipe
      }
    },
    close() {
      closed = true;
      rejectAll(new Error('RPC connection closed.'));
      try {
        child.stdin.end();
      } catch {
        // ignore
      }
      try {
        child.kill();
      } catch {
        // ignore
      }
    },
    exited() {
      return closed || child.exitCode !== null;
    },
  };
}

export function withTimeout(work, timeoutMs) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('The vendor CLI did not answer in time.')), timeoutMs);
    work.then(
      (value) => {
        clearTimeout(timer);
        resolve(value);
      },
      (error) => {
        clearTimeout(timer);
        reject(error);
      }
    );
  });
}

function modelsFromAcpSession(session) {
  const offered = session?.models?.availableModels;
  if (!Array.isArray(offered)) return [];
  const seen = new Set();
  const models = [];
  for (const entry of offered) {
    const id = String(entry?.modelId ?? entry?.id ?? '').trim();
    if (!id || seen.has(id)) continue;
    seen.add(id);
    models.push({
      id,
      name: String(entry?.name ?? id).trim() || id,
      description: String(entry?.description ?? '').trim(),
    });
  }
  return models;
}

function modelsFromCodexList(result) {
  const data = result?.data;
  if (!Array.isArray(data)) return [];
  const seen = new Set();
  const models = [];
  for (const entry of data) {
    const id = String(entry?.model ?? entry?.id ?? '').trim();
    if (!id || seen.has(id)) continue;
    seen.add(id);
    models.push({
      id,
      name: String(entry?.displayName ?? entry?.name ?? id).trim() || id,
      description: String(entry?.description ?? '').trim(),
    });
  }
  return models;
}

export async function discoverModels(provider, options = {}) {
  const timeoutMs = options.timeoutMs ?? 10000;
  const spelling = options.args ? [options.args] : DISCOVERY_ARGS[provider];
  if (!spelling) return null;
  const jsonrpc = provider !== 'codex';
  const env = {
    ...process.env,
    ...(options.env || {}),
    NO_COLOR: '1',
    AGY_CLI_DISABLE_AUTO_UPDATE: 'true',
  };

  for (const args of spelling) {
    const rpc = openRpc(options.command, args, { cwd: options.cwd, env, jsonrpc });
    try {
      if (provider === 'codex') {
        await withTimeout(rpc.request('initialize', { clientInfo: { name: 'openbua', version: '2.0' } }), timeoutMs);
        const list = modelsFromCodexList(
          await withTimeout(rpc.request('model/list', { limit: 100, includeHidden: false }), timeoutMs)
        );
        if (list.length) return list;
        continue;
      }
      await withTimeout(
        rpc.request('initialize', {
          protocolVersion: 1,
          clientCapabilities: { fs: { readTextFile: false, writeTextFile: false } },
          clientInfo: { name: 'OpenBUA BYOS', title: 'OpenBUA BYOS', version: '2.0' },
        }),
        timeoutMs
      );
      const session = await withTimeout(
        rpc.request('session/new', { cwd: options.cwd, mcpServers: [] }),
        timeoutMs
      );
      const list = modelsFromAcpSession(session);
      if (list.length) return list;
    } catch {
      // try next spelling or fall back to suggestions
    } finally {
      rpc.close();
    }
  }
  return null;
}

export async function probeProvider(provider, options = {}) {
  if (!Object.hasOwn(PROVIDERS, provider)) {
    throw new Error(`Unknown provider: ${provider}`);
  }
  const meta = PROVIDERS[provider];
  const env = options.env || process.env;
  const executablePath = await resolveCommandPath(meta.command, env);
  const installed = Boolean(executablePath);

  let discovered = null;
  if (installed && options.discover !== false) {
    discovered = await discoverModels(provider, {
      command: meta.command,
      cwd: options.cwd,
      env,
      timeoutMs: options.timeoutMs ?? 8000,
    });
  }

  const models = discovered?.length
    ? discovered
    : meta.fallbackModels.map((id) => ({ id, name: id, description: '' }));
  const ids = models.map((m) => m.id);

  return {
    id: meta.id,
    label: meta.label,
    shortLabel: meta.shortLabel,
    command: meta.command,
    executablePath,
    installed,
    loginCommand: meta.loginCommand,
    protocol: meta.protocol,
    supportsEffort: meta.supportsEffort,
    effortLevels: meta.effortLevels,
    supportsVision: meta.supportsVision,
    models,
    ids,
    source: discovered?.length ? 'CLI' : 'suggestions',
  };
}
