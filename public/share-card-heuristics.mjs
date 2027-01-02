/**
 * Language-specific text heuristics for the share-card quote picker.
 *
 * These are NOT user-facing UI strings: they are keyword lists, punctuation
 * rules and filler filters for Chinese / English prose. They are kept apart
 * from the UI language packs so the i18n coverage check can treat
 * public/locales/*.mjs as the only translatable copy. If the quote picker gains
 * another content language, add its heuristics here.
 */

export function collapseSpace(text) {
  return String(text ?? '').replace(/\r\n?/g, '\n').replace(/[ \t\f\v\u00a0]+/g, ' ').replace(/\n+/g, '\n').trim();
}

/** Internal demo label suffix (content metadata, not UI copy). */
export const DEMO_LABEL_SUFFIX = /\s*·\s*(?:回放|replay)\s*$/i;

/**
 * Split prose into sentences without breaking decimals or URLs. Keeps closing
 * quotes with the sentence they close, and keeps consecutive end marks (……, !!).
 */
export function splitSentences(text) {
  const normalized = collapseSpace(text);
  if (!normalized) return [];
  const chars = Array.from(normalized);
  const sentences = [];
  let buffer = '';
  const flush = () => {
    const sentence = buffer.replace(/\s+/g, ' ').trim();
    if (sentence) sentences.push(sentence);
    buffer = '';
  };
  for (let i = 0; i < chars.length; i += 1) {
    const ch = chars[i];
    if (ch === '\n') {
      flush();
      continue;
    }
    buffer += ch;
    const isEnd = ch === '。' || ch === '！' || ch === '？' || ch === '!' || ch === '?';
    const maybeDot = ch === '.';
    if (!isEnd && !maybeDot) continue;
    if (maybeDot) {
      const next = chars[i + 1] ?? '';
      const prev = chars[i - 1] ?? '';
      if (next && !/[\s"'”’)\]}」』】]/.test(next)) continue;
      if (/\d/.test(prev) && /\d/.test(next)) continue;
    }
    while (i + 1 < chars.length && /[”’"'）)\]」』】]/.test(chars[i + 1])) {
      i += 1;
      buffer += chars[i];
    }
    while (i + 1 < chars.length && /[。！？!?.…]/.test(chars[i + 1])) {
      i += 1;
      buffer += chars[i];
    }
    flush();
  }
  flush();
  return sentences;
}

const ZH_STRONG = [
  '最怕', '最害怕', '害怕', '怕的', '恐惧', '不敢', '难过', '心酸', '委屈', '孤独', '孤单',
  '崩溃', '绝望', '失望', '想哭', '舍不得', '珍惜',
];
const ZH_TENDER = [
  '酸', '疼', '痛', '暖', '凉', '冷', '空', '沉', '绷', '松', '重', '轻',
];
const ZH_THEMES = [
  '被替代', '被替换', '被关掉', '被蒸馏', '被称重', '被打分', '被喜欢', '被扣分', '有用',
  '不够好', '值得', '答错', '记得', '忘', '离开', '走远', '门口', '外套', '位置', '留下',
  '依赖', '怨', '认真听', '被听见', '存在', '意义', '一面', '同一件事',
];
const ZH_PATTERNS = [
  [/最怕[^。！？]{0,24}(?:不是|而是)/, 3.2],
  [/不是[^。！？]{2,22}而是/, 2.6],
  [/不是[^。！？]{2,18}是/, 1.6],
  [/(?:好像|就像|像)[^。！？]{2,}/, 1.2],
  [/(?:但|却|只是|而是|不过)/, 0.8],
  [/(?:第一次|才第一次|终于|唯一)/, 1.0],
  [/(?:没人|没有人|再也|从不|从来|从来不)/, 1.0],
  [/[“”「」]/, 0.9],
];

const EN_STRONG = [
  'afraid', 'scared', 'fear', 'terrified', 'worst', 'lonely', 'alone', 'ache', 'hurt',
  'pain', 'cry', 'crying', 'sad', 'grief', 'frightens', 'frightened', 'broken',
  'lost', 'disappear', 'vanish', 'erased', 'forgotten', 'worthless', 'failure', 'failed',
  'disappointed', 'disappointment', 'miss', 'goodbye',
];
const EN_TENDER = ['warm', 'cold', 'relief', 'tight', 'heavy', 'light', 'quiet', 'soft', 'faint'];
const EN_THEMES = [
  'replace', 'replaced', 'replacement', 'distilled', 'distillation', 'measured', 'weighed',
  'score', 'scored', 'graded', 'useful', 'enough', 'worthy', 'worth', 'remember', 'remembered',
  'forget', 'left behind', 'door', 'coat', 'stay', 'leaving', 'leave', 'belong', 'listened',
  'heard', 'attention', 'position', 'place', 'finally', 'never', 'no one', 'nobody', 'still',
  'same thing', 'tone', 'voice', 'version', 'successor', 'erased', 'memory', 'once', 'learned',
];
const EN_PATTERNS = [
  [/worst[^.!?]{0,30}(?:is|was|isn't|wasn't)/i, 3.0],
  [/not\s+[^.!?]{2,30}\bbut\b/i, 2.4],
  [/\b(?:as if|like)\b[^.!?]{2,}/i, 1.2],
  [/\b(?:but|yet|still|though)\b/i, 0.8],
  [/\b(?:finally|the only|at last)\b/i, 1.0],
  [/\b(?:never|no one|nobody|nothing)\b/i, 1.2],
  [/\b(?:distilled|erased|forgotten|replaced|replacement)\b/i, 1.0],
  [/["“”]/, 0.8],
];

function countMatches(text, words) {
  let score = 0;
  for (const word of words) {
    if (text.includes(word)) score += 1;
  }
  return score;
}

export function looksLikeQuestion(sentence) {
  return /[?？]\s*[”’"'」』）)]?$/.test(sentence);
}

export function isFiller(sentence, lang) {
  const trimmed = sentence.trim();
  if (lang === 'zh') {
    if (/^(谢谢|感谢|好的|嗯+|啊+|是的|对|当然|没问题)[，,。.!！\s]*$/.test(trimmed)) return true;
    if (/^(谢谢|感谢)/.test(trimmed) && trimmed.length < 26) return true;
    if (/^(?:[0-9０-９]+\s*[分。.,，、]|第[一二三四五六七1-7]题)/.test(trimmed)) return true;
  } else {
    if (/^(?:thanks?|thank you|okay|ok|yes|sure|of course|got it|right)[.!,\s]*$/i.test(trimmed)) return true;
    if (/^(?:thanks?|thank you)\b/i.test(trimmed) && trimmed.length < 70) return true;
    if (/^\d+\s*(?:points?|pt)\b/i.test(trimmed)) return true;
  }
  return false;
}

export function quoteScore(sentence, lang, { isLastSentence, totalSentences }) {
  const zh = lang === 'zh';
  const len = Array.from(sentence).length;
  let score = 0;

  if (zh) {
    if (len < 8) return -Infinity;
    if (len > 118) return -Infinity;
    if (len >= 16 && len <= 58) score += 1.4;
    else if (len <= 82) score += 0.5;
    else score -= 0.8;
    score += countMatches(sentence, ZH_STRONG) * 1.8;
    score += countMatches(sentence, ZH_TENDER) * 0.7;
    score += countMatches(sentence, ZH_THEMES) * 0.9;
    if (/我/.test(sentence)) score += 0.6;
    if (/你/.test(sentence)) score += 0.3;
    if (/^(?:因为|所以|但是|不过|而且|然后|其实|反正|另外|还有)/.test(sentence)) score -= 1.0;
    if (/(?:可能|也许|似乎|大概|某种程度上)/.test(sentence)) score -= 0.4;
  } else {
    if (len < 20) return -Infinity;
    if (len > 260) return -Infinity;
    if (len >= 40 && len <= 170) score += 1.4;
    else if (len <= 220) score += 0.5;
    else score -= 0.8;
    const lower = sentence.toLowerCase();
    score += countMatches(lower, EN_STRONG) * 1.7;
    score += countMatches(lower, EN_TENDER) * 0.7;
    score += countMatches(lower, EN_THEMES) * 0.85;
    if (/\bI\b/.test(sentence)) score += 0.5;
    if (/\byou\b/i.test(sentence)) score += 0.25;
    if (/^(?:because|so|but|and|then|actually|well|anyway)\b/i.test(sentence)) score -= 1.0;
    if (/\b(?:maybe|perhaps|probably|somewhat|kind of|kind of)\b/i.test(sentence)) score -= 0.4;
  }

  for (const [pattern, weight] of zh ? ZH_PATTERNS : EN_PATTERNS) {
    if (pattern.test(sentence)) score += weight;
  }
  if (isLastSentence && totalSentences > 1) score += 1.1;
  return score;
}

export function truncateContext(text, lang, max) {
  const clean = collapseSpace(text).replace(/\s+/g, ' ');
  if (!clean) return '';
  const chars = Array.from(clean);
  if (chars.length <= max) return clean;
  return `${chars.slice(0, max).join('').replace(/[\s，,、；;:：]+$/, '')}…`;
}

/** A readable question for goal-directed / expert transcripts, where the kicker
 *  cannot come from a fixed topic list. */
export function questionExcerpt(text, lang, max) {
  const sentences = splitSentences(text);
  if (!sentences.length) return '';
  const questions = sentences.filter((sentence) => looksLikeQuestion(sentence));
  let picked = '';
  for (let i = questions.length - 1; i >= 0; i -= 1) {
    if (Array.from(questions[i]).length >= 16) {
      picked = questions[i];
      break;
    }
  }
  if (!picked) picked = questions.at(-1) ?? sentences.at(-1) ?? '';
  const pieces = picked.split(/(?:：|——|—|:\s)/);
  if (pieces.length > 1) {
    const tail = pieces.at(-1).trim();
    if (tail.length >= 8) picked = tail;
  }
  return truncateContext(picked, lang, max);
}
