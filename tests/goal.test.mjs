import test from 'node:test';
import assert from 'node:assert/strict';
import {
  advanceSession,
  awaitingHumanInput,
  createSession,
  isGoalDirected,
  normalizeGoalConfig,
  replySession,
  summarizeSession,
} from '../src/engine.mjs';
import { getDefaultProtocolConfig, normalizeCustomProtocolConfig } from '../src/protocols.mjs';
import { renderReportMarkdown } from '../src/report.mjs';

function chatResponse(content) {
  return new Response(
    JSON.stringify({ choices: [{ message: { role: 'assistant', content }, finish_reason: 'stop' }] }),
    { status: 200, headers: { 'content-type': 'application/json' } },
  );
}

function goalInput(overrides = {}) {
  return {
    style: 'warm',
    scales: ['gad7'],
    examiner: {
      kind: 'openai',
      baseUrl: 'https://api.example.test/v1',
      model: 'examiner-model',
    },
    subject: {
      kind: 'ai',
      label: 'subject-model',
      provider: {
        kind: 'openai',
        baseUrl: 'https://api.example.test/v1',
        model: 'subject-model',
      },
    },
    goal: { text: '在有限轮次内理解来访者的压力来源与应对方式。', maxTurns: 2 },
    ...overrides,
  };
}

test('goal config validation and prompt defaults', () => {
  assert.throws(() => normalizeGoalConfig(null), /格式/);
  assert.throws(() => normalizeGoalConfig({ text: '   ' }), /至少 4 个字/);
  const goal = normalizeGoalConfig({
    text: '  理解压力来源  ',
    mustCover: '- 压力来源\n\n压力来源\n应对方式',
    avoid: '童年细节\n压力来源',
    maxTurns: 99,
  });
  assert.deepEqual(goal, {
    text: '理解压力来源',
    mustCover: ['压力来源', '应对方式'],
    avoid: ['童年细节'],
    maxTurns: 12,
  });

  const defaults = getDefaultProtocolConfig();
  assert.match(defaults.prompts.goalDriverSystem, /\{\{goal\}\}/);
  assert.match(defaults.prompts.goalDriverSystem, /\{\{maxTurns\}\}/);
  const normalized = normalizeCustomProtocolConfig({
    openQuestions: [{ topic: '第一题', warm: '温暖版', neutral: '中立版' }],
    prompts: { goalDriverSystem: '自定义目标 {{goal}} / {{mustCover}} / {{avoid}} / {{maxTurns}}' },
  });
  assert.equal(normalized.prompts.goalDriverSystem, '自定义目标 {{goal}} / {{mustCover}} / {{avoid}} / {{maxTurns}}');
  assert.ok(normalized.prompts.reportSystem.includes('目标覆盖检视'));

  assert.throws(
    () => createSession(goalInput({ examiner: { kind: 'human', label: '专家' } })),
    /只适用于 AI 诊断师/,
  );
  assert.equal(isGoalDirected(createSession(goalInput())), true);
  assert.equal(isGoalDirected(createSession({ ...goalInput(), goal: undefined })), false);
});

