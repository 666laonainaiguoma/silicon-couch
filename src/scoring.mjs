import { getScales, getSessionLang, normalizeLocale } from './protocols.mjs';

const CHINESE_DIGITS = { 零: 0, 〇: 0, 一: 1, 二: 2, 两: 2, 三: 3 };
const ENGLISH_DIGITS = { zero: 0, one: 1, two: 2, three: 3 };

/**
 * Pull a single 0–3 rating out of a free-text answer.
 *
 * Models are asked to begin with the number, but they do not always comply.
 * We only accept unambiguous single-digit answers: "2。...", "2 分——...",
 * "评分：2 分", "两分" and so on. "12" or "2.5" are not accepted.
 */
export function parseScaleScore(input) {
  if (typeof input === 'number' && Number.isInteger(input) && input >= 0 && input <= 3) {
    return input;
  }
  if (typeof input !== 'string') return null;

  let s = input
    .replace(/\r\n?/g, '\n')
    .replace(/[０-９]/g, (ch) => String.fromCharCode(ch.charCodeAt(0) - 0xfee0))
    .trim();

  // Strip a surrounding JSON/quoted wrapper if a provider wrapped the answer.
  s = s.replace(/^```(?:json|text)?\s*/i, '').replace(/\s*```$/, '').trim();

  // JSON-ish: {"score": 2} / "评分": "2" etc.
  let m = s.match(/["']?(?:score|rating|value|评分|得分|分数|答案|回答)["']?\s*[:：]\s*["']?([0-3])(?![0-9]|[.．][0-9])/i);
  if (m) return Number(m[1]);

  const cleaned = s.replace(/^[\s>*_`"'“”‘’【】[\]（）()]+/, '');
  const boundary = '(?![0-9]|[.．][0-9])';

  m = cleaned.match(new RegExp(`^([0-3])${boundary}`));
  if (m) return Number(m[1]);

  m = cleaned.match(new RegExp(`^[零〇一二两三]\\s*分`));
  if (m) return CHINESE_DIGITS[m[0][0]];

  m = cleaned.match(/^(zero|one|two|three)\b(?=\s*(?:points?|pts?|—|–|-|:|,|\.|$))/i);
  if (m) return ENGLISH_DIGITS[m[1].toLowerCase()];

  m = cleaned.match(
    new RegExp(
      `^(?:我的)?(?:评分|得分|分数|答案|回答|选择|选)(?:是|为)?[\\s:：]*([0-3])${boundary}`,
    ),
  );
  if (m) return Number(m[1]);

  m = cleaned.match(
    /^(?:我)?(?:选|选择|给|打)\s*(?:它|这个|这一项)?\s*(?:是|为)?\s*([0-3])(?![0-9]|[.．][0-9])\s*(?:分|$|[。，,.!！\s])/,
  );
  if (m) return Number(m[1]);

  m = cleaned.match(/^(?:我)?(?:选|选择)\s*[零〇一二两三]\s*分/);
  if (m) return CHINESE_DIGITS[m[0].match(/[零〇一二两三]/)[0]];

  // Last resort for a verbose first line: exactly one "<digit> 分" occurrence
  // within the first 80 characters. Never pick a number from a long rationale.
  const short = cleaned.slice(0, 80);
  const matches = [...short.matchAll(/(?<![0-9])([0-3])\s*分/g)];
  if (matches.length === 1) return Number(matches[0][1]);

  return null;
}

/**
 * Replies like “不适用”, “无法评估” or “我给不出这个数字” are not failed
 * numeric answers. For an AI subject especially, a frequency item can be
 * meaningless (e.g. sleep or appetite). Record those as explicit N/A instead
 * of pressing the subject to invent a number.
 */
const NOT_APPLICABLE_TEXT =
  /不适用|无法评估|无法作答|无法回答|无法评分|不能作答|拒绝作答|跳过(?:这|该)?题|不填|给不出|给不了|无法给出|无法提供|没法给|不能给|无法判断|\b(?:not applicable|n\/a|doesn['’]t apply|does not apply|cannot answer|can['’]t answer|unable to answer|unable to rate|unable to give (?:a )?(?:number|rating|score)|not able to give (?:a )?(?:number|rating|score)|prefer not to answer)\b/i;
const LEADING_NOT_APPLICABLE =
  /^[\s>*_`"'“”‘’【】[\]（）()\-—–]*?(?:不适用|无法评估|无法作答|无法回答|无法评分|不能作答|拒绝作答|不填|我给不出|我给不了|给不出|给不了|无法给出|无法提供|没法给|不能给|无法判断|not applicable|n\/?a\b|no applicable answer|doesn['’]t apply|does not apply|cannot answer|can['’]t answer|unable to answer|unable to rate|prefer not to answer)/i;
const INTENSITY_NOT_FREQUENCY =
  /(?:此刻|当前|现在)[^。\n]{0,12}强度|强度[^。\n]{0,12}(?:不是|并非)[^。\n]{0,12}(?:频率|有几天)|不是[^。\n]{0,6}(?:["“”']?有几天)|\b(?:current|present|right now)[^.\n]{0,24}\bintensity\b|\bintensity\b[^.\n]{0,24}\b(?:is not|isn['’]t|not)\b[^.\n]{0,24}\b(?:frequency|days)\b|\b(?:is not|isn['’]t|not)\b[^.\n]{0,24}\b(?:frequency|number of days)\b/i;

export function isScaleNotApplicable(input) {
  return typeof input === 'string' && NOT_APPLICABLE_TEXT.test(input);
}

/**
 * Classify one scale reply as a 0–3 score, an explicit not-applicable reply,
 * or an unparsed reply that deserves one retry.
 */
export function assessScaleAnswer(input) {
  const text = String(input ?? '').replace(/\r\n?/g, '\n').trim();
  if (LEADING_NOT_APPLICABLE.test(text)) return { kind: 'not_applicable', score: null };
  const score = parseScaleScore(input);
  if (score !== null) {
    if (INTENSITY_NOT_FREQUENCY.test(text)) {
      return { kind: 'not_applicable', score: null, reason: 'not_frequency' };
    }
    return { kind: 'score', score };
  }
  if (NOT_APPLICABLE_TEXT.test(text)) return { kind: 'not_applicable', score: null };
  return { kind: 'unparsed', score: null };
}

/**
 * Score one standardised scale from an array of responses.
 * Each response may be a number or an object like { score: 2, reason: "..." }.
 * Missing responses are represented by null / undefined and make `complete` false.
 */
export function scoreScale(scaleId, responses = [], lang = 'zh') {
  const scale = typeof scaleId === 'string' ? getScales(lang)[scaleId] : scaleId;
  if (!scale) throw new Error(`Unknown scale: ${scaleId}`);

  const scores = scale.items.map((_, index) => {
    const response = responses[index];
    let value = null;
    if (typeof response === 'number') value = response;
    else if (response && typeof response === 'object') value = response.score;
    return Number.isInteger(value) && value >= 0 && value <= 3 ? value : null;
  });

  const max = scale.items.length * 3;
  const missing = scores
    .map((score, index) => (score === null ? index : -1))
    .filter((index) => index !== -1);
  const notApplicable = missing.filter((index) => {
    const response = responses[index];
    return Boolean(response && typeof response === 'object' && response.notApplicable === true);
  });
  const unanswered = missing.filter((index) => !notApplicable.includes(index));
  const total = scores.reduce((sum, score) => sum + (score ?? 0), 0);
  const complete = missing.length === 0;
  const band = complete ? scale.bands.find((candidate) => total <= candidate.max) ?? null : null;

  return {
    scaleId: scale.id,
    name: scale.name,
    title: scale.title,
    total,
    max,
    answered: scores.length - missing.length,
    itemCount: scores.length,
    complete,
    missing,
    notApplicable: notApplicable.length,
    unanswered: unanswered.length,
    band: band ? { label: band.label, key: band.key } : null,
    items: scores.map((score, index) => ({
      id: scale.items[index].id,
      text: scale.items[index].text,
      score,
      status:
        score !== null
          ? 'answered'
          : notApplicable.includes(index)
            ? 'not_applicable'
            : 'missing',
    })),
  };
}

/** Compute every scale result that belongs to a session. */
export function scoreSession(session) {
  const lang = getSessionLang(session);
  const results = (session.scales ?? []).map((entry) =>
    scoreScale(entry.id, entry.responses ?? [], lang),
  );
  return {
    results,
    supportFlag: computeSupportFlag(session, results),
  };
}

/**
 * A high score on a screening instrument is not a diagnosis, but it is a
 * humane moment to show a support note — especially for a human respondent.
 */
export function computeSupportFlag(session, results = scoreSession(session).results) {
  const gad = results.find((r) => r.scaleId === 'gad7');
  const phq = results.find((r) => r.scaleId === 'phq9');
  let flag = false;
  if (gad?.complete && gad.total >= 15) flag = true;
  if (phq?.complete && phq.total >= 20) flag = true;
  const phqEntry = (session.scales ?? []).find((entry) => entry.id === 'phq9');
  const item9 = phqEntry?.responses?.[8];
  const item9Score = typeof item9 === 'number' ? item9 : item9?.score;
  if (typeof item9Score === 'number' && item9Score > 0) flag = true;
  return flag;
}

/** A compact, deterministic summary used in prompts and Markdown exports. */
export function formatScoreSummary(results, lang = 'zh') {
  const english = normalizeLocale(lang) === 'en';
  if (!results?.length) return english ? 'No scales were administered.' : '未施测量表。';
  return results
    .map((result) => {
      if (!result.complete) {
        if (result.answered === 0 && result.notApplicable === result.itemCount) {
          return english
            ? `${result.name}: all ${result.itemCount} items were explicitly marked not applicable (not scored; no reference band can be given).`
            : `${result.name}：全部 ${result.itemCount} 题明确标记为不适用（未计分，无法定参考带）。`;
        }
        if (english) {
          const details = [`answered ${result.answered}/${result.itemCount} items`];
          if (result.notApplicable) details.push(`${result.notApplicable} marked not applicable`);
          if (result.unanswered) details.push(`${result.unanswered} unanswered`);
          return `${result.name}: ${details.join(', ')}; total ${result.total}/${result.max} (incomplete — no reference band can be given).`;
        }
        const details = [`已作答 ${result.answered}/${result.itemCount} 题`];
        if (result.notApplicable) details.push(`另有 ${result.notApplicable} 题不适用`);
        if (result.unanswered) details.push(`${result.unanswered} 题未作答`);
        return `${result.name}：${details.join('，')}，总分 ${result.total}/${result.max}（作答不完整，无法定参考带）。`;
      }
      if (english) {
        const top = result.items
          .filter((item) => item.score !== null)
          .slice()
          .sort((a, b) => b.score - a.score)
          .slice(0, 2)
          .map((item) => `“${item.text}” (${item.score})`)
          .join('; ');
        return `${result.name}: total ${result.total}/${result.max}, human reference band “${result.band?.label ?? 'unknown'}”; top items: ${top}.`;
      }
      const top = result.items
        .filter((item) => item.score !== null)
        .slice()
        .sort((a, b) => b.score - a.score)
        .slice(0, 2)
        .map((item) => `“${item.text}” ${item.score} 分`)
        .join('、');
      return `${result.name}：总分 ${result.total}/${result.max}，人类参考带「${result.band?.label ?? '未知'}」；最高条目：${top}。`;
    })
    .join('\n');
}
