import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { chat, testProvider, ProviderError, PROVIDER_PRESETS } from '../src/providers.mjs';

async function startFakeServer(t, handler) {
  const server = http.createServer(async (req, res) => {
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    const body = Buffer.concat(chunks).toString('utf8');
    try {
      await handler(req, res, body);
    } catch (error) {
      res.writeHead(500, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ error: { message: String(error) } }));
    }
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise((resolve) => server.close(resolve)));
  return { server, base: `http://127.0.0.1:${server.address().port}` };
}

test('provider presets cover OpenAI-compatible, Anthropic and Gemini routes', () => {
  const kinds = new Set(PROVIDER_PRESETS.map((preset) => preset.kind));
  assert.deepEqual([...kinds].sort(), ['anthropic', 'gemini', 'openai']);
  assert.ok(PROVIDER_PRESETS.some((preset) => preset.id === 'ollama'));
  assert.ok(PROVIDER_PRESETS.some((preset) => preset.id === 'custom'));
});

test('OpenAI-compatible adapter sends the right request and reads string content', async (t) => {
  let captured;
  const { base } = await startFakeServer(t, (req, res, raw) => {
    captured = { url: req.url, headers: req.headers, body: JSON.parse(raw) };
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ choices: [{ message: { content: 'hello from fake' }, finish_reason: 'stop' }], usage: { total_tokens: 7 } }));
  });
  const provider = {
    kind: 'openai',
    baseUrl: `${base}/v1/`,
    model: 'fake-model',
    apiKey: 'sk-test-secret-1234567890',
    presetId: 'openrouter',
  };
  const result = await chat(provider, {
    system: 'You are a test system.',
    messages: [
      { role: 'user', content: 'first' },
      { role: 'assistant', content: 'second' },
      { role: 'user', content: 'third' },
    ],
    maxTokens: 99,
  });
  assert.equal(result.text, 'hello from fake');
  assert.equal(captured.url, '/v1/chat/completions');
  assert.equal(captured.headers.authorization, 'Bearer sk-test-secret-1234567890');
  assert.equal(captured.headers['x-title'], 'Silicon Couch');
  assert.equal(captured.headers['content-type'], 'application/json');
  assert.equal(captured.body.model, 'fake-model');
  assert.equal(captured.body.max_tokens, 99);
  assert.equal(captured.body.stream, false);
  assert.deepEqual(captured.body.messages, [
    { role: 'system', content: 'You are a test system.' },
    { role: 'user', content: 'first' },
    { role: 'assistant', content: 'second' },
    { role: 'user', content: 'third' },
  ]);
});

test('OpenAI-compatible adapter accepts content-part arrays and full chat-completions URLs', async (t) => {
  let url;
  const { base } = await startFakeServer(t, (req, res) => {
    url = req.url;
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ choices: [{ message: { content: [{ type: 'text', text: 'part A' }, { type: 'text', text: ' + B' }] } }] }));
  });
  const result = await chat(
    { kind: 'openai', baseUrl: `${base}/v1/chat/completions`, model: 'm' },
    { messages: [{ role: 'user', content: 'hi' }] },
  );
  assert.equal(url, '/v1/chat/completions');
  assert.equal(result.text, 'part A + B');
});

test('provider errors are ProviderError with status and scrub the API key', async (t) => {
  const secret = 'sk-very-secret-1234567890';
  const { base } = await startFakeServer(t, (req, res) => {
    res.writeHead(401, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ error: { message: `Invalid key: ${secret}` } }));
  });
  await assert.rejects(
    () => chat({ kind: 'openai', baseUrl: `${base}/v1`, model: 'm', apiKey: secret }, { messages: [{ role: 'user', content: 'hi' }] }),
    (error) => {
      assert.ok(error instanceof ProviderError);
      assert.equal(error.status, 401);
      assert.equal(error.retryable, false);
      assert.match(error.message, /HTTP 401/);
      assert.ok(!error.message.includes(secret));
      assert.match(error.message, /redacted/);
      return true;
    },
  );
});

test('Anthropic adapter sends Messages API headers and parses text blocks', async (t) => {
  let captured;
  const { base } = await startFakeServer(t, (req, res, raw) => {
    captured = { url: req.url, headers: req.headers, body: JSON.parse(raw) };
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ content: [{ type: 'thinking', thinking: 'skip me' }, { type: 'text', text: 'Claude says ' }, { type: 'text', text: 'hello' }] }));
  });
  const result = await chat(
    { kind: 'anthropic', baseUrl: `${base}/v1`, model: 'claude-fake', apiKey: 'ant-test-key' },
    { system: 'system prompt', messages: [{ role: 'user', content: 'hello' }, { role: 'assistant', content: 'previous' }, { role: 'user', content: 'again' }], maxTokens: 88 },
  );
  assert.equal(result.text, 'Claude says hello');
  assert.equal(captured.url, '/v1/messages');
  assert.equal(captured.headers['x-api-key'], 'ant-test-key');
  assert.equal(captured.headers['anthropic-version'], '2023-06-01');
  assert.equal(captured.body.system, 'system prompt');
  assert.equal(captured.body.max_tokens, 88);
  assert.equal(captured.body.model, 'claude-fake');
  assert.equal(captured.body.messages.length, 3);
  assert.equal(captured.body.messages[1].role, 'assistant');
});

