#!/usr/bin/env node
/**
 * i18n coverage gate for Silicon Couch.
 *
 * Checks:
 *  1. public/locales/zh.mjs and en.mjs are key-complete, non-empty, and use the
 *     same {{placeholders}} in both languages.
 *  2. Every t('key') reference (and key-like table value) in the browser UI
 *     exists in both language packs.
 *  3. UI source files contain no raw CJK copy; all copy goes through the packs.
 *     (public/share-card-heuristics.mjs is linguistic data, not UI copy, and is
 *     intentionally excluded from this scan.)
 *  4. Legacy T()/EN_STRINGS/EN_TEMPLATES dictionary usage is gone.
 *  5. The English static shell (index.en.html) has no Chinese outside the
 *     language switch, and has the same element ids as index.html.
 *  6. Visible English copy obeys docs/GLOSSARY.md core terminology
 *     (interviewer, subject, Warm alliance, Neutral boundary, non-clinical).
 *
 * Exit code 1 on any failure. Run with `node scripts/i18n-check.mjs`.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
export const UI_SOURCES = [
  'public/app.js',
  'public/share-card.mjs',
  'public/share-card-render.mjs',
  'public/i18n.js',
];
export const CATALOG_FILES = {
  zh: 'public/locales/zh.mjs',
  en: 'public/locales/en.mjs',
};
export const STATIC_SHELLS = {
  zh: 'public/index.html',
  en: 'public/index.en.html',
};

const CJK_RE = /[\u3400-\u9fff]/;
const PLACEHOLDER_RE = /\{\{\s*([A-Za-z0-9_.-]+)\s*\}\}/g;
const KEY_REF_RE = /\bt\(\s*(['"])([^'"]+)\1/g;
const DOTTED_LITERAL_RE = /(['"])([A-Za-z][A-Za-z0-9_-]*(?:\.[A-Za-z0-9_-]+)+)\1/g;

export function placeholderNames(value) {
  return [...String(value).matchAll(PLACEHOLDER_RE)].map((match) => match[1]).sort();
}

export function validateCatalogs(zh, en) {
  const errors = [];
  const zhKeys = new Set(Object.keys(zh ?? {}));
  const enKeys = new Set(Object.keys(en ?? {}));
  if (!zhKeys.size) errors.push('zh catalog is empty');
  if (!enKeys.size) errors.push('en catalog is empty');
  for (const key of zhKeys) {
    if (!enKeys.has(key)) errors.push(`key missing from en catalog: ${key}`);
  }
  for (const key of enKeys) {
    if (!zhKeys.has(key)) errors.push(`key missing from zh catalog: ${key}`);
  }
  for (const key of zhKeys) {
    if (!enKeys.has(key)) continue;
    for (const [locale, value] of [['zh', zh[key]], ['en', en[key]]]) {
      if (typeof value !== 'string' || !value.trim()) errors.push(`${locale}.${key} must be a non-empty string`);
    }
    if (typeof zh[key] === 'string' && typeof en[key] === 'string') {
      const zhPlaceholders = placeholderNames(zh[key]).join(',');
      const enPlaceholders = placeholderNames(en[key]).join(',');
      if (zhPlaceholders !== enPlaceholders) {
        errors.push(`placeholder mismatch for ${key}: zh [${zhPlaceholders}] vs en [${enPlaceholders}]`);
      }
    }
  }
  return {
    errors,
    stats: { keys: zhKeys.size, placeholderChecked: [...zhKeys].filter((key) => enKeys.has(key)).length },
  };
}

export function stripMarkup(html) {
  return String(html ?? '')
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<[^>]*>/g, ' ')
    .replace(/&[a-z#0-9]+;/gi, ' ');
}

export function scanTerminology(zh, en) {
  const errors = [];
  const banned = [
    { re: /\bexaminers?\b/i, rule: 'use “interviewer” for 诊断师 in visible English copy' },
    { re: /\bvisitors?\b/i, rule: 'use “subject” for 来访者 in visible English copy' },
    { re: /Warm Alliance/, rule: 'use “Warm alliance”' },
    { re: /Neutral Boundary/, rule: 'use “Neutral boundary”' },
    { re: /\bnonclinical\b/i, rule: 'use “non-clinical”' },
  ];
  const texts = [];
  for (const [key, value] of Object.entries(en ?? {})) texts.push([`en.${key}`, stripMarkup(value)]);
  const enShellPath = path.join(ROOT, STATIC_SHELLS.en);
  if (fs.existsSync(enShellPath)) texts.push([STATIC_SHELLS.en, stripMarkup(fs.readFileSync(enShellPath, 'utf8'))]);
  for (const [where, text] of texts) {
    for (const { re, rule } of banned) {
      if (re.test(text)) errors.push(`${where}: ${rule}`);
    }
  }
  return errors;
}

export function scanSources({ zh, en, root = ROOT, files = UI_SOURCES }) {
  const errors = [];
  const stats = { files: files.length, tCalls: 0, keyLikeLiterals: 0 };
  const catalogKeys = new Set([...Object.keys(zh ?? {}), ...Object.keys(en ?? {})]);
  const knownPrefixes = new Set([...catalogKeys].map((key) => key.split('.')[0]));
  for (const file of files) {
    const abs = path.join(root, file);
    if (!fs.existsSync(abs)) {
      errors.push(`missing UI source: ${file}`);
      continue;
    }
    const text = fs.readFileSync(abs, 'utf8');
    if (CJK_RE.test(text)) {
      const line = text.split(/\r?\n/).find((candidate) => CJK_RE.test(candidate))?.trim().slice(0, 100) ?? '';
      errors.push(`${file}: raw Chinese UI copy found (move it to public/locales/*.mjs): ${line}`);
    }
    if (/\bT\s*[`(]/.test(text)) errors.push(`${file}: legacy T()/T\`\` call found; use t('key')`);
    if (/\b(?:EN_STRINGS|EN_TEMPLATES)\b/.test(text)) errors.push(`${file}: legacy dictionary reference found`);
    for (const match of text.matchAll(KEY_REF_RE)) {
      const key = match[2];
      stats.tCalls += 1;
      if (!catalogKeys.has(key)) errors.push(`${file}: t('${key}') has no entry in the language packs`);
    }
    for (const match of text.matchAll(DOTTED_LITERAL_RE)) {
      const key = match[2];
      if (!knownPrefixes.has(key.split('.')[0])) continue;
      stats.keyLikeLiterals += 1;
      if (!catalogKeys.has(key)) errors.push(`${file}: key-like literal '${key}' has no entry in the language packs`);
    }
    // Any t('key') must exist in both packs, not just one.
    for (const match of text.matchAll(KEY_REF_RE)) {
      const key = match[2];
      if (key in (zh ?? {}) && !(key in (en ?? {}))) errors.push(`${file}: ${key} missing from en catalog`);
      if (key in (en ?? {}) && !(key in (zh ?? {}))) errors.push(`${file}: ${key} missing from zh catalog`);
    }
  }
  return { errors, stats };
}

function idsIn(html) {
  return new Set([...String(html).matchAll(/\bid="([^"]+)"/g)].map((match) => match[1]));
}

export function checkStaticShells({ zhHtml, enHtml }) {
  const errors = [];
  const enWithoutLanguageSwitch = String(enHtml ?? '').replace(
    /<a\b[^>]*class="[^"]*\blang-switch\b[^"]*"[^>]*>[\s\S]*?<\/a>/gi,
    ' ',
  );
  if (CJK_RE.test(enWithoutLanguageSwitch)) {
    errors.push('public/index.en.html: Chinese text found outside the language switch');
  }
  const zhIds = idsIn(zhHtml ?? '');
  const enIds = idsIn(enHtml ?? '');
  for (const id of zhIds) {
    if (!enIds.has(id)) errors.push(`public/index.en.html: missing id="${id}" present in index.html`);
  }
  for (const id of enIds) {
    if (!zhIds.has(id)) errors.push(`public/index.html: missing id="${id}" present in index.en.html`);
  }
  return { errors, stats: { ids: zhIds.size } };
}

async function loadCatalogs(root, overrides = {}) {
  const load = async (file) => (await import(`${pathToFileURL(path.join(root, file)).href}?t=${Date.now()}`)).default;
  const zh = overrides.zh ?? (await load(CATALOG_FILES.zh));
  const en = overrides.en ?? (await load(CATALOG_FILES.en));
  return { zh, en };
}

export async function runI18nCheck({ root = ROOT, zh, en, files = UI_SOURCES } = {}) {
  const loaded = await loadCatalogs(root, { zh, en });
  const z = loaded.zh;
  const e = loaded.en;
  const errors = [];
  const stats = {};
  const catalogs = validateCatalogs(z, e);
  errors.push(...catalogs.errors);
  Object.assign(stats, { keys: catalogs.stats.keys, placeholderChecked: catalogs.stats.placeholderChecked });

  const sources = scanSources({ zh: z, en: e, root, files });
  errors.push(...sources.errors);
  Object.assign(stats, sources.stats);

  errors.push(...scanTerminology(z, e));

  const zhHtml = fs.readFileSync(path.join(root, STATIC_SHELLS.zh), 'utf8');
  const enHtml = fs.readFileSync(path.join(root, STATIC_SHELLS.en), 'utf8');
  const shells = checkStaticShells({ zhHtml, enHtml });
  errors.push(...shells.errors);
  Object.assign(stats, { staticIds: shells.stats.ids });

  return { ok: errors.length === 0, errors, stats };
}

async function main() {
  const result = await runI18nCheck();
  console.log('i18n coverage check');
  console.log(JSON.stringify(result.stats));
  if (result.ok) {
    console.log('OK — key sets match, placeholders match, all t() keys resolve, no raw CJK UI copy.');
    return;
  }
  console.error(`FAILED — ${result.errors.length} problem(s):`);
  for (const error of result.errors) console.error(`  - ${error}`);
  process.exitCode = 1;
}

const isMain = process.argv[1] && pathToFileURL(path.resolve(process.argv[1])).href === import.meta.url;
if (isMain) await main();
