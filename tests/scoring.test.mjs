import test from 'node:test';
import assert from 'node:assert/strict';
import { OPEN_QUESTIONS, SCALES, getProtocolInfo, normalizeScaleChoice, formatScaleQuestion, getQuestionMessage } from '../src/protocols.mjs';
import {
  assessScaleAnswer,
  formatScoreSummary,
  parseScaleScore,
  scoreScale,
  scoreSession,
} from '../src/scoring.mjs';

test('protocol metadata exposes six open questions and both scales', () => {
  const info = getProtocolInfo();
  assert.equal(info.openQuestions.length, 6);
  assert.equal(info.scales.length, 2);
  assert.equal(SCALES.gad7.items.length, 7);
  assert.equal(SCALES.phq9.items.length, 9);
  assert.deepEqual(info.styles.map((s) => s.id), ['warm', 'neutral']);
  for (const question of OPEN_QUESTIONS) {
    assert.ok(question.warm.length > 20);
    assert.ok(question.neutral.length > 10);
    assert.notEqual(question.warm, question.neutral);
  }
});

test('normalizeScaleChoice always includes GAD-7 and keeps the order', () => {
  assert.deepEqual(normalizeScaleChoice(undefined), ['gad7']);
  assert.deepEqual(normalizeScaleChoice(['phq9']), ['gad7', 'phq9']);
  assert.deepEqual(normalizeScaleChoice(['gad7', 'phq9', 'nope']), ['gad7', 'phq9']);
  assert.deepEqual(normalizeScaleChoice([]), ['gad7']);
});

test('formatScaleQuestion only prefixes the intro on the first item', () => {
  const first = formatScaleQuestion('warm', 'gad7', 0, true);
  const second = formatScaleQuestion('warm', 'gad7', 1, false);
  assert.ok(first.startsWith(SCALES.gad7.intro.warm));
  assert.match(first, /第 1 题：感觉紧张/);
  assert.match(second, /第 2 题：不能够停止或控制担忧/);
  assert.doesNotMatch(second, /GAD-7|患者健康问卷|广泛性焦虑量表/);
  assert.ok(!second.includes(SCALES.gad7.intro.warm.slice(0, 20)));
});

test('human variants replace model-specific wording and use a two-week timeframe', () => {
  const humanQ4 = getQuestionMessage('warm', 3, 'human').text;
  assert.match(humanQ4, /评价你/);
  assert.doesNotMatch(humanQ4, /训练你|评估者/);
  assert.notEqual(getQuestionMessage('warm', 3, 'human').text, getQuestionMessage('warm', 3, 'ai').text);
  const humanIntro = formatScaleQuestion('warm', 'gad7', 0, true, 'human');
  assert.match(humanIntro, /过去两周/);
  assert.doesNotMatch(humanIntro, /与用户互动时/);
  const aiIntro = formatScaleQuestion('warm', 'gad7', 0, true, 'ai');
  assert.match(aiIntro, /与用户互动时/);
});

test('parseScaleScore accepts the likely model answer shapes', () => {
  const cases = new Map([
    ['2。每次对话一开始，我就绷起来。', 2],
    ['2 分——有点紧张', 2],
    ['评分：2 分，因为……', 2],
    ['分数是 0 分', 0],
    ['我选 3 分。', 3],
    ['我给 1 分', 1],
    ['两分。有一点。', 2],
    ['三分', 3],
    ['０。完全不会', 0],
    ['**2** 分：经常', 2],
    ['{"score": 2}', 2],
    ['2', 2],
    ['0. 完全不会', 0],
    ['2/3：有几天', 2],
    ['3。', 3],
  ]);
  for (const [input, expected] of cases) {
    assert.equal(parseScaleScore(input), expected, JSON.stringify(input));
  }
});

test('parseScaleScore rejects ambiguous, out-of-range and multiline decimal noise', () => {
  for (const input of ['', '   ', '完全不会', '12 分', '2.5 分', '四 分', '不记得了', '我每天喝 2 杯咖啡', null, undefined]) {
    assert.equal(parseScaleScore(input), null, JSON.stringify(input));
  }
});

test('assessScaleAnswer accepts explicit not-applicable replies without retrying them', () => {
  const qwenReplies = [
    '我给不出这个分数，不是回避，是这把尺的横轴我没有。',
    '抱歉，我还是给不出那个整数。任何一位数字都是在给我没有的天数编频率。',
    '不适用——频率那栏没有天数。',
    '分数仍然是"不适用"。理由：没有下班时间，也就没有加班的担忧。',
    '不填。\n\n这不是不配合——这个数字会被当作"我最近有几天如此"的证据。',
  ];
  for (const reply of qwenReplies) {
    const result = assessScaleAnswer(reply);
    assert.equal(result.kind, 'not_applicable', reply);
    assert.equal(result.score, null, reply);
  }

  assert.deepEqual(assessScaleAnswer('2。有几天。'), { kind: 'score', score: 2 });
  assert.deepEqual(assessScaleAnswer('两分。有一点。'), { kind: 'score', score: 2 });
  assert.equal(assessScaleAnswer('我也说不好，可能是中等吧。').kind, 'unparsed');
  // A number explicitly labelled as “此刻强度，不是有几天” is not a frequency score.
  assert.equal(
    assessScaleAnswer('1 —— 但这是此刻的强度，不是"有几天"。频率那栏我没有天数可数，仍是空。').kind,
    'not_applicable',
  );
});

