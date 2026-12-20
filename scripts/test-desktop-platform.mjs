import assert from 'node:assert/strict';
import { join } from 'node:path';
import { desktopArgs, resolveChromeBinary } from '../mcp/desktop.mjs';

const original = ['--user-data-dir=/test', 'https://example.org'];
const lean = desktopArgs('buabot-test', original, 'linux');
assert.ok(lean.includes('--renderer-process-limit=4'));
assert.ok(!lean.includes('--disable-extensions'));
assert.deepEqual(lean.slice(-2), original);
assert.deepEqual(desktopArgs('buabot-test', original, 'darwin'), original);
assert.deepEqual(desktopArgs('agui-test', original, 'linux'), original);
const lite = desktopArgs('buabot-test', ['--renderer-process-limit=1', '--disable-features=Translate'], 'linux');
assert.deepEqual(lite.filter(arg => arg.startsWith('--renderer-process-limit')), ['--renderer-process-limit=1']);
assert.deepEqual(lite.filter(arg => arg.startsWith('--disable-features')), ['--disable-features=Translate']);

const base = '/opt/openbua';
const armPath = join(
  base,
  'chrome-mac-arm64',
  'Google Chrome for Testing.app',
  'Contents',
  'MacOS',
  'Google Chrome for Testing',
);
const x64Path = join(
  base,
  'chrome-mac-x64',
  'Google Chrome for Testing.app',
  'Contents',
  'MacOS',
  'Google Chrome for Testing',
);
const linuxPath = join(base, 'chrome-linux64', 'chrome');

assert.equal(
  resolveChromeBinary(base, {
    platform: 'darwin',
    arch: 'arm64',
    exists: (p) => p === armPath,
    env: {},
  }),
  armPath,
);

assert.equal(
  resolveChromeBinary(base, {
    platform: 'darwin',
    arch: 'x64',
    exists: (p) => p === x64Path,
    env: {},
  }),
  x64Path,
);

assert.equal(
  resolveChromeBinary(base, {
    platform: 'linux',
    arch: 'x64',
    exists: (p) => p === linuxPath,
    env: {},
  }),
  linuxPath,
);

assert.equal(
  resolveChromeBinary(base, {
    platform: 'darwin',
    arch: 'x64',
    exists: (p) => p === '/custom/chrome',
    env: { OPENBUA_CHROME_BIN: '/custom/chrome' },
  }),
  '/custom/chrome',
);

console.log('PASS resolveChromeBinary mac-arm64, mac-x64 (WSM), linux64, and env override');
