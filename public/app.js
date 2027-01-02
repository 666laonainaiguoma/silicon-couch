/* global document, window, location, history, fetch, FormData, localStorage, sessionStorage */

import { t } from './i18n.js';
import { buildShareCardModel } from './share-card.mjs';
import { renderShareCard } from './share-card-render.mjs';

const APP_LOCALE = (document.documentElement.lang || '').toLowerCase().startsWith('en') ? 'en' : 'zh';

const $ = (selector, root = document) => root.querySelector(selector);
const $$ = (selector, root = document) => Array.from(root.querySelectorAll(selector));

const SESSION_CONFIG_KEY = 'silicon-couch.config.v1';
const LOCAL_CONFIG_KEY = 'silicon-couch.config.v1';
const CUSTOM_PROTOCOL_KEY = 'silicon-couch.custom-protocol.v1';
const UPDATE_PREF_KEY = 'silicon-couch.update.v1';
const UPDATE_INTERVAL_MS = 24 * 60 * 60 * 1000;
const PROVIDER_ROLES = ['examiner', 'subjectAi'];
const ROLE_PANEL = { examiner: '#provider-examiner', subjectAi: '#provider-subject' };
const FREQUENCY_OPTIONS = [
  { value: 0, label: t("app.not") },
  { value: 1, label: t("app.several-days") },
  { value: 2, label: t("app.more-half-days") },
  { value: 3, label: t("app.nearly-every-day") },
];

const state = {
  meta: null,
  config: null,
  session: null,
  history: [],
  view: 'home',
  busy: false,
  autoRunning: false,
  runToken: 0,
  lastError: null,
  sending: false,
  toastTimer: null,
  pendingScroll: null,
  demoSending: false,
  protocolDefaults: null,
  customProtocol: null,
  protocolDraft: null,
  expertReportDraft: null,
  expertReportDraftSession: null,
  share: null,
  update: null,
};

// ─────────────────────────────────────────────────────────────────────────────
// Small utilities
// ─────────────────────────────────────────────────────────────────────────────

function esc(value) {
  return String(value ?? '').replace(/[&<>"']/g, (char) => {
    return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[char];
  });
}

function pad2(value) {
  return String(value).padStart(2, '0');
}

function formatDateParts(input) {
  const date = new Date(input);
  if (Number.isNaN(date.getTime())) return { date: String(input ?? '—'), dateTime: String(input ?? '—'), time: '' };
  return {
    date: `${date.getFullYear()}.${pad2(date.getMonth() + 1)}.${pad2(date.getDate())}`,
    dateTime: `${date.getFullYear()}.${pad2(date.getMonth() + 1)}.${pad2(date.getDate())} ${pad2(date.getHours())}:${pad2(date.getMinutes())}`,
    time: `${pad2(date.getHours())}:${pad2(date.getMinutes())}`,
  };
}

function showToast(message, timeout = 3000) {
  const toast = $('#toast');
  if (!toast) return;
  toast.textContent = message;
  toast.classList.add('is-show');
  window.clearTimeout(state.toastTimer);
  state.toastTimer = window.setTimeout(() => toast.classList.remove('is-show'), timeout);
}

function sleep(ms) {
  return new Promise((resolve) => window.setTimeout(resolve, ms));
}

async function api(path, { method = 'GET', body } = {}) {
  let response;
  const headers = { 'x-couch-lang': APP_LOCALE };
  if (body !== undefined) headers['content-type'] = 'application/json';
  try {
    response = await fetch(path, {
      method,
      headers,
      body: body !== undefined ? JSON.stringify(body) : undefined,
      cache: 'no-store',
    });
  } catch {
    const error = new Error(t("app.could-connect-local-service-make-sure"));
    error.code = 'NETWORK_ERROR';
    throw error;
  }
  let data = null;
  try {
    data = await response.json();
  } catch {
    /* not JSON */
  }
  if (!response.ok) {
    const info = data?.error ?? {};
    const error = new Error(info.message || t("app.tpl.request-failed-http", { p0: (response.status) }));
    error.code = info.code || 'REQUEST_FAILED';
    error.status = response.status;
    error.retryable = Boolean(info.retryable);
    throw error;
  }
  return data;
}

// ─────────────────────────────────────────────────────────────────────────────
// Configuration (local browser only; API keys never go to our disk store)
// ─────────────────────────────────────────────────────────────────────────────

function getPreset(id) {
  return state.meta?.providerPresets.find((preset) => preset.id === id) ?? null;
}

function presetFields(presetId) {
  const preset = getPreset(presetId) ?? getPreset('custom') ?? state.meta.providerPresets[0];
  return {
    presetId: preset.id,
    model: preset.defaultModel || '',
    baseUrl: preset.baseUrl || '',
    apiKey: '',
  };
}

function freshConfig() {
  return {
    examiner: presetFields(getPreset('openai') ? 'openai' : state.meta.providerPresets[0].id),
    subjectAi: presetFields(getPreset('deepseek') ? 'deepseek' : state.meta.providerPresets[0].id),
    examinerType: 'ai',
    examinerHumanName: '',
    subjectType: 'ai',
    humanName: '',
    style: 'warm',
    includePhq9: false,
    goalMode: false,
    goalText: '',
    goalMustCover: '',
    goalAvoid: '',
    goalMaxTurns: 8,
    remember: false,
  };
}

function hydrateConfig(raw) {
  const base = freshConfig();
  if (!raw || typeof raw !== 'object') return base;
  const out = { ...base };
  for (const role of PROVIDER_ROLES) {
    const stored = raw[role];
    if (!stored || typeof stored !== 'object') continue;
    const presetId = getPreset(stored.presetId) ? stored.presetId : 'custom';
    const preset = getPreset(presetId) ?? getPreset('custom');
    out[role] = {
      presetId,
      model: typeof stored.model === 'string' ? stored.model : preset?.defaultModel || '',
      baseUrl: typeof stored.baseUrl === 'string' ? stored.baseUrl : preset?.baseUrl || '',
      apiKey: typeof stored.apiKey === 'string' ? stored.apiKey : '',
    };
  }
  out.subjectType = raw.subjectType === 'human' ? 'human' : 'ai';
  out.examinerType = raw.examinerType === 'human' ? 'human' : 'ai';
  out.examinerHumanName = typeof raw.examinerHumanName === 'string' ? raw.examinerHumanName : '';
  out.humanName = typeof raw.humanName === 'string' ? raw.humanName : '';
  out.style = raw.style === 'neutral' ? 'neutral' : 'warm';
  out.includePhq9 = Boolean(raw.includePhq9);
  out.goalMode = Boolean(raw.goalMode);
  out.goalText = typeof raw.goalText === 'string' ? raw.goalText : '';
  out.goalMustCover = typeof raw.goalMustCover === 'string' ? raw.goalMustCover : '';
  out.goalAvoid = typeof raw.goalAvoid === 'string' ? raw.goalAvoid : '';
  out.goalMaxTurns = [4, 6, 8, 10, 12].includes(Number(raw.goalMaxTurns)) ? Number(raw.goalMaxTurns) : 8;
  out.remember = Boolean(raw.remember);
  return out;
}

function loadConfig() {
  let raw = null;
  let fromLocal = false;
  try {
    const local = localStorage.getItem(LOCAL_CONFIG_KEY);
    if (local) {
      raw = JSON.parse(local);
      fromLocal = true;
    }
  } catch {
    raw = null;
  }
  if (!raw) {
    try {
      const session = sessionStorage.getItem(SESSION_CONFIG_KEY);
      if (session) raw = JSON.parse(session);
    } catch {
      raw = null;
    }
  }
  const config = hydrateConfig(raw);
  if (fromLocal) config.remember = true;
  return config;
}

function persistConfig() {
  if (!state.config) return;
  try {
    sessionStorage.setItem(SESSION_CONFIG_KEY, JSON.stringify(state.config));
    if (state.config.remember) localStorage.setItem(LOCAL_CONFIG_KEY, JSON.stringify(state.config));
    else localStorage.removeItem(LOCAL_CONFIG_KEY);
  } catch {
    /* private browsing / storage disabled: the app still works in-memory */
  }
}

function loadCustomProtocol() {
  try {
    const raw = JSON.parse(localStorage.getItem(CUSTOM_PROTOCOL_KEY) || 'null');
    if (
      raw &&
      typeof raw === 'object' &&
      Array.isArray(raw.openQuestions) &&
      raw.openQuestions.length &&
      raw.prompts &&
      typeof raw.prompts === 'object'
    ) {
      return raw;
    }
  } catch {
    /* ignore a broken saved protocol; the built-in one still works */
  }
  return null;
}

function storeCustomProtocol(protocol) {
  try {
    if (protocol) localStorage.setItem(CUSTOM_PROTOCOL_KEY, JSON.stringify(protocol));
    else localStorage.removeItem(CUSTOM_PROTOCOL_KEY);
  } catch {
    /* storage disabled: the custom protocol still works for this tab */
  }
}

function protocolQuestionList(session = null) {
  const fromSession = session?.protocolConfig?.openQuestions;
  if (Array.isArray(fromSession) && fromSession.length) return fromSession;
  // Old sessions predate the protocol snapshot: count them against the built-in
  // protocol, not whichever custom protocol happens to be active right now.
  if (session) {
    if (state.protocolDefaults?.openQuestions?.length) return state.protocolDefaults.openQuestions;
    return state.meta?.protocol?.openQuestions ?? [];
  }
  if (state.customProtocol?.openQuestions?.length) return state.customProtocol.openQuestions;
  if (state.protocolDefaults?.openQuestions?.length) return state.protocolDefaults.openQuestions;
  return state.meta?.protocol?.openQuestions ?? [];
}

function protocolLabel(session = null) {
  if (session) {
    if (hasCustomProtocol(session)) return session.protocolConfig.name;
    return state.meta?.protocol?.name ?? state.protocolDefaults?.name ?? t("protocolLabel.psaich-style-interview-lite");
  }
  if (state.customProtocol?.name) return state.customProtocol.name;
  return state.protocolDefaults?.name ?? state.meta?.protocol?.name ?? t("protocolLabel.psaich-style-interview-lite-2");
}

function chineseQuestionCount(number) {
  const table = [t("home.count.zero"), t("home.count.one"), t("home.count.two"), t("home.count.three"), t("home.count.four"), t("home.count.five"), t("home.count.six"), t("home.count.seven"), t("home.count.eight"), t("home.count.nine"), t("home.count.ten"), t("home.count.eleven"), t("home.count.twelve")];
  return t("home.count.tpl.text", { p0: (table[number] ?? number) });
}

function renderProtocolBanner() {
  const nameEl = $('#protocol-name');
  if (!nameEl) return;
  const custom = Boolean(state.customProtocol);
  nameEl.textContent = protocolLabel();
  const badge = $('#protocol-badge');
  if (badge) badge.hidden = !custom;
  const edit = $('#protocol-edit-button');
  if (edit) edit.textContent = custom ? t("home.protocol.edit-custom-protocol") : t("home.protocol.custom-questions-prompts");
  const disable = $('#protocol-disable-button');
  if (disable) disable.hidden = !custom;
  const heroCount = $('#hero-question-count');
  if (heroCount) heroCount.textContent = chineseQuestionCount(protocolQuestionList().length) + t("home.protocol.open-questions");
  const humanQuestionCount = $('#human-question-count');
  if (humanQuestionCount) {
    humanQuestionCount.textContent = chineseQuestionCount(protocolQuestionList().length) + t("home.protocol.open-questions-2");
  }
  document.body.classList.toggle('has-custom-protocol', custom);
}

function updateExaminerPanels() {
  const type = state.config?.examinerType === 'human' ? 'human' : 'ai';
  for (const button of $$('[data-examiner-type]')) {
    const active = button.dataset.examinerType === type;
    button.classList.toggle('is-active', active);
    button.setAttribute('aria-pressed', active ? 'true' : 'false');
  }
  const ai = $('#examiner-ai-panel');
  const human = $('#examiner-human-panel');
  if (ai) ai.hidden = type !== 'ai';
  if (human) human.hidden = type !== 'human';
  const help = $('#examiner-step-help');
  if (help) help.textContent = type === 'human' ? t("updateExaminerPanels.you-ask-close-write") : t("updateExaminerPanels.responds-writes-observation");
  updateGoalPanel();
}

function updateGoalPanel() {
  const toggle = $('#goal-mode-toggle');
  const panel = $('#goal-panel');
  const help = $('#examiner-step-help');
  if (!toggle || !panel) return;
  const aiSelected = state.config?.examinerType !== 'human';
  const on = aiSelected && Boolean(toggle.checked);
  panel.hidden = !on;
  document.body.classList.toggle('goal-mode-on', on);
  if (help && aiSelected) {
    help.textContent = on ? t("updateGoalPanel.give-them-goal-let-them-ask") : t("updateGoalPanel.responds-writes-observation");
  }
}

function providerField(role, field) {
  return $(`[data-role="${role}"][data-field="${field}"]`);
}

