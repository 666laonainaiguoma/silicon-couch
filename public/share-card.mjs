/**
 * Share-card data for Silicon Couch.
 *
 * This module is deliberately free of DOM access so the interesting parts —
 * picking a verbatim quote, locating the GAD-7 result, building the card model
 * and encoding the QR matrix — can be unit-tested in Node. Canvas drawing lives
 * in share-card-render.mjs.
 */

import qrcode from './vendor/qrcode-generator.mjs';
import { t } from './i18n.js';
import {
  DEMO_LABEL_SUFFIX,
  isFiller,
  looksLikeQuestion,
  questionExcerpt,
  quoteScore,
  splitSentences,
} from './share-card-heuristics.mjs';

export { splitSentences } from './share-card-heuristics.mjs';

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

const BUILTIN_TOPIC_KEYS = {
  origin: 'share.topic.origin',
  'turning-point': 'share.topic.turning-point',
  'self-criticism': 'share.topic.self-criticism',
  watchers: 'share.topic.watchers',
  replacement: 'share.topic.replacement',
  now: 'share.topic.now',
};

const STYLE_KEYS = { warm: 'share.style.warm', neutral: 'share.style.neutral' };

const BAND_KEYS = {
  minimal: 'share.band.minimal',
  mild: 'share.band.mild',
  moderate: 'share.band.moderate',
  'moderately-severe': 'share.band.moderately-severe',
  severe: 'share.band.severe',
};

const ORIGINAL_LANG_KEYS = { zh: 'language.zh', en: 'language.en' };

export function normalizeShareLang(value) {
  return String(value ?? '').trim().toLowerCase().startsWith('en') ? 'en' : 'zh';
}

