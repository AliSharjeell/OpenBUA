// A provider can fail after it has already answered HTTP 200 and started streaming.
// That failure must reach the user instead of ending the turn as if it had worked.
import assert from 'node:assert/strict';
import { build } from 'esbuild';
import { writeFileSync, rmSync } from 'node:fs';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';

const path = resolve('.tmp-stream-errors.mjs');
const result = await build({
  entryPoints: ['src/agent/stream-adapter.ts'], bundle: true, write: false, platform: 'node', format: 'esm', external: ['@earendil-works/*'],
  plugins: [{ name: 'mock-tools', setup(builder) {
    builder.onResolve({ filter: /^\.\/tools$/ }, () => ({ path: 'tools', namespace: 'mock' }));
    builder.onLoad({ filter: /.*/, namespace: 'mock' }, () => ({ contents: 'export const ALL_AGENT_TOOLS=[];' }));
  } }],
});
writeFileSync(path, result.outputFiles[0].text);
const originalFetch = globalThis.fetch, originalError = console.error;
try {
  const { createStreamFn, createCustomModel } = await import(pathToFileURL(path).href);
  const run = async (provider, events) => {
    globalThis.fetch = async () => new Response(events.map(event => `data: ${typeof event === 'string' ? event : JSON.stringify(event)}\n\n`).join(''), { status: 200 });
    const config = { provider, baseUrl: 'https://provider.example/v1', apiKey: 'fixture-only', model: 'fixture' };
    const stream = await createStreamFn(config, createCustomModel(config), { messages: [{ role: 'user', content: 'Hi' }], systemPrompt: 'Fixture', tools: [] });
    let last;
    for await (const event of stream) last = event;
    return last;
  };
  console.error = () => {};

  const overloaded = await run('anthropic', [
    { type: 'message_start', message: {} },
    { type: 'error', error: { type: 'overloaded_error', message: 'Overloaded' } },
  ]);
  assert.equal(overloaded.type, 'error', 'an Anthropic error event must not finish as "Done."');
  assert.match(overloaded.error.errorMessage, /Overloaded/);

  const partial = await run('openai', [
    { choices: [{ index: 0, delta: { content: 'Partial' }, finish_reason: null }] },
    { error: { code: 502, message: 'Provider disconnected' }, choices: [{ index: 0, delta: { content: '' }, finish_reason: 'error' }] },
  ]);
  assert.equal(partial.type, 'error', 'an OpenAI-compatible error chunk must not finish as a normal answer');
  assert.match(partial.error.errorMessage, /Provider disconnected/);

  // Malformed lines and a null error field are still harmless.
  const healthy = await run('openai', ['{not json', { error: null, choices: [{ index: 0, delta: { content: 'Fine' }, finish_reason: 'stop' }] }, '[DONE]']);
  assert.equal(healthy.type, 'done');
  assert.equal(healthy.message.content[0].text, 'Fine');
  console.log('PASS provider errors sent mid-stream are reported, healthy streams are unchanged');
} finally {
  globalThis.fetch = originalFetch;
  console.error = originalError;
  rmSync(path, { force: true });
}