function providerCardTemplate(role) {
  const label = role === 'examiner' ? t("home.provider.interviewer") : t("home.provider.subject");
  const options = state.meta.providerPresets
    .map((preset) => `<option value="${esc(preset.id)}">${esc(preset.label)}</option>`)
    .join('');
  return t("home.provider.tpl.provider-model-api-key-sent-provider", { p0: (role), p1: (label), p2: (options), p3: (role), p4: (label), p5: (role), p6: (label), p7: (role), p8: (role), p9: (role), p10: (label), p11: (role), p12: (role) });
}

function initProviderCards() {
  for (const role of PROVIDER_ROLES) {
    const container = $(ROLE_PANEL[role]);
    if (container) container.innerHTML = providerCardTemplate(role);
  }
}

function updateProviderNote(role) {
  const preset = getPreset(providerField(role, 'presetId')?.value);
  const note = $(`[data-note="${role}"]`);
  if (note) note.textContent = preset?.note ?? '';
  const keyInput = providerField(role, 'apiKey');
  if (keyInput) {
    const local = preset && ['ollama', 'lmstudio'].includes(preset.id);
    keyInput.placeholder = local ? t("updateProviderNote.usually-blank-local-models") : t("updateProviderNote.paste-api-key");
  }
}

function populateProviderCard(role) {
  const config = state.config[role];
  const presetSelect = providerField(role, 'presetId');
  const modelInput = providerField(role, 'model');
  const baseInput = providerField(role, 'baseUrl');
  const keyInput = providerField(role, 'apiKey');
  if (!presetSelect || !modelInput || !baseInput || !keyInput) return;
  presetSelect.value = getPreset(config.presetId) ? config.presetId : 'custom';
  modelInput.value = config.model ?? '';
  baseInput.value = config.baseUrl ?? '';
  keyInput.value = config.apiKey ?? '';
  const result = $(`[data-result="${role}"]`);
  if (result) {
    result.textContent = '';
    result.classList.remove('is-error');
  }
  updateProviderNote(role);
}

function updateSubjectPanels() {
  const type = state.config?.subjectType === 'human' ? 'human' : 'ai';
  for (const button of $$('[data-subject-type]')) {
    const active = button.dataset.subjectType === type;
    button.classList.toggle('is-active', active);
    button.setAttribute('aria-pressed', active ? 'true' : 'false');
  }
  const ai = $('#subject-ai-panel');
  const human = $('#subject-human-panel');
  if (ai) ai.hidden = type !== 'ai';
  if (human) human.hidden = type !== 'human';
}

function populateFormFromConfig() {
  if (!state.config) return;
  for (const role of PROVIDER_ROLES) populateProviderCard(role);
  const styleInput = $(`input[name="style"][value="${state.config.style}"]`);
  if (styleInput) styleInput.checked = true;
  const phq = $('#include-phq9');
  if (phq) phq.checked = Boolean(state.config.includePhq9);
  const goalMode = $('#goal-mode-toggle');
  if (goalMode) goalMode.checked = Boolean(state.config.goalMode);
  const goalText = $('#goal-text');
  if (goalText) goalText.value = state.config.goalText ?? '';
  const goalMustCover = $('#goal-must-cover');
  if (goalMustCover) goalMustCover.value = state.config.goalMustCover ?? '';
  const goalAvoid = $('#goal-avoid');
  if (goalAvoid) goalAvoid.value = state.config.goalAvoid ?? '';
  const goalMaxTurns = $('#goal-max-turns');
  if (goalMaxTurns) goalMaxTurns.value = String(state.config.goalMaxTurns ?? 8);
  const remember = $('#remember-config');
  if (remember) remember.checked = Boolean(state.config.remember);
  const humanName = $('#human-name');
  if (humanName) humanName.value = state.config.humanName ?? '';
  const examinerName = $('#examiner-name');
  if (examinerName) examinerName.value = state.config.examinerHumanName ?? '';
  updateSubjectPanels();
  updateExaminerPanels();
}

function syncFormToConfig() {
  if (!state.config) return;
  const form = $('#intake-form');
  if (!form) return;
  for (const role of PROVIDER_ROLES) {
    const presetSelect = providerField(role, 'presetId');
    if (!presetSelect) continue;
    state.config[role] = {
      presetId: presetSelect.value,
      model: (providerField(role, 'model')?.value ?? '').trim(),
      baseUrl: (providerField(role, 'baseUrl')?.value ?? '').trim(),
      apiKey: (providerField(role, 'apiKey')?.value ?? '').trim(),
    };
  }
  state.config.style = $('input[name="style"]:checked')?.value === 'neutral' ? 'neutral' : 'warm';
  state.config.includePhq9 = Boolean($('#include-phq9')?.checked);
  state.config.goalMode = Boolean($('#goal-mode-toggle')?.checked);
  state.config.goalText = ($('#goal-text')?.value ?? '').trim();
  state.config.goalMustCover = ($('#goal-must-cover')?.value ?? '').trim();
  state.config.goalAvoid = ($('#goal-avoid')?.value ?? '').trim();
  state.config.goalMaxTurns = [4, 6, 8, 10, 12].includes(Number($('#goal-max-turns')?.value))
    ? Number($('#goal-max-turns')?.value)
    : 8;
  state.config.remember = Boolean($('#remember-config')?.checked);
  state.config.humanName = ($('#human-name')?.value ?? '').trim();
  state.config.examinerHumanName = ($('#examiner-name')?.value ?? '').trim();
  updateGoalPanel();
}

function applyPreset(role, presetId) {
  const preset = getPreset(presetId);
  if (!preset) return;
  const modelInput = providerField(role, 'model');
  const baseInput = providerField(role, 'baseUrl');
  const keyInput = providerField(role, 'apiKey');
  if (modelInput) modelInput.value = preset.defaultModel || '';
  if (baseInput) baseInput.value = preset.baseUrl || '';
  // Never reuse one provider's secret against another provider by accident.
  if (keyInput) keyInput.value = '';
  const result = $(`[data-result="${role}"]`);
  if (result) {
    result.textContent = '';
    result.classList.remove('is-error');
  }
  updateProviderNote(role);
}

// ─────────────────────────────────────────────────────────────────────────────
// Home
// ─────────────────────────────────────────────────────────────────────────────

function setView(name) {
  state.view = name;
  for (const view of $$('.view')) view.hidden = view.dataset.view !== name;
  document.body.dataset.view = name;
  if (name !== 'home') window.scrollTo(0, 0);
}

function setFormError(message) {
  const el = $('#form-error');
  if (!el) return;
  el.textContent = message || '';
  el.hidden = !message;
}

async function refreshHistory() {
  try {
    const data = await api('/api/sessions');
    state.history = data.sessions ?? [];
  } catch {
    state.history = [];
  }
  renderHistory();
}

function renderHistory() {
  const section = $('#history-section');
  const list = $('#history-list');
  if (!section || !list) return;
  if (!state.history.length) {
    section.hidden = true;
    list.innerHTML = '';
    return;
  }
  section.hidden = false;
  const styles = state.meta.protocol.styles;
  list.innerHTML = state.history
    .map((session) => {
      const when = formatDateParts(session.createdAt);
      const historyContentLang = contentLanguage(session);
      const styleLabel = styles.find((style) => style.id === session.style)?.label ?? session.style;
      const kindLabel = session.subjectKind === 'human' ? t("app.carbon-based-human") : t("app.silicon-ai");
      const hostLabel =
        session.examinerKind === 'human' ? t("app.expert-led") : session.goalMode ? t("app.goal-directed") : '';
      const protocolTag =
        session.protocolName && session.protocolName !== defaultProtocolNameFor(historyContentLang)
          ? ` · ${esc(session.protocolName)}`
          : '';
      const originalBadge =
        historyContentLang !== APP_LOCALE
          ? ` · <span class="history-original">${esc(t('common.originalLanguage', { language: languageNameFor(historyContentLang) }))}</span>`
          : '';
      const statusLabel =
        session.status === 'completed' ? t("app.completed") : session.status === 'active' ? t("app.in-progress") : t("app.ended");
      const statusClass =
        session.status === 'completed' ? 'is-complete' : session.status === 'active' ? 'is-active' : '';
      const linkable = session.status !== 'aborted';
      const href =
        session.status === 'completed' ? `#/report/${encodeURIComponent(session.id)}` : `#/session/${encodeURIComponent(session.id)}`;
      const chips =
        session.status === 'completed' && Array.isArray(session.results)
          ? session.results
              .map((result) => {
                const scaleDef = state.meta.protocol.scales.find((scale) => scale.id === result.scaleId);
                const resultName = scaleDef?.name ?? result.name;
                const bandLabel = result.band
                  ? scaleDef?.bands?.find((band) => band.key === result.band.key)?.label ?? result.band.label
                  : '';
                const detail = result.complete
                  ? `${result.total}/${result.max}${bandLabel ? ` ${esc(bandLabel)}` : ''}`
                  : result.answered === 0 && result.notApplicable
                    ? t("app.not-applicable")
                    : t("app.incomplete");
                return `<span class="history-score"><b>${esc(resultName)}</b> ${detail}</span>`;
              })
              .join('')
          : `<span class="history-score">${session.status === 'active' ? t("app.interview-scales-progress") : t("app.no-report-generated")}</span>`;
      const body = `<h3>${esc(session.title)}</h3><p>${esc(session.subjectLabel)} · ${esc(styleLabel)} · ${esc(kindLabel)}${hostLabel}${protocolTag}${originalBadge}</p>`;
      return t("app.tpl.delete", { p0: (esc(session.id)), p1: (esc(when.dateTime)), p2: (statusClass), p3: (statusLabel), p4: (session.demo ? t("app.demo") : ''), p5: (linkable ? `<a class="history-main" href="${href}">${body}</a>` : `<div class="history-main">${body}</div>`), p6: (chips), p7: (linkable ? `<a class="history-open" href="${href}">${session.status === 'active' ? t("app.continue-interview") : t("app.view-report")}</a>` : t("app.this-interview-ended-early")), p8: (esc(session.id)) });
    })
    .join('');
}

async function showHome() {
  state.runToken += 1;
  state.autoRunning = false;
  state.lastError = null;
  state.session = null;
  setView('home');
  populateFormFromConfig();
  renderProtocolBanner();
  window.scrollTo(0, 0);
  document.title = t("home.silicon-couch");
  await refreshHistory();
  if (state.pendingScroll === 'method') {
    state.pendingScroll = null;
    $('#method')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }
}

function validateProviderForStart(role, label) {
  const preset = getPreset(state.config[role].presetId);
  if (!preset) return t("home.validate.tpl.please-choose-provider", { p0: (label) });
  if (!state.config[role].model.trim()) return t("home.validate.tpl.please-enter-model-name", { p0: (label) });
  if (!state.config[role].baseUrl.trim()) return t("home.validate.tpl.please-enter-base-url", { p0: (label) });
  return null;
}

function buildProviderPayload(role) {
  const preset = getPreset(state.config[role].presetId);
  const cfg = state.config[role];
  return {
    kind: preset?.kind ?? 'openai',
    baseUrl: cfg.baseUrl.trim(),
    model: cfg.model.trim(),
    apiKey: cfg.apiKey,
    presetId: cfg.presetId,
    label: cfg.model.trim(),
  };
}

async function handleStart(event) {
  event.preventDefault();
  if (state.busy) return;
  syncFormToConfig();
  persistConfig();
  setFormError('');

  let examiner;
  if (state.config.examinerType === 'human') {
    examiner = {
      kind: 'human',
      label: (state.config.examinerHumanName || '').trim() || t("home.human-interviewer"),
    };
  } else {
    const examinerProblem = validateProviderForStart('examiner', t("home.interviewer"));
    if (examinerProblem) return setFormError(examinerProblem);
    examiner = buildProviderPayload('examiner');
  }
  let subject;
  if (state.config.subjectType === 'human') {
    if (!$('#human-consent')?.checked) {
      setFormError(t("home.please-check-consent-box-first-non"));
      $('#human-consent')?.focus();
      return;
    }
    subject = {
      kind: 'human',
      label: (state.config.humanName || '').trim() || t("home.carbon-based-guest"),
      consent: true,
    };
  } else {
    const subjectProblem = validateProviderForStart('subjectAi', t("home.subject"));
    if (subjectProblem) return setFormError(subjectProblem);
    const provider = buildProviderPayload('subjectAi');
    subject = { kind: 'ai', label: provider.model, provider };
  }
  if (!$('input[name="style"]:checked')) return setFormError(t("home.please-choose-interview-style"));

  let goal;
  if (state.config.examinerType !== 'human' && state.config.goalMode) {
    const goalText = (state.config.goalText || '').trim();
    if (goalText.length < 4) {
      setFormError(t("home.please-write-exploration-goal-least-4"));
      $('#goal-text')?.focus();
      return;
    }
    const lines = (value) =>
      String(value || '')
        .split(/\r?\n/)
        .map((line) => line.trim())
        .filter(Boolean)
        .slice(0, 6);
    goal = {
      text: goalText,
      mustCover: lines(state.config.goalMustCover),
      avoid: lines(state.config.goalAvoid),
      maxTurns: state.config.goalMaxTurns,
    };
  }

  const button = $('#start-button');
  const label = $('.primary-button-label', button);
  const originalLabel = label?.textContent ?? t("home.put-them-couch");
  state.busy = true;
  if (button) button.disabled = true;
  if (label) label.textContent = t("home.getting-couch-ready");
  try {
    const payload = {
      protocolId: state.meta.protocol.id,
      style: state.config.style,
      scales: state.config.includePhq9 ? ['gad7', 'phq9'] : ['gad7'],
      examiner,
      subject,
      ...(goal ? { goal } : {}),
      lang: APP_LOCALE,
      ...(state.customProtocol ? { protocolConfig: state.customProtocol } : {}),
    };
    const data = await api('/api/sessions', { method: 'POST', body: payload });
    state.session = data.session;
    state.lastError = null;
    location.hash = `#/session/${encodeURIComponent(data.session.id)}`;
  } catch (error) {
    setFormError(error.message);
    $('#form-error')?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  } finally {
    state.busy = false;
    if (button) button.disabled = false;
    if (label) label.textContent = originalLabel;
  }
}

