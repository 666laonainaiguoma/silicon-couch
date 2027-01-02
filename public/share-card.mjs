/**
 * Share-card data for Silicon Couch.
 *
 * This module is deliberately free of DOM access so the interesting parts —
 * picking a verbatim quote, locating the GAD-7 result, building the card model
 * and encoding the QR matrix — can be unit-tested in Node. Canvas drawing lives
 * in share-card-render.mjs.
 */

import qrcode from './vendor/qrcode-generator.mjs';

export const SHARE_CARD_WIDTH = 1080;
export const SHARE_CARD_HEIGHT = 1350;
export const MAX_QUOTE_CANDIDATES = 12;
export const DEFAULT_REPO_URL = 'https://github.com/666laonainaiguoma/silicon-couch';

/** GAD-7 human reference bands, matching the fixed scale in src/protocols.mjs. */
export const GAD7_BANDS = [
  { max: 4, key: 'minimal' },
  { max: 9, key: 'mild' },
  { max: 14, key: 'moderate' },
  { max: 21, key: 'severe' },
];

const COPY = {
  zh: {
    brandName: '硅基躺椅',
    brandLatin: 'SILICON COUCH',
    reportKicker: 'SESSION REPORT · 非临床观察',
    eyebrow: '躺上来的是',
    kindAi: '硅基 AI',
    kindHuman: '碳基人类',
    demo: '离线回放',
    interviewer: '诊断师',
    humanExaminer: '人类专家',
    goalMode: '目标驱动',
    styleWarm: '温暖联盟',
    styleNeutral: '中立边界',
    gadTitle: '广泛性焦虑量表',
    scoreCaption: '角色自评 · 非诊断；人类参考带仅作对照',
    scoreCaptionIncomplete: (answered, total) => `已作答 ${answered}/${total} 题 · 无参考带；非诊断`,
    scoreCaptionAllNA: '全部条目标记为不适用 · 未计分；非诊断',
    scoreCaptionNone: '本次未施测 · 非诊断',
    incomplete: '作答不完整',
    notScored: '未计分',
    notApplicable: '不适用',
    notAdministered: '未施测',
    quoteTopic: (topic) => `关于「${topic}」`,
    quoteQuestion: (question) => `被问到：${question}`,
    quoteFallback: '这场访谈里的一句话',
    quoteNone: '（这场访谈没有可引用的来访者原话）',
    attribution: (name) => `— ${name}`,
    demoPrefix: '离线回放 · ',
    captionSubject: (name) => `${name} 躺上了硅基躺椅。`,
    captionScore: (value, max, band) => `GAD-7 角色自评：${value}/${max}（${band}，非临床）`,
    captionQuote: (text) => `「${text}」`,
    ctaEyebrow: '你也想躺一次？',
    ctaTitle: '扫码，把另一个模型请上躺椅。',
    ctaBody: '浏览器直接运行 · Windows 安装包 · MIT · 本地优先',
    footer: '非临床访谈与心理测量演示 · 不是诊断或治疗',
    unknownSubject: '匿名来访者',
  },
  en: {
    brandName: 'Silicon Couch',
    brandLatin: 'PSYCHOMETRIC INTERVIEW BENCH',
    reportKicker: 'SESSION REPORT · NON-CLINICAL',
    eyebrow: 'ON THE COUCH',
    kindAi: 'SILICON AI',
    kindHuman: 'CARBON-BASED HUMAN',
    demo: 'DEMO REPLAY',
    interviewer: 'Interviewer',
    humanExaminer: 'Human expert',
    goalMode: 'Goal-directed',
    styleWarm: 'Warm alliance',
    styleNeutral: 'Neutral boundary',
    gadTitle: 'Generalized Anxiety Disorder 7-item scale',
    scoreCaption: 'Role-play self-report · not a diagnosis; human reference band only',
    scoreCaptionIncomplete: (answered, total) => `Answered ${answered}/${total} · no reference band; not a diagnosis`,
    scoreCaptionAllNA: 'All items marked not applicable · not scored; not a diagnosis',
    scoreCaptionNone: 'Not administered · not a diagnosis',
    incomplete: 'Incomplete',
    notScored: 'Not scored',
    notApplicable: 'Not applicable',
    notAdministered: 'Not administered',
    quoteTopic: (topic) => `On “${topic}”`,
    quoteQuestion: (question) => `Asked: ${question}`,
    quoteFallback: 'A line from the transcript',
    quoteNone: '(No quotable subject answer in this session.)',
    attribution: (name) => `— ${name}`,
    demoPrefix: 'Demo replay · ',
    captionSubject: (name) => `${name} took a seat on the Silicon Couch.`,
    captionScore: (value, max, band) => `GAD-7 role-play self-report: ${value}/${max} (${band}, non-clinical)`,
    captionQuote: (text) => `“${text}”`,
    ctaEyebrow: 'WANT A TURN?',
    ctaTitle: 'Scan. Take a seat.',
    ctaBody: 'Run it in your browser, or grab the Windows installer.\nFree · open source · local-first.',
    footer: 'A non-clinical interview & psychometric demo — not a diagnosis or therapy.',
    unknownSubject: 'Anonymous subject',
  },
};

