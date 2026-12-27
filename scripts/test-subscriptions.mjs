import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  completion,
  extractDecision,
  loadOrCreateToken,
  normalizeEffort,
  prepareRequestMedia,
  subscriptionServer,
} from '../mcp/subscriptions/server.mjs';
import { PROVIDER_IDS, PROVIDERS } from '../mcp/subscriptions/discovery.mjs';

async function runTests() {
  let passed = 0;
  const test = async (name, fn) => {
    await fn();
    passed++;
    console.log(`  ok - ${name}`);
  };

  console.log('Running OpenBUA subscription helper tests...');

  await test('exposes full 8-provider T3 roster including antigravity, kiro, and pi', async () => {
    for (const id of ['codex', 'claude', 'antigravity', 'cursor', 'opencode', 'grok', 'kiro', 'pi']) {
      assert.ok(PROVIDER_IDS.includes(id), `missing provider ${id}`);
      assert.ok(PROVIDERS[id].loginCommand, `missing loginCommand for ${id}`);
    }
  });

  await test('persists local token across restarts and rotates on reset', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'openbua-tok-'));
    const tokenPath = join(dir, 'subscription-token');
    try {
      const first = await loadOrCreateToken({ tokenPath });
      assert.equal(first.source, 'created');
      assert.equal(first.token.length, 64);

      const second = await loadOrCreateToken({ tokenPath });
      assert.equal(second.source, 'file');
      assert.equal(second.token, first.token);

      const rotated = await loadOrCreateToken({ tokenPath, reset: true });
      assert.equal(rotated.source, 'created');
      assert.notEqual(rotated.token, first.token);
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  await test('extractDecision handles pure JSON, markdown fences, and prose-wrapped JSON', async () => {
    assert.deepEqual(extractDecision('{"text":"Done"}'), { text: 'Done' });
    assert.deepEqual(extractDecision('```json\n{"tool":"click_element","args":{"id":"btn"}}\n```'), {
      tool: 'click_element',
      args: { id: 'btn' },
    });
    assert.deepEqual(
      extractDecision('Let me click the submit button now.\n{"tool":"click_element","args":{"id":"submit"}}'),
      { tool: 'click_element', args: { id: 'submit' } }
    );
  });

  await test('completion validates tool calls and text answers', async () => {
    const tools = [{ type: 'function', function: { name: 'click_element', parameters: {} } }];
    const tc = completion('{"tool":"click_element","args":{"selector":"#go"}}', tools);
    assert.equal(tc.tool_calls[0].function.name, 'click_element');
    assert.equal(tc.tool_calls[0].function.arguments, '{"selector":"#go"}');

    const txt = completion('{"text":"Finished filling the form."}', tools);
    assert.equal(txt.content, 'Finished filling the form.');

    assert.throws(() => completion('{"tool":"rm_rf","args":{}}', tools), /Invalid tool response/);
  });

  await test('normalizeEffort parses OpenAI, Anthropic, and plain effort fields', async () => {
    assert.equal(normalizeEffort({ reasoning_effort: 'high' }), 'high');
    assert.equal(normalizeEffort({ output_config: { effort: 'LOW' } }), 'low');
    assert.equal(normalizeEffort({ effort: 'xhigh' }), 'xhigh');
    assert.equal(normalizeEffort({ reasoning_effort: 'invalid' }), undefined);
  });

  await test('prepareRequestMedia extracts base64 screenshots to scoped temp files', async () => {
    const dir = await mkdtemp(join(tmpdir(), 'openbua-img-'));
    try {
      const tinyPng =
        'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';
      const { messages, images } = await prepareRequestMedia(
        [
          {
            role: 'user',
            content: [
              { type: 'text', text: 'Inspect screenshot' },
              { type: 'image_url', image_url: { url: `data:image/png;base64,${tinyPng}` } },
            ],
          },
        ],
        dir
      );
      assert.equal(images.length, 1);
      assert.equal(images[0].mimeType, 'image/png');
      assert.ok(existsSync(images[0].filePath));
      assert.equal(messages[0].content[1].type, 'image_ref');
      assert.equal(messages[0].content[1].filename, 'screenshot-1.png');
    } finally {
      await rm(dir, { recursive: true, force: true });
    }
  });

  await test('HTTP server supports /v1/health, /v1/providers, Gemini/Antigravity models, vision, effort, and SSE streaming', async () => {
    const token = 'a'.repeat(64);
    let captured = null;
    const server = subscriptionServer(token, async (provider, model, input, cwd, _signal, opts) => {
      captured = { provider, model, input, cwd, images: opts.images, effort: opts.effort };
      opts.onDelta?.({ reasoning_content: 'Checking screenshot...' });
      return '{"text":"Clicked Continue on the page."}';
    });

    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    const { port } = server.address();
    const base = `http://127.0.0.1:${port}`;
    const extOrigin = 'chrome-extension://' + 'a'.repeat(32);

    try {
      // Unauthenticated health probe
      const healthRes = await fetch(`${base}/v1/health`, { headers: { Origin: extOrigin } });
      assert.equal(healthRes.status, 200);
      assert.equal(healthRes.headers.get('access-control-allow-origin'), extOrigin);
      const health = await healthRes.json();
      assert.equal(health.ok, true);
      assert.ok(health.providers.includes('antigravity'));

      // Rejects unauthorized request
      const unauth = await fetch(`${base}/v1/providers`);
      assert.equal(unauth.status, 401);

      // Rejects bad origin
      const badOrigin = await fetch(`${base}/v1/health`, { headers: { Origin: 'https://evil.example' } });
      assert.equal(badOrigin.status, 403);

      // Authenticated /v1/providers
      const provRes = await fetch(`${base}/v1/providers`, {
        headers: { Authorization: `Bearer ${token}`, Origin: extOrigin },
      });
      assert.equal(provRes.status, 200);
      const provBody = await provRes.json();
      assert.equal(provBody.providers.length, PROVIDER_IDS.length);

      // Chat completions on Antigravity with Gemini model name + screenshot + reasoning_effort
      const tinyPng =
        'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';
      const chatRes = await fetch(`${base}/v1/antigravity/chat/completions`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${token}`,
          Origin: extOrigin,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          model: 'Gemini Neon (High)',
          reasoning_effort: 'high',
          messages: [
            {
              role: 'user',
              content: [
                { type: 'text', text: 'Click Continue' },
                { type: 'image_url', image_url: { url: `data:image/png;base64,${tinyPng}` } },
              ],
            },
          ],
          tools: [],
        }),
      });
      assert.equal(chatRes.status, 200);
      const sse = await chatRes.text();
      assert.ok(sse.includes('"reasoning_content":"Checking screenshot..."'), 'expected streamed reasoning delta');
      assert.ok(sse.includes('"content":"Clicked Continue on the page."'), 'expected final content chunk');
      assert.ok(sse.includes('data: [DONE]'));

      assert.equal(captured.provider, 'antigravity');
      assert.equal(captured.model, 'Gemini Neon (High)');
      assert.equal(captured.effort, 'high');
      assert.equal(captured.images.length, 1);
      // Temp cwd must be cleaned up after request finishes
      assert.equal(existsSync(captured.cwd), false, 'temp request cwd should be removed after response');
    } finally {
      await new Promise((resolve) => server.close(resolve));
    }
  });

  await test('reports a CLI failure that happens after reasoning started streaming', async () => {
    const token = 'b'.repeat(64);
    const server = subscriptionServer(token, async (_provider, _model, _input, _cwd, _signal, opts) => {
      opts.onDelta({ reasoning_content: 'Looking at the page...' });
      throw new Error('Usage limit reached');
    });
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    try {
      const res = await fetch(`http://127.0.0.1:${server.address().port}/v1/claude/chat/completions`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ model: 'sonnet', messages: [{ role: 'user', content: 'Hi' }] }),
      });
      const sse = await res.text();
      assert.ok(sse.includes('Looking at the page...'));
      assert.ok(sse.includes('data: {"error":{"message":"Usage limit reached"}}'), 'the failure must reach the extension');
    } finally {
      await new Promise((resolve) => server.close(resolve));
    }
  });

  console.log(`All ${passed} subscription helper tests passed.`);
}

runTests().catch((err) => {
  console.error(err);
  process.exit(1);
});