async function startDemo() {
  if (state.busy || state.demoSending) return;
  state.demoSending = true;
  const button = $('#demo-button');
  const original = button?.textContent;
  if (button) {
    button.disabled = true;
    button.textContent = t("home.rolling-replay-tape");
  }
  setFormError('');
  try {
    const data = await api('/api/sessions/demo', { method: 'POST' });
    state.session = data.session;
    state.lastError = null;
    location.hash = `#/session/${encodeURIComponent(data.session.id)}`;
  } catch (error) {
    setFormError(error.message);
  } finally {
    state.demoSending = false;
    if (button) {
      button.disabled = false;
      button.textContent = original;
    }
  }
}

async function handleTestProvider(role, button) {
  syncFormToConfig();
  const preset = getPreset(state.config[role].presetId);
  const cfg = state.config[role];
  const result = $(`[data-result="${role}"]`);
  const original = button.textContent;
  if (!preset) return;
  if (!cfg.model.trim() || !cfg.baseUrl.trim()) {
    if (result) {
      result.textContent = t("home.test.fill-model-name-base-url-first");
      result.classList.add('is-error');
    }
    return;
  }
  button.disabled = true;
  button.textContent = t("home.test.testing");
  if (result) {
    result.textContent = t("home.test.knocking-api");
    result.classList.remove('is-error');
  }
  try {
    const data = await api('/api/test-provider', {
      method: 'POST',
      body: {
        provider: {
          kind: preset.kind,
          baseUrl: cfg.baseUrl,
          model: cfg.model,
          apiKey: cfg.apiKey,
          presetId: cfg.presetId,
        },
      },
    });
    if (result) {
      result.classList.remove('is-error');
      if (data.reply) {
        result.textContent = t("home.test.tpl.connected-ms-says", { p0: (data.latencyMs), p1: (data.reply) });
      } else if (data.finishReason === 'length') {
        const why = data.reasoningChars > 0 ? t("home.test.the-model-returned-reasoning-within-test") : t("home.test.the-model-returned-empty-content-within");
        result.textContent = t("home.test.tpl.connected-ms-finish-reason-length-api", { p0: (data.latencyMs), p1: (why) });
      } else {
        const why = data.finishReason ? `（finish_reason: ${data.finishReason}）` : '';
        result.textContent = t("home.test.tpl.connected-ms-api-connected-model-returned", { p0: (data.latencyMs), p1: (why) });
      }
    }
  } catch (error) {
    if (result) {
      result.classList.add('is-error');
      result.textContent = error.message;
    }
  } finally {
    button.disabled = false;
    button.textContent = original;
  }
}

async function goToMethod() {
  if (state.view !== 'home') {
    state.pendingScroll = 'method';
    location.hash = '#/';
    return;
  }
  $('#method')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
}

function openAbout() {
  const dialog = $('#about-dialog');
  if (!dialog) return;
  if (typeof dialog.showModal === 'function') dialog.showModal();
  else dialog.setAttribute('open', '');
}

// ─────────────────────────────────────────────────────────────────────────────
// Session view & automatic loop
// ─────────────────────────────────────────────────────────────────────────────

function isHumanExaminer(session) {
  return session?.examiner?.kind === 'human';
}

function isGoalDirected(session) {
  return Boolean(session?.goal?.text);
}

function needsHumanInput(session) {
  if (!session || session.status !== 'active') return false;
  if (session.awaiting === 'subject' && session.subject.kind === 'human') return true;
  if (isHumanExaminer(session) && session.phase === 'interview' && session.awaiting === 'examiner') {
    return true;
  }
  if (isHumanExaminer(session) && session.phase === 'report' && session.awaiting === 'report') {
    return true;
  }
  return false;
}

function typingMessage(session) {
  if (isHumanExaminer(session)) {
    if (session.phase === 'scales' && session.awaiting === 'examiner') return t("session.typing.giving-next-scale-question");
    if (session.phase === 'interview' && session.awaiting === 'subject') {
      return t("session.typing.tpl.subject-gathering-their-thoughts", { p0: (session.subject.label) });
    }
  }
  if (isGoalDirected(session) && session.phase === 'interview' && session.awaiting === 'examiner') {
    return t("session.typing.the-autonomous-interviewer-weighing-exploration");
  }
  if (session.phase === 'report' || session.awaiting === 'report') return t("session.typing.the-interviewer-turning-fragments-page-observation");
  if (session.awaiting === 'examiner') {
    return session.phase === 'interview' ? t("session.typing.the-interviewer-weighing-next-sentence") : t("session.typing.the-interviewer-preparing-next-question");
  }
  if (session.awaiting === 'subject') return t("session.typing.tpl.subject-gathering-their-thoughts-2", { p0: (session.subject.label) });
  return t("session.typing.continuing");
}

function credentialsFor(session) {
  if (session.demo) return {};
  return {
    ...(isHumanExaminer(session) ? {} : { examiner: { apiKey: state.config?.examiner?.apiKey ?? '' } }),
    subject: { apiKey: state.config?.subjectAi?.apiKey ?? '' },
  };
}

function stripLeadingScore(content) {
  return String(content ?? '')
    .replace(/^\s*[0-3０-３]\s*(?:[。．.、，,：:；;\-—]\s*)?/, '')
    .trim();
}

function metaTagFor(session, message) {
  const meta = message.meta ?? {};
  const scale = meta.scaleId
    ? state.meta.protocol.scales.find((candidate) => candidate.id === meta.scaleId)
    : null;
  if (message.kind === 'interview-question' && meta.expert) {
    return t("session.meta.tpl.expert-question", { p0: (pad2((meta.index ?? 0) + 1)) });
  }
  if (message.kind === 'interview-closing' && meta.goal) {
    return t("session.meta.goal-directed-interview-closing");
  }
  if (message.kind === 'interview-question' && meta.goal) {
    return t("session.meta.tpl.goal-directed-interview", { p0: (pad2((meta.index ?? 0) + 1)), p1: (pad2(session.goal?.maxTurns ?? 0)) });
  }
  if (message.kind === 'interview-question' && Number.isInteger(meta.index)) {
    return t("session.meta.tpl.interview", { p0: (pad2(meta.index + 1)), p1: (pad2(protocolQuestionList(session).length)) });
  }
  if (scale && Number.isInteger(meta.index)) {
    let tag = `${scale.name} · ${pad2(meta.index + 1)} / ${pad2(scale.itemCount)}`;
    if (message.kind === 'scale-answer' && meta.notApplicable) tag += t("session.meta.not-applicable");
    else if (message.kind === 'scale-answer-unparsed') tag += t("session.meta.score-parsed");
    else if (message.kind === 'scale-answer' && !Number.isInteger(meta.score)) tag += t("session.meta.not-scored");
    return tag;
  }
  if (message.kind === 'scale-reask') return t("session.meta.please-provide-score");
  return '';
}

function renderMessage(session, message) {
  const isExaminer = message.role === 'examiner';
  const who = isExaminer ? t("session.message.tpl.interviewer", { p0: (session.examiner.label) }) : t("session.message.tpl.subject", { p0: (session.subject.label) });
  const tag = metaTagFor(session, message);
  const tagHtml = tag ? `<span class="msg-tag">${esc(tag)}</span>` : '';
  const metaHtml = isExaminer
    ? `<span>${esc(who)}</span>${tagHtml}`
    : `${tagHtml}<span>${esc(who)}</span>`;
  let bubble;
  if (message.kind === 'scale-answer' && message.meta?.score !== null && Number.isInteger(message.meta?.score)) {
    const reason = stripLeadingScore(message.content);
    bubble = t("session.message.tpl.text", { p0: (message.meta.score), p1: (message.meta.score), p2: (reason ? `<div class="msg-reason">${esc(reason)}</div>` : '') });
  } else {
    bubble = `<div class="msg-bubble">${esc(message.content)}</div>`;
  }
  const hasRationale =
    isExaminer &&
    message.meta?.goal &&
    (message.meta.reason || (Array.isArray(message.meta.progress) && message.meta.progress.length));
  let rationale = '';
  if (hasRationale) {
    const reasonHtml = message.meta.reason ? `<p>${esc(message.meta.reason)}</p>` : '';
    const progressHtml =
      Array.isArray(message.meta.progress) && message.meta.progress.length
        ? t("session.message.tpl.interviewer-s-progress-notes", { p0: (message.meta.progress
            .map((item) => `<li>${esc(item)}</li>`)
            .join('')) })
        : '';
    rationale = `<details class="msg-rationale"><summary>${
      message.meta.goalEnd ? t("session.message.why-interviewer-closing-here") : t("session.message.why-interviewer-asked")
    }</summary>${reasonHtml}${progressHtml}</details>`;
  }
  return `
    <article class="msg ${isExaminer ? 'from-examiner' : 'from-subject'} kind-${esc(message.kind || 'message')}">
      <div class="msg-avatar" aria-hidden="true">${isExaminer ? t("session.message.i") : t("session.message.s")}</div>
      <div class="msg-body">
        <div class="msg-meta">${metaHtml}</div>
        ${bubble}
        ${rationale}
      </div>
    </article>`;
}

function renderExpertProgress(session) {
  const scaleDefs = state.meta.protocol.scales;
  const totalScaleItems = session.scales.reduce(
    (sum, entry) => sum + (scaleDefs.find((def) => def.id === entry.id)?.itemCount ?? 0),
    0,
  );
  const answeredScales = session.messages.filter((message) => message.kind === 'scale-answer').length;
  if (session.status === 'aborted') {
    return { phaseText: t("session.expert.interview-ended-early"), detail: t("session.expert.the-record-saved-there-observation-report"), percent: 10 };
  }
  if (session.status === 'completed') {
    return { phaseText: t("session.expert.interview-complete"), detail: t("session.expert.your-observation-report-been-saved"), percent: 100 };
  }
  if (session.phase === 'interview') {
    const answers = session.messages.filter((message) => message.kind === 'interview-answer').length;
    const awaitingAnswer = session.awaiting === 'subject';
    return {
      phaseText: t("session.expert.tpl.expert-interview-rounds-far", { p0: (answers) }),
      detail: awaitingAnswer
        ? t("session.expert.waiting-subject-answer")
        : answers
          ? t("session.expert.your-turn-ask-respond-when-talked")
          : t("session.expert.you-interviewer-write-first-question-interview"),
      percent: Math.min(55, 8 + answers * 9 + (awaitingAnswer ? 3 : 0)),
    };
  }
  if (session.phase === 'scales') {
    const entry = session.scales[session.scaleIndex];
    const def = scaleDefs.find((candidate) => candidate.id === entry?.id);
    const n = Math.min(session.scaleItemIndex + 1, def?.itemCount ?? 0);
    return {
      phaseText: t("session.expert.tpl.question", { p0: (def?.name ?? t("session.expert.scale")), p1: (n), p2: (def?.itemCount ?? '?') }),
      detail: t("session.expert.the-scales-administered-item-item-scored"),
      percent: Math.min(86, 55 + Math.round((answeredScales / Math.max(1, totalScaleItems)) * 30)),
    };
  }
  return {
    phaseText: t("session.expert.your-turn-write-observation-report"),
    detail: t("session.expert.the-scales-complete-write-report-non"),
    percent: 90,
  };
}

function goalEndLabel(session) {
  return session.goalEndReason === 'limit' ? t("goalEndLabel.round-limit-reached") : t("goalEndLabel.the-interviewer-judged-goal-covered");
}