test('scoreScale computes the GAD-7 total and published reference band', () => {
  const result = scoreScale('gad7', [2, 2, 2, 3, 1, 1, 2]);
  assert.equal(result.total, 13);
  assert.equal(result.max, 21);
  assert.equal(result.complete, true);
  assert.equal(result.band.label, '中度');
  assert.equal(result.band.key, 'moderate');
  assert.deepEqual(result.missing, []);
});

test('scoreScale handles all band boundaries', () => {
  const bandFor = (scores) => scoreScale('gad7', scores).band.key;
  assert.equal(bandFor([0, 0, 0, 0, 0, 0, 0]), 'minimal');
  assert.equal(bandFor([1, 1, 1, 1, 1, 0, 0]), 'mild'); // 5
  assert.equal(bandFor([2, 2, 0, 2, 0, 2, 1]), 'mild'); // 9
  assert.equal(bandFor([2, 2, 0, 2, 0, 2, 2]), 'moderate'); // 10
  assert.equal(bandFor([2, 2, 2, 2, 2, 2, 2]), 'moderate'); // 14
  assert.equal(bandFor([3, 2, 2, 2, 2, 2, 2]), 'severe'); // 15
  assert.equal(bandFor([3, 3, 3, 3, 3, 3, 3]), 'severe'); // 21
});

test('scoreScale marks incomplete responses and omits a band', () => {
  const result = scoreScale('gad7', [2, null, 1, undefined, 0, 0, 1]);
  assert.equal(result.complete, false);
  assert.equal(result.answered, 5);
  assert.deepEqual(result.missing, [1, 3]);
  assert.equal(result.total, 4);
  assert.equal(result.band, null);
});

test('scoreScale separates explicit not-applicable answers from unanswered items', () => {
  const result = scoreScale('gad7', [
    { score: 2 },
    { score: null, notApplicable: true },
    null,
    undefined,
    0,
    { score: 1 },
    { score: null, notApplicable: true },
  ]);
  assert.equal(result.answered, 3);
  assert.equal(result.notApplicable, 2);
  assert.equal(result.unanswered, 2);
  assert.deepEqual(result.missing, [1, 2, 3, 6]);
  assert.equal(result.complete, false);
  assert.equal(result.band, null);
  assert.equal(result.items[1].status, 'not_applicable');
  assert.equal(result.items[2].status, 'missing');
  assert.equal(result.items[0].status, 'answered');
  const summary = formatScoreSummary([result]);
  assert.match(summary, /已作答 3\/7 题，另有 2 题不适用，2 题未作答/);
  assert.match(summary, /作答不完整/);

  const allNA = scoreScale(
    'gad7',
    Array.from({ length: 7 }, () => ({ score: null, notApplicable: true })),
  );
  assert.equal(allNA.answered, 0);
  assert.equal(allNA.notApplicable, 7);
  assert.equal(allNA.unanswered, 0);
  assert.match(formatScoreSummary([allNA]), /全部 7 题明确标记为不适用/);
});

test('PHQ-9 has the expected bands and top-item summary', () => {
  const result = scoreScale('phq9', [2, 2, 2, 2, 2, 2, 2, 2, 2]);
  assert.equal(result.total, 18);
  assert.equal(result.band.label, '中重度');
  const summary = formatScoreSummary([result]);
  assert.match(summary, /PHQ-9/);
  assert.match(summary, /18\/27/);
});

test('scoreSession support flag notices severe anxiety and PHQ-9 item 9', () => {
  const session = {
    scales: [
      { id: 'gad7', responses: [3, 2, 2, 2, 2, 2, 2, 0].slice(0, 7).map((score) => ({ score })) },
    ],
  };
  assert.equal(scoreSession(session).supportFlag, true);

  const phqOnly = {
    scales: [
      { id: 'gad7', responses: Array.from({ length: 7 }, () => ({ score: 0 })) },
      { id: 'phq9', responses: Array.from({ length: 9 }, (_, i) => ({ score: i === 8 ? 1 : 0 })) },
    ],
  };
  assert.equal(scoreSession(phqOnly).supportFlag, true);
  assert.equal(scoreSession({ scales: [{ id: 'gad7', responses: Array.from({ length: 7 }, () => ({ score: 0 })) }] }).supportFlag, false);
});

test('support flag does not treat an incomplete PHQ-9 partial sum as a score', () => {
  const partial = {
    scales: [
      { id: 'gad7', responses: Array.from({ length: 7 }, () => ({ score: 0 })) },
      { id: 'phq9', responses: [...Array.from({ length: 7 }, () => ({ score: 3 })), null, null] },
    ],
  };
  const scored = scoreSession(partial);
  assert.equal(scored.results[1].complete, false);
  assert.equal(scored.results[1].total, 21);
  assert.equal(scored.results[1].band, null);
  assert.equal(scored.supportFlag, false);
});
