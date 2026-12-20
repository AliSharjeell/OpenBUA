import { createRelay } from './relay.mjs';
import { randomBytes } from 'node:crypto';
import { spawn } from 'node:child_process';
import { existsSync } from 'node:fs';
import { setTimeout as delay } from 'node:timers/promises';
import { readFile, writeFile, cp, mkdir } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const root = dirname(fileURLToPath(import.meta.url));

export function resolveChromeBinary(baseDir = root, options = {}) {
  const envBin = (options.env ?? process.env).OPENBUA_CHROME_BIN?.trim();
  const exists = options.exists ?? existsSync;
  const platform = options.platform ?? process.platform;
  const arch = options.arch ?? process.arch;
  if (envBin && exists(envBin)) return envBin;

  const macArm = join(
    baseDir,
    'chrome-mac-arm64',
    'Google Chrome for Testing.app',
    'Contents',
    'MacOS',
    'Google Chrome for Testing',
  );
  const macX64 = join(
    baseDir,
    'chrome-mac-x64',
    'Google Chrome for Testing.app',
    'Contents',
    'MacOS',
    'Google Chrome for Testing',
  );
  const linux64 = join(baseDir, 'chrome-linux64', 'chrome');

  const candidates =
    platform === 'darwin'
      ? [
          ...(arch === 'arm64' ? [macArm, macX64] : [macX64, macArm]),
          '/Applications/Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing',
          '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
        ]
      : [linux64, macArm, macX64];

  for (const candidate of candidates) {
    if (exists(candidate)) return candidate;
  }
  return platform === 'darwin' ? (arch === 'arm64' ? macArm : macX64) : linux64;
}

export function desktopArgs(scope, args, platform = process.platform) {
  if (platform !== 'linux' || !scope.startsWith('buabot-')) return args;
  const defaults = [
    '--renderer-process-limit=4',
    '--disable-default-apps',
    '--disable-sync',
    '--no-pings',
    '--metrics-recording-only',
    '--disable-features=MediaRouter,OptimizationHints,InterestFeedContentSuggestions,BackForwardCache',
  ];
  // Keep explicit agui settings, including its stricter lite profile.
  const supplied = new Set(args.map(arg => arg.split('=', 1)[0]));
  return [...defaults.filter(arg => !supplied.has(arg.split('=', 1)[0])), ...args];
}

async function main() {
  const [scope, ...args] = process.argv.slice(2);
  if (!/^(?:buabot|macos|agui)-[a-z0-9-]+$/.test(scope || '')) {
    throw Error('Invalid desktop name');
  }
  const dir = join(root, 'sessions', scope);
  const file = join(dir, 'desktop.json');
  if (args[0] === 'call') {
    const deadline = Date.now() + 6500;
    let problem =
      'The desktop is running, but its browser was launched without OpenBUA. Restart the desktop with the updated launcher.';
    let connection;
    // Chrome starts asynchronously. Retry readiness checks only, never a browser action.
    while (Date.now() < deadline) {
      try {
        const config = JSON.parse(await readFile(file, 'utf8'));
        if (config.scope !== scope || !Number.isInteger(config.port) || !config.token) throw Error();
        const url = 'http://127.0.0.1:' + config.port;
        const headers = { Authorization: 'Bearer ' + config.token };
        problem = 'The desktop is running, but the OpenBUA browser has stopped. Restart the mini-desktop.';
        const health = await fetch(url + '/health', {
          headers,
          redirect: 'error',
          signal: AbortSignal.timeout(1000),
        });
        if (health.ok && (await health.json()).extensionConnected) {
          connection = { url, headers };
          break;
        }
        if (health.ok) {
          problem =
            'Chrome is running, but the pinned OpenBUA tab is disconnected. Reopen that tab or restart the mini-desktop.';
        }
      } catch {
        // A previous launch may still be replacing its session file.
      }
      await delay(80);
    }
    if (!connection) {
      console.log(JSON.stringify({ error: problem }));
    } else {
      try {
        const response = await fetch(connection.url + '/command', {
          method: 'POST',
          headers: connection.headers,
          redirect: 'error',
          body: Buffer.from(args[1], 'base64url'),
          signal: AbortSignal.timeout(47000),
        });
        const result = await response.json();
        console.log(
          JSON.stringify(
            response.ok || result.error ? result : { error: 'OpenBUA rejected the browser command.' },
          ),
        );
      } catch {
        console.log(
          JSON.stringify({
            error: 'OpenBUA lost the connection. Check the page before repeating the action.',
          }),
        );
      }
    }
  } else {
    const token = randomBytes(32).toString('hex');
    const relay = createRelay({ token });
    const port = await relay.listen();
    await mkdir(dir, { recursive: true, mode: 0o700 });
    await cp(join(root, 'dist'), dir, { recursive: true });
    const manifest = JSON.parse(await readFile(join(dir, 'manifest.json'), 'utf8'));
    manifest.name += ' (BUABots)';
    await writeFile(join(dir, 'manifest.json'), JSON.stringify(manifest));
    await writeFile(file, JSON.stringify({ port, token, scope }), { mode: 0o600 });
    const chromeBin = resolveChromeBinary(root);
    const child = spawn(chromeBin, ['--load-extension=' + dir, ...desktopArgs(scope, args)], { stdio: 'inherit' });
    for (const signal of ['SIGTERM', 'SIGINT']) process.on(signal, () => child.kill(signal));
    child.on('exit', async (code) => {
      await relay.close();
      process.exitCode = code ?? 1;
    });
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  await main();
}