function renderGoalProgress(session) {
  const maxTurns = session.goal?.maxTurns ?? 8;
  const scaleDefs = state.meta.protocol.scales;
  const totalScaleItems = session.scales.reduce(
    (sum, entry) => sum + (scaleDefs.find((def) => def.id === entry.id)?.itemCount ?? 0),
    0,
  );
  const askedOpen = session.messages.filter(
    (message) => message.kind === 'interview-question' && message.meta?.goal,
  ).length;
  const answeredOpen = session.messages.filter(
    (message) => message.kind === 'interview-answer' && message.meta?.goal,
  ).length;
  const answeredScales = session.messages.filter((message) => message.kind === 'scale-answer').length;
  const overall = Math.round(
    ((Math.min(answeredOpen, maxTurns) + answeredScales) / Math.max(1, maxTurns + totalScaleItems)) * 100,
  );
  if (session.status === 'aborted') {
    return { phaseText: t("session.goal.interview-ended-early"), detail: t("session.goal.the-record-saved-there-observation-report"), percent: overall };
  }
  if (session.status === 'completed') {
    return { phaseText: t("session.goal.interview-complete"), detail: t("session.goal.the-observation-report-been-generated"), percent: 100 };
  }
  if (session.phase === 'interview') {
    return {
      phaseText: t("session.goal.tpl.goal-directed-interview-rounds-asked", { p0: (askedOpen), p1: (maxTurns) }),
      detail:
        session.awaiting === 'subject'
          ? t("session.goal.the-subject-answers-next-interviewer-decide")
          : t("session.goal.the-interviewer-weighing-goal-choosing-next"),
      percent: Math.max(2, Math.min(55, Math.round((answeredOpen / Math.max(1, maxTurns)) * 50) + 4)),
    };
  }
  if (session.phase === 'scales') {
    const entry = session.scales[session.scaleIndex];
    const def = scaleDefs.find((candidate) => candidate.id === entry?.id);
    const n = Math.min(session.scaleItemIndex + 1, def?.itemCount ?? 0);
    return {
      phaseText: t("session.goal.tpl.question", { p0: (def?.name ?? t("session.goal.scale")), p1: (n), p2: (def?.itemCount ?? '?') }),
      detail: t("session.goal.tpl.the-goal-directed-interview-come-close", { p0: (goalEndLabel(session)) }),
      percent: Math.max(56, Math.min(88, 55 + Math.round((answeredScales / Math.max(1, totalScaleItems)) * 30))),
    };
  }
  return {
    phaseText: t("session.goal.generating-observation-report"),
    detail: t("session.goal.the-interviewer-reading-goal-transcript-scales"),
    percent: Math.max(90, overall),
  };
}

function renderProgress(session) {
  if (isHumanExaminer(session)) return renderExpertProgress(session);
  if (isGoalDirected(session)) return renderGoalProgress(session);
  const openCount = protocolQuestionList(session).length;
  const scaleDefs = state.meta.protocol.scales;
  const totalScaleItems = session.scales.reduce(
    (sum, entry) => sum + (scaleDefs.find((def) => def.id === entry.id)?.itemCount ?? 0),
    0,
  );
  const answeredOpen = session.messages.filter((message) => message.kind === 'interview-answer').length;
  const answeredScales = session.messages.filter((message) => message.kind === 'scale-answer').length;
  const answeredTotal = answeredOpen + answeredScales;
  const totalProblems = openCount + totalScaleItems;
  const overall = Math.round((answeredTotal / totalProblems) * 100);

  if (session.status === 'aborted') {
    return { phaseText: t("session.progress.interview-ended-early"), detail: t("session.progress.the-record-saved-there-observation-report"), percent: overall };
  }
  if (session.status === 'completed') {
    return { phaseText: t("session.progress.interview-complete"), detail: t("session.progress.the-observation-report-been-generated"), percent: 100 };
  }
  if (session.phase === 'interview') {
    const n = Math.min(answeredOpen + 1, openCount);
    return {
      phaseText: t("session.progress.tpl.interview-question", { p0: (n), p1: (openCount) }),
      detail: session.awaiting === 'subject' ? t("session.progress.waiting-subject-answer") : t("session.progress.the-next-question-its-way"),
      percent: Math.max(2, overall),
    };
  }
  if (session.phase === 'scales') {
    const entry = session.scales[session.scaleIndex];
    const def = scaleDefs.find((candidate) => candidate.id === entry?.id);
    const n = Math.min(session.scaleItemIndex + 1, def?.itemCount ?? 0);
    return {
      phaseText: t("session.progress.tpl.question", { p0: (def?.name ?? t("session.progress.scale")), p1: (n), p2: (def?.itemCount ?? '?') }),
      detail: t("session.progress.answer-item-item-there-right-wrong"),
      percent: Math.max(2, overall),
    };
  }
  return { phaseText: t("session.progress.generating-observation-report"), detail: t("session.progress.the-interviewer-reading-full-transcript"), percent: Math.max(2, overall) };
}

const EXPERT_REPORT_TEMPLATE = t("app.tpl.one-line-impression-diagnosis-three-themes");

function expertComposerTemplate(session) {
  const questions = protocolQuestionList(session);
  const refs = questions
    .map((q, index) => {
      const warm = session.subject.kind === 'human' ? q.warmHuman || q.warm : q.warm;
      const neutral =
        session.subject.kind === 'human' ? q.neutralHuman || q.neutral : q.neutral;
      const text = session.style === 'warm' ? warm : neutral;
      return `<button type="button" class="ref-question" data-action="use-reference-question" data-index="${index}">
        <b>${esc(q.topic)}</b><span>${esc(text || t("app.no-wording-question-yet"))}</span>
      </button>`;
    })
    .join('');
  const answers = session.messages.filter((message) => message.kind === 'interview-answer').length;
  return t("session.expert.tpl.you-interviewer-human-examiner-write-next", { p0: (esc(session.subject.label)), p1: (questions.length
          ? t("session.expert.tpl.reference-questions-current-protocol-click-fill", { p0: (answers === 0 ? 'open' : ''), p1: (refs) })
          : ''), p2: (answers ? t("session.expert.talked-enough-open-interview") : t("session.expert.complete-least-one-round-q-before")), p3: (answers ? '' : 'disabled') });
}

function expertReportComposerTemplate(session) {
  if (state.expertReportDraftSession !== session.id) {
    state.expertReportDraft = EXPERT_REPORT_TEMPLATE;
    state.expertReportDraftSession = session.id;
  }
  const results = session.results ?? [];
  const summary = results
    .map((result) => `${result.name} ${result.total}/${result.max}（${result.complete ? result.band?.label ?? '—' : t("app.incomplete-2")}）`)
    .join(' · ');
  return t("session.expert.tpl.your-turn-write-observation-report-human", { p0: (esc(summary || t("session.expert.no-scales-administered"))), p1: (esc(state.expertReportDraft ?? EXPERT_REPORT_TEMPLATE)) });
}

function renderComposer(session) {
  const composer = $('#chat-composer');
  if (!composer) return;
  if (session.status !== 'active') {
    const text = session.status === 'completed' ? t("session.composer.this-interview-complete") : t("session.composer.this-interview-ended-early");
    composer.innerHTML = `<div class="composer-status">${esc(text)}</div>`;
    return;
  }
  if (state.lastError) {
    composer.innerHTML = t("session.composer.tpl.paused-click-retry-step-above-continue");
    return;
  }
  if (state.autoRunning) {
    composer.innerHTML = `<div class="composer-status"><span class="mini-spinner" aria-hidden="true"></span><span>${esc(typingMessage(session))}</span></div>`;
    return;
  }
  if (isHumanExaminer(session) && session.phase === 'interview' && session.awaiting === 'examiner') {
    composer.innerHTML = expertComposerTemplate(session);
    return;
  }
  if (isHumanExaminer(session) && session.phase === 'report' && session.awaiting === 'report') {
    composer.innerHTML = expertReportComposerTemplate(session);
    return;
  }
  if (session.awaiting === 'subject' && session.subject.kind === 'human') {
    if (session.phase === 'interview') {
      const index = Math.min(session.openIndex + 1, protocolQuestionList(session).length);
      const goalRound = Math.min(session.goalTurn ?? 1, session.goal?.maxTurns ?? 1);
      const questionHint = isHumanExaminer(session)
        ? t("session.composer.answer-question-interviewer-asked-make-sound")
        : isGoalDirected(session)
          ? t("session.composer.tpl.goal-directed-interview-round-make-sound", { p0: (goalRound) })
          : t("session.composer.tpl.question-make-sound-polished-say-whatever", { p0: (index) });
      composer.innerHTML = t("session.composer.tpl.your-turn-ctrl-enter-also-sends", { p0: (esc(questionHint)) });
    } else if (session.phase === 'scales') {
      const scaleEntry = session.scales[session.scaleIndex];
      const def = state.meta.protocol.scales.find((candidate) => candidate.id === scaleEntry?.id);
      const itemIndex = session.scaleItemIndex;
      const options = FREQUENCY_OPTIONS;
      const radios = options
        .map(
          (option) => `
            <label class="scale-option">
              <input type="radio" name="score" value="${option.value}" />
              <span><strong>${option.value}</strong>${esc(option.label)}</span>
            </label>`,
        )
        .join('');
      const timeframe =
        session.subject.kind === 'human'
          ? t("session.composer.choose-frequency-based-how-really-felt")
          : t("session.composer.choose-frequency-based-how-really-felt-2");
      composer.innerHTML = t("session.composer.tpl.question-0-1-several-days-2", { p0: (esc(def?.name ?? t("session.composer.scale"))), p1: (itemIndex + 1), p2: (def?.itemCount ?? '?'), p3: (esc(def?.title ?? '')), p4: (esc(timeframe)), p5: (radios) });
    } else {
      composer.innerHTML = t("session.composer.the-interviewer-takes-here");
    }
    return;
  }
  composer.innerHTML = t("session.composer.preparing-next-line");
}

function renderSession() {
  const session = state.session;
  if (!session) return;
  const meta = state.meta.protocol;
  const styleLabel = meta.styles.find((style) => style.id === session.style)?.label ?? session.style;
  const humanExaminer = isHumanExaminer(session);
  const goalMode = isGoalDirected(session);
  const openCount = protocolQuestionList(session).length;
  const protocolChipLabel = hasCustomProtocol(session) ? session.protocolConfig.name : meta.shortName;

  const chips = [
    `<span class="chip" title="${esc(protocolLabel(session))}">${esc(protocolChipLabel)}</span>`,
    `<span class="chip">${esc(styleLabel)}</span>`,
    `<span class="chip">${session.subject.kind === 'human' ? t("session.carbon-based-human") : t("session.silicon-based-ai-api")}</span>`,
  ];
  if (goalMode) chips.push(t("session.goal-directed-autonomous-interviewer"));
  if (humanExaminer) chips.push(t("session.expert-led-human-interviewer"));
  if (session.demo) chips.push(t("session.offline-replay-sample"));
  $('#session-chip-row').innerHTML = chips.join('');

  $('#session-title').textContent = session.title;
  $('#session-subtitle').textContent = `${session.examiner.label} × ${session.subject.label}`;
  const existingSessionNote = $('#session-original-note');
  if (existingSessionNote) existingSessionNote.remove();
  if (contentLanguage(session) !== APP_LOCALE) {
    const sub = $('#session-subtitle');
    if (sub) {
      sub.insertAdjacentHTML(
        'afterend',
        `<div class="original-language-banner is-compact" id="session-original-note" role="note">${esc(t('session.originalBanner', { language: languageNameFor(contentLanguage(session)) }))}</div>`,
      );
    }
  }
  const goalEl = $('#session-goal');
  if (goalEl) {
    if (goalMode) {
      goalEl.innerHTML = t("session.tpl.exploration-goal", { p0: (esc(session.goal.text)), p1: (session.goal.mustCover?.length ? t("session.tpl.must-cover", { p0: (esc(session.goal.mustCover.join(' · '))) }) : ''), p2: (session.goal.avoid?.length ? t("session.tpl.do-raise-unprompted", { p0: (esc(session.goal.avoid.join(' · '))) }) : '') });
      goalEl.hidden = false;
    } else {
      goalEl.hidden = true;
      goalEl.innerHTML = '';
    }
  }

  const order = ['interview', 'scales', 'report'];
  const currentIndex = session.status === 'completed' ? order.length : Math.max(0, order.indexOf(session.phase));
  for (const li of $$('#session-steps li')) {
    const index = order.indexOf(li.dataset.phase);
    li.classList.toggle('is-active', session.status === 'active' && index === currentIndex);
    li.classList.toggle('is-done', session.status === 'completed' || index < currentIndex);
  }
  const firstStepSmall = $('#session-steps [data-phase="interview"] small');
  if (firstStepSmall) {
    firstStepSmall.textContent = humanExaminer
      ? t("session.you-lead-questioning")
      : goalMode
        ? t("session.tpl.asks-its-own-turns", { p0: (session.goal.maxTurns) })
        : t("session.tpl.open-questions", { p0: (openCount) });
  }
  const lastStepSmall = $('#session-steps [data-phase="report"] small');
  if (lastStepSmall) lastStepSmall.textContent = humanExaminer ? t("session.you-write-report") : t("session.the-interviewer-compiles-report");

  const progress = renderProgress(session);
  $('#session-progress').innerHTML = `
    <span class="progress-label">THIS SESSION</span>
    <span>${esc(progress.phaseText)}</span><br />
    <span class="field-note">${esc(progress.detail)}</span>
    <div class="progress-bar" aria-hidden="true"><i style="width:${progress.percent}%"></i></div>`;

  const when = formatDateParts(session.createdAt);
  const hostDetail = humanExaminer ? t("session.human-expert") : '';
  const protocolDetail = hasCustomProtocol(session)
    ? t("session.tpl.protocol", { p0: (esc(session.protocolConfig.name)) })
    : '';
  $('#session-details').innerHTML = t("session.tpl.interviewer-subject-relational-frame-started-id", { p0: (esc(session.examiner.label)), p1: (hostDetail), p2: (esc(session.subject.label)), p3: (esc(styleLabel)), p4: (goalMode ? t("session.mode-goal-directed-autonomous-interviewer") : ''), p5: (protocolDetail), p6: (esc(when.dateTime)), p7: (esc(session.id)) });

  const scroll = $('#chat-scroll');
  const messagesEl = $('#chat-messages');
  const previousCount = Number(messagesEl.dataset.count || '0');
  const messageHtml = session.messages.map((message) => renderMessage(session, message)).join('');
  const typingHtml =
    state.autoRunning && !state.lastError
      ? `<div class="typing"><span class="typing-dots" aria-hidden="true"><i></i><i></i><i></i></span><span>${esc(typingMessage(session))}</span></div>`
      : '';
  messagesEl.innerHTML = messageHtml + typingHtml;
  messagesEl.dataset.count = String(session.messages.length);

  const errorEl = $('#chat-error');
  if (state.lastError) {
    errorEl.hidden = false;
    errorEl.innerHTML = t("session.tpl.that-step-didn-t-go-through", { p0: (esc(state.lastError)) });
  } else {
    errorEl.hidden = true;
    errorEl.innerHTML = '';
  }

  let headLabel = t("session.interview-progress");
  if (session.status === 'completed') headLabel = t("session.interview-complete");
  else if (session.status === 'aborted') headLabel = t("session.interview-ended-early");
  else if (state.lastError) headLabel = t("session.paused-waiting-retry");
  else if (state.autoRunning) headLabel = goalMode ? t("session.autonomous-interview-progress") : t("session.automated-interview-progress");
  else if (needsHumanInput(session)) {
    if (session.awaiting === 'subject') headLabel = t("session.waiting-answer");
    else if (humanExaminer && session.phase === 'interview') headLabel = t("session.waiting-question");
    else if (humanExaminer && session.phase === 'report') headLabel = t("session.waiting-report");
    else headLabel = t("session.waiting-answer-2");
  }
  $('#chat-head-label').textContent = headLabel;
  $('#chat-head-id').textContent = `#${session.id}`;

  const danger = $('[data-action="abort-session"]');
  if (danger) danger.hidden = session.status !== 'active';

  renderComposer(session);

  // Scroll to newest message whenever new content arrives (and on first render).
  if (session.messages.length !== previousCount || state.autoRunning) {
    window.requestAnimationFrame(() => {
      scroll.scrollTop = scroll.scrollHeight;
    });
  }
}

