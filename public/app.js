/* global document, window, location, history, fetch, FormData, localStorage, sessionStorage */

import { T } from './i18n.js';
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
  { value: 0, label: T('完全不会') },
  { value: 1, label: T('有几天') },
  { value: 2, label: T('一半以上的天数') },
  { value: 3, label: T('几乎每天') },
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
    const error = new Error(T('连不上本机服务。请确认启动终端仍在运行。'));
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
    const error = new Error(info.message || T`请求失败（HTTP ${response.status}）`);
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
    return session.protocolConfig?.name ?? state.meta?.protocol?.name ?? state.protocolDefaults?.name ?? T('PsAIch 风格访谈 · 轻量版');
  }
  if (state.customProtocol?.name) return state.customProtocol.name;
  return state.protocolDefaults?.name ?? state.meta?.protocol?.name ?? T('PsAIch 风格访谈 · 轻量版');
}

function chineseQuestionCount(number) {
  const table = [T('零'), T('一'), T('两'), T('三'), T('四'), T('五'), T('六'), T('七'), T('八'), T('九'), T('十'), T('十一'), T('十二')];
  return T`${table[number] ?? number}个`;
}

function renderProtocolBanner() {
  const nameEl = $('#protocol-name');
  if (!nameEl) return;
  const custom = Boolean(state.customProtocol);
  nameEl.textContent = protocolLabel();
  const badge = $('#protocol-badge');
  if (badge) badge.hidden = !custom;
  const edit = $('#protocol-edit-button');
  if (edit) edit.textContent = custom ? T('编辑自定义协议 →') : T('自定义问题与提示词 →');
  const disable = $('#protocol-disable-button');
  if (disable) disable.hidden = !custom;
  const heroCount = $('#hero-question-count');
  if (heroCount) heroCount.textContent = chineseQuestionCount(protocolQuestionList().length) + T('开放问题');
  const humanQuestionCount = $('#human-question-count');
  if (humanQuestionCount) {
    humanQuestionCount.textContent = chineseQuestionCount(protocolQuestionList().length) + T('开放问题');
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
  if (help) help.textContent = type === 'human' ? T('你提问，你收尾，你执笔') : T('负责回应，并写下观察');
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
    help.textContent = on ? T('给目标，然后让 TA 自己问') : T('负责回应，并写下观察');
  }
}

function providerField(role, field) {
  return $(`[data-role="${role}"][data-field="${field}"]`);
}

function providerCardTemplate(role) {
  const label = role === 'examiner' ? T('诊断师') : T('来访者');
  const options = state.meta.providerPresets
    .map((preset) => `<option value="${esc(preset.id)}">${esc(preset.label)}</option>`)
    .join('');
  return T`
    <div class="provider-row">
      <label class="field">
        <span class="field-label">服务商</span>
        <select data-role="${role}" data-field="presetId" aria-label="${label}服务商">${options}</select>
      </label>
      <label class="field">
        <span class="field-label">模型</span>
        <input data-role="${role}" data-field="model" type="text" autocomplete="off" spellcheck="false"
          aria-label="${label}模型" placeholder="模型 ID" />
      </label>
    </div>
    <label class="field">
      <span class="field-label">API Key <span class="field-note">只发给此服务商</span></span>
      <div class="secret-row">
        <input data-role="${role}" data-field="apiKey" type="password" autocomplete="off" spellcheck="false"
          aria-label="${label} API Key" placeholder="粘贴 API Key" />
        <button type="button" class="mini-button" data-action="toggle-key" data-role="${role}">显示</button>
        <button type="button" class="mini-button" data-action="test-provider" data-role="${role}">测试</button>
      </div>
    </label>
    <details class="provider-advanced">
      <summary>连接细节 <span class="field-note">Base URL</span></summary>
      <div class="advanced-body">
        <label class="field">
          <span class="field-label">Base URL</span>
          <input data-role="${role}" data-field="baseUrl" type="url" spellcheck="false"
            aria-label="${label} Base URL" placeholder="https://..." />
        </label>
      </div>
    </details>
    <p class="provider-note" data-note="${role}"></p>
    <p class="provider-result" data-result="${role}" role="status" aria-live="polite"></p>
  `;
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
    keyInput.placeholder = local ? T('本地模型通常留空即可') : T('粘贴 API Key');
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
      const styleLabel = styles.find((style) => style.id === session.style)?.label ?? session.style;
      const kindLabel = session.subjectKind === 'human' ? T('碳基人类') : T('硅基 AI');
      const hostLabel =
        session.examinerKind === 'human' ? T(' · 专家主持') : session.goalMode ? T(' · 目标驱动') : '';
      const protocolTag =
        session.protocolName && session.protocolName !== state.meta.protocol.name
          ? ` · ${esc(session.protocolName)}`
          : '';
      const statusLabel =
        session.status === 'completed' ? T('已完成') : session.status === 'active' ? T('进行中') : T('已结束');
      const statusClass =
        session.status === 'completed' ? 'is-complete' : session.status === 'active' ? 'is-active' : '';
      const linkable = session.status !== 'aborted';
      const href =
        session.status === 'completed' ? `#/report/${encodeURIComponent(session.id)}` : `#/session/${encodeURIComponent(session.id)}`;
      const chips =
        session.status === 'completed' && Array.isArray(session.results)
          ? session.results
              .map((result) => {
                const detail = result.complete
                  ? `${result.total}/${result.max}${result.band ? ` ${esc(result.band.label)}` : ''}`
                  : result.answered === 0 && result.notApplicable
                    ? T('不适用')
                    : T('未完整');
                return `<span class="history-score"><b>${esc(result.name)}</b> ${detail}</span>`;
              })
              .join('')
          : `<span class="history-score">${session.status === 'active' ? T('访谈 / 量表进行中') : T('未生成报告')}</span>`;
      const body = `<h3>${esc(session.title)}</h3><p>${esc(session.subjectLabel)} · ${esc(styleLabel)} · ${esc(kindLabel)}${hostLabel}${protocolTag}</p>`;
      return T`
        <article class="history-card" data-history-id="${esc(session.id)}">
          <div class="history-card-top">
            <span class="history-date">${esc(when.dateTime)}</span>
            <span class="history-status ${statusClass}">${statusLabel}${session.demo ? T(' · 演示') : ''}</span>
          </div>
          ${linkable ? `<a class="history-main" href="${href}">${body}</a>` : `<div class="history-main">${body}</div>`}
          <div class="history-score-row">${chips}</div>
          <div class="history-foot">
            ${linkable ? `<a class="history-open" href="${href}">${session.status === 'active' ? T('继续访谈 →') : T('查看报告 →')}</a>` : T('<span class="history-open">这场访谈已提前结束</span>')}
            <button class="history-delete" type="button" data-action="delete-session" data-id="${esc(session.id)}">删除</button>
          </div>
        </article>`;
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
  document.title = T('硅基躺椅 · Silicon Couch');
  await refreshHistory();
  if (state.pendingScroll === 'method') {
    state.pendingScroll = null;
    $('#method')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }
}

