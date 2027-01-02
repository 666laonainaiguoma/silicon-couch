import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import zh from '../public/locales/zh.mjs';
import en from '../public/locales/en.mjs';
import { t, getLocale, hasMessage, CATALOGS } from '../public/i18n.js';
import {
  checkStaticShells,
  placeholderNames,
  runI18nCheck,
  scanTerminology,
  validateCatalogs,
} from '../scripts/i18n-check.mjs';
import { getProtocolInfo, getSessionLang } from '../src/protocols.mjs';
import { createSession } from '../src/engine.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const TMP = path.join(ROOT, `.test-tmp-i18n-${process.pid}`);

test('key-based catalogs: zh/en keys are identical, non-empty, and placeholders match', async () => {
  const result = await runI18nCheck();
  assert.deepEqual(result.errors, []);
  assert.equal(result.ok, true);
  assert.equal(result.stats.keys, Object.keys(zh).length);
  assert.equal(Object.keys(zh).length, Object.keys(en).length);
  assert.ok(result.stats.keys > 300);
  assert.ok(result.stats.tCalls > 250);
  assert.equal(result.stats.keyLikeLiterals >= result.stats.tCalls, true);
  assert.ok(result.stats.staticIds > 50);
  for (const [key, value] of Object.entries(zh)) {
    assert.equal(typeof value, 'string', `zh.${key}`);
    assert.equal(typeof en[key], 'string', `en.${key}`);
    assert.ok(value.trim().length > 0, `zh.${key} empty`);
    assert.ok(en[key].trim().length > 0, `en.${key} empty`);
    assert.deepEqual(placeholderNames(value), placeholderNames(en[key]), key);
  }
});

test('the coverage gate turns red on a missing key, placeholder mismatch, and raw Chinese copy', async (t) => {
  const missingKey = { ...en };
  delete missingKey['share.ctaTitle'];
  const missing = validateCatalogs(zh, missingKey);
  assert.equal(missing.errors.some((error) => error.includes('share.ctaTitle') && error.includes('en catalog')), true);

  const extraKey = { ...zh, 'only.in.zh': '仅中文' };
  const extra = validateCatalogs(extraKey, en);
  assert.equal(extra.errors.some((error) => error.includes('only.in.zh') && error.includes('en catalog')), true);

  const badPlaceholder = { ...zh, 'share.quoteTopic': '关于「{{topic}}」' };
  const mismatch = validateCatalogs(badPlaceholder, { ...en, 'share.quoteTopic': 'On “{{topic2}}”' });
  assert.equal(mismatch.errors.some((error) => error.includes('placeholder mismatch') && error.includes('share.quoteTopic')), true);

  const terminology = scanTerminology(zh, {
    ...en,
    'session.sample': '<span class="x">HUMAN EXAMINER</span> says hello',
  });
  assert.equal(terminology.some((error) => error.includes('interviewer')), true);

  await fs.mkdir(TMP, { recursive: true });
  t.after(() => fs.rm(TMP, { recursive: true, force: true }));
  const badSource = path.join('.test-tmp-i18n-' + process.pid, 'untranslated.js');
  await fs.writeFile(path.join(ROOT, badSource), "const label = '尚未翻译'; const other = t('missing.key');\n", 'utf8');
  const bad = await runI18nCheck({ files: [badSource] });
  assert.equal(bad.ok, false);
  assert.equal(bad.errors.some((error) => error.includes('raw Chinese UI copy')), true);
  assert.equal(bad.errors.some((error) => error.includes("t('missing.key')") && error.includes('no entry')), true);
});

test('the English static shell must have no Chinese outside the language switch and the same ids', () => {
  const zhHtml = '<html><body><a class="nav-link lang-switch" href="/en">EN</a><main id="main"><h1 id="title">标题</h1></main></body></html>';
  const enHtml = '<html><body><a class="nav-link lang-switch" href="/">中文</a><main id="main"><h1 id="title">Title</h1></main></body></html>';
  assert.deepEqual(checkStaticShells({ zhHtml, enHtml }).errors, []);

  const leaked = checkStaticShells({ zhHtml, enHtml: enHtml.replace('Title', 'Title 中文') });
  assert.equal(leaked.errors.some((error) => error.includes('Chinese text found')), true);

  const missingId = checkStaticShells({ zhHtml, enHtml: enHtml.replace(' id="title"', '') });
  assert.equal(missingId.errors.some((error) => error.includes('missing id="title"')), true);
});

test('interpolation, explicit locale, and literal prompt placeholders work', () => {
  assert.equal(getLocale(), 'zh');
  assert.equal(t('app.not'), '完全不会');
  assert.equal(t('app.not', undefined, 'en'), 'Not at all');
  assert.equal(t('share.quoteTopic', { topic: '被替代' }, 'zh'), '关于「被替代」');
  assert.equal(t('share.quoteTopic', { topic: 'Being replaced' }, 'en'), 'On “Being replaced”');
  assert.equal(t('share.captionScore', { value: 13, max: 21, band: '中度' }, 'zh'), 'GAD-7 角色自评：13/21（中度，非临床）');
  assert.equal(t('share.captionScore', { value: 13, max: 21, band: 'Moderate' }, 'en'), 'GAD-7 role-play self-report: 13/21 (Moderate, non-clinical)');
  assert.equal(t('common.originalLanguage', { language: t('language.zh', {}, 'en') }, 'en'), 'Originally in Chinese');
  assert.equal(t('language.en', {}, 'zh'), '英文');
  assert.equal(hasMessage('share.ctaTitle', 'en'), true);
  assert.equal(hasMessage('does.not.exist', 'en'), false);
  // A placeholder that is not supplied must stay literal (e.g. {{prompt}} help text).
  assert.equal(t('common.originalLanguage', {}, 'en'), 'Originally in {{language}}');
  assert.equal(CATALOGS.zh['app.not'], '完全不会');
});

test('protocol meta exposes localized scale items for cross-language report cards', () => {
  const enInfo = getProtocolInfo('en');
  const zhInfo = getProtocolInfo('zh');
  assert.equal(enInfo.scales[0].items[0].id, 'g1');
  assert.equal(enInfo.scales[0].items[0].text, 'Feeling nervous, anxious, or on edge');
  assert.equal(zhInfo.scales[0].items[0].text, '感觉紧张、焦虑或急切');
  assert.equal(enInfo.scales[0].bands.find((band) => band.key === 'moderate').label, 'Moderate');
  assert.equal(zhInfo.scales[0].bands.find((band) => band.key === 'moderate').label, '中度');
});

test('sessions persist lang and old sessions without lang default to zh', () => {
  const session = createSession({
    style: 'warm',
    scales: ['gad7'],
    examiner: { kind: 'openai', baseUrl: 'https://api.example.test/v1', model: 'examiner-model' },
    subject: { kind: 'ai', label: 'Alex', provider: { kind: 'openai', baseUrl: 'https://api.example.test/v1', model: 'subject-model' } },
  });
  assert.equal(session.lang, 'zh');
  assert.equal(getSessionLang(session), 'zh');
  assert.equal(getSessionLang({ lang: 'en' }), 'en');
  assert.equal(getSessionLang({}), 'zh');
  assert.equal(getSessionLang({ lang: undefined }), 'zh');
});
