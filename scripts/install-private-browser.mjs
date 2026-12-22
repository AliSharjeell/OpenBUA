import { access, cp, mkdir, readFile } from 'node:fs/promises';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const source = fileURLToPath(new URL('../dist/', import.meta.url));
await access(join(source, 'bot.html'));
const manifest = JSON.parse(await readFile(join(source, 'manifest.json'), 'utf8'));
if (manifest.manifest_version !== 3 || !manifest.background?.service_worker)
  throw Error('Run npm run build before installing the private browser.');
const dest = join(homedir(), '.agent-gui-terminal', 'openbua', 'dist');
await mkdir(dest, { recursive: true });
await cp(source, dest, { recursive: true });
console.log('Installed OpenBUA ' + manifest.version + ' for BUABot. Restart the bot browser to load it.');