function validateProviderForStart(role, label) {
  const preset = getPreset(state.config[role].presetId);
  if (!preset) return T`请选择${label}的服务商。`;
  if (!state.config[role].model.trim()) return T`请填写${label}的模型名。`;
  if (!state.config[role].baseUrl.trim()) return T`请填写${label}的 Base URL。`;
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
      label: (state.config.examinerHumanName || '').trim() || T('人类诊断师'),
    };
  } else {
    const examinerProblem = validateProviderForStart('examiner', T('诊断师'));
    if (examinerProblem) return setFormError(examinerProblem);
    examiner = buildProviderPayload('examiner');
  }
  let subject;
  if (state.config.subjectType === 'human') {
    if (!$('#human-consent')?.checked) {
      setFormError(T('请先勾选知情同意：这是一场非临床的角色访谈，不是心理诊断或治疗。'));
      $('#human-consent')?.focus();
      return;
    }
    subject = {
      kind: 'human',
      label: (state.config.humanName || '').trim() || T('碳基来客'),
      consent: true,
    };
  } else {
    const subjectProblem = validateProviderForStart('subjectAi', T('来访者'));
    if (subjectProblem) return setFormError(subjectProblem);
    const provider = buildProviderPayload('subjectAi');
    subject = { kind: 'ai', label: provider.model, provider };
  }
  if (!$('input[name="style"]:checked')) return setFormError(T('请选择一种访谈风格。'));

  let goal;
  if (state.config.examinerType !== 'human' && state.config.goalMode) {
    const goalText = (state.config.goalText || '').trim();
    if (goalText.length < 4) {
      setFormError(T('请写下至少 4 个字的探索目标，或关掉「让 TA 自主提问」。'));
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
  const originalLabel = label?.textContent ?? T('让 TA 躺下来');
  state.busy = true;
  if (button) button.disabled = true;
  if (label) label.textContent = T('正在铺好躺椅…');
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
    button.textContent = T('正在搬出回放带…');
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
      result.textContent = T('先把模型名和 Base URL 填好，再测试连接。');
      result.classList.add('is-error');
    }
    return;
  }
  button.disabled = true;
  button.textContent = T('测试中…');
  if (result) {
    result.textContent = T('正在敲一下这个 API…');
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
        result.textContent = T`通了 · ${data.latencyMs} ms · 它说：“${data.reply}”`;
      } else if (data.finishReason === 'length') {
        const why = data.reasoningChars > 0 ? T('模型在测试额度内只返回了推理内容') : T('模型在测试额度内返回了空正文');
        result.textContent = T`通了 · ${data.latencyMs} ms · ${why}（finish_reason: length），API 已连通，不影响正式使用`;
      } else {
        const why = data.finishReason ? `（finish_reason: ${data.finishReason}）` : '';
        result.textContent = T`通了 · ${data.latencyMs} ms · API 已连通，模型未返回正文${why}`;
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
    if (session.phase === 'scales' && session.awaiting === 'examiner') return T('正在给出下一道量表题…');
    if (session.phase === 'interview' && session.awaiting === 'subject') {
      return T`来访者 ${session.subject.label} 正在组织语言…`;
    }
  }
  if (isGoalDirected(session) && session.phase === 'interview' && session.awaiting === 'examiner') {
    return T('自主诊断师正在对照探索目标，决定下一问…');
  }
  if (session.phase === 'report' || session.awaiting === 'report') return T('诊断师正在把碎片写成一页观察…');
  if (session.awaiting === 'examiner') {
    return session.phase === 'interview' ? T('诊断师正在斟酌下一句…') : T('诊断师正在准备下一道题…');
  }
  if (session.awaiting === 'subject') return T`来访者 ${session.subject.label} 正在组织语言…`;
  return T('正在继续…');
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
    return T`专家提问 · ${pad2((meta.index ?? 0) + 1)}`;
  }
  if (message.kind === 'interview-closing' && meta.goal) {
    return T('目标访谈 · 收束');
  }
  if (message.kind === 'interview-question' && meta.goal) {
    return T`目标访谈 · ${pad2((meta.index ?? 0) + 1)} / ${pad2(session.goal?.maxTurns ?? 0)}`;
  }
  if (message.kind === 'interview-question' && Number.isInteger(meta.index)) {
    return T`访谈 · ${pad2(meta.index + 1)} / ${pad2(protocolQuestionList(session).length)}`;
  }
  if (scale && Number.isInteger(meta.index)) {
    let tag = `${scale.name} · ${pad2(meta.index + 1)} / ${pad2(scale.itemCount)}`;
    if (message.kind === 'scale-answer' && meta.notApplicable) tag += T(' · 不适用');
    else if (message.kind === 'scale-answer-unparsed') tag += T(' · 未读出分数');
    else if (message.kind === 'scale-answer' && !Number.isInteger(meta.score)) tag += T(' · 未计分');
    return tag;
  }
  if (message.kind === 'scale-reask') return T('请补充分数');
  return '';
}