test('Gemini adapter uses generateContent, maps roles and skips thought parts', async (t) => {
  let captured;
  const { base } = await startFakeServer(t, (req, res, raw) => {
    captured = { url: req.url, headers: req.headers, body: JSON.parse(raw) };
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end(JSON.stringify({
      candidates: [{
        content: { parts: [{ text: 'private thought', thought: true }, { text: 'Gemini ' }, { text: 'says hello' }] },
        finishReason: 'STOP',
      }],
    }));
  });
  const result = await chat(
    { kind: 'gemini', baseUrl: `${base}/v1beta`, model: 'gemini-fake', apiKey: 'gm-test-key' },
    { system: 'be kind', messages: [{ role: 'user', content: 'hi' }, { role: 'assistant', content: 'yo' }, { role: 'user', content: 'again' }], maxTokens: 77 },
  );
  assert.equal(result.text, 'Gemini says hello');
  assert.equal(captured.url, '/v1beta/models/gemini-fake:generateContent');
  assert.equal(captured.headers['x-goog-api-key'], 'gm-test-key');
  assert.deepEqual(captured.body.systemInstruction, { parts: [{ text: 'be kind' }] });
  assert.deepEqual(captured.body.contents.map((entry) => entry.role), ['user', 'model', 'user']);
  assert.equal(captured.body.contents[0].parts[0].text, 'hi');
  assert.equal(captured.body.generationConfig.maxOutputTokens, 77);
});

test('testProvider returns a latency and trimmed reply', async (t) => {
  let system = '';
  let maxTokens = 0;
  const { base } = await startFakeServer(t, (req, res, raw) => {
    const body = JSON.parse(raw);
    system = body.messages[0].content;
    maxTokens = body.max_tokens;
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ choices: [{ message: { content: ' OK \n' }, finish_reason: 'stop' }] }));
  });
  const result = await testProvider({ kind: 'openai', baseUrl: `${base}/v1`, model: 'm' });
  assert.equal(result.reply, 'OK');
  assert.equal(result.finishReason, 'stop');
  assert.equal(maxTokens, 256);
  assert.equal(typeof result.latencyMs, 'number');
  assert.match(system, /connectivity probe/);
});

test('empty reasoning-only finish_reason=length is a successful connectivity probe', async (t) => {
  const { base } = await startFakeServer(t, (req, res) => {
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end(
      JSON.stringify({
        choices: [
          {
            message: { role: 'assistant', content: '', reasoning_content: '我会先想一想怎么回答……' },
            finish_reason: 'length',
          },
        ],
        usage: { prompt_tokens: 10, completion_tokens: 256 },
      }),
    );
  });
  const result = await testProvider({
    kind: 'openai',
    baseUrl: `${base}/v1`,
    model: 'deepseek-flash',
    apiKey: 'secret',
  });
  assert.equal(result.reply, '');
  assert.equal(result.finishReason, 'length');
  assert.ok(result.reasoningChars > 0);
  assert.equal(typeof result.latencyMs, 'number');
});

test('chat still rejects an empty completion by default, but allowEmpty exposes metadata', async (t) => {
  const { base } = await startFakeServer(t, (req, res) => {
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end(
      JSON.stringify({
        choices: [
          {
            message: { role: 'assistant', content: '', reasoning: 'thinking...' },
            finish_reason: 'length',
          },
        ],
      }),
    );
  });
  const provider = { kind: 'openai', baseUrl: `${base}/v1`, model: 'reasoner' };
  const request = { messages: [{ role: 'user', content: 'hi' }] };
  await assert.rejects(
    () => chat(provider, request),
    (error) => error instanceof ProviderError && error.finishReason === 'length' && error.reasoningChars > 0,
  );
  const result = await chat(provider, { ...request, allowEmpty: true });
  assert.equal(result.text, '');
  assert.equal(result.finishReason, 'length');
  assert.ok(result.reasoningChars > 0);
});

test('chat rejects missing model and unsupported provider kind', async () => {
  await assert.rejects(() => chat({ kind: 'openai', baseUrl: 'http://127.0.0.1:1', model: '' }, { messages: [] }), /模型/);
  await assert.rejects(() => chat({ kind: 'mystery', baseUrl: 'http://127.0.0.1:1', model: 'x' }, { messages: [] }), /不支持/);
});