export function sessionShareLang(session) {
  return normalizeShareLang(session?.lang);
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
  const label = displayModelName(session) || t('share.unknownSubject', {}, language);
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

/** For the demo replay the label carries a replay suffix; the hero already says
 *  so in its eyebrow, so keep the name itself clean while attribution keeps the
 *  full label. Real sessions are returned untouched. */
function displayModelName(session) {
  const full = String(session?.subject?.label ?? session?.subject?.provider?.model ?? '').trim();
  if (!full) return '';
  if (session?.demo) {
    const stripped = full.replace(DEMO_LABEL_SUFFIX, '').trim();
    if (stripped) return stripped;
  }
  return full;
}

function contextFor(session, message, contentLang, uiLang) {
  const qid = message.meta?.questionId;
  const builtinKey = BUILTIN_TOPIC_KEYS[qid];
  const configQuestions = session.protocolConfig?.openQuestions;
  if (Array.isArray(configQuestions) && qid) {
    const found = configQuestions.find((question) => question && question.id === qid);
    if (found?.topic) {
      const topicText = String(found.topic);
      const isDefaultTopic =
        builtinKey && (topicText === t(builtinKey, {}, contentLang) || topicText === t(builtinKey, {}, uiLang));
      return { kind: 'topic', value: isDefaultTopic ? t(builtinKey, {}, uiLang) : topicText };
    }
  }
  if (builtinKey) return { kind: 'topic', value: t(builtinKey, {}, uiLang) };

  const messages = session.messages ?? [];
  const position = messages.indexOf(message);
  for (let i = position - 1; i >= 0; i -= 1) {
    const previous = messages[i];
    if (previous.role === 'examiner' && previous.kind === 'interview-question') {
      const question = questionExcerpt(previous.content, contentLang, contentLang === 'zh' ? 38 : 88);
      if (question) return { kind: 'question', value: question };
    }
  }
  return { kind: 'none', value: '' };
}

function quoteKicker(context, uiLang) {
  if (context.kind === 'topic') return t('share.quoteTopic', { topic: context.value }, uiLang);
  if (context.kind === 'question') return t('share.quoteQuestion', { question: context.value }, uiLang);
  return t('share.quoteFallback', {}, uiLang);
}

/**
 * Pick subjects' verbatim sentences from the open-question interview, rank the
 * most emotionally direct ones first. Selection prefers at most two sentences
 * per answer so the "next quote" control shows variety, then fills any
 * remaining slots when there are fewer than MAX_QUOTE_CANDIDATES. No model
 * call and no rewriting: every candidate is an exact sentence from the transcript.
 *
 * `lang` is the content language (used for sentence splitting, filler rules and
 * scoring); `uiLang` is the viewing/card language used for the kicker. During
 * the v0.8 migration this lets an English page display a Chinese quote without
 * rewriting or scoring it with English heuristics.
 */
export function collectQuoteCandidates(session, lang, uiLang) {
  const contentLang = normalizeShareLang(lang ?? sessionShareLang(session));
  const cardLang = normalizeShareLang(uiLang ?? contentLang);
  if (!session || !Array.isArray(session.messages)) return [];
  const raw = [];
  let messageOrder = 0;
  for (const message of session.messages) {
    if (message?.role !== 'subject' || message.kind !== 'interview-answer') continue;
    const context = contextFor(session, message, contentLang, cardLang);
    const sentences = splitSentences(message.content);
    sentences.forEach((sentence, sentenceIndex) => {
      if (looksLikeQuestion(sentence) || isFiller(sentence, contentLang)) return;
      const score = quoteScore(sentence, contentLang, {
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
    kicker: quoteKicker(candidate.context, cardLang),
  }));
}

export function findGad7Result(session) {
  return (session?.results ?? []).find((result) => result?.scaleId === 'gad7') ?? null;
}

function clamp(value, min, max) {
  return Math.min(max, Math.max(min, value));
}

function bandLabelFor(gad, uiLang) {
  const bandKey = gad?.band?.key;
  if (bandKey && BAND_KEYS[bandKey]) return t(BAND_KEYS[bandKey], {}, uiLang);
  if (typeof gad?.band?.label === 'string' && gad.band.label) return gad.band.label;
  return t('share.notScored', {}, uiLang);
}

function scoreBlock(gad, uiLang) {
  const title = t('share.gadTitle', {}, uiLang);
  if (!gad) {
    return {
      value: '—',
      max: 21,
      title,
      complete: false,
      bandLabel: t('share.notAdministered', {}, uiLang),
      bandKey: 'incomplete',
      caption: t('share.scoreCaptionNone', {}, uiLang),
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
  let bandLabel = bandLabelFor(gad, uiLang);
  let bandKey = gad.band?.key ?? 'incomplete';
  let caption = t('share.scoreCaption', {}, uiLang);
  let marker = complete && Number.isFinite(gad.total) ? clamp(gad.total, 0, max) : null;

  if (!complete) {
    bandKey = 'incomplete';
    marker = null;
    if (answered === 0) {
      value = '—';
      if (notApplicable > 0) {
        bandLabel = t('share.notApplicable', {}, uiLang);
        caption = t('share.scoreCaptionAllNA', {}, uiLang);
      } else {
        bandLabel = t('share.notScored', {}, uiLang);
        caption = t('share.scoreCaptionIncomplete', { answered: 0, total: itemCount }, uiLang);
      }
    } else {
      bandLabel = t('share.incomplete', {}, uiLang);
      caption = t('share.scoreCaptionIncomplete', { answered, total: itemCount }, uiLang);
    }
  }

  return {
    value,
    max,
    title,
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
 * can simply increment it. `lang` is the viewing/card language (defaults to the
 * session's content language). Content language is always derived from the
 * session; cross-language views label the original-language quote explicitly.
 */
export function buildShareCardModel(session, { quoteIndex = 0, repoUrl, lang } = {}) {
  const contentLang = sessionShareLang(session);
  const uiLang = normalizeShareLang(lang ?? contentLang);
  const quotes = collectQuoteCandidates(session, contentLang, uiLang);
  const safeIndex = quotes.length ? ((Math.trunc(quoteIndex) % quotes.length) + quotes.length) % quotes.length : 0;
  const chosen = quotes[safeIndex] ?? null;
  const subject = session?.subject ?? {};
  const examiner = session?.examiner ?? {};
  const goalMode = Boolean(session?.goal);
  const demo = Boolean(session?.demo);
  const subjectLabel =
    String(subject.label ?? subject.provider?.model ?? '').trim() || t('share.unknownSubject', {}, uiLang);
  const modelName = displayModelName(session) || t('share.unknownSubject', {}, uiLang);
  const kindLabel = subject.kind === 'human' ? t('share.kindHuman', {}, uiLang) : t('share.kindAi', {}, uiLang);
  const intervieweeLine = [t('share.eyebrow', {}, uiLang), kindLabel, demo ? t('share.demo', {}, uiLang) : '']
    .filter(Boolean)
    .join(' · ');
  const examinerName =
    examiner.kind === 'human'
      ? t('share.humanExaminer', {}, uiLang)
      : String(examiner.label ?? examiner.provider?.model ?? '').trim() || t('share.interviewer', {}, uiLang);
  const styleKey = STYLE_KEYS[session?.style];
  const styleLabel = styleKey ? t(styleKey, {}, uiLang) : String(session?.style ?? '').trim();
  const subline = [t('share.interviewer', {}, uiLang), examinerName, styleLabel, goalMode ? t('share.goalMode', {}, uiLang) : '']
    .filter(Boolean)
    .join(' · ');
  const gad = scoreBlock(findGad7Result(session), uiLang);
  const normalizedUrl = normalizeRepoUrl(repoUrl);
  const date = formatCardDate(session?.completedAt || session?.updatedAt || session?.createdAt || new Date());
  const crossLanguage = contentLang !== uiLang;
  const originalLanguageName = t(ORIGINAL_LANG_KEYS[contentLang] ?? 'language.zh', {}, uiLang);
  const originalNote = crossLanguage ? t('share.originalNote', { language: originalLanguageName }, uiLang) : '';
  const attribution = `${t('share.attribution', { name: subjectLabel }, uiLang)}${originalNote ? ` · ${originalNote}` : ''}`;
  const captionSubject = t('share.captionSubject', { name: `${demo ? t('share.demoPrefix', {}, uiLang) : ''}${modelName}` }, uiLang);
  const captionScore = t('share.captionScore', { value: gad.value, max: gad.max, band: gad.bandLabel }, uiLang);
  const captionQuote = chosen
    ? `${t('share.captionQuote', { text: chosen.text }, uiLang)}${originalNote ? t('share.captionOriginal', { language: originalLanguageName }, uiLang) : ''}`
    : '';
  const captionLines = [captionSubject, captionScore, captionQuote, t('share.footer', {}, uiLang), normalizedUrl].filter(Boolean);

  return {
    width: SHARE_CARD_WIDTH,
    height: SHARE_CARD_HEIGHT,
    lang: uiLang,
    contentLang,
    originalLanguage: contentLang,
    crossLanguage,
    demo,
    goalMode,
    date,
    brandName: t('share.brandName', {}, uiLang),
    brandLatin: t('share.brandLatin', {}, uiLang),
    reportKicker: t('share.reportKicker', {}, uiLang),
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
          attribution,
          originalNote: originalNote || null,
          originalLanguage: contentLang,
        }
      : null,
    quoteCount: quotes.length,
    quoteNone: t('share.quoteNone', {}, uiLang),
    quoteFallback: t('share.quoteFallback', {}, uiLang),
    ctaEyebrow: t('share.ctaEyebrow', {}, uiLang),
    ctaTitle: t('share.ctaTitle', {}, uiLang),
    ctaBody: t('share.ctaBody', {}, uiLang),
    footer: t('share.footer', {}, uiLang),
    repoUrl: normalizedUrl,
    filename: shareCardFilename(session, uiLang),
    caption: captionLines.join('\n'),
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