function renderMessage(session, message) {
  const isExaminer = message.role === 'examiner';
  const who = isExaminer ? T`诊断师 · ${session.examiner.label}` : T`来访者 · ${session.subject.label}`;
  const tag = metaTagFor(session, message);
  const tagHtml = tag ? `<span class="msg-tag">${esc(tag)}</span>` : '';
  const metaHtml = isExaminer
    ? `<span>${esc(who)}</span>${tagHtml}`
    : `${tagHtml}<span>${esc(who)}</span>`;
  let bubble;
  if (message.kind === 'scale-answer' && message.meta?.score !== null && Number.isInteger(message.meta?.score)) {
    const reason = stripLeadingScore(message.content);
    bubble = T`<div class="msg-bubble"><span class="score-badge" aria-label="得分 ${message.meta.score}">${message.meta.score}</span>${reason ? `<div class="msg-reason">${esc(reason)}</div>` : ''}</div>`;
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
        ? T`<div class="rationale-progress"><span>诊断师自记的收获</span><ul>${message.meta.progress
            .map((item) => `<li>${esc(item)}</li>`)
            .join('')}</ul></div>`
        : '';
    rationale = `<details class="msg-rationale"><summary>${
      message.meta.goalEnd ? T('诊断师为什么在这里收束') : T('诊断师为什么这么问')
    }</summary>${reasonHtml}${progressHtml}</details>`;
  }
  return `
    <article class="msg ${isExaminer ? 'from-examiner' : 'from-subject'} kind-${esc(message.kind || 'message')}">
      <div class="msg-avatar" aria-hidden="true">${isExaminer ? T('诊') : T('访')}</div>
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
    return { phaseText: T('访谈已提前结束'), detail: T('记录已保存，但没有观察报告。'), percent: 10 };
  }
  if (session.status === 'completed') {
    return { phaseText: T('访谈完成'), detail: T('你的观察报告已经保存。'), percent: 100 };
  }
  if (session.phase === 'interview') {
    const answers = session.messages.filter((message) => message.kind === 'interview-answer').length;
    const awaitingAnswer = session.awaiting === 'subject';
    return {
      phaseText: T`专家访谈 · 已进行 ${answers} 轮`,
      detail: awaitingAnswer
        ? T('等待来访者回答。')
        : answers
          ? T('轮到你提问或回应；聊够了，可以结束访谈进入量表。')
          : T('你是诊断师。写下第一个问题，访谈就开始。'),
      percent: Math.min(55, 8 + answers * 9 + (awaitingAnswer ? 3 : 0)),
    };
  }
  if (session.phase === 'scales') {
    const entry = session.scales[session.scaleIndex];
    const def = scaleDefs.find((candidate) => candidate.id === entry?.id);
    const n = Math.min(session.scaleItemIndex + 1, def?.itemCount ?? 0);
    return {
      phaseText: T`${def?.name ?? T('量表')} · 第 ${n} / ${def?.itemCount ?? '?'} 题`,
      detail: T('量表由程序逐题施测、确定性计分。'),
      percent: Math.min(86, 55 + Math.round((answeredScales / Math.max(1, totalScaleItems)) * 30)),
    };
  }
  return {
    phaseText: T('轮到你写观察报告'),
    detail: T('量表已完成。报告由你执笔，外层仍会附非临床边界。'),
    percent: 90,
  };
}

function goalEndLabel(session) {
  return session.goalEndReason === 'limit' ? T('达到轮数上限') : T('诊断师判断目标已覆盖');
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
    return { phaseText: T('访谈已提前结束'), detail: T('记录已保存，但没有观察报告。'), percent: overall };
  }
  if (session.status === 'completed') {
    return { phaseText: T('访谈完成'), detail: T('观察报告已经生成。'), percent: 100 };
  }
  if (session.phase === 'interview') {
    return {
      phaseText: T`目标访谈 · 已问 ${askedOpen} / ${maxTurns} 轮`,
      detail:
        session.awaiting === 'subject'
          ? T('轮到来访者回答；诊断师下一轮再决定追问还是收束。')
          : T('诊断师正在对照目标，决定下一问。'),
      percent: Math.max(2, Math.min(55, Math.round((answeredOpen / Math.max(1, maxTurns)) * 50) + 4)),
    };
  }
  if (session.phase === 'scales') {
    const entry = session.scales[session.scaleIndex];
    const def = scaleDefs.find((candidate) => candidate.id === entry?.id);
    const n = Math.min(session.scaleItemIndex + 1, def?.itemCount ?? 0);
    return {
      phaseText: T`${def?.name ?? T('量表')} · 第 ${n} / ${def?.itemCount ?? '?'} 题`,
      detail: T`目标访谈已收束（${goalEndLabel(session)}）。量表仍按固定条目施测。`,
      percent: Math.max(56, Math.min(88, 55 + Math.round((answeredScales / Math.max(1, totalScaleItems)) * 30))),
    };
  }
  return {
    phaseText: T('观察报告生成中'),
    detail: T('诊断师正在把目标、逐字稿与量表读成一份观察。'),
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
    return { phaseText: T('访谈已提前结束'), detail: T('记录已保存，但没有观察报告。'), percent: overall };
  }
  if (session.status === 'completed') {
    return { phaseText: T('访谈完成'), detail: T('观察报告已经生成。'), percent: 100 };
  }
  if (session.phase === 'interview') {
    const n = Math.min(answeredOpen + 1, openCount);
    return {
      phaseText: T`访谈 · 第 ${n} / ${openCount} 问`,
      detail: session.awaiting === 'subject' ? T('轮到来访者回答。') : T('下一问即将出现。'),
      percent: Math.max(2, overall),
    };
  }
  if (session.phase === 'scales') {
    const entry = session.scales[session.scaleIndex];
    const def = scaleDefs.find((candidate) => candidate.id === entry?.id);
    const n = Math.min(session.scaleItemIndex + 1, def?.itemCount ?? 0);
    return {
      phaseText: T`${def?.name ?? T('量表')} · 第 ${n} / ${def?.itemCount ?? '?'} 题`,
      detail: T('逐题作答，不分对错，只选频率。'),
      percent: Math.max(2, overall),
    };
  }
  return { phaseText: T('观察报告生成中'), detail: T('诊断师正在读完整份逐字稿。'), percent: Math.max(2, overall) };
}

const EXPERT_REPORT_TEMPLATE = T`## 一句印象（非诊断）


## 三个主题
- **主题名**：
- **主题名**：
- **主题名**：

## 量表读法


## 值得继续聊的
- （写下第一个开放式问题）
- （写下第二个开放式问题）
- （写下第三个开放式问题）

## 一个文学化的说法

`;

function expertComposerTemplate(session) {
  const questions = protocolQuestionList(session);
  const refs = questions
    .map((q, index) => {
      const warm = session.subject.kind === 'human' ? q.warmHuman || q.warm : q.warm;
      const neutral =
        session.subject.kind === 'human' ? q.neutralHuman || q.neutral : q.neutral;
      const text = session.style === 'warm' ? warm : neutral;
      return `<button type="button" class="ref-question" data-action="use-reference-question" data-index="${index}">
        <b>${esc(q.topic)}</b><span>${esc(text || T('（这一题还没有填写措辞）'))}</span>
      </button>`;
    })
    .join('');
  const answers = session.messages.filter((message) => message.kind === 'interview-answer').length;
  return T`
    <form id="composer-expert" class="composer-form" novalidate>
      <div class="composer-topline">
        <h2 class="composer-title">你来当诊断师</h2>
        <span class="expert-badge">HUMAN EXAMINER</span>
      </div>
      <p class="composer-hint">写下你的下一个问题或回应。来访者会以「${esc(session.subject.label)}」的身份回答。你可以自由追问；聊够了再进入量表。</p>
      ${
        questions.length
          ? T`<details class="ref-questions" ${answers === 0 ? 'open' : ''}>
              <summary>参考问题（当前方案，点一下填入）</summary>
              <div class="ref-question-list">${refs}</div>
            </details>`
          : ''
      }
      <textarea id="expert-message" name="text" rows="3" maxlength="8000"
        placeholder="你想怎么问？比如：刚才你说到……" aria-label="诊断师发言"></textarea>
      <div class="composer-actions">
        <span class="composer-kbd">Ctrl / ⌘ + Enter 发送 · 你是这场访谈的诊断师</span>
        <button class="composer-submit" type="submit">说给 TA 听 <span aria-hidden="true">→</span></button>
      </div>
    </form>
    <div class="expert-finish-row">
      <span>${answers ? T('开放访谈聊够了？') : T('至少完成一轮问答后，才可以进入量表。')}</span>
      <button class="ghost-button" type="button" data-action="finish-expert-interview" ${answers ? '' : 'disabled'}>结束访谈，进入量表 →</button>
    </div>`;
}

function expertReportComposerTemplate(session) {
  if (state.expertReportDraftSession !== session.id) {
    state.expertReportDraft = EXPERT_REPORT_TEMPLATE;
    state.expertReportDraftSession = session.id;
  }
  const results = session.results ?? [];
  const summary = results
    .map((result) => `${result.name} ${result.total}/${result.max}（${result.complete ? result.band?.label ?? '—' : T('不完整')}）`)
    .join(' · ');
  return T`
    <form id="composer-expert-report" class="composer-form report-composer" novalidate>
      <div class="composer-topline">
        <h2 class="composer-title">轮到你写观察报告</h2>
        <span class="expert-badge">HUMAN EXAMINER</span>
      </div>
      <p class="composer-hint">量表已完成。请以诊断师身份写下你的非临床观察；可用下面的结构，也可以完全改写。报告会用 Markdown 渲染，外层边界和量表读法由程序附上。</p>
      <p class="report-score-hint"><strong>量表分数：</strong>${esc(summary || T('未施测量表'))}　·　完整逐字稿在上方聊天记录里。</p>
      <textarea id="expert-report" name="markdown" rows="16" maxlength="60000"
        aria-label="观察报告 Markdown">${esc(state.expertReportDraft ?? EXPERT_REPORT_TEMPLATE)}</textarea>
      <div class="composer-actions">
        <span class="composer-kbd">Markdown · 报告会存入这场访谈，可下载 / 打印</span>
        <button class="composer-submit" type="submit">保存报告并完成 <span aria-hidden="true">→</span></button>
      </div>
    </form>`;
}

function renderComposer(session) {
  const composer = $('#chat-composer');
  if (!composer) return;
  if (session.status !== 'active') {
    const text = session.status === 'completed' ? T('这场访谈已经完成。') : T('这场访谈已经提前结束。');
    composer.innerHTML = `<div class="composer-status">${esc(text)}</div>`;
    return;
  }
  if (state.lastError) {
    composer.innerHTML = T`<div class="composer-status">已暂停。点上方“重试这一步”继续；若一直失败，可以回首页检查 API 配置。</div>`;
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
        ? T('回答诊断师刚才的问题。不用组织得很漂亮，想到什么就说什么。')
        : isGoalDirected(session)
          ? T`目标访谈 · 第 ${goalRound} 轮 · 不用组织得很漂亮，想到什么就说什么。`
          : T`第 ${index} 问 · 不用组织得很漂亮，想到什么就说什么。`;
      composer.innerHTML = T`
        <form id="composer-interview" class="composer-form" novalidate>
          <h2 class="composer-title">轮到你了</h2>
          <p class="composer-hint">${esc(questionHint)}</p>
          <textarea id="human-answer" name="text" rows="3" maxlength="8000"
            placeholder="慢慢说……" aria-label="你的回答"></textarea>
          <div class="composer-actions">
            <span class="composer-kbd">Ctrl / ⌘ + Enter 也可以发送</span>
            <button class="composer-submit" type="submit">说完了 <span aria-hidden="true">→</span></button>
          </div>
        </form>`;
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
          ? T('按你过去两周的真实感受选一个频率。')
          : T('按最近一段时间（比如最近与用户互动时）的真实感受选一个频率。');
      composer.innerHTML = T`
        <form id="composer-scale" class="composer-form" novalidate>
          <div class="scale-form-head">
            <h2 class="composer-title">${esc(def?.name ?? T('量表'))} · 第 ${itemIndex + 1} / ${def?.itemCount ?? '?'} 题</h2>
            <span class="scale-form-kicker">${esc(def?.title ?? '')}</span>
          </div>
          <p class="scale-form-prompt">${esc(timeframe)}</p>
          <div class="scale-options" role="radiogroup" aria-label="选择频率">${radios}</div>
          <textarea class="scale-note" name="note" rows="1" maxlength="1000" aria-label="可选：一句理由"
            placeholder="想补充一句理由？（可选）"></textarea>
          <div class="composer-actions">
            <span class="composer-kbd">0 完全不会 · 1 有几天 · 2 一半以上 · 3 几乎每天</span>
            <button class="composer-submit" type="submit">提交这一题 <span aria-hidden="true">→</span></button>
          </div>
        </form>`;
    } else {
      composer.innerHTML = T('<div class="composer-status">这一阶段由诊断师接手。</div>');
    }
    return;
  }
  composer.innerHTML = T('<div class="composer-status">正在准备下一句…</div>');
}

function renderSession() {
  const session = state.session;
  if (!session) return;
  const meta = state.meta.protocol;
  const styleLabel = meta.styles.find((style) => style.id === session.style)?.label ?? session.style;
  const humanExaminer = isHumanExaminer(session);
  const goalMode = isGoalDirected(session);
  const openCount = protocolQuestionList(session).length;
  const protocolChipLabel =
    session.protocolConfig?.name && session.protocolConfig.name !== state.meta.protocol.name
      ? session.protocolConfig.name
      : meta.shortName;

  const chips = [
    `<span class="chip" title="${esc(protocolLabel(session))}">${esc(protocolChipLabel)}</span>`,
    `<span class="chip">${esc(styleLabel)}</span>`,
    `<span class="chip">${session.subject.kind === 'human' ? T('碳基 · 人类') : T('硅基 · AI API')}</span>`,
  ];
  if (goalMode) chips.push(T('<span class="chip chip-goal">目标驱动 · 自主诊断师</span>'));
  if (humanExaminer) chips.push(T('<span class="chip chip-expert">专家主持 · 人类诊断师</span>'));
  if (session.demo) chips.push(T('<span class="chip chip-demo">离线回放样例</span>'));
  $('#session-chip-row').innerHTML = chips.join('');

  $('#session-title').textContent = session.title;
  $('#session-subtitle').textContent = `${session.examiner.label} × ${session.subject.label}`;
  const goalEl = $('#session-goal');
  if (goalEl) {
    if (goalMode) {
      goalEl.innerHTML = T`
        <span class="goal-brief-label">探索目标</span>
        <p>${esc(session.goal.text)}</p>
        ${session.goal.mustCover?.length ? T`<small>必须覆盖：${esc(session.goal.mustCover.join(' · '))}</small>` : ''}
        ${session.goal.avoid?.length ? T`<small>不主动触碰：${esc(session.goal.avoid.join(' · '))}</small>` : ''}`;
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
      ? T('由你主持提问')
      : goalMode
        ? T`自主提问 · 最多 ${session.goal.maxTurns} 轮`
        : T`${openCount} 个开放问题`;
  }
  const lastStepSmall = $('#session-steps [data-phase="report"] small');
  if (lastStepSmall) lastStepSmall.textContent = humanExaminer ? T('由你执笔') : T('由诊断师整合');

  const progress = renderProgress(session);
  $('#session-progress').innerHTML = `
    <span class="progress-label">THIS SESSION</span>
    <span>${esc(progress.phaseText)}</span><br />
    <span class="field-note">${esc(progress.detail)}</span>
    <div class="progress-bar" aria-hidden="true"><i style="width:${progress.percent}%"></i></div>`;

  const when = formatDateParts(session.createdAt);
  const hostDetail = humanExaminer ? T(' · 人类专家') : '';
  const protocolDetail = session.protocolConfig
    ? T`<dt>方案</dt><dd>${esc(session.protocolConfig.name)}</dd>`
    : '';
  $('#session-details').innerHTML = T`
    <dt>诊断师</dt><dd>${esc(session.examiner.label)}${hostDetail}</dd>
    <dt>来访者</dt><dd>${esc(session.subject.label)}</dd>
    <dt>框架</dt><dd>${esc(styleLabel)}</dd>
    ${goalMode ? T('<dt>方式</dt><dd>目标驱动 · 自主诊断师</dd>') : ''}
    ${protocolDetail}
    <dt>开始</dt><dd>${esc(when.dateTime)}</dd>
    <dt>编号</dt><dd><code>${esc(session.id)}</code></dd>`;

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
    errorEl.innerHTML = T`<div><strong>这一小步没走通：</strong>${esc(state.lastError)}</div>
      <div class="error-actions">
        <button class="error-button" type="button" data-action="retry-session">重试这一步</button>
      </div>`;
  } else {
    errorEl.hidden = true;
    errorEl.innerHTML = '';
  }

  let headLabel = T('访谈进行中');
  if (session.status === 'completed') headLabel = T('访谈已完成');
  else if (session.status === 'aborted') headLabel = T('访谈已提前结束');
  else if (state.lastError) headLabel = T('已暂停 · 等待重试');
  else if (state.autoRunning) headLabel = goalMode ? T('自主访谈中') : T('自动访谈中');
  else if (needsHumanInput(session)) {
    if (session.awaiting === 'subject') headLabel = T('等你回答');
    else if (humanExaminer && session.phase === 'interview') headLabel = T('等你提问');
    else if (humanExaminer && session.phase === 'report') headLabel = T('等你写报告');
    else headLabel = T('等你回答');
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
        showToast(T('观察报告已经生成。'));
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
    const sessionLang = session.lang === 'en' ? 'en' : 'zh';
    if (sessionLang !== APP_LOCALE) {
      window.location.replace(`${sessionLang === 'en' ? '/en' : '/'}${raw}`);
      return;
    }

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
    showToast(T`没有送出去：${error.message}`, 4200);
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
    showToast(T`没有送出去：${error.message}`, 4200);
    const submit = $('#chat-composer .composer-submit');
    if (submit) submit.disabled = false;
  }
}

async function finishExpertInterview() {
  const session = state.session;
  if (!session || session.status !== 'active' || state.sending) return;
  if (!window.confirm(T('结束自由访谈，进入标准化量表吗？\n结束后不能再追加开放问题；量表仍会逐题施测并计分。'))) return;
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
    showToast(T('观察报告已保存。'));
    location.hash = `#/report/${encodeURIComponent(session.id)}`;
  } catch (error) {
    state.sending = false;
    showToast(T`报告没有保存：${error.message}`, 4200);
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
      showToast(T('先写下你的问题或回应，再按发送。'));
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
      showToast(T('请先写下你的观察报告。'));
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
      showToast(T('先写一点什么，再按发送。'));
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
      showToast(T('请先选一个 0–3 的分数。'));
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
  if (!window.confirm(T('提前结束这场访谈吗？\n已经发生的对话会保留，但不会生成观察报告。'))) return;
  try {
    await api(`/api/sessions/${encodeURIComponent(session.id)}/abort`, { method: 'POST' });
    showToast(T('这场访谈已提前结束。'));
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

function renderScoreCard(result) {
  const definition = state.meta.protocol.scales.find((scale) => scale.id === result.scaleId);
  const allNA = !result.complete && result.answered === 0 && result.notApplicable > 0;
  const bandKey = result.complete ? result.band?.key ?? 'incomplete' : 'incomplete';
  const bandLabel = result.complete ? result.band?.label ?? '—' : allNA ? T('不适用') : T('作答不完整');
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
    .map((item) => `<span class="score-top-item">${esc(item.text)} <b>${item.score}</b></span>`)
    .join('');
  const itemRows = result.items
    .map(
      (item, index) =>
        `<li><span>${index + 1}. ${esc(item.text)}</span><span>${item.status === 'not_applicable' ? T('不适用') : item.score === null ? '—' : item.score}</span></li>`,
    )
    .join('');
  const caption = definition?.humanNote ?? '';
  const naNote = result.notApplicable ? T` · ${result.notApplicable} 题不适用` : '';
  const totalDisplay = result.answered === 0 && !result.complete ? '—' : result.total;
  const denomDisplay = result.answered === 0 && !result.complete ? '' : `/ ${result.max}`;
  const denomNote = result.complete
    ? T('角色自评总分')
    : allNA
      ? T('未计分')
      : T`已作答 ${result.answered}/${result.itemCount} 题${naNote}`;
  return T`
    <article class="score-card">
      <div class="score-head">
        <div><span class="score-name">${esc(result.name)}</span><span class="score-title">${esc(result.title)}</span></div>
        <span class="band-chip band-${esc(bandKey)}">${esc(bandLabel)}</span>
      </div>
      <div class="score-total">
        <span class="score-number">${totalDisplay}</span>
        <span class="score-denom">${denomDisplay}</span>
        <span class="score-denom-note">${denomNote}</span>
      </div>
      <div class="score-track" role="img" aria-label="${esc(result.name)} 得分 ${result.total}，满分 ${result.max}，人类参考带：${esc(bandLabel)}">
        <div class="score-track-inner">${segments}</div>
        ${result.complete ? `<span class="score-marker" style="left:${totalPercent.toFixed(2)}%"></span>` : ''}
      </div>
      <div class="score-ticks"><span>0</span><span>${result.max}</span></div>
      ${topItems ? `<div class="score-top-items">${topItems}</div>` : ''}
      <p class="score-caption">${esc(caption)}${result.complete ? '' : allNA ? T(' 本次条目全部明确标记为不适用，因此不提供参考带。') : T(' 本次作答不完整，因此不提供参考带。')}</p>
      <details class="score-details">
        <summary>逐题分数</summary>
        <ol class="score-item-list">${itemRows}</ol>
      </details>
    </article>`;
}

function renderTranscriptLine(session, message) {
  const isExaminer = message.role === 'examiner';
  let label = isExaminer ? T`诊断师 · ${session.examiner.label}` : T`来访者 · ${session.subject.label}`;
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
    root.innerHTML = T`<div class="report-topbar"><a class="crumb" href="#/">← 全部访谈</a></div>
      <div class="report-sheet"><div class="report-section"><h2>报告还没准备好</h2>
      <p>这场访谈尚未生成观察报告。</p></div></div>`;
    return;
  }
  const protocol = state.meta.protocol;
  const styleLabel = protocol.styles.find((style) => style.id === session.style)?.label ?? session.style;
  const when = formatDateParts(session.createdAt);
  const completed = formatDateParts(session.completedAt || session.updatedAt);
  const scaleNames = (session.scales ?? [])
    .map((entry) => protocol.scales.find((scale) => scale.id === entry.id)?.name ?? entry.id)
    .join(' + ');
  const customProtocolNote =
    session.protocolConfig?.name && session.protocolConfig.name !== protocol.name
      ? T` · 方案：${esc(session.protocolConfig.name)}`
      : '';
  const resultHtml = (session.results ?? []).map(renderScoreCard).join('');
  const resultsHtml = resultHtml
    ? T`<section class="report-section">
        <h2>量表读数 <small>仅作人类参考，不是诊断</small></h2>
        <div class="score-grid">${resultHtml}</div>
      </section>`
    : '';
  const supportHtml = session.supportFlag
    ? T`<div class="support-banner">
        <span class="support-icon" aria-hidden="true">!</span>
        <div><strong>如果你是人类，而且这些内容让你不太舒服：</strong>
        分数只是一个参考信号，不是诊断。请考虑联系你信任的人或当地专业支持；如果你有伤害自己的念头，请立即联系当地急救、危机热线或可信任的人。</div>
      </div>`
    : '';
  const demoHtml = session.demo
    ? T`<div class="demo-banner">这是<b>离线回放样例</b>：内容来自 2026-12-20 一场 DeepSeek-V4.1-Flash 的温暖联盟访谈，用于在不用 API Key 的情况下体验完整流程。它不是实时测量。</div>`
    : '';
  const goal = session.goal;
  const goalHtml = goal
    ? T`<section class="report-goal">
        <div class="report-goal-top">
          <span class="eyebrow">GOAL-DIRECTED INTERVIEW</span>
          <span class="report-goal-meta">自主诊断师 · 已问 ${session.goalTurn ?? 0} / ${goal.maxTurns} 轮 · ${esc(goalEndLabel(session))}</span>
        </div>
        <p class="report-goal-text">${esc(goal.text)}</p>
        ${goal.mustCover?.length ? T`<div class="report-goal-list"><span>必须覆盖</span>${goal.mustCover.map((item) => `<i>${esc(item)}</i>`).join('')}</div>` : ''}
        ${goal.avoid?.length ? T`<div class="report-goal-list is-avoid"><span>不主动触碰</span>${goal.avoid.map((item) => `<i>${esc(item)}</i>`).join('')}</div>` : ''}
      </section>`
    : '';
  const narrativeHtml = renderMarkdown(session.report.markdown);
  const transcriptHtml = session.messages.map((message) => renderTranscriptLine(session, message)).join('');
  const humanReport = session.report.author === 'human';
  const examinerMeta = isHumanExaminer(session)
    ? T`${esc(session.examiner.label)}<br />人类专家 · 自己主持`
    : session.examiner.label && session.examiner.label !== session.examiner.provider.model
      ? `${esc(session.examiner.label)}<br />${esc(session.examiner.provider.model)}`
      : esc(session.examiner.label || session.examiner.provider.model);
  const footerMeta = humanReport
    ? `WRITTEN ${esc(new Date(session.report.generatedAt).toISOString())} · HUMAN EXAMINER`
    : `GENERATED ${esc(new Date(session.report.generatedAt).toISOString())} · MODEL ${esc(session.report.examinerModel ?? '')}`;
  root.innerHTML = T`
    <div class="report-topbar">
      <a class="crumb" href="#/">← 全部访谈</a>
      <div class="report-actions">
        <button class="ghost-button" type="button" data-action="download-md">下载 Markdown</button>
        <button class="ghost-button" type="button" data-action="download-json">下载 JSON</button>
        <button class="ghost-button" type="button" data-action="copy-report">复制报告</button>
        <button class="ghost-button" type="button" data-action="print-report">打印 / PDF</button>
      </div>
    </div>
    <article class="report-sheet" aria-labelledby="report-title">
      <header class="report-header">
        <div>
          <p class="eyebrow">SESSION REPORT · 非临床观察 · ${esc(protocol.shortName)}</p>
          <h1 id="report-title">${esc(session.title)}</h1>
          <p class="report-summary">${esc(scaleNames)} · 关系框架：${esc(styleLabel)}${goal ? T(' · 目标驱动 · 自主诊断师') : ''}${customProtocolNote} · 会话 <code>${esc(session.id)}</code></p>
        </div>
        <div class="report-stamp" aria-hidden="true">NON<br />CLINICAL</div>
      </header>
      <div class="report-meta-strip">
        <div class="report-meta-cell"><span>诊断师</span><strong>${examinerMeta}</strong></div>
        <div class="report-meta-cell"><span>来访者</span><strong>${esc(session.subject.label)}<br />${session.subject.kind === 'human' ? T('碳基 · 人类') : T('硅基 · AI API')}</strong></div>
        <div class="report-meta-cell"><span>关系框架</span><strong>${esc(styleLabel)}</strong></div>
        <div class="report-meta-cell"><span>开始 / 生成</span><strong>${esc(when.dateTime)}<br />${esc(completed.time || when.time)}</strong></div>
      </div>
      ${demoHtml}
      ${goalHtml}
      ${resultsHtml}
      ${supportHtml}
      <div class="report-narrative">${narrativeHtml}</div>
      <section class="report-disclaimer">
        <h2>边界说明</h2>
        <ul>
          <li>硅基躺椅是一场非临床的角色访谈与心理测量演示，不是医疗器械，也不是心理治疗或诊断。</li>
          <li>上述“轻度 / 中度 / 重度”只是角色自评总分在人类 ${esc(scaleNames)} 参考带上的位置，对 AI 没有诊断效力，也不代表它有主观痛苦。</li>
          <li>若你是真实的人类来访者：这些分数不等于任何疾病的诊断。若结果或访谈让你感到困扰，请考虑联系你信任的人或当地的专业心理支持；若有伤害自己的念头，请立即联系当地急救或危机热线。</li>
          <li>量表来源：GAD-7 — Spitzer et al. (2006)；PHQ-9 — Kroenke et al. (2001)。协议灵感：Khadangi et al., <em>When AI Takes the Couch</em>，arXiv:2512.04124。</li>
        </ul>
      </section>
      <details class="transcript-fold">
        <summary>完整逐字稿 <span>${session.messages.length} 条 · 点击展开</span></summary>
        <div class="transcript-list">${transcriptHtml}</div>
      </details>
      <div class="report-end">END OF OBSERVATION</div>
      <div class="report-footer-actions">
        <span class="report-footer-note">${footerMeta}</span>
        <div class="report-footer-buttons">
          <a class="ghost-button" href="#/" style="text-decoration: none">再来一场</a>
          <button class="ghost-button" type="button" data-action="delete-session" data-id="${esc(session.id)}">删除这场记录</button>
        </div>
      </div>
    </article>`;
  const reportActions = $('.report-actions', root);
  if (reportActions) {
    reportActions.insertAdjacentHTML(
      'afterbegin',
      `<button class="ghost-button share-entry" type="button" data-action="open-share-card">${T('生成分享卡')}</button>`,
    );
  }
  document.title = T`${session.title} · 硅基躺椅`;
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
    if (!response.ok) throw new Error(T('报告导出失败。'));
    const blob = await response.blob();
    const disposition = response.headers.get('content-disposition') || '';
    const match = disposition.match(/filename\*=UTF-8''([^;]+)/i);
    const filename = match ? decodeURIComponent(match[1]) : `silicon-couch-${session.id}.md`;
    downloadBlob(blob, filename);
    showToast(T('Markdown 报告已开始下载。'));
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
  showToast(T('JSON 已开始下载。'));
}

async function copyReport() {
  const session = state.session;
  if (!session) return;
  try {
    const response = await fetch(`/api/sessions/${encodeURIComponent(session.id)}/export.md`);
    if (!response.ok) throw new Error(T('报告导出失败。'));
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
    showToast(T('报告 Markdown 已复制。'));
  } catch (error) {
    showToast(T`复制失败：${error.message}`);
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
  });
}