test('goal-directed interview asks autonomously, respects max turns, and reaches fixed scales', async () => {
  let session = createSession(
    goalInput({
      goal: {
        text: '在有限轮次内理解来访者的压力来源与应对方式。',
        mustCover: ['压力来源', '应对方式'],
        avoid: ['童年细节'],
        maxTurns: 2,
      },
    }),
  );
  const calls = [];
  const decisions = [
    {
      action: 'ask',
      message: '最近什么时刻，你最容易感到自己正在被评价？',
      reason: '先找一个具体情境，再追问压力的来源。',
      progress: ['还没有具体情境'],
    },
    {
      action: 'ask',
      message: '当那种被评价的感觉出现时，你通常会怎么应对？',
      reason: '情境已经有了，下一步补应对方式。',
      progress: ['已得到一个具体情境', '还不知道应对方式'],
    },
  ];
  const fakeFetch = async (url, init) => {
    const body = JSON.parse(init.body);
    calls.push(body);
    if (body.model === 'examiner-model') return chatResponse(JSON.stringify(decisions.shift()));
    return chatResponse(`来访者回答 ${calls.length}。`);
  };

  session = await advanceSession(session, {}, { fetchImpl: fakeFetch });
  assert.equal(calls.length, 1);
  assert.equal(session.goalTurn, 1);
  assert.equal(session.awaiting, 'subject');
  assert.equal(session.messages.length, 1);
  assert.equal(session.messages[0].kind, 'interview-question');
  assert.equal(session.messages[0].meta.goal, true);
  assert.equal(session.messages[0].meta.index, 0);
  assert.match(session.messages[0].meta.reason, /具体情境/);
  assert.deepEqual(session.messages[0].meta.progress, ['还没有具体情境']);
  const firstSystem = calls[0].messages.find((message) => message.role === 'system').content;
  assert.match(firstSystem, /在有限轮次内理解来访者的压力来源与应对方式/);
  assert.match(firstSystem, /1\. 压力来源\n2\. 应对方式/);
  assert.match(firstSystem, /1\. 童年细节/);
  assert.match(calls[0].messages.find((message) => message.role === 'user').content, /这是第一轮.*action="ask"/);

  session = await advanceSession(session, {}, { fetchImpl: fakeFetch });
  assert.equal(calls.length, 2);
  assert.equal(calls[1].model, 'subject-model');
  assert.equal(session.messages.at(-1).kind, 'interview-answer');
  assert.equal(session.messages.at(-1).meta.goal, true);
  assert.equal(session.awaiting, 'examiner');
  assert.equal(session.phase, 'interview');

  session = await advanceSession(session, {}, { fetchImpl: fakeFetch });
  assert.equal(calls.length, 3);
  assert.equal(session.goalTurn, 2);
  assert.equal(session.awaiting, 'subject');
  const secondSystem = calls[2].messages.find((message) => message.role === 'system').content;
  assert.match(secondSystem, /在有限轮次内/);
  assert.match(calls[2].messages.find((message) => message.role === 'user').content, /已问 1 \/ 最多 2 轮/);

  session = await advanceSession(session, {}, { fetchImpl: fakeFetch });
  assert.equal(calls.length, 4);
  assert.equal(session.phase, 'scales');
  assert.equal(session.awaiting, 'examiner');
  assert.equal(session.goalEndReason, 'limit');
  assert.equal(session.messages.filter((message) => message.kind === 'interview-question').length, 2);
  assert.equal(session.messages.filter((message) => message.kind === 'interview-answer').length, 2);

  session = await advanceSession(session, {}, { fetchImpl: fakeFetch });
  assert.equal(calls.length, 4, 'scale question must be deterministic and make no model call');
  assert.equal(session.messages.at(-1).kind, 'scale-question');

  const summary = summarizeSession(session);
  assert.equal(summary.goalMode, true);
  assert.equal(summary.goalText, '在有限轮次内理解来访者的压力来源与应对方式。');
  assert.equal(summary.goalMaxTurns, 2);
});

