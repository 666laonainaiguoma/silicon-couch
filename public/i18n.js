// Key-based UI message lookup for Silicon Couch.
//
// Catalogs live in public/locales/{zh,en}.mjs and share the same key set.
// Source code calls t(key) or t(key, { name: value }); placeholders use
// {{name}}. The page locale comes from <html lang> (/en is English).
//
// The former Chinese-source dictionary and tagged-template API were retired
// after the v0.8 migration. A fallback to the Chinese catalog is kept for
// missing keys so a partial rollout cannot crash the UI; the i18n coverage
// check requires the zh/en key sets to match.

import zh from './locales/zh.mjs';
import en from './locales/en.mjs';

export const CATALOGS = { zh, en };
const FALLBACK_LOCALE = 'zh';

function detectLocale() {
  if (typeof document === 'undefined') return 'zh';
  return (document.documentElement.lang || '').toLowerCase().startsWith('en') ? 'en' : 'zh';
}

const LOCALE = detectLocale();
const warned = new Set();

/**
 * Translate a key in the current page locale (or an explicit `lang`).
 * `vars` interpolates {{name}} placeholders. Placeholders that are not present
 * in `vars` are left untouched, so literal {{prompt}} examples in help text
 * survive interpolation.
 */
export function t(key, vars, lang = LOCALE) {
  const locale = lang === 'en' ? 'en' : 'zh';
  let message = CATALOGS[locale][key];
  if (message === undefined) {
    const fallback = CATALOGS[FALLBACK_LOCALE][key];
    if (fallback === undefined) {
      if (!warned.has(key)) {
        warned.add(key);
        console.warn(`[i18n] missing key: ${key}`);
      }
      return key;
    }
    message = fallback;
  }
  if (!vars || typeof vars !== 'object') return message;
  return message.replace(/\{\{\s*([A-Za-z0-9_.-]+)\s*\}\}/g, (match, name) => {
    return Object.prototype.hasOwnProperty.call(vars, name) ? String(vars[name]) : match;
  });
}

export function hasMessage(key, lang = LOCALE) {
  return Object.prototype.hasOwnProperty.call(CATALOGS[lang === 'en' ? 'en' : 'zh'], key);
}

export function getLocale() {
  return LOCALE;
}