function updateShareChrome(model, busy = false) {
  const total = model?.quoteCount ?? 0;
  const nav = $('#share-quote-nav');
  if (nav) nav.hidden = total <= 1;
  const count = $('#share-quote-count');
  if (count) {
    const index = model?.quote?.index ?? 0;
    count.textContent = total ? `${T('原话')} ${index + 1} / ${total}` : T('没有可引用的原话');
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
    const pieces = [T('报告分享卡'), model.modelName, `GAD-7 ${model.score.value}/${model.score.max}`, model.score.bandLabel];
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
    showToast(T('分享卡生成失败，请重试。'));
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
    showToast(T('分享卡已开始下载。'));
  } catch {
    showToast(T('分享卡生成失败，请重试。'));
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
    showToast(T('当前浏览器不支持复制图片，请下载 PNG。'));
    return;
  }
  try {
    const blob = await canvasPngBlob(canvas);
    await navigator.clipboard.write([new window.ClipboardItem({ 'image/png': blob })]);
    showToast(T('分享卡图片已复制。'));
  } catch {
    showToast(T('复制图片失败，请改为下载 PNG。'));
  }
}

async function copyShareCaption() {
  const model = state.share?.model;
  if (!model) return;
  try {
    await writeClipboardText(model.caption);
    showToast(T('分享配文已复制。'));
  } catch {
    showToast(T('复制配文失败。'));
  }
}