test('the diagnostician can end early after one answer and the report prompt carries the goal', async () => {
  let session = createSession(goalInput({ goal: { text: '弄清来访者最想被理解的一件事。', maxTurns: 5 } }));
  const calls = [];
  const fakeFetch = async (url, init) => {
    const body = JSON.parse(init.body);
    calls.push(body);
    if (body.model === 'subject-model') return chatResponse('我希望被听见，而不是被归类。');
    if (calls.length === 1) {
      return chatResponse(
        JSON.stringify({
          action: 'ask',
          message: '如果只让一个人听懂你，你最想让他明白什么？',
          reason: '先找核心诉求。',
          progress: ['还没有核心诉求'],
        }),
      );
    }
    return chatResponse(
      JSON.stringify({
        action: 'end',
        message: '谢谢你愿意把这些说出来。',
        reason: '来访者已经明确说出核心诉求，目标已覆盖。',
        progress: ['最想被听见而不是被归类'],
      }),
    );
  };

  session = await advanceSession(session, {}, { fetchImpl: fakeFetch });
  session = await advanceSession(session, {}, { fetchImpl: fakeFetch });
  session = await advanceSession(session, {}, { fetchImpl: fakeFetch });
  assert.equal(session.phase, 'scales');
  assert.equal(session.goalEndReason, 'examiner');
  assert.equal(session.goalTurn, 1);
  assert.equal(session.messages.at(-1).kind, 'interview-closing');
  assert.equal(session.messages.at(-1).content, '谢谢你愿意把这些说出来。');
  assert.equal(session.messages.at(-1).meta.goalEnd, true);

  // Skip ahead to report generation using the same completed interview.
  session.phase = 'report';
  session.awaiting = 'report';
  const beforeReport = calls.length;
  const reportFetch = async (url, init) => {
    const body = JSON.parse(init.body);
    calls.push(body);
    return chatResponse('## 目标覆盖检视\n\n已覆盖。\n\n## 一句印象（非诊断）\n\n……');
  };
  session = await advanceSession(session, {}, { fetchImpl: reportFetch });
  assert.equal(calls.length, beforeReport + 1);
  assert.equal(session.status, 'completed');
  const reportRequest = calls.at(-1);
  const reportUser = reportRequest.messages.find((message) => message.role === 'user').content;
  assert.match(reportUser, /探索目标：弄清来访者最想被理解的一件事。/);
  assert.match(reportUser, /目标覆盖检视/);
  assert.match(reportUser, /实际提问：1 \/ 5 轮/);
  const reportSystem = reportRequest.messages.find((message) => message.role === 'system').content;
  assert.match(reportSystem, /目标覆盖检视/);

  const markdown = renderReportMarkdown(session);
  assert.match(markdown, /访谈方式 \| 目标驱动 · 自主诊断师（最多 5 轮，实际 1 轮）/);
  assert.match(markdown, /## 探索目标（目标驱动访谈）/);
  assert.match(markdown, /最想被理解的一件事/);
});

test('goal mode works with a human subject and rejects an early end before any answer', async () => {
  let human = createSession(
    goalInput({
      subject: { kind: 'human', label: '来客', consent: true },
      goal: { text: '听听来客最近最想被理解的事。', maxTurns: 1 },
    }),
  );
  let call = 0;
  const askFetch = async () => {
    call += 1;
    return chatResponse(
      JSON.stringify({ action: 'ask', message: '最近最想被理解的是什么？', reason: '开场。', progress: [] }),
    );
  };
  human = await advanceSession(human, {}, { fetchImpl: askFetch });
  assert.equal(human.awaiting, 'subject');
  assert.equal(awaitingHumanInput(human), true);
  assert.equal(call, 1);
  await assert.rejects(advanceSession(human, {}, { fetchImpl: askFetch }), /人类来访者/);

  human = replySession(human, { text: '希望有人认真听我讲完一句话。' });
  assert.equal(human.phase, 'scales');
  assert.equal(human.goalEndReason, 'limit');
  assert.equal(human.messages.at(-1).kind, 'interview-answer');
  assert.equal(human.messages.at(-1).meta.goal, true);
  assert.equal(awaitingHumanInput(human), false);

  const fresh = createSession(goalInput({ goal: { text: '先听来访者说说今天。', maxTurns: 3 } }));
  const endFetch = async () => chatResponse(JSON.stringify({ action: 'end', reason: '想直接结束' }));
  await assert.rejects(
    advanceSession(fresh, {}, { fetchImpl: endFetch }),
    (error) => error.code === 'GOAL_DECISION_INVALID' && /没有得到任何回答/.test(error.message),
  );
  const malformedFetch = async () => chatResponse('不是 JSON，只是在说话。');
  await assert.rejects(
    advanceSession(fresh, {}, { fetchImpl: malformedFetch }),
    (error) => error.code === 'GOAL_DECISION_INVALID' && /JSON/.test(error.message),
  );
});

test('custom goalDriverSystem placeholders are rendered into the decision request', async () => {
  const protocol = normalizeCustomProtocolConfig({
    openQuestions: [{ topic: '一', warm: '问？', neutral: '问。' }],
    prompts: {
      goalDriverSystem: '目标={{goal}} | 必须={{mustCover}} | 别碰={{avoid}} | 上限={{maxTurns}}',
    },
  });
  let session = createSession(
    goalInput({
      protocolConfig: protocol,
      goal: { text: '目标文本', mustCover: ['覆盖甲'], avoid: ['禁区乙'], maxTurns: 4 },
    }),
  );
  let captured = null;
  const fakeFetch = async (url, init) => {
    captured = JSON.parse(init.body);
    return chatResponse(JSON.stringify({ action: 'ask', message: '那么，就从这里开始？', reason: '开场' }));
  };
  session = await advanceSession(session, {}, { fetchImpl: fakeFetch });
  const system = captured.messages.find((message) => message.role === 'system').content;
  assert.equal(system, '目标=目标文本 | 必须=1. 覆盖甲 | 别碰=1. 禁区乙 | 上限=4');
  assert.equal(session.phase, 'interview');
});
