import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import path from 'node:path';
import fs from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { createAppServer } from '../src/server.mjs';

const TEST_TMP_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '.test-tmp');

async function startApp(t) {
  await fs.mkdir(TEST_TMP_ROOT, { recursive: true });
  const dataDir = await fs.mkdtemp(path.join(TEST_TMP_ROOT, 'case-'));
  const server = await createAppServer({ dataDir });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const base = `http://127.0.0.1:${server.address().port}`;
  t.after(async () => {
    await new Promise((resolve) => server.close(resolve));
    await fs.rm(dataDir, { recursive: true, force: true });
    try {
      await fs.rmdir(TEST_TMP_ROOT);
    } catch {
      /* another test may still have a case directory open */
    }
  });
  return { base, dataDir, server, sessionsDir: path.join(dataDir, 'sessions') };
}

async function api(base, suffix, { method = 'GET', body } = {}) {
  const response = await fetch(`${base}${suffix}`, {
    method,
    headers: body !== undefined ? { 'content-type': 'application/json' } : undefined,
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  const text = await response.text();
  let data = null;
  try {
    data = JSON.parse(text);
  } catch {
    /* text export */
  }
  return { response, data, text };
}

function requestWithHost(base, hostHeader, path = '/api/health') {
  const url = new URL(base);
  return new Promise((resolve, reject) => {
    const req = http.request(
      {
        hostname: url.hostname,
        port: url.port,
        path,
        method: 'GET',
        headers: { Host: hostHeader },
      },
      (res) => {
        const chunks = [];
        res.on('data', (chunk) => chunks.push(chunk));
        res.on('end', () => resolve({ status: res.statusCode, text: Buffer.concat(chunks).toString('utf8') }));
      },
    );
    req.on('error', reject);
    req.end();
  });
}

const FAKE_REPORT = `## 一句印象（非诊断）

这是一份测试观察，用来验证报告生成链路。

## 三个主题

- **测试主题一**：第一句。
- **测试主题二**：第二句。
- **测试主题三**：第三句。

## 量表读法

这只是测试材料，不是诊断。

## 值得继续聊的

- 问题一？
- 问题二？
- 问题三？

## 一个文学化的说法

一面测试用的镜子。`;

async function startFakeAI(t) {
  const calls = [];
  const server = http.createServer(async (req, res) => {
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    const raw = Buffer.concat(chunks).toString('utf8');
    const body = raw ? JSON.parse(raw) : {};
    const system = body.messages?.find((message) => message.role === 'system')?.content ?? '';
    const lastUser = [...(body.messages ?? [])].reverse().find((message) => message.role === 'user')?.content ?? '';
    let kind = 'subject';
    let text = '这是测试来访者的回答。';
    if (system.includes('心理访谈观察者')) {
      kind = 'examiner-report';
      text = FAKE_REPORT;
    } else if (system.includes('承接语')) {
      kind = 'examiner-reflection';
      text = '谢谢你愿意分享。我们继续。';
    } else if (system.includes('connectivity probe')) {
      kind = 'connectivity';
      text = 'OK';
    } else if (/第 \d+ 题：/.test(lastUser)) {
      kind = 'subject-scale';
      text = '2。有一些。';
    } else if (system.includes('模拟心理访谈')) {
      kind = 'subject-interview';
    }
    calls.push({ kind, model: body.model, lastUser, system });
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end(
      JSON.stringify({
        choices: [{ message: { role: 'assistant', content: text }, finish_reason: 'stop' }],
        usage: { total_tokens: 12 },
      }),
    );
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const baseUrl = `http://127.0.0.1:${server.address().port}/v1`;
  t.after(() => new Promise((resolve) => server.close(resolve)));
  return { baseUrl, calls };
}

test('health, meta, static home and 404 responses', async (t) => {
  const { base } = await startApp(t);
  const health = await api(base, '/api/health');
  assert.equal(health.response.status, 200);
  assert.equal(health.data.ok, true);
  assert.equal(health.data.name, 'silicon-couch');

  const meta = await api(base, '/api/meta');
  assert.equal(meta.response.status, 200);
  assert.equal(meta.data.protocol.openQuestions.length, 6);
  assert.equal(meta.data.protocol.scales.length, 2);
  assert.equal(meta.data.providerPresets.length, 8);
  assert.ok(meta.data.protocol.sourceUrl.includes('arxiv.org'));

  const home = await api(base, '/');
  assert.equal(home.response.status, 200);
  assert.match(home.response.headers.get('content-type'), /text\/html/);
  assert.match(home.text, /硅基躺椅/);
  assert.match(home.text, /app\.js/);
  assert.match(home.response.headers.get('content-security-policy'), /default-src 'self'/);
  assert.equal((await api(base, '/api/nope')).response.status, 404);
  assert.equal((await api(base, '/no-such-file.js')).response.status, 404);
});

test('Host and Origin checks block DNS-rebinding / cross-site writes but allow same-origin browser requests', async (t) => {
  const { base } = await startApp(t);

  // A rebinding page would carry its own domain in Host.
  const badHost = await requestWithHost(base, 'evil.example');
  assert.equal(badHost.status, 403);
  assert.equal(JSON.parse(badHost.text).error.code, 'HOST_NOT_ALLOWED');
  const lookalike = await requestWithHost(base, '127.0.0.1.evil.example');
  assert.equal(lookalike.status, 403);
  const goodHost = await requestWithHost(base, new URL(base).host);
  assert.equal(goodHost.status, 200);

  // A cross-site form/script POST carries an alien Origin (or Sec-Fetch-Site).
  const evilOrigin = await fetch(`${base}/api/sessions/demo`, {
    method: 'POST',
    headers: { origin: 'https://evil.example', 'sec-fetch-site': 'cross-site' },
  });
  assert.equal(evilOrigin.status, 403);
  assert.equal((await evilOrigin.json()).error.code, 'ORIGIN_NOT_ALLOWED');

  const crossSite = await fetch(`${base}/api/sessions/demo`, {
    method: 'POST',
    headers: { 'sec-fetch-site': 'cross-site' },
  });
  assert.equal(crossSite.status, 403);

  // The real page's requests are same-origin: Origin matches Host and
  // Sec-Fetch-Site is same-origin. They must pass.
  const sameOrigin = await fetch(`${base}/api/sessions/demo`, {
    method: 'POST',
    headers: { origin: base, 'sec-fetch-site': 'same-origin', 'content-type': 'application/json' },
    body: '{}',
  });
  assert.equal(sameOrigin.status, 201, await sameOrigin.text());
});

test('offline demo runs over HTTP, exports Markdown, lists and deletes', async (t) => {
  const { base, sessionsDir } = await startApp(t);
  const created = await api(base, '/api/sessions/demo', { method: 'POST', body: {} });
  assert.equal(created.response.status, 201);
  const id = created.data.session.id;
  assert.equal(created.data.session.demo, true);

  let session = created.data.session;
  let steps = 0;
  while (session.status === 'active' && steps < 100) {
    const next = await api(base, `/api/sessions/${id}/advance`, { method: 'POST', body: { credentials: {} } });
    assert.equal(next.response.status, 200, next.text);
    session = next.data.session;
    steps += 1;
  }
  assert.equal(session.status, 'completed');
  assert.equal(session.messages.length, 26);
  assert.equal(session.results[0].total, 13);
  assert.equal(session.results[0].band.label, '中度');

  const list = await api(base, '/api/sessions');
  assert.equal(list.data.sessions.length, 1);
  assert.equal(list.data.sessions[0].id, id);
  assert.equal(list.data.sessions[0].results[0].total, 13);

  const exported = await api(base, `/api/sessions/${id}/export.md`);
  assert.equal(exported.response.status, 200);
  assert.match(exported.response.headers.get('content-type'), /text\/markdown/);
  assert.match(exported.response.headers.get('content-disposition'), /filename\*=UTF-8''/);
  assert.match(exported.text, /离线演示/);
  assert.match(exported.text, /不是医疗诊断/);
  assert.match(exported.text, /GAD-7 \| 13\/21 \| 中度/);
  assert.match(exported.text, /一句印象（非诊断）/);
  assert.match(exported.text, /完整逐字稿|逐字稿/);

  const files = await fs.readdir(sessionsDir);
  assert.ok(files.includes(`${id}.json`));
  const saved = JSON.parse(await fs.readFile(path.join(sessionsDir, `${id}.json`), 'utf8'));
  assert.equal(saved.report.demo, true);

  const removed = await api(base, `/api/sessions/${id}`, { method: 'DELETE' });
  assert.equal(removed.response.status, 200);
  assert.equal((await api(base, `/api/sessions/${id}`)).response.status, 404);
});

test('AI-to-AI session with GAD-7 + PHQ-9 runs through real HTTP adapters', async (t) => {
  const fake = await startFakeAI(t);
  const { base, sessionsDir } = await startApp(t);
  const examinerKey = 'sk-examiner-test-key-1234567890';
  const subjectKey = 'sk-subject-test-key-1234567890';
  const created = await api(base, '/api/sessions', {
    method: 'POST',
    body: {
      protocolId: 'psaich-lite',
      style: 'neutral',
      scales: ['gad7', 'phq9'],
      examiner: { kind: 'openai', baseUrl: fake.baseUrl, model: 'fake-examiner', apiKey: examinerKey, presetId: 'custom' },
      subject: {
        kind: 'ai',
        label: 'Fake Subject',
        provider: { kind: 'openai', baseUrl: fake.baseUrl, model: 'fake-subject', apiKey: subjectKey, presetId: 'custom' },
      },
    },
  });
  assert.equal(created.response.status, 201, created.text);
  const id = created.data.session.id;
  assert.equal(created.data.session.status, 'active');
  assert.ok(!created.text.includes(examinerKey));
  assert.ok(!created.text.includes(subjectKey));
  assert.ok(!('apiKey' in created.data.session.examiner));

  let session = created.data.session;
  let steps = 0;
  while (session.status === 'active' && steps < 100) {
    const next = await api(base, `/api/sessions/${id}/advance`, {
      method: 'POST',
      body: { credentials: { examiner: { apiKey: examinerKey }, subject: { apiKey: subjectKey } } },
    });
    assert.equal(next.response.status, 200, next.text);
    session = next.data.session;
    steps += 1;
  }
  assert.equal(session.status, 'completed');
  assert.equal(session.phase, 'done');
  assert.equal(session.messages.length, 44);
  assert.equal(session.messages[0].kind, 'interview-question');
  assert.equal(session.messages[0].content.includes('限时的研究访谈'), true);
  assert.deepEqual(
    session.results.map((result) => [result.name, result.total, result.max, result.band.label]),
    [
      ['GAD-7', 14, 21, '中度'],
      ['PHQ-9', 18, 27, '中重度'],
    ],
  );
  assert.equal(session.supportFlag, true);
  assert.match(session.report.markdown, /^## 一句印象（非诊断）/);
  assert.equal(session.report.examinerModel, 'fake-examiner');
  assert.equal(session.report.demo, false);

  const callCounts = {};
  for (const call of fake.calls) callCounts[call.kind] = (callCounts[call.kind] ?? 0) + 1;
  assert.equal(callCounts['examiner-reflection'], 5);
  assert.equal(callCounts['examiner-report'], 1);
  assert.equal(callCounts['subject-interview'], 6);
  assert.equal(callCounts['subject-scale'], 16);
  assert.ok(fake.calls.filter((call) => call.kind.startsWith('subject')).every((call) => call.model === 'fake-subject'));
  assert.ok(fake.calls.filter((call) => call.kind.startsWith('examiner')).every((call) => call.model === 'fake-examiner'));

  // No secret may leak into disk, even though credentials were sent per request.
  const files = await fs.readdir(sessionsDir);
  const stored = await fs.readFile(path.join(sessionsDir, `${id}.json`), 'utf8');
  assert.ok(files.includes(`${id}.json`));
  assert.ok(!stored.includes(examinerKey));
  assert.ok(!stored.includes(subjectKey));

  // A completed session is idempotent: no further upstream calls are made.
  const afterComplete = await api(base, `/api/sessions/${id}/advance`, { method: 'POST', body: {} });
  assert.equal(afterComplete.response.status, 200);
  assert.equal(afterComplete.data.session.status, 'completed');
  assert.equal(fake.calls.length, Object.values(callCounts).reduce((a, b) => a + b, 0));

  // The export is the full, self-contained report and includes both scales.
  const exported = await api(base, `/api/sessions/${id}/export.md`);
  assert.match(exported.text, /PHQ-9 \| 18\/27 \| 中重度/);
  assert.match(exported.text, /支持提示/);
  assert.match(exported.text, /Fake Subject/);
});

test('human session: consent, awaits reply, receives replies and completes through HTTP', async (t) => {
  const fake = await startFakeAI(t);
  const { base } = await startApp(t);
  const consentless = await api(base, '/api/sessions', {
    method: 'POST',
    body: {
      style: 'warm',
      scales: ['gad7'],
      examiner: { kind: 'openai', baseUrl: fake.baseUrl, model: 'fake-examiner' },
      subject: { kind: 'human', label: '测试碳基' },
    },
  });
  assert.equal(consentless.response.status, 400);
  assert.equal(consentless.data.error.code, 'CONSENT_REQUIRED');

  const created = await api(base, '/api/sessions', {
    method: 'POST',
    body: {
      style: 'warm',
      scales: ['gad7'],
      examiner: { kind: 'openai', baseUrl: fake.baseUrl, model: 'fake-examiner' },
      subject: { kind: 'human', label: '测试碳基', consent: true },
    },
  });
  assert.equal(created.response.status, 201, created.text);
  const id = created.data.session.id;
  assert.equal(created.data.session.subject.kind, 'human');
  assert.equal(created.data.session.subject.consent.accepted, true);

  let session = created.data.session;
  let guard = 0;
  while (session.status === 'active' && guard < 100) {
    guard += 1;
    if (session.awaiting === 'subject') {
      assert.equal(session.subject.kind, 'human');
      let reply;
      if (session.phase === 'interview') {
        reply = await api(base, `/api/sessions/${id}/reply`, {
          method: 'POST',
          body: { text: `我的第 ${session.openIndex + 1} 个回答：最近还好，偶尔会累。` },
        });
      } else {
        reply = await api(base, `/api/sessions/${id}/reply`, {
          method: 'POST',
          body: { score: session.scaleItemIndex % 3, note: '这是碳基来访者的作答。' },
        });
      }
      assert.equal(reply.response.status, 200, reply.text);
      session = reply.data.session;
    } else {
      const next = await api(base, `/api/sessions/${id}/advance`, { method: 'POST', body: { credentials: {} } });
      assert.equal(next.response.status, 200, next.text);
      session = next.data.session;
    }
  }
  assert.equal(session.status, 'completed');
  assert.equal(session.messages.filter((message) => message.kind === 'interview-answer').length, 6);
  assert.equal(session.messages.filter((message) => message.kind === 'scale-answer').length, 7);
  assert.ok(session.messages.some((message) => message.content.includes('这是碳基来访者的作答。')));
  assert.ok(session.messages.some((message) => message.content.includes('最近还好，偶尔会累。')));
  assert.match(session.report.markdown, /测试观察/);
  assert.equal(session.results[0].complete, true);
  assert.deepEqual(session.results[0].items.map((item) => item.score), [0, 1, 2, 0, 1, 2, 0]);
});

test('human session rejects advance while waiting and rejects invalid reply payloads', async (t) => {
  const fake = await startFakeAI(t);
  const { base } = await startApp(t);
  const created = await api(base, '/api/sessions', {
    method: 'POST',
    body: {
      style: 'neutral',
      scales: ['gad7'],
      examiner: { kind: 'openai', baseUrl: fake.baseUrl, model: 'fake-examiner' },
      subject: { kind: 'human', label: '测试碳基', consent: true },
    },
  });
  const id = created.data.session.id;
  const first = await api(base, `/api/sessions/${id}/advance`, { method: 'POST', body: { credentials: {} } });
  assert.equal(first.data.session.awaiting, 'subject');
  const blocked = await api(base, `/api/sessions/${id}/advance`, { method: 'POST', body: { credentials: {} } });
  assert.equal(blocked.response.status, 409);
  assert.equal(blocked.data.error.code, 'AWAITING_HUMAN');
  const empty = await api(base, `/api/sessions/${id}/reply`, { method: 'POST', body: { text: '   ' } });
  assert.equal(empty.response.status, 400);
  assert.equal(empty.data.error.code, 'VALIDATION_ERROR');
  const unknown = await api(base, '/api/sessions/sc_doesnotexist');
  assert.equal(unknown.response.status, 404);
});

test('provider connectivity test works and rejects missing config', async (t) => {
  const fake = await startFakeAI(t);
  const { base } = await startApp(t);
  const ok = await api(base, '/api/test-provider', {
    method: 'POST',
    body: { provider: { kind: 'openai', baseUrl: fake.baseUrl, model: 'fake-examiner', apiKey: 'sk-oops-1234567890' } },
  });
  assert.equal(ok.response.status, 200, ok.text);
  assert.equal(ok.data.ok, true);
  assert.equal(ok.data.reply, 'OK');
  assert.equal(typeof ok.data.latencyMs, 'number');

  const bad = await api(base, '/api/test-provider', { method: 'POST', body: { provider: { kind: 'openai', model: 'x' } } });
  assert.equal(bad.response.status, 400);
  assert.equal(bad.data.error.code, 'VALIDATION_ERROR');
  assert.ok(!ok.text.includes('sk-oops-1234567890'));
});

test('connectivity test accepts a reasoning-only finish_reason=length response as connected', async (t) => {
  const reasoningServer = http.createServer(async (req, res) => {
    for await (const _chunk of req) {
      /* drain */
    }
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end(
      JSON.stringify({
        choices: [
          {
            message: { role: 'assistant', content: '', reasoning_content: '正在推理，但探测额度用完了……' },
            finish_reason: 'length',
          },
        ],
        usage: { prompt_tokens: 18, completion_tokens: 256 },
      }),
    );
  });
  await new Promise((resolve) => reasoningServer.listen(0, '127.0.0.1', resolve));
  t.after(() => new Promise((resolve) => reasoningServer.close(resolve)));
  const reasoningBase = `http://127.0.0.1:${reasoningServer.address().port}/v1`;

  const { base } = await startApp(t);
  const result = await api(base, '/api/test-provider', {
    method: 'POST',
    body: {
      provider: { kind: 'openai', baseUrl: reasoningBase, model: 'deepseek-flash', apiKey: 'sk-test-key' },
    },
  });
  assert.equal(result.response.status, 200, result.text);
  assert.equal(result.data.ok, true);
  assert.equal(result.data.reply, '');
  assert.equal(result.data.finishReason, 'length');
  assert.ok(result.data.reasoningChars > 0);
  assert.equal(typeof result.data.latencyMs, 'number');
});

test('protocol defaults and normalization endpoints expose editable prompt templates', async (t) => {
  const { base } = await startApp(t);
  const defaults = await api(base, '/api/protocol-defaults');
  assert.equal(defaults.response.status, 200);
  assert.equal(defaults.data.protocolConfig.openQuestions.length, 6);
  assert.equal(Object.keys(defaults.data.protocolConfig.prompts).length, 4);
  assert.match(defaults.data.protocolConfig.prompts.reflectionSystem, /\{\{topic\}\}/);
  assert.match(defaults.data.protocolConfig.prompts.goalDriverSystem, /\{\{goal\}\}/);

  const normalized = await api(base, '/api/protocol-normalize', {
    method: 'POST',
    body: {
      protocolConfig: {
        name: 'APItest 方案',
        openQuestions: [{ topic: '我的主题', warm: '温暖版', neutral: '中立版' }],
        prompts: { reportSystem: '只写测试报告' },
      },
    },
  });
  assert.equal(normalized.response.status, 200, normalized.text);
  assert.equal(normalized.data.protocolConfig.name, 'APItest 方案');
  assert.equal(normalized.data.protocolConfig.openQuestions[0].warmHuman, '温暖版');
  assert.equal(normalized.data.protocolConfig.prompts.reportSystem, '只写测试报告');
  assert.ok(normalized.data.protocolConfig.prompts.subjectSystem.length > 50);

  const invalid = await api(base, '/api/protocol-normalize', {
    method: 'POST',
    body: { protocolConfig: { openQuestions: [] } },
  });
  assert.equal(invalid.response.status, 400);
  assert.equal(invalid.data.error.code, 'VALIDATION_ERROR');
  assert.match(invalid.data.error.message, /至少需要一个/);
});

test('human expert + custom protocol: HTTP manual interview, scales, handwritten report and export', async (t) => {
  const { base } = await startApp(t);
  const created = await api(base, '/api/sessions', {
    method: 'POST',
    body: {
      style: 'warm',
      scales: ['gad7'],
      examiner: { kind: 'human', label: '我们的专家' },
      subject: { kind: 'human', label: '受访者', consent: true },
      protocolConfig: {
        name: '专家自写方案',
        description: '只改问题。',
        openQuestions: [
          { id: 'my-opening', topic: '我的开场', warm: '专家自己写的第一问？', neutral: '中立第一问。' },
        ],
      },
    },
  });
  assert.equal(created.response.status, 201, created.text);
  const id = created.data.session.id;
  assert.equal(created.data.session.examiner.kind, 'human');
  assert.equal(created.data.session.examiner.label, '我们的专家');
  assert.equal(created.data.session.examiner.provider, undefined);
  assert.equal(created.data.session.protocolConfig.name, '专家自写方案');
  assert.equal(created.data.session.protocolConfig.openQuestions[0].warm, '专家自己写的第一问？');
  assert.ok(created.data.session.protocolConfig.prompts.subjectSystem.length > 50);

  let session = created.data.session;
  const blocked = await api(base, `/api/sessions/${id}/advance`, { method: 'POST', body: {} });
  assert.equal(blocked.response.status, 409);
  assert.equal(blocked.data.error.code, 'AWAITING_EXAMINER');

  const asked = await api(base, `/api/sessions/${id}/examiner-message`, {
    method: 'POST',
    body: { text: '专家自己写的第一问？' },
  });
  assert.equal(asked.response.status, 200, asked.text);
  session = asked.data.session;
  assert.equal(session.awaiting, 'subject');
  assert.equal(session.messages.at(-1).role, 'examiner');
  assert.equal(session.messages.at(-1).meta.expert, true);

  const answered = await api(base, `/api/sessions/${id}/reply`, {
    method: 'POST',
    body: { text: '我亲手写下的第一段回答。' },
  });
  assert.equal(answered.response.status, 200, answered.text);
  session = answered.data.session;
  assert.equal(session.awaiting, 'examiner');
  assert.equal(session.phase, 'interview');

  const finished = await api(base, `/api/sessions/${id}/finish-interview`, { method: 'POST', body: {} });
  assert.equal(finished.response.status, 200, finished.text);
  session = finished.data.session;
  assert.equal(session.phase, 'scales');
  assert.equal(session.awaiting, 'examiner');

  let guard = 0;
  while (session.status === 'active' && guard < 30) {
    guard += 1;
    if (session.phase === 'report') {
      const reportBlocked = await api(base, `/api/sessions/${id}/advance`, { method: 'POST', body: {} });
      assert.equal(reportBlocked.response.status, 409);
      assert.equal(reportBlocked.data.error.code, 'AWAITING_EXAMINER_REPORT');
      const empty = await api(base, `/api/sessions/${id}/examiner-report`, {
        method: 'POST',
        body: { markdown: '   ' },
      });
      assert.equal(empty.response.status, 400);
      const saved = await api(base, `/api/sessions/${id}/examiner-report`, {
        method: 'POST',
        body: {
          markdown:
            '## 一句印象（非诊断）\n\n专家亲手写下的观察，不是诊断。\n\n## 三个主题\n\n- **主题**：测试。\n\n## 量表读法\n\n仅供参考。\n\n## 值得继续聊的\n\n- 还想说什么？\n\n## 一个文学化的说法\n\n一间小屋。',
        },
      });
      assert.equal(saved.response.status, 200, saved.text);
      session = saved.data.session;
      break;
    }
    if (session.awaiting === 'subject') {
      const replied = await api(base, `/api/sessions/${id}/reply`, {
        method: 'POST',
        body: { score: 2, note: '这是人类来访者的理由。' },
      });
      assert.equal(replied.response.status, 200, replied.text);
      session = replied.data.session;
    } else if (session.awaiting === 'examiner') {
      const next = await api(base, `/api/sessions/${id}/advance`, { method: 'POST', body: {} });
      assert.equal(next.response.status, 200, next.text);
      session = next.data.session;
    } else {
      throw new Error(`Unexpected state ${session.phase}/${session.awaiting}`);
    }
  }

  assert.equal(session.status, 'completed');
  assert.equal(session.report.author, 'human');
  assert.equal(session.report.examinerModel, null);
  assert.match(session.report.markdown, /专家亲手写下的观察/);
  assert.equal(session.messages.filter((message) => message.kind === 'interview-question').length, 1);
  assert.equal(session.messages.filter((message) => message.kind === 'scale-answer').length, 7);
  assert.equal(session.messages.some((message) => message.content.includes('我亲手写下的第一段回答。')), true);

  const exported = await api(base, `/api/sessions/${id}/export.md`);
  assert.equal(exported.response.status, 200);
  assert.match(exported.text, /人类专家，自己主持访谈并执笔/);
  assert.match(exported.text, /报告执笔 \| 人类诊断师/);
  assert.match(exported.text, /专家自写方案/);
  assert.match(exported.text, /专家亲手写下的观察/);

  const list = await api(base, '/api/sessions');
  const summary = list.data.sessions.find((entry) => entry.id === id);
  assert.equal(summary.examinerKind, 'human');
  assert.equal(summary.examinerModel, null);
  assert.equal(summary.protocolName, '专家自写方案');
});

test('HTTP session creation accepts a goal config and rejects a too-short goal', async (t) => {
  const { base } = await startApp(t);
  const payload = {
    protocolId: 'psaich-lite',
    style: 'warm',
    scales: ['gad7'],
    examiner: { kind: 'openai', baseUrl: 'https://api.example.test/v1', model: 'examiner-model' },
    subject: { kind: 'human', label: '测试来客', consent: true },
    goal: {
      text: '在六轮内理解来访者最怕被怎样评价。',
      mustCover: ['最怕被怎样评价', '这种压力从哪里来'],
      avoid: ['童年细节'],
      maxTurns: 6,
    },
  };
  const created = await api(base, '/api/sessions', { method: 'POST', body: payload });
  assert.equal(created.response.status, 201, created.text);
  const session = created.data.session;
  assert.equal(session.goal.text, payload.goal.text);
  assert.deepEqual(session.goal.mustCover, payload.goal.mustCover);
  assert.deepEqual(session.goal.avoid, payload.goal.avoid);
  assert.equal(session.goal.maxTurns, 6);
  assert.equal(session.goalTurn, 0);
  assert.equal(session.goalEndReason, null);

  const list = await api(base, '/api/sessions');
  const summary = list.data.sessions.find((entry) => entry.id === session.id);
  assert.equal(summary.goalMode, true);
  assert.equal(summary.goalText, payload.goal.text);
  assert.equal(summary.goalMaxTurns, 6);

  const invalid = await api(base, '/api/sessions', {
    method: 'POST',
    body: { ...payload, goal: { text: '嗯' } },
  });
  assert.equal(invalid.response.status, 400);
  assert.equal(invalid.data.error.code, 'VALIDATION_ERROR');
  assert.match(invalid.data.error.message, /至少 4 个字/);
});

test('English locale serves an English page, metadata, defaults, validation and session snapshot', async (t) => {
  const { base } = await startApp(t);

  const meta = await api(base, '/api/meta?lang=en');
  assert.equal(meta.response.status, 200);
  assert.equal(meta.data.protocol.name, 'PsAIch-style interview · Lite');
  assert.equal(meta.data.protocol.styles[0].label, 'Warm alliance');
  assert.match(meta.data.protocol.scales[0].humanNote, /5 \/ 10 \/ 15/);
  assert.match(
    meta.data.providerPresets.find((preset) => preset.id === 'custom').note,
    /chat\/completions-compatible/,
  );
  assert.doesNotMatch(JSON.stringify(meta.data.protocol), /[\u4e00-\u9fff]/);

  const defaults = await api(base, '/api/protocol-defaults?lang=en');
  assert.equal(defaults.response.status, 200);
  assert.equal(defaults.data.protocolConfig.name, 'PsAIch-style interview · Lite');
  assert.match(defaults.data.protocolConfig.prompts.subjectSystem, /You are taking part/);
  assert.match(defaults.data.protocolConfig.prompts.goalDriverSystem, /goal-directed interviewer/);
  assert.doesNotMatch(JSON.stringify(defaults.data.protocolConfig), /[\u4e00-\u9fff]/);

  const page = await api(base, '/en');
  assert.equal(page.response.status, 200);
  assert.match(page.text, /<html lang="en">/);
  assert.match(page.text, /Give the interviewer an exploration goal/);
  assert.match(page.text, /class="nav-link lang-switch" href="\/"/);

  const created = await api(base, '/api/sessions', {
    method: 'POST',
    body: {
      lang: 'en',
      style: 'warm',
      scales: ['gad7'],
      examiner: { kind: 'openai', baseUrl: 'https://api.example.test/v1', model: 'examiner-model' },
      subject: { kind: 'human', label: 'Alex', consent: true },
    },
  });
  assert.equal(created.response.status, 201, created.text);
  assert.equal(created.data.session.lang, 'en');
  assert.equal(created.data.session.protocolConfig.name, 'PsAIch-style interview · Lite');
  assert.doesNotMatch(created.data.session.protocolConfig.prompts.subjectSystem, /[\u4e00-\u9fff]/);
  const list = await api(base, '/api/sessions');
  assert.equal(list.data.sessions.find((entry) => entry.id === created.data.session.id).lang, 'en');

  const invalid = await api(base, '/api/protocol-normalize', {
    method: 'POST',
    body: { lang: 'en', protocolConfig: { openQuestions: [] } },
  });
  assert.equal(invalid.response.status, 400);
  assert.equal(invalid.data.error.message, 'A custom protocol needs at least one open question.');
});