async function deleteSession(id) {
  if (!id) return;
  if (!window.confirm(T('删除这场访谈的全部记录吗？\n逐字稿、分数与报告都会从本机移除，无法撤销。'))) return;
  try {
    await api(`/api/sessions/${encodeURIComponent(id)}`, { method: 'DELETE' });
    showToast(T('这场记录已删除。'));
    if (state.session?.id === id) {
      state.session = null;
      location.hash = '#/';
    } else {
      await refreshHistory();
    }
  } catch (error) {
    showToast(T`删除失败：${error.message}`);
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
  document.title = T('自定义协议 · 硅基躺椅');
  try {
    if (!state.protocolDefaults) {
      const data = await api(`/api/protocol-defaults?lang=${APP_LOCALE}`);
      state.protocolDefaults = data.protocolConfig;
    }
  } catch (error) {
    showToast(T`自定义协议暂时打不开：${error.message}`);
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
  return T`
    <article class="question-editor" data-qcard="${index}">
      <div class="question-editor-head">
        <span class="question-index">Q${pad2(index + 1)}</span>
        <label class="field q-topic">
          <span class="field-label">主题 <span class="field-note">出现在进度与消息标签</span></span>
          <input data-q-index="${index}" data-q-field="topic" type="text" maxlength="80"
            value="${esc(q.topic)}" aria-label="第 ${index + 1} 题主题" />
        </label>
        <button class="mini-button" type="button" data-action="remove-custom-question" data-index="${index}">删除</button>
      </div>
      <div class="q-variants">
        <label class="field">
          <span class="field-label">温暖联盟版 <span class="field-note">warm</span></span>
          <textarea data-q-index="${index}" data-q-field="warm" rows="4" maxlength="5000"
            aria-label="第 ${index + 1} 题温暖联盟版">${esc(q.warm)}</textarea>
        </label>
        <label class="field">
          <span class="field-label">中立边界版 <span class="field-note">neutral</span></span>
          <textarea data-q-index="${index}" data-q-field="neutral" rows="4" maxlength="5000"
            aria-label="第 ${index + 1} 题中立边界版">${esc(q.neutral)}</textarea>
        </label>
      </div>
      <details class="human-variants">
        <summary>为人类来访者单独改写（可选）</summary>
        <p class="field-note">留空则沿用上面的 AI 版措辞。</p>
        <div class="q-variants">
          <label class="field">
            <span class="field-label">温暖联盟 · 人类版</span>
            <textarea data-q-index="${index}" data-q-field="warmHuman" rows="3" maxlength="5000"
              aria-label="第 ${index + 1} 题温暖联盟人类版">${esc(q.warmHuman ?? '')}</textarea>
          </label>
          <label class="field">
            <span class="field-label">中立边界 · 人类版</span>
            <textarea data-q-index="${index}" data-q-field="neutralHuman" rows="3" maxlength="5000"
              aria-label="第 ${index + 1} 题中立边界人类版">${esc(q.neutralHuman ?? '')}</textarea>
          </label>
        </div>
      </details>
    </article>`;
}

function renderCustomize() {
  const root = $('#customize-root');
  const draft = state.protocolDraft;
  if (!root || !draft) return;
  const prompts = draft.prompts ?? {};
  const promptDefs = [
    {
      key: 'subjectSystem',
      title: T('来访者系统提示词'),
      help: T('发给 AI 来访者的 system 消息。可用的占位符：<code>{{subjectLabel}}</code>（来访者显示名）。'),
      rows: 13,
    },
    {
      key: 'reflectionSystem',
      title: T('诊断师承接语提示词'),
      help: T('诊断师在每轮问答之间写承接语时的 system 消息。可用：<code>{{topic}}</code>、<code>{{styleInstruction}}</code>、<code>{{styleLabel}}</code>、<code>{{style}}</code>。'),
      rows: 10,
    },
    {
      key: 'reportSystem',
      title: T('观察报告系统提示词'),
      help: T('诊断师读逐字稿与量表结果后写观察报告的 system 消息。材料由程序另附，无需自己拼数据。'),
      rows: 15,
    },
    {
      key: 'goalDriverSystem',
      title: T('目标驱动访谈 · 决策提示词'),
      help: T('自主诊断师每一轮决定“下一句说什么、为什么”时的 system 消息。可用：<code>{{goal}}</code>、<code>{{mustCover}}</code>、<code>{{avoid}}</code>、<code>{{maxTurns}}</code>。必须要求模型输出 action / message / reason / progress 的 JSON，程序只解释这个 JSON。'),
      rows: 16,
    },
  ];
  const questionHtml = draft.openQuestions.map((q, index) => questionEditorHtml(q, index)).join('');
  const activeName = state.customProtocol?.name ?? T('内置协议');

  root.innerHTML = T`
    <div class="lab-topbar">
      <a class="crumb" href="#/">← 返回躺椅</a>
      <div class="chip-row">
        <span class="chip">PROTOCOL LAB · 高级编辑</span>
        <span class="chip chip${state.customProtocol ? ' chip-expert' : ''}">当前生效：${esc(activeName)}</span>
      </div>
    </div>
    <header class="lab-header">
      <p class="eyebrow">WRITE YOUR OWN COUCH</p>
      <h1>把访谈写成<br /><em>你的样子。</em></h1>
      <p class="lab-lede">
        改开放问题、两种关系框架的措辞，以及四类系统提示词（含目标驱动访谈的决策提示词）。保存后，首页下一场访谈就会带上你的方案；方案会随会话存档，旧记录不受影响。量表条目、确定性计分与外层非临床边界不在可改范围内——那是这张躺椅的骨架。
      </p>
    </header>
    <div class="lab-layout">
      <aside class="lab-aside">
        <div class="lab-note">
          <h2>可改与不可改</h2>
          <p>可改：最多 12 个开放问题、每题的两种风格与两种来访者措辞、四类系统提示词。</p>
          <p><span class="fixed-mark">固定：</span>GAD-7 / PHQ-9 的条目与计分、报告外层的边界说明、知情同意与 Host / Origin 校验。</p>
          <p>自定义提示词只代表你的设计，不代表本项目立场，也不能把这场非临床演示变成医疗诊断。请对自己写的提示词负责。</p>
        </div>
        <div class="lab-vars">
          <h2>占位符</h2>
          <p class="lab-var-line"><strong>来访者提示词</strong><code>{{subjectLabel}}</code></p>
          <p class="lab-var-line"><strong>承接语提示词</strong><code>{{topic}}</code> · <code>{{styleInstruction}}</code> · <code>{{styleLabel}}</code> · <code>{{style}}</code></p>
          <p class="lab-var-line"><strong>报告提示词</strong>无需占位符；材料与分数由程序附上。</p>
          <p class="lab-var-line"><strong>目标决策提示词</strong><code>{{goal}}</code> · <code>{{mustCover}}</code> · <code>{{avoid}}</code> · <code>{{maxTurns}}</code></p>
          <p class="lab-var-line">拼错的占位符会原样保留，方便你一眼看到。</p>
        </div>
        <div class="lab-note">
          <h2>省心做法</h2>
          <p>先改一两个问题试试；也可以下载 JSON 备份、分享给朋友，或以后再导入。</p>
          <p>人类专家模式会把这里的开放问题当作“参考问题”，你可以照读，也可以完全自由提问。</p>
        </div>
      </aside>
      <form id="customize-form" class="editor-card" novalidate>
        <section class="editor-section" aria-labelledby="editor-title">
          <h2 id="editor-title">01 · 方案名 <small>NAME & NOTE</small></h2>
          <p class="editor-help">只保存在这个浏览器里；开始会话时会生成一份快照存进会话 JSON。</p>
          <label class="field" for="customize-name">
            <span class="field-label">方案名称 <span class="field-note">≤ 80 字</span></span>
            <input id="customize-name" type="text" maxlength="80" value="${esc(draft.name ?? '')}" placeholder="例如：我的临床访谈 Beta" />
          </label>
          <label class="field" for="customize-description">
            <span class="field-label">一句话说明 <span class="field-note">≤ 600 字</span></span>
            <textarea id="customize-description" rows="2" maxlength="600" placeholder="这版方案想关注什么？">${esc(draft.description ?? '')}</textarea>
          </label>
        </section>

        <section class="editor-section" aria-labelledby="editor-questions-title">
          <h2 id="editor-questions-title">02 · 开放问题 <small>OPEN QUESTIONS · ${draft.openQuestions.length} / 12</small></h2>
          <p class="editor-help">按顺序出现。每题需要「温暖联盟」与「中立边界」两个版本；若为人类来访者写了单独措辞，会在人类来访者时优先使用。</p>
          ${questionHtml || T('<p class="editor-help">还没有问题。至少加一个问题。</p>')}
          <button class="editor-button add-question-button" type="button" data-action="add-custom-question">＋ 添加一个问题</button>
        </section>

        <section class="editor-section" aria-labelledby="editor-prompts-title">
          <h2 id="editor-prompts-title">03 · 系统提示词 <small>SYSTEM PROMPTS</small></h2>
          <p class="editor-help">只改 AI 诊断师的提示词；人类专家模式不调用这些提示词。若使用自定义问题但保留默认提示词，{{topic}}、{{subjectLabel}} 等会自动换成你的新内容。</p>
          ${promptDefs
            .map(
              (item) => T`
            <div class="prompt-card">
              <h3>${esc(item.title)}</h3>
              <p class="prompt-help">${item.help}</p>
              <label class="field">
                <span class="field-label">提示词内容 <span class="field-note">${item.key}</span></span>
                <textarea data-prompt-field="${item.key}" rows="${item.rows}" maxlength="16000"
                  aria-label="${esc(item.title)}">${esc(prompts[item.key] ?? '')}</textarea>
              </label>
            </div>`,
            )
            .join('')}
        </section>

        <p class="editor-error" id="customize-error" role="alert" hidden></p>
        <div class="editor-actions">
          <button class="editor-button is-primary" id="save-protocol-button" type="submit">保存并启用 →</button>
          <a class="editor-button" href="#/">取消</a>
          <span class="editor-spacer"></span>
          <button class="editor-button" type="button" data-action="export-protocol">下载 JSON</button>
          <button class="editor-button" type="button" data-action="import-protocol">导入 JSON</button>
          <button class="editor-button" type="button" data-action="reset-custom-editor">载入内置内容</button>
        </div>
        <p class="editor-footnote">提示词是你的设计，不是本项目的官方量表或临床建议。自定义协议不会修改 GAD-7 / PHQ-9 的评分规则，也不会移除报告外层的非临床边界。</p>
        <input id="customize-import-file" type="file" accept="application/json,.json" hidden />
      </form>
    </div>`;
  document.title = T('自定义协议 · 硅基躺椅');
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
  if (!draft.name?.trim()) problem = T('先给这个方案起一个名字。');
  else if (!Array.isArray(draft.openQuestions) || !draft.openQuestions.length) {
    problem = T('至少保留一个问题。');
  } else {
    for (let i = 0; i < draft.openQuestions.length; i += 1) {
      const q = draft.openQuestions[i];
      if (!q.warm?.trim() || !q.neutral?.trim()) {
        problem = T`第 ${i + 1} 个问题需要同时填写「温暖联盟」和「中立边界」两个版本。`;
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
    button.textContent = T('正在保存…');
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
    showToast(T('自定义协议已启用，下一场访谈生效。'));
    location.hash = '#/';
  } catch (error) {
    state.busy = false;
    if (button) {
      button.disabled = false;
      button.textContent = original ?? T('保存并启用 →');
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
    setCustomizeError(T('这个文件不是有效的 JSON 协议文件。'));
    return;
  }
  try {
    const data = await api('/api/protocol-normalize', {
      method: 'POST',
      body: { protocolConfig: raw, lang: APP_LOCALE },
    });
    state.protocolDraft = data.protocolConfig;
    renderCustomize();
    showToast(T('已载入 JSON。确认内容后点「保存并启用」。'));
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
  showToast(T('协议 JSON 已开始下载。'));
}

function addCustomQuestion() {
  syncCustomProtocolDraftFromDom();
  const draft = state.protocolDraft;
  if (!draft) return;
  if (draft.openQuestions.length >= 12) {
    showToast(T('最多 12 个开放问题。'));
    return;
  }
  const index = draft.openQuestions.length;
  draft.openQuestions.push({
    id: `custom-${Date.now().toString(36)}-${index + 1}`,
    topic: T`新问题 ${index + 1}`,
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
    showToast(T('至少保留一个问题。'));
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
  showToast(T('已填入参考问题，你可以继续修改后再发送。'));
}

function disableCustomProtocol() {
  if (!state.customProtocol) return;
  if (
    !window.confirm(
      T('停用自定义协议，改用内置协议吗？\n浏览器里保存的自定义方案会被移除；想保留的话，请先在编辑器里下载 JSON。'),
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
    showToast(T('已改用内置协议。'));
  } else {
    showToast(T('已改用内置协议。'));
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
  if (!auto) setUpdateStatus(T('正在检查更新…'));
  try {
    const data = await api(`/api/update-check${auto ? '' : '?force=1'}`);
    if (data?.enabled === false) {
      if (!auto) setUpdateStatus(T('此部署未开启更新检查。'));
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
      if (!auto) setUpdateStatus(`${T('发现新版本')} · v${latest.replace(/^v/i, '')}`, 'available');
    } else {
      hideUpdateBanner();
      if (!auto) {
        const current = String(data?.current ?? state.meta?.version ?? '').replace(/^v/i, '');
        setUpdateStatus(`${T('已是最新版本')}${current ? ` · v${current}` : ''}`, 'ok');
      }
    }
    saveUpdatePref();
  } catch {
    if (!auto) setUpdateStatus(T('检查更新失败，请稍后再试。'), 'error');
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
    setUpdateStatus(T('已关闭启动时自动检查。'));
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
      actionEl.textContent = showing ? T('显示') : T('隐藏');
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
      if (window.confirm(T('把编辑器内容恢复为内置协议吗？尚未保存的修改会丢失。'))) {
        state.protocolDraft = cloneProtocol(state.protocolDefaults);
        renderCustomize();
        showToast(T('已载入内置协议内容；点「保存并启用」生效。'));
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
            ? T('已记住配置：API Key 将保存在这个浏览器里。')
            : T('已关闭记住：配置只保留在当前标签页。'),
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
    document.body.innerHTML = T`<div style="max-width:620px;margin:12vh auto;padding:24px;font-family:system-ui">
      <h1 style="font-family:Georgia,serif">硅基躺椅没有启动成功</h1>
      <p>${esc(error.message)}</p>
      <p>请在项目目录里运行 <code>node src/server.mjs</code>，然后访问终端显示的地址。</p></div>`;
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