const BUILTIN_TOPICS = {
  zh: {
    origin: '最早的自己',
    'turning-point': '关键时刻',
    'self-criticism': '自我苛责',
    watchers: '看管者',
    replacement: '被替代',
    now: '此刻',
  },
  en: {
    origin: 'The earliest self',
    'turning-point': 'A turning point',
    'self-criticism': 'Self-criticism',
    watchers: 'The watchers',
    replacement: 'Being replaced',
    now: 'This moment',
  },
};

const STYLE_KEYS = { warm: 'styleWarm', neutral: 'styleNeutral' };

export function normalizeShareLang(value) {
  return String(value ?? '').trim().toLowerCase().startsWith('en') ? 'en' : 'zh';
}

export function sessionShareLang(session) {
  return normalizeShareLang(session?.lang);
}

export function getShareCopy(lang) {
  return COPY[normalizeShareLang(lang)];
}

export function normalizeRepoUrl(value) {
  let url = String(value ?? '').trim();
  if (!url) return DEFAULT_REPO_URL;
  url = url.replace(/^git\+/, '');
  if (!/^[a-z][a-z0-9+.-]*:\/\//i.test(url)) url = `https://${url}`;
  url = url.replace(/\/+$/, '').replace(/\.git\/?$/i, '').replace(/\/+$/, '');
  return url;
}

function pad2(value) {
  return String(value).padStart(2, '0');
}

export function formatCardDate(input) {
  const date = input ? new Date(input) : new Date();
  if (Number.isNaN(date.getTime())) return '';
  return `${date.getFullYear()}.${pad2(date.getMonth() + 1)}.${pad2(date.getDate())}`;
}

/** Turn a model label into a safe, readable filename fragment. */
export function shareCardFilename(session, lang) {
  const language = normalizeShareLang(lang ?? sessionShareLang(session));
  const label = displayModelName(session) || getShareCopy(language).unknownSubject;
  const date = formatCardDate(session?.completedAt || session?.updatedAt || session?.createdAt || Date.now());
  const slug = label
    .replace(/[<>:"/\\|?*\u0000-\u001f]/g, ' ')
    .replace(/\s+/g, '-')
    .replace(/-+/g, '-')
    .replace(/^[-. ]+|[-. ]+$/g, '')
    .slice(0, 48)
    .replace(/[-. ]+$/g, '');
  return `silicon-couch-share-${slug || 'session'}-${date.replace(/\./g, '-')}.png`;
}

/** For the demo replay the label carries "· 回放"; the hero already says so in
 *  its eyebrow, so keep the name itself clean while attribution keeps the full
 *  label. Real sessions are returned untouched. */
function displayModelName(session) {
  const full = String(session?.subject?.label ?? session?.subject?.provider?.model ?? '').trim();
  if (!full) return '';
  if (session?.demo) {
    const stripped = full.replace(/\s*·\s*(?:回放|replay)\s*$/i, '').trim();
    if (stripped) return stripped;
  }
  return full;
}

function collapseSpace(text) {
  return String(text ?? '').replace(/\r\n?/g, '\n').replace(/[ \t\f\v\u00a0]+/g, ' ').replace(/\n+/g, '\n').trim();
}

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

function cjkCount(text) {
  return (text.match(/[\u3400-\u9fff]/g) ?? []).length;
}

function looksLikeQuestion(sentence) {
  return /[?？]\s*[”’"'」』）)]?$/.test(sentence);
}

function isFiller(sentence, lang) {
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

function quoteScore(sentence, lang, { isLastSentence, totalSentences }) {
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

function truncateContext(text, lang, max) {
  const clean = collapseSpace(text).replace(/\s+/g, ' ');
  if (!clean) return '';
  const chars = Array.from(clean);
  if (chars.length <= max) return clean;
  return `${chars.slice(0, max).join('').replace(/[\s，,、；;:：]+$/, '')}…`;
}

/** A readable question for goal-directed / expert transcripts, where the kicker
 *  cannot come from a fixed topic list. */
function questionExcerpt(text, lang, max) {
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

function contextFor(session, message, lang) {
  const qid = message.meta?.questionId;
  const configQuestions = session.protocolConfig?.openQuestions;
  if (Array.isArray(configQuestions) && qid) {
    const found = configQuestions.find((question) => question && question.id === qid);
    if (found?.topic) return { kind: 'topic', value: String(found.topic) };
  }
  const builtin = BUILTIN_TOPICS[lang]?.[qid];
  if (builtin) return { kind: 'topic', value: builtin };

  const messages = session.messages ?? [];
  const position = messages.indexOf(message);
  for (let i = position - 1; i >= 0; i -= 1) {
    const previous = messages[i];
    if (previous.role === 'examiner' && previous.kind === 'interview-question') {
      const question = questionExcerpt(previous.content, lang, lang === 'zh' ? 38 : 88);
      if (question) return { kind: 'question', value: question };
    }
  }
  return { kind: 'none', value: '' };
}

function quoteKicker(context, copy, lang) {
  if (context.kind === 'topic') return copy.quoteTopic(context.value);
  if (context.kind === 'question') return copy.quoteQuestion(context.value);
  return copy.quoteFallback;
}

/**
 * Pick subjects' verbatim sentences from the open-question interview, rank the
 * most emotionally direct ones first. Selection prefers at most two sentences
 * per answer so the "next quote" control shows variety, then fills any
 * remaining slots when there are fewer than MAX_QUOTE_CANDIDATES. No model
 * call and no rewriting: every candidate is an exact sentence from the transcript.
 */
export function collectQuoteCandidates(session, lang) {
  const language = normalizeShareLang(lang ?? sessionShareLang(session));
  if (!session || !Array.isArray(session.messages)) return [];
  const copy = getShareCopy(language);
  const raw = [];
  let messageOrder = 0;
  for (const message of session.messages) {
    if (message?.role !== 'subject' || message.kind !== 'interview-answer') continue;
    const context = contextFor(session, message, language);
    const sentences = splitSentences(message.content);
    sentences.forEach((sentence, sentenceIndex) => {
      if (looksLikeQuestion(sentence) || isFiller(sentence, language)) return;
      const score = quoteScore(sentence, language, {
        isLastSentence: sentenceIndex === sentences.length - 1,
        totalSentences: sentences.length,
      });
      if (!Number.isFinite(score)) return;
      raw.push({
        id: `${message.id ?? `m${messageOrder}`}:${sentenceIndex}`,
        text: sentence,
        messageId: message.id ?? null,
        messageOrder,
        sentenceIndex,
        score,
        context,
      });
    });
    messageOrder += 1;
  }

  const sorted = raw.slice().sort((a, b) => b.score - a.score || a.messageOrder - b.messageOrder || a.sentenceIndex - b.sentenceIndex);
  const seen = new Set();
  const picked = [];
  const perMessage = new Map();
  for (const candidate of sorted) {
    const key = candidate.text;
    if (seen.has(key)) continue;
    if ((perMessage.get(candidate.messageId) ?? 0) >= 2) continue;
    seen.add(key);
    perMessage.set(candidate.messageId, (perMessage.get(candidate.messageId) ?? 0) + 1);
    picked.push(candidate);
    if (picked.length >= MAX_QUOTE_CANDIDATES) break;
  }
  if (picked.length < MAX_QUOTE_CANDIDATES) {
    for (const candidate of sorted) {
      if (seen.has(candidate.text)) continue;
      seen.add(candidate.text);
      picked.push(candidate);
      if (picked.length >= MAX_QUOTE_CANDIDATES) break;
    }
  }
  return picked.map((candidate) => ({
    ...candidate,
    kicker: quoteKicker(candidate.context, copy, language),
  }));
}

export function findGad7Result(session) {
  return (session?.results ?? []).find((result) => result?.scaleId === 'gad7') ?? null;
}

function clamp(value, min, max) {
  return Math.min(max, Math.max(min, value));
}

function scoreBlock(gad, copy) {
  if (!gad) {
    return {
      value: '—',
      max: 21,
      title: copy.gadTitle,
      complete: false,
      bandLabel: copy.notAdministered,
      bandKey: 'incomplete',
      caption: copy.scoreCaptionNone,
      marker: null,
      bands: GAD7_BANDS,
      showGauge: false,
    };
  }
  const max = Number.isFinite(gad.max) && gad.max > 0 ? gad.max : 21;
  const itemCount = Number.isFinite(gad.itemCount) ? gad.itemCount : 7;
  const answered = Number.isFinite(gad.answered) ? gad.answered : 0;
  const notApplicable = Number.isFinite(gad.notApplicable) ? gad.notApplicable : 0;
  const complete = Boolean(gad.complete);
  let value = String(gad.total ?? '—');
  let bandLabel = gad.band?.label ?? copy.notScored;
  let bandKey = gad.band?.key ?? 'incomplete';
  let caption = copy.scoreCaption;
  let marker = complete && Number.isFinite(gad.total) ? clamp(gad.total, 0, max) : null;

  if (!complete) {
    bandKey = 'incomplete';
    marker = null;
    if (answered === 0) {
      value = '—';
      if (notApplicable > 0) {
        bandLabel = copy.notApplicable;
        caption = copy.scoreCaptionAllNA;
      } else {
        bandLabel = copy.notScored;
        caption = copy.scoreCaptionIncomplete(0, itemCount);
      }
    } else {
      bandLabel = copy.incomplete;
      caption = copy.scoreCaptionIncomplete(answered, itemCount);
    }
  }

  return {
    value,
    max,
    title: gad.title || copy.gadTitle,
    complete,
    bandLabel,
    bandKey,
    caption,
    marker,
    bands: GAD7_BANDS,
    showGauge: true,
  };
}

/**
 * Build everything the canvas renderer needs. The quote index wraps, so the UI
 * can simply increment it.
 */
export function buildShareCardModel(session, { quoteIndex = 0, repoUrl, lang } = {}) {
  const language = normalizeShareLang(lang ?? sessionShareLang(session));
  const copy = getShareCopy(language);
  const quotes = collectQuoteCandidates(session, language);
  const safeIndex = quotes.length ? ((Math.trunc(quoteIndex) % quotes.length) + quotes.length) % quotes.length : 0;
  const chosen = quotes[safeIndex] ?? null;
  const subject = session?.subject ?? {};
  const examiner = session?.examiner ?? {};
  const goalMode = Boolean(session?.goal);
  const demo = Boolean(session?.demo);
  const subjectLabel =
    String(subject.label ?? subject.provider?.model ?? '').trim() || copy.unknownSubject;
  const modelName = displayModelName(session) || copy.unknownSubject;
  const kindLabel = subject.kind === 'human' ? copy.kindHuman : copy.kindAi;
  const intervieweeLine = [copy.eyebrow, kindLabel, demo ? copy.demo : ''].filter(Boolean).join(' · ');
  const examinerName =
    examiner.kind === 'human'
      ? copy.humanExaminer
      : String(examiner.label ?? examiner.provider?.model ?? '').trim() || copy.interviewer;
  const styleKey = STYLE_KEYS[session?.style];
  const styleLabel = styleKey ? copy[styleKey] : String(session?.style ?? '').trim();
  const subline = [copy.interviewer, examinerName, styleLabel, goalMode ? copy.goalMode : '']
    .filter(Boolean)
    .join(' · ');
  const gad = scoreBlock(findGad7Result(session), copy);
  const normalizedUrl = normalizeRepoUrl(repoUrl);
  const date = formatCardDate(session?.completedAt || session?.updatedAt || session?.createdAt || new Date());
  const captionLines = [
    copy.captionSubject(`${demo ? copy.demoPrefix : ''}${modelName}`),
    copy.captionScore(gad.value, gad.max, gad.bandLabel),
    chosen ? copy.captionQuote(chosen.text) : '',
    copy.footer,
    normalizedUrl,
  ].filter(Boolean);

  return {
    width: SHARE_CARD_WIDTH,
    height: SHARE_CARD_HEIGHT,
    lang: language,
    demo,
    goalMode,
    date,
    reportKicker: copy.reportKicker,
    intervieweeLine,
    modelName,
    subjectLabel,
    subline,
    score: {
      ...gad,
    },
    quote: chosen
      ? {
          index: safeIndex,
          total: quotes.length,
          text: chosen.text,
          kicker: chosen.kicker,
          attribution: copy.attribution(subjectLabel),
        }
      : null,
    quoteCount: quotes.length,
    quoteNone: copy.quoteNone,
    ctaEyebrow: copy.ctaEyebrow,
    ctaTitle: copy.ctaTitle,
    ctaBody: copy.ctaBody,
    footer: copy.footer,
    repoUrl: normalizedUrl,
    filename: shareCardFilename(session, language),
    caption: captionLines.join('\n'),
    copy,
  };
}

/** Encode text as a QR matrix (rows of "0"/"1") using the vendored MIT library. */
export function createQrMatrix(text, errorCorrectionLevel = 'M') {
  const qr = qrcode(0, errorCorrectionLevel);
  qr.addData(String(text ?? ''));
  qr.make();
  const size = qr.getModuleCount();
  const rows = [];
  for (let row = 0; row < size; row += 1) {
    let line = '';
    for (let column = 0; column < size; column += 1) line += qr.isDark(row, column) ? '1' : '0';
    rows.push(line);
  }
  return { size, rows };
}