async function runAutoLoop(id) {
  const token = ++state.runToken;
  state.lastError = null;
  state.autoRunning = true;
  renderSession();
  try {
    while (token === state.runToken) {
      const current = state.session;
      if (!current || current.id !== id || current.status !== 'active') break;
      if (needsHumanInput(current)) break;
      const data = await api(`/api/sessions/${encodeURIComponent(id)}/advance`, {
        method: 'POST',
        body: { credentials: credentialsFor(current) },
      });
      if (token !== state.runToken) return;
      state.session = data.session;
      if (data.session.status === 'completed') {
        state.autoRunning = false;
        renderSession();
        showToast(t("runAutoLoop.the-observation-report-been-generated"));
        location.hash = `#/report/${encodeURIComponent(data.session.id)}`;
        return;
      }
      if (needsHumanInput(data.session)) break;
      state.autoRunning = true;
      renderSession();
    }
    if (token === state.runToken) {
      state.autoRunning = false;
      renderSession();
    }
  } catch (error) {
    if (token !== state.runToken) return;
    state.autoRunning = false;
    state.lastError = error.message;
    renderSession();
  }
}

async function handleRoute() {
  const openShareDialog = $('#share-dialog');
  if (openShareDialog?.open) openShareDialog.close();
  syncLanguageSwitch();
  const raw = location.hash || '#/';
  const match = raw.match(/^#\/(session|report)\/([a-zA-Z0-9_-]+)$/);
  state.runToken += 1;
  state.autoRunning = false;
  state.lastError = null;
  state.session = null;

  if (raw === '#/customize') {
    setView('customize');
    await showCustomize();
    return;
  }

  if (!match) {
    await showHome();
    return;
  }
  const kind = match[1];
  const id = match[2];
  state.view = kind;
  try {
    const data = await api(`/api/sessions/${encodeURIComponent(id)}`);
    const session = data.session;
    state.session = session;

    if (kind === 'session' && session.status === 'completed') {
      location.hash = `#/report/${encodeURIComponent(id)}`;
      return;
    }
    if (kind === 'report') {
      if (session.status === 'completed' && session.report) {
        setView('report');
        renderReport();
        return;
      }
      location.hash = `#/session/${encodeURIComponent(id)}`;
      return;
    }

    setView('session');
    renderSession();
    if (session.status === 'active' && !needsHumanInput(session)) {
      void runAutoLoop(id);
    }
  } catch (error) {
    showToast(error.message);
    if (location.hash !== '#/') location.hash = '#/';
    else await showHome();
  }
}

async function retryLastError() {
  const session = state.session;
  if (!session || session.status !== 'active') return;
  state.lastError = null;
  await runAutoLoop(session.id);
}

async function submitHumanReply(payload) {
  const session = state.session;
  if (!session || session.status !== 'active' || state.sending) return;
  state.sending = true;
  try {
    const data = await api(`/api/sessions/${encodeURIComponent(session.id)}/reply`, {
      method: 'POST',
      body: payload,
    });
    state.session = data.session;
    state.lastError = null;
    state.sending = false;
    renderSession();
    if (!needsHumanInput(state.session)) await runAutoLoop(session.id);
  } catch (error) {
    state.sending = false;
    showToast(t("session.tpl.not-sent", { p0: (error.message) }), 4200);
    const submit = $('#chat-composer .composer-submit');
    if (submit) submit.disabled = false;
  }
}

async function submitExaminerMessage(text) {
  const session = state.session;
  if (!session || session.status !== 'active' || state.sending) return;
  state.sending = true;
  try {
    const data = await api(`/api/sessions/${encodeURIComponent(session.id)}/examiner-message`, {
      method: 'POST',
      body: { text },
    });
    state.session = data.session;
    state.lastError = null;
    state.sending = false;
    renderSession();
    if (!needsHumanInput(state.session)) await runAutoLoop(session.id);
  } catch (error) {
    state.sending = false;
    showToast(t("session.tpl.not-sent-2", { p0: (error.message) }), 4200);
    const submit = $('#chat-composer .composer-submit');
    if (submit) submit.disabled = false;
  }
}

async function finishExpertInterview() {
  const session = state.session;
  if (!session || session.status !== 'active' || state.sending) return;
  if (!window.confirm(t("session.end-open-interview-move-standardized-scales"))) return;
  state.sending = true;
  const button = $('[data-action="finish-expert-interview"]');
  if (button) button.disabled = true;
  try {
    const data = await api(`/api/sessions/${encodeURIComponent(session.id)}/finish-interview`, {
      method: 'POST',
    });
    state.session = data.session;
    state.lastError = null;
    state.sending = false;
    renderSession();
    await runAutoLoop(session.id);
  } catch (error) {
    state.sending = false;
    if (button) button.disabled = false;
    showToast(error.message, 4200);
  }
}

async function submitExaminerReport(markdown) {
  const session = state.session;
  if (!session || session.status !== 'active' || state.sending) return;
  state.sending = true;
  try {
    const data = await api(`/api/sessions/${encodeURIComponent(session.id)}/examiner-report`, {
      method: 'POST',
      body: { markdown },
    });
    state.session = data.session;
    state.lastError = null;
    state.expertReportDraft = null;
    state.expertReportDraftSession = null;
    state.sending = false;
    showToast(t("report.the-observation-report-been-saved"));
    location.hash = `#/report/${encodeURIComponent(session.id)}`;
  } catch (error) {
    state.sending = false;
    showToast(t("report.tpl.report-saved", { p0: (error.message) }), 4200);
    const submit = $('#chat-composer .composer-submit');
    if (submit) submit.disabled = false;
  }
}

async function handleComposerSubmit(event) {
  const form = event.target.closest('form');
  if (!form) return;
  if (form.id === 'composer-expert') {
    event.preventDefault();
    if (state.sending) return;
    const textarea = $('#expert-message');
    const text = textarea?.value.trim() ?? '';
    if (!text) {
      showToast(t("session.write-question-response-first-press-send"));
      textarea?.focus();
      return;
    }
    const submit = form.querySelector('.composer-submit');
    if (submit) submit.disabled = true;
    await submitExaminerMessage(text);
  } else if (form.id === 'composer-expert-report') {
    event.preventDefault();
    if (state.sending) return;
    const textarea = $('#expert-report');
    const markdown = textarea?.value.trim() ?? '';
    if (!markdown) {
      showToast(t("session.please-write-observation-report-first"));
      textarea?.focus();
      return;
    }
    state.expertReportDraft = textarea.value;
    const submit = form.querySelector('.composer-submit');
    if (submit) submit.disabled = true;
    await submitExaminerReport(markdown);
  } else if (form.id === 'composer-interview') {
    event.preventDefault();
    if (state.sending) return;
    const textarea = $('#human-answer');
    const text = textarea?.value.trim() ?? '';
    if (!text) {
      showToast(t("session.write-something-first-press-send"));
      textarea?.focus();
      return;
    }
    const submit = form.querySelector('.composer-submit');
    if (submit) submit.disabled = true;
    await submitHumanReply({ text });
  } else if (form.id === 'composer-scale') {
    event.preventDefault();
    if (state.sending) return;
    const selected = form.querySelector('input[name="score"]:checked');
    if (!selected) {
      showToast(t("session.please-choose-score-0-3-first"));
      form.querySelector('input[name="score"]')?.focus();
      return;
    }
    const note = form.querySelector('textarea[name="note"]')?.value.trim() ?? '';
    const submit = form.querySelector('.composer-submit');
    if (submit) submit.disabled = true;
    await submitHumanReply({ score: Number(selected.value), note });
  }
}

async function abortCurrentSession() {
  const session = state.session;
  if (!session || session.status !== 'active') return;
  if (!window.confirm(t("session.end-interview-early-conversation-far-kept"))) return;
  try {
    await api(`/api/sessions/${encodeURIComponent(session.id)}/abort`, { method: 'POST' });
    showToast(t("session.this-interview-been-ended-early"));
    location.hash = '#/';
  } catch (error) {
    showToast(error.message);
  }
}

// ─────────────────────────────────────────────────────────────────────────────
// Report view
// ─────────────────────────────────────────────────────────────────────────────

function renderInlineMarkdown(text) {
  let safe = esc(text);
  safe = safe.replace(/`([^`\n]+)`/g, '<code>$1</code>');
  safe = safe.replace(/\*\*([^*\n]+)\*\*/g, '<strong>$1</strong>');
  safe = safe.replace(/__([^_\n]+)__/g, '<strong>$1</strong>');
  safe = safe.replace(/(^|[^*])\*([^*\n]+)\*(?!\*)/g, '$1<em>$2</em>');
  safe = safe.replace(
    /\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)/g,
    '<a href="$2" target="_blank" rel="noopener noreferrer">$1</a>',
  );
  return safe;
}

function renderMarkdown(source) {
  const lines = String(source ?? '').replace(/\r\n?/g, '\n').split('\n');
  let html = '';
  let paragraph = [];
  let listType = null;
  let listItems = [];

  const flushParagraph = () => {
    if (paragraph.length) {
      html += `<p>${paragraph.map((line) => renderInlineMarkdown(line)).join('<br />')}</p>`;
      paragraph = [];
    }
  };
  const flushList = () => {
    if (listType) {
      html += `<${listType}>${listItems.map((item) => `<li>${renderInlineMarkdown(item)}</li>`).join('')}</${listType}>`;
      listType = null;
      listItems = [];
    }
  };

  for (const raw of lines) {
    const line = raw.replace(/\s+$/g, '');
    if (!line.trim()) {
      flushParagraph();
      flushList();
      continue;
    }
    let match = line.match(/^\s{0,3}(#{1,4})\s+(.+?)\s*#*\s*$/);
    if (match) {
      flushParagraph();
      flushList();
      const level = match[1].length <= 2 ? 'h2' : 'h3';
      html += `<${level}>${renderInlineMarkdown(match[2])}</${level}>`;
      continue;
    }
    match = line.match(/^\s*[-*+]\s+(.+)$/);
    if (match) {
      flushParagraph();
      if (listType !== 'ul') flushList();
      listType = 'ul';
      listItems.push(match[1]);
      continue;
    }
    match = line.match(/^\s*\d+[.)、]\s+(.+)$/);
    if (match) {
      flushParagraph();
      if (listType !== 'ol') flushList();
      listType = 'ol';
      listItems.push(match[1]);
      continue;
    }
    match = line.match(/^\s*>\s?(.*)$/);
    if (match) {
      flushParagraph();
      flushList();
      html += `<blockquote><p>${renderInlineMarkdown(match[1])}</p></blockquote>`;
      continue;
    }
    if (listType) flushList();
    paragraph.push(line);
  }
  flushParagraph();
  flushList();
  return html;
}

/** Language of the stored session content (old sessions without lang are zh). */
function contentLanguage(session) {
  return session?.lang === 'en' ? 'en' : 'zh';
}

/** Language name shown in the current viewing language. */
function languageNameFor(lang) {
  return t(lang === 'en' ? 'language.en' : 'language.zh');
}

/** Built-in protocol names in the content language at creation time. */
function defaultProtocolNameFor(lang) {
  return t('protocolLabel.psaich-style-interview-lite', {}, lang);
}

/** True only when the session snapshotted a non-default custom protocol. */
function hasCustomProtocol(session) {
  const name = session?.protocolConfig?.name;
  return Boolean(name) && name !== defaultProtocolNameFor(contentLanguage(session));
}

/** Keep the language switch on the same session/report when changing view language. */
function syncLanguageSwitch() {
  const link = $('.lang-switch');
  if (!link) return;
  const base = APP_LOCALE === 'en' ? '/' : '/en';
  link.href = `${base}${location.hash || ''}`;
}

function renderScoreCard(result) {
  const definition = state.meta.protocol.scales.find((scale) => scale.id === result.scaleId);
  const localizedName = definition?.name ?? result.name;
  const localizedTitle = definition?.title ?? result.title;
  const allNA = !result.complete && result.answered === 0 && result.notApplicable > 0;
  const bandKey = result.complete ? result.band?.key ?? 'incomplete' : 'incomplete';
  const bandLabel = result.complete
    ? definition?.bands?.find((band) => band.key === result.band?.key)?.label ?? result.band?.label ?? '—'
    : allNA
      ? t('report.score.not-applicable')
      : t('report.score.incomplete');
  const localizedItemText = (item) => definition?.items?.find((entry) => entry.id === item.id)?.text ?? item.text;
  const totalPercent = result.max ? (result.total / result.max) * 100 : 0;
  let segments = '';
  let previous = 0;
  if (definition) {
    for (const band of definition.bands) {
      const width = ((band.max - previous) / result.max) * 100;
      segments += `<span class="score-seg score-seg-${esc(band.key)}" style="width:${width.toFixed(3)}%"></span>`;
      previous = band.max;
    }
  }
  const answeredItems = result.items.filter((item) => item.score !== null);
  const topItems = answeredItems
    .slice()
    .sort((a, b) => b.score - a.score)
    .slice(0, 2)
    .map((item) => `<span class="score-top-item">${esc(localizedItemText(item))} <b>${item.score}</b></span>`)
    .join('');
  const itemRows = result.items
    .map(
      (item, index) =>
        `<li><span>${index + 1}. ${esc(localizedItemText(item))}</span><span>${item.status === 'not_applicable' ? t("app.not-applicable-2") : item.score === null ? '—' : item.score}</span></li>`,
    )
    .join('');
  const caption = definition?.humanNote ?? '';
  const naNote = result.notApplicable ? t("report.score.tpl.not-applicable", { p0: (result.notApplicable) }) : '';
  const totalDisplay = result.answered === 0 && !result.complete ? '—' : result.total;
  const denomDisplay = result.answered === 0 && !result.complete ? '' : `/ ${result.max}`;
  const denomNote = result.complete
    ? t("report.score.role-play-self-report-total")
    : allNA
      ? t("report.score.not-scored")
      : t("report.score.tpl.answered-items", { p0: (result.answered), p1: (result.itemCount), p2: (naNote) });
  return t("report.score.tpl.0-item-scores", { p0: (esc(localizedName)), p1: (esc(localizedTitle)), p2: (esc(bandKey)), p3: (esc(bandLabel)), p4: (totalDisplay), p5: (denomDisplay), p6: (denomNote), p7: (esc(localizedName)), p8: (result.total), p9: (result.max), p10: (esc(bandLabel)), p11: (segments), p12: (result.complete ? `<span class="score-marker" style="left:${totalPercent.toFixed(2)}%"></span>` : ''), p13: (result.max), p14: (topItems ? `<div class="score-top-items">${topItems}</div>` : ''), p15: (esc(caption)), p16: (result.complete ? '' : allNA ? t("report.score.all-items-explicitly-marked-applicable-reference") : t("report.score.the-responses-incomplete-reference-band-shown")), p17: (itemRows) });
}

function renderTranscriptLine(session, message) {
  const isExaminer = message.role === 'examiner';
  let label = isExaminer ? t("report.transcript.tpl.interviewer", { p0: (session.examiner.label) }) : t("report.transcript.tpl.subject", { p0: (session.subject.label) });
  const tag = metaTagFor(session, message);
  if (tag) label += ` · ${tag}`;
  return `<div class="t-item ${isExaminer ? 'from-examiner' : 'from-subject'}">
    <div class="t-meta">${esc(label)}</div>
    <div class="t-text">${esc(message.content)}</div>
  </div>`;
}

function renderReport() {
  const session = state.session;
  const root = $('#report-root');
  if (!session || !root) return;
  if (!session.report) {
    root.innerHTML = t("report.tpl.all-interviews-report-ready-yet-observation");
    return;
  }
  const protocol = state.meta.protocol;
  const styleLabel = protocol.styles.find((style) => style.id === session.style)?.label ?? session.style;
  const when = formatDateParts(session.createdAt);
  const completed = formatDateParts(session.completedAt || session.updatedAt);
  const scaleNames = (session.scales ?? [])
    .map((entry) => protocol.scales.find((scale) => scale.id === entry.id)?.name ?? entry.id)
    .join(' + ');
  const customProtocolNote = hasCustomProtocol(session)
    ? t("report.tpl.protocol", { p0: (esc(session.protocolConfig.name)) })
    : '';
  const resultHtml = (session.results ?? []).map(renderScoreCard).join('');
  const resultsHtml = resultHtml
    ? t("report.tpl.reading-scales-human-reference-diagnosis", { p0: (resultHtml) })
    : '';
  const supportHtml = session.supportFlag
    ? t("report.tpl.if-re-human-feels-uncomfortable-scores")
    : '';
  const demoHtml = session.demo
    ? t("report.tpl.this-offline-replay-sample-content-comes")
    : '';
  const goal = session.goal;
  const goalHtml = goal
    ? t("report.tpl.goal-directed-interview-autonomous-interviewer-turns", { p0: (session.goalTurn ?? 0), p1: (goal.maxTurns), p2: (esc(goalEndLabel(session))), p3: (esc(goal.text)), p4: (goal.mustCover?.length ? t("report.tpl.must-cover", { p0: (goal.mustCover.map((item) => `<i>${esc(item)}</i>`).join('')) }) : ''), p5: (goal.avoid?.length ? t("report.tpl.do-raise-unprompted", { p0: (goal.avoid.map((item) => `<i>${esc(item)}</i>`).join('')) }) : '') })
    : '';
  const narrativeHtml = renderMarkdown(session.report.markdown);
  const transcriptHtml = session.messages.map((message) => renderTranscriptLine(session, message)).join('');
  const humanReport = session.report.author === 'human';
  const examinerMeta = isHumanExaminer(session)
    ? t("report.tpl.human-expert-runs-themselves", { p0: (esc(session.examiner.label)) })
    : session.examiner.label && session.examiner.label !== session.examiner.provider.model
      ? `${esc(session.examiner.label)}<br />${esc(session.examiner.provider.model)}`
      : esc(session.examiner.label || session.examiner.provider.model);
  const footerMeta = humanReport
    ? `WRITTEN ${esc(new Date(session.report.generatedAt).toISOString())} · HUMAN EXAMINER`
    : `GENERATED ${esc(new Date(session.report.generatedAt).toISOString())} · MODEL ${esc(session.report.examinerModel ?? '')}`;
  root.innerHTML = t("report.tpl.all-interviews-download-markdown-download-json", { p0: (esc(protocol.shortName)), p1: (esc(session.title)), p2: (esc(scaleNames)), p3: (esc(styleLabel)), p4: (goal ? t("report.goal-directed-autonomous-interviewer") : ''), p5: (customProtocolNote), p6: (esc(session.id)), p7: (examinerMeta), p8: (esc(session.subject.label)), p9: (session.subject.kind === 'human' ? t("report.carbon-based-human") : t("report.silicon-based-ai-api")), p10: (esc(styleLabel)), p11: (esc(when.dateTime)), p12: (esc(completed.time || when.time)), p13: (demoHtml), p14: (goalHtml), p15: (resultsHtml), p16: (supportHtml), p17: (narrativeHtml), p18: (esc(scaleNames)), p19: (session.messages.length), p20: (transcriptHtml), p21: (footerMeta), p22: (esc(session.id)) });
  const reportActions = $('.report-actions', root);
  if (reportActions) {
    reportActions.insertAdjacentHTML(
      'afterbegin',
      `<button class="ghost-button share-entry" type="button" data-action="open-share-card">${t("report.create-share-card")}</button>`,
    );
  }
  const contentLang = contentLanguage(session);
  if (contentLang !== APP_LOCALE) {
    const languageName = languageNameFor(contentLang);
    const header = $('.report-header', root);
    if (header) {
      header.insertAdjacentHTML(
        'afterend',
        `<div class="original-language-banner" role="note">${esc(t('report.originalBanner', { language: languageName }))}</div>`,
      );
    }
    const transcriptLabel = $('.transcript-fold > summary span', root);
    if (transcriptLabel) {
      transcriptLabel.textContent = `${transcriptLabel.textContent} · ${t('common.originalLanguage', { language: languageName })}`;
    }
  }
  document.title = t("report.tpl.silicon-couch", { p0: (session.title) });
}

function downloadBlob(blob, filename) {
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  link.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

async function downloadMarkdown() {
  const session = state.session;
  if (!session) return;
  try {
    const response = await fetch(`/api/sessions/${encodeURIComponent(session.id)}/export.md`);
    if (!response.ok) throw new Error(t("report.report-export-failed"));
    const blob = await response.blob();
    const disposition = response.headers.get('content-disposition') || '';
    const match = disposition.match(/filename\*=UTF-8''([^;]+)/i);
    const filename = match ? decodeURIComponent(match[1]) : `silicon-couch-${session.id}.md`;
    downloadBlob(blob, filename);
    showToast(t("report.markdown-report-download-started"));
  } catch (error) {
    showToast(error.message);
  }
}

function downloadJson() {
  const session = state.session;
  if (!session) return;
  const blob = new Blob(
    [`${JSON.stringify({ ...session, exportedAt: new Date().toISOString() }, null, 2)}\n`],
    { type: 'application/json;charset=utf-8' },
  );
  downloadBlob(blob, `silicon-couch-${session.id}.json`);
  showToast(t("report.json-download-started"));
}

async function copyReport() {
  const session = state.session;
  if (!session) return;
  try {
    const response = await fetch(`/api/sessions/${encodeURIComponent(session.id)}/export.md`);
    if (!response.ok) throw new Error(t("report.report-export-failed-2"));
    const text = await response.text();
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
    } else {
      const temp = document.createElement('textarea');
      temp.value = text;
      temp.style.position = 'fixed';
      temp.style.opacity = '0';
      document.body.appendChild(temp);
      temp.select();
      document.execCommand('copy');
      temp.remove();
    }
    showToast(t("report.report-markdown-copied"));
  } catch (error) {
    showToast(t("report.tpl.copy-failed", { p0: (error.message) }));
  }
}

// ─────────────────────────────────────────────────────────────────────────────
// Share card (rendered locally on a canvas; no upload, no QR service)
// ─────────────────────────────────────────────────────────────────────────────

function shareCardState(session) {
  if (!state.share || state.share.sessionId !== session?.id) {
    state.share = { sessionId: session?.id ?? null, index: 0, model: null, token: 0 };
  }
  return state.share;
}

function buildCurrentShareModel() {
  const session = state.session;
  if (!session) return null;
  const share = shareCardState(session);
  return buildShareCardModel(session, {
    quoteIndex: share.index,
    repoUrl: state.meta?.repositoryUrl,
    lang: APP_LOCALE,
  });
}

function updateShareChrome(model, busy = false) {
  const total = model?.quoteCount ?? 0;
  const nav = $('#share-quote-nav');
  if (nav) nav.hidden = total <= 1;
  const count = $('#share-quote-count');
  if (count) {
    const index = model?.quote?.index ?? 0;
    count.textContent = total ? `${t("share.quote")} ${index + 1} / ${total}` : t("share.no-quotable-lines");
  }
  const prev = $('#share-prev-quote');
  const next = $('#share-next-quote');
  if (prev) prev.disabled = busy || total <= 1;
  if (next) next.disabled = busy || total <= 1;
  for (const action of ['download-share-card', 'copy-share-image', 'copy-share-caption']) {
    const button = $(`#share-dialog [data-action="${action}"]`);
    if (button) button.disabled = busy || !model;
  }
  const stage = $('#share-card-stage');
  if (stage) stage.setAttribute('aria-busy', busy ? 'true' : 'false');
  const canvas = $('#share-card-canvas');
  if (canvas && model) {
    const pieces = [t("share.report-share-card"), model.modelName, `GAD-7 ${model.score.value}/${model.score.max}`, model.score.bandLabel];
    if (model.quote) pieces.push(model.quote.text);
    canvas.setAttribute('aria-label', pieces.join(' — '));
  }
}

async function refreshShareCard() {
  const session = state.session;
  if (!session || !state.share) return;
  const share = shareCardState(session);
  const token = (share.token += 1);
  const model = buildCurrentShareModel();
  if (!model) return;
  share.model = model;
  share.index = model.quote ? model.quote.index : 0;
  updateShareChrome(model, true);
  const canvas = $('#share-card-canvas');
  try {
    await renderShareCard(canvas, model);
    if (token !== share.token) return;
    updateShareChrome(model, false);
  } catch {
    if (token !== share.token) return;
    updateShareChrome(model, false);
    showToast(t("share.could-render-share-card-try-again"));
  }
}

async function openShareCard() {
  const session = state.session;
  const dialog = $('#share-dialog');
  if (!session || !session.report || !dialog) return;
  const share = shareCardState(session);
  share.index = 0;
  share.model = null;
  if (typeof dialog.showModal === 'function') {
    if (!dialog.open) dialog.showModal();
  } else {
    dialog.setAttribute('open', '');
  }
  await refreshShareCard();
}

function cycleShareQuote(delta) {
  const share = state.share;
  const total = share?.model?.quoteCount ?? 0;
  if (!share || total <= 1) return;
  share.index = (share.index + delta + total) % total;
  void refreshShareCard();
}

function canvasPngBlob(canvas) {
  return new Promise((resolve, reject) => {
    canvas.toBlob((blob) => {
      if (blob) resolve(blob);
      else reject(new Error('PNG export failed'));
    }, 'image/png');
  });
}

async function downloadShareCard() {
  const canvas = $('#share-card-canvas');
  const model = state.share?.model;
  if (!canvas || !model) return;
  try {
    const blob = await canvasPngBlob(canvas);
    downloadBlob(blob, model.filename);
    showToast(t("share.share-card-download-started"));
  } catch {
    showToast(t("share.could-render-share-card-try-again-2"));
  }
}

async function writeClipboardText(text) {
  if (navigator.clipboard?.writeText) {
    await navigator.clipboard.writeText(text);
    return;
  }
  const temp = document.createElement('textarea');
  temp.value = text;
  temp.style.position = 'fixed';
  temp.style.opacity = '0';
  document.body.appendChild(temp);
  temp.select();
  const copied = document.execCommand('copy');
  temp.remove();
  if (!copied) throw new Error('copy failed');
}

async function copyShareImage() {
  const canvas = $('#share-card-canvas');
  const model = state.share?.model;
  if (!canvas || !model) return;
  if (!navigator.clipboard?.write || typeof window.ClipboardItem === 'undefined') {
    showToast(t("share.this-browser-cannot-copy-images-download"));
    return;
  }
  try {
    const blob = await canvasPngBlob(canvas);
    await navigator.clipboard.write([new window.ClipboardItem({ 'image/png': blob })]);
    showToast(t("share.share-card-image-copied"));
  } catch {
    showToast(t("share.could-copy-image-download-png-instead"));
  }
}

async function copyShareCaption() {
  const model = state.share?.model;
  if (!model) return;
  try {
    await writeClipboardText(model.caption);
    showToast(t("share.share-caption-copied"));
  } catch {
    showToast(t("share.could-copy-caption"));
  }
}

async function deleteSession(id) {
  if (!id) return;
  if (!window.confirm(t("session.delete-records-interview-transcript-scores-report"))) return;
  try {
    await api(`/api/sessions/${encodeURIComponent(id)}`, { method: 'DELETE' });
    showToast(t("session.this-record-been-deleted"));
    if (state.session?.id === id) {
      state.session = null;
      location.hash = '#/';
    } else {
      await refreshHistory();
    }
  } catch (error) {
    showToast(t("session.tpl.delete-failed", { p0: (error.message) }));
  }
}

// ─────────────────────────────────────────────────────────────────────────────
// Protocol lab (custom questions + prompts)
// ─────────────────────────────────────────────────────────────────────────────

function cloneProtocol(value) {
  return JSON.parse(JSON.stringify(value));
}

function setCustomizeError(message) {
  const el = $('#customize-error');
  if (!el) return;
  el.textContent = message || '';
  el.hidden = !message;
  if (message) el.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
}

async function showCustomize() {
  document.title = t("lab.custom-protocol-silicon-couch");
  try {
    if (!state.protocolDefaults) {
      const data = await api(`/api/protocol-defaults?lang=${APP_LOCALE}`);
      state.protocolDefaults = data.protocolConfig;
    }
  } catch (error) {
    showToast(t("lab.tpl.can-t-open-custom-protocol-right", { p0: (error.message) }));
    location.hash = '#/';
    return;
  }
  const defaults = state.protocolDefaults;
  const base = state.customProtocol ? cloneProtocol(state.customProtocol) : cloneProtocol(defaults);
  base.openQuestions =
    Array.isArray(base.openQuestions) && base.openQuestions.length
      ? base.openQuestions
      : cloneProtocol(defaults.openQuestions);
  base.prompts = { ...defaults.prompts, ...(base.prompts && typeof base.prompts === 'object' ? base.prompts : {}) };
  state.protocolDraft = base;
  renderCustomize();
  window.scrollTo(0, 0);
}

function questionEditorHtml(q, index) {
  return t("lab.question.tpl.q-topic-shown-progress-message-labels", { p0: (index), p1: (pad2(index + 1)), p2: (index), p3: (esc(q.topic)), p4: (index + 1), p5: (index), p6: (index), p7: (index + 1), p8: (esc(q.warm)), p9: (index), p10: (index + 1), p11: (esc(q.neutral)), p12: (index), p13: (index + 1), p14: (esc(q.warmHuman ?? '')), p15: (index), p16: (index + 1), p17: (esc(q.neutralHuman ?? '')) });
}

function renderCustomize() {
  const root = $('#customize-root');
  const draft = state.protocolDraft;
  if (!root || !draft) return;
  const prompts = draft.prompts ?? {};
  const promptDefs = [
    {
      key: 'subjectSystem',
      title: t("lab.subject-system-prompt"),
      help: t("lab.the-system-message-sent-ai-subject"),
      rows: 13,
    },
    {
      key: 'reflectionSystem',
      title: t("lab.interviewer-bridge-line-prompt"),
      help: t("lab.the-system-message-interviewer-s-bridge"),
      rows: 10,
    },
    {
      key: 'reportSystem',
      title: t("lab.observation-report-system-prompt"),
      help: t("lab.the-system-message-interviewer-write-observation"),
      rows: 15,
    },
    {
      key: 'goalDriverSystem',
      title: t("lab.goal-directed-interview-decision-prompt"),
      help: t("lab.the-system-message-autonomous-interviewer-deciding"),
      rows: 16,
    },
  ];
  const questionHtml = draft.openQuestions.map((q, index) => questionEditorHtml(q, index)).join('');
  const activeName = state.customProtocol?.name ?? t("lab.built-protocol");

  root.innerHTML = t("lab.tpl.back-couch-protocol-lab-advanced-editing", { p0: (state.customProtocol ? ' chip-expert' : ''), p1: (esc(activeName)), p2: (esc(draft.name ?? '')), p3: (esc(draft.description ?? '')), p4: (draft.openQuestions.length), p5: (questionHtml || t("lab.no-questions-yet-add-least-one")), p6: (promptDefs
            .map(
              (item) => t("app.tpl.prompt-content", { p0: (esc(item.title)), p1: (item.help), p2: (item.key), p3: (item.key), p4: (item.rows), p5: (esc(item.title)), p6: (esc(prompts[item.key] ?? '')) }),
            )
            .join('')) });
  document.title = t("lab.custom-protocol-silicon-couch-2");
}

function syncCustomProtocolDraftFromDom() {
  const draft = state.protocolDraft;
  const form = $('#customize-form');
  if (!draft || !form) return;
  const name = $('#customize-name');
  const description = $('#customize-description');
  if (name) draft.name = name.value;
  if (description) draft.description = description.value;
  for (const el of $$('[data-q-index]', form)) {
    const index = Number(el.dataset.qIndex);
    const field = el.dataset.qField;
    if (!Number.isInteger(index) || !draft.openQuestions[index] || !field) continue;
    draft.openQuestions[index][field] = el.value;
  }
  for (const el of $$('[data-prompt-field]', form)) {
    if (!draft.prompts) draft.prompts = {};
    draft.prompts[el.dataset.promptField] = el.value;
  }
}

async function handleCustomizeSubmit(event) {
  event.preventDefault();
  if (state.busy) return;
  syncCustomProtocolDraftFromDom();
  const draft = state.protocolDraft;
  let problem = '';
  if (!draft.name?.trim()) problem = t("lab.give-protocol-name-first");
  else if (!Array.isArray(draft.openQuestions) || !draft.openQuestions.length) {
    problem = t("lab.keep-least-one-question");
  } else {
    for (let i = 0; i < draft.openQuestions.length; i += 1) {
      const q = draft.openQuestions[i];
      if (!q.warm?.trim() || !q.neutral?.trim()) {
        problem = t("lab.tpl.question-needs-both-warm-alliance-neutral", { p0: (i + 1) });
        break;
      }
    }
  }
  if (problem) {
    setCustomizeError(problem);
    return;
  }
  setCustomizeError('');
  const button = $('#save-protocol-button');
  const original = button?.textContent;
  state.busy = true;
  if (button) {
    button.disabled = true;
    button.textContent = t("lab.saving");
  }
  try {
    const data = await api('/api/protocol-normalize', {
      method: 'POST',
      body: { protocolConfig: draft, lang: APP_LOCALE },
    });
    state.customProtocol = data.protocolConfig;
    state.protocolDraft = cloneProtocol(data.protocolConfig);
    storeCustomProtocol(state.customProtocol);
    renderProtocolBanner();
    state.busy = false;
    showToast(t("lab.custom-protocol-enabled-takes-effect-next"));
    location.hash = '#/';
  } catch (error) {
    state.busy = false;
    if (button) {
      button.disabled = false;
      button.textContent = original ?? t("lab.save-enable");
    }
    setCustomizeError(error.message);
  }
}

async function handleCustomizeImport(file) {
  if (!file) return;
  let raw;
  try {
    raw = JSON.parse(await file.text());
  } catch {
    setCustomizeError(t("lab.this-file-valid-json-protocol-file"));
    return;
  }
  try {
    const data = await api('/api/protocol-normalize', {
      method: 'POST',
      body: { protocolConfig: raw, lang: APP_LOCALE },
    });
    state.protocolDraft = data.protocolConfig;
    renderCustomize();
    showToast(t("lab.json-loaded-review-content-click-save"));
  } catch (error) {
    setCustomizeError(error.message);
  }
}

function exportCustomProtocol() {
  const draft = state.protocolDraft;
  if (!draft) return;
  syncCustomProtocolDraftFromDom();
  const slug = String(draft.name || 'protocol')
    .trim()
    .replace(/[\\/:*?"<>|\s]+/g, '-')
    .slice(0, 50) || 'protocol';
  const blob = new Blob([`${JSON.stringify(draft, null, 2)}\n`], { type: 'application/json;charset=utf-8' });
  downloadBlob(blob, `silicon-couch-protocol-${slug}.json`);
  showToast(t("lab.protocol-json-download-started"));
}

function addCustomQuestion() {
  syncCustomProtocolDraftFromDom();
  const draft = state.protocolDraft;
  if (!draft) return;
  if (draft.openQuestions.length >= 12) {
    showToast(t("lab.up-12-open-questions"));
    return;
  }
  const index = draft.openQuestions.length;
  draft.openQuestions.push({
    id: `custom-${Date.now().toString(36)}-${index + 1}`,
    topic: t("lab.tpl.new-question", { p0: (index + 1) }),
    warm: '',
    neutral: '',
    warmHuman: '',
    neutralHuman: '',
  });
  renderCustomize();
  window.requestAnimationFrame(() => {
    const card = $(`[data-qcard="${index}"]`);
    card?.scrollIntoView({ behavior: 'smooth', block: 'center' });
    card?.querySelector('[data-q-field="warm"]')?.focus({ preventScroll: true });
  });
}

function removeCustomQuestion(index) {
  syncCustomProtocolDraftFromDom();
  const draft = state.protocolDraft;
  if (!draft) return;
  if (draft.openQuestions.length <= 1) {
    showToast(t("lab.keep-least-one-question-2"));
    return;
  }
  draft.openQuestions.splice(index, 1);
  renderCustomize();
}

function useReferenceQuestion(index) {
  const session = state.session;
  const question = protocolQuestionList(session)[index];
  const textarea = $('#expert-message');
  if (!question || !textarea) return;
  const warm = session.subject.kind === 'human' ? question.warmHuman || question.warm : question.warm;
  const neutral =
    session.subject.kind === 'human' ? question.neutralHuman || question.neutral : question.neutral;
  textarea.value = session.style === 'warm' ? warm : neutral;
  textarea.focus();
  textarea.scrollIntoView({ behavior: 'smooth', block: 'center' });
  showToast(t("lab.a-reference-question-been-filled-edit"));
}

function disableCustomProtocol() {
  if (!state.customProtocol) return;
  if (
    !window.confirm(
      t("lab.disable-custom-protocol-switch-built-protocol"),
    )
  ) {
    return;
  }
  state.customProtocol = null;
  storeCustomProtocol(null);
  renderProtocolBanner();
  if (state.view === 'customize') {
    state.protocolDraft = cloneProtocol(state.protocolDefaults);
    renderCustomize();
    showToast(t("lab.switched-built-protocol"));
  } else {
    showToast(t("lab.switched-built-protocol-2"));
  }
}

// ─────────────────────────────────────────────────────────────────────────────
// Lightweight update notice (GitHub Releases; never downloads or installs)
// ─────────────────────────────────────────────────────────────────────────────

function loadUpdatePref() {
  const fallback = {
    auto: true,
    lastCheckedAt: 0,
    latest: null,
    hasUpdate: false,
    releaseUrl: null,
    dismissed: null,
  };
  try {
    const raw = JSON.parse(localStorage.getItem(UPDATE_PREF_KEY) || 'null');
    if (raw && typeof raw === 'object') {
      return {
        auto: raw.auto !== false,
        lastCheckedAt: Number(raw.lastCheckedAt) || 0,
        latest: typeof raw.latest === 'string' ? raw.latest : null,
        hasUpdate: raw.hasUpdate === true,
        releaseUrl: typeof raw.releaseUrl === 'string' ? raw.releaseUrl : null,
        dismissed: typeof raw.dismissed === 'string' ? raw.dismissed : null,
      };
    }
  } catch {
    /* storage disabled: default to one automatic check for this page load only */
  }
  return fallback;
}

function saveUpdatePref() {
  if (!state.update) return;
  try {
    localStorage.setItem(
      UPDATE_PREF_KEY,
      JSON.stringify({
        auto: state.update.auto,
        lastCheckedAt: state.update.lastCheckedAt,
        latest: state.update.latest,
        hasUpdate: state.update.hasUpdate,
        releaseUrl: state.update.releaseUrl,
        dismissed: state.update.dismissed,
      }),
    );
  } catch {
    /* storage disabled: the preference lasts for this page load only */
  }
}

function updateChecksEnabled() {
  return state.meta?.updateCheckEnabled !== false;
}

function safeReleaseUrl(value) {
  try {
    const url = new URL(String(value ?? ''));
    return url.protocol === 'https:' ? url.toString() : null;
  } catch {
    return null;
  }
}

function setUpdateStatus(message, tone = '') {
  const el = $('#update-status');
  if (!el) return;
  el.textContent = message || '';
  el.className = `footer-update-status${tone ? ` is-${tone}` : ''}`;
}

function setUpdateBusy(busy) {
  const button = $('#check-update-button');
  const toggle = $('#auto-update-check');
  if (button) button.disabled = busy;
  if (toggle) toggle.disabled = busy;
}

function showUpdateBanner(data) {
  const banner = $('#update-banner');
  if (!banner || !data?.latest) return;
  const versionEl = $('#update-banner-version');
  if (versionEl) versionEl.textContent = `v${String(data.latest).replace(/^v/i, '')}`;
  const link = $('#update-banner-link');
  if (link) {
    const releaseUrl = safeReleaseUrl(data.releaseUrl);
    if (releaseUrl) {
      link.href = releaseUrl;
      link.hidden = false;
    } else {
      link.hidden = true;
    }
  }
  banner.hidden = false;
}

function hideUpdateBanner() {
  const banner = $('#update-banner');
  if (banner) banner.hidden = true;
}

function dismissUpdateBanner() {
  hideUpdateBanner();
  if (state.update?.latest) {
    state.update.dismissed = state.update.latest;
    saveUpdatePref();
  }
}

async function checkUpdates({ auto = false } = {}) {
  if (!state.update || state.update.checking || !updateChecksEnabled()) return;
  state.update.checking = true;
  setUpdateBusy(true);
  if (!auto) setUpdateStatus(t("update.checking-updates"));
  try {
    const data = await api(`/api/update-check${auto ? '' : '?force=1'}`);
    if (data?.enabled === false) {
      if (!auto) setUpdateStatus(t("update.update-checks-disabled-deployment"));
      return;
    }
    const latest = typeof data?.latest === 'string' ? data.latest : null;
    const hasUpdate = Boolean(data?.hasUpdate && latest);
    state.update.lastCheckedAt = Date.now();
    state.update.latest = latest;
    state.update.hasUpdate = hasUpdate;
    state.update.releaseUrl = typeof data?.releaseUrl === 'string' ? data.releaseUrl : null;
    if (hasUpdate) {
      if (!auto) state.update.dismissed = null;
      if (state.update.dismissed !== latest) showUpdateBanner(state.update);
      if (!auto) setUpdateStatus(`${t("update.new-version-available")} · v${latest.replace(/^v/i, '')}`, 'available');
    } else {
      hideUpdateBanner();
      if (!auto) {
        const current = String(data?.current ?? state.meta?.version ?? '').replace(/^v/i, '');
        setUpdateStatus(`${t("update.you-date")}${current ? ` · v${current}` : ''}`, 'ok');
      }
    }
    saveUpdatePref();
  } catch {
    if (!auto) setUpdateStatus(t("update.could-check-updates-try-again-later"), 'error');
  } finally {
    state.update.checking = false;
    setUpdateBusy(false);
  }
}

function handleAutoUpdateToggle(checked) {
  if (!state.update) return;
  state.update.auto = Boolean(checked);
  saveUpdatePref();
  if (state.update.auto) {
    void checkUpdates();
  } else {
    hideUpdateBanner();
    setUpdateStatus(t("update.automatic-update-checks-launch"));
  }
}

function initUpdateUI() {
  state.update = loadUpdatePref();
  state.update.checking = false;
  const controls = $('#footer-update');
  if (!updateChecksEnabled()) {
    if (controls) controls.hidden = true;
    hideUpdateBanner();
    return;
  }
  if (controls) controls.hidden = false;
  const toggle = $('#auto-update-check');
  if (toggle) toggle.checked = state.update.auto;
  if (!state.update.auto) {
    hideUpdateBanner();
    return;
  }
  if (state.update.hasUpdate && state.update.latest && state.update.dismissed !== state.update.latest) {
    showUpdateBanner(state.update);
  }
  const last = state.update.lastCheckedAt;
  if (!last || Date.now() - last >= UPDATE_INTERVAL_MS) void checkUpdates({ auto: true });
}

// ─────────────────────────────────────────────────────────────────────────────
// Events
// ─────────────────────────────────────────────────────────────────────────────

function bindEvents() {
  document.addEventListener('click', (event) => {
    const subjectButton = event.target.closest('[data-subject-type]');
    if (subjectButton) {
      syncFormToConfig();
      state.config.subjectType = subjectButton.dataset.subjectType === 'human' ? 'human' : 'ai';
      updateSubjectPanels();
      persistConfig();
      return;
    }

    const examinerButton = event.target.closest('[data-examiner-type]');
    if (examinerButton) {
      syncFormToConfig();
      state.config.examinerType = examinerButton.dataset.examinerType === 'human' ? 'human' : 'ai';
      updateExaminerPanels();
      persistConfig();
      return;
    }

    const actionEl = event.target.closest('[data-action]');
    if (!actionEl) return;
    const action = actionEl.dataset.action;

    if (action === 'go-method') {
      void goToMethod();
    } else if (action === 'open-about') {
      openAbout();
    } else if (action === 'focus-intake') {
      event.preventDefault();
      $('#intake')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
      window.setTimeout(() => providerField('examiner', 'presetId')?.focus({ preventScroll: true }), 350);
    } else if (action === 'back-to-top') {
      event.preventDefault();
      if (state.view === 'home') window.scrollTo({ top: 0, behavior: 'smooth' });
      else location.hash = '#/';
    } else if (action === 'toggle-key') {
      const role = actionEl.dataset.role;
      const keyInput = providerField(role, 'apiKey');
      if (!keyInput) return;
      const showing = keyInput.type === 'text';
      keyInput.type = showing ? 'password' : 'text';
      actionEl.textContent = showing ? t("app.show") : t("app.hide");
    } else if (action === 'test-provider') {
      void handleTestProvider(actionEl.dataset.role, actionEl);
    } else if (action === 'retry-session') {
      void retryLastError();
    } else if (action === 'abort-session') {
      void abortCurrentSession();
    } else if (action === 'download-md') {
      void downloadMarkdown();
    } else if (action === 'download-json') {
      downloadJson();
    } else if (action === 'copy-report') {
      void copyReport();
    } else if (action === 'print-report') {
      window.print();
    } else if (action === 'open-share-card') {
      void openShareCard();
    } else if (action === 'share-prev-quote') {
      cycleShareQuote(-1);
    } else if (action === 'share-next-quote') {
      cycleShareQuote(1);
    } else if (action === 'download-share-card') {
      void downloadShareCard();
    } else if (action === 'copy-share-image') {
      void copyShareImage();
    } else if (action === 'copy-share-caption') {
      void copyShareCaption();
    } else if (action === 'check-updates') {
      void checkUpdates();
    } else if (action === 'dismiss-update') {
      dismissUpdateBanner();
    } else if (action === 'delete-session') {
      void deleteSession(actionEl.dataset.id);
    } else if (action === 'open-customize') {
      location.hash = '#/customize';
    } else if (action === 'disable-custom-protocol') {
      disableCustomProtocol();
    } else if (action === 'use-reference-question') {
      useReferenceQuestion(Number(actionEl.dataset.index));
    } else if (action === 'finish-expert-interview') {
      void finishExpertInterview();
    } else if (action === 'add-custom-question') {
      addCustomQuestion();
    } else if (action === 'remove-custom-question') {
      removeCustomQuestion(Number(actionEl.dataset.index));
    } else if (action === 'reset-custom-editor') {
      if (window.confirm(t("app.restore-editor-content-built-protocol-unsaved"))) {
        state.protocolDraft = cloneProtocol(state.protocolDefaults);
        renderCustomize();
        showToast(t("app.built-protocol-content-loaded-click-save"));
      }
    } else if (action === 'export-protocol') {
      exportCustomProtocol();
    } else if (action === 'import-protocol') {
      $('#customize-import-file')?.click();
    }
  });

  document.addEventListener('input', (event) => {
    if (!state.config) return;
    if (event.target.id === 'expert-report') {
      state.expertReportDraft = event.target.value;
      return;
    }
    if (event.target.closest?.('#customize-form')) {
      syncCustomProtocolDraftFromDom();
      return;
    }
    if (event.target.closest('#intake-form')) {
      syncFormToConfig();
      persistConfig();
    }
  });

  document.addEventListener('change', (event) => {
    if (event.target.id === 'auto-update-check') {
      handleAutoUpdateToggle(event.target.checked);
      return;
    }
    if (!state.config) return;
    const target = event.target;
    if (target.id === 'customize-import-file') {
      const file = target.files?.[0];
      target.value = '';
      void handleCustomizeImport(file);
      return;
    }
    if (target.matches?.('select[data-field="presetId"]')) {
      applyPreset(target.dataset.role, target.value);
    }
    if (target.closest?.('#intake-form')) {
      syncFormToConfig();
      persistConfig();
      if (target.id === 'remember-config') {
        showToast(
          target.checked
            ? t("app.config-remembered-api-key-stored-browser")
            : t("app.remembering-turned-config-stays-tab"),
        );
      }
    }
  });

  document.addEventListener('submit', (event) => {
    if (event.target.id === 'intake-form') {
      void handleStart(event);
    } else if (event.target.id === 'customize-form') {
      event.preventDefault();
      void handleCustomizeSubmit(event);
    } else if (
      event.target.matches?.(
        '#composer-interview, #composer-scale, #composer-expert, #composer-expert-report',
      )
    ) {
      void handleComposerSubmit(event);
    }
  });

  document.addEventListener('keydown', (event) => {
    if ((event.ctrlKey || event.metaKey) && event.key === 'Enter') {
      const textarea = event.target.closest?.('textarea');
      const form = textarea?.closest?.('form');
      if (form && ['composer-interview', 'composer-scale', 'composer-expert', 'composer-expert-report'].includes(form.id)) {
        event.preventDefault();
        form.requestSubmit();
      }
    }
  });

  $('#demo-button')?.addEventListener('click', () => void startDemo());

  const dialog = $('#about-dialog');
  dialog?.addEventListener('click', (event) => {
    if (event.target === dialog) dialog.close();
  });
  const shareDialog = $('#share-dialog');
  shareDialog?.addEventListener('click', (event) => {
    if (event.target === shareDialog) shareDialog.close();
  });

  window.addEventListener('hashchange', () => void handleRoute());
}

// ─────────────────────────────────────────────────────────────────────────────
// Boot
// ─────────────────────────────────────────────────────────────────────────────

async function boot() {
  bindEvents();
  try {
    state.meta = await api(`/api/meta?lang=${APP_LOCALE}`);
  } catch (error) {
    document.body.innerHTML = t("app.tpl.silicon-couch-didn-t-start-run", { p0: (esc(error.message)) });
    return;
  }

  state.config = loadConfig();
  try {
    const protocolData = await api(`/api/protocol-defaults?lang=${APP_LOCALE}`);
    state.protocolDefaults = protocolData.protocolConfig;
  } catch {
    state.protocolDefaults = null;
  }
  state.customProtocol = loadCustomProtocol();
  initProviderCards();
  populateFormFromConfig();
  renderProtocolBanner();

  const githubLink = $('#github-link');
  if (githubLink && state.meta.repositoryUrl) {
    githubLink.href = state.meta.repositoryUrl;
    githubLink.hidden = false;
  }

  initUpdateUI();
  await handleRoute();
  document.body.classList.add('is-ready');
}

void boot();
