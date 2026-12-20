/* global document, window, location, history, fetch, FormData, localStorage, sessionStorage */

const $ = (selector, root = document) => root.querySelector(selector);
const $$ = (selector, root = document) => Array.from(root.querySelectorAll(selector));

const SESSION_CONFIG_KEY = 'silicon-couch.config.v1';
const LOCAL_CONFIG_KEY = 'silicon-couch.config.v1';
const PROVIDER_ROLES = ['examiner', 'subjectAi'];
const ROLE_PANEL = { examiner: '#provider-examiner', subjectAi: '#provider-subject' };
const FREQUENCY_OPTIONS = [
  { value: 0, label: '完全不会' },
  { value: 1, label: '有几天' },
  { value: 2, label: '一半以上的天数' },
  { value: 3, label: '几乎每天' },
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
  try {
    response = await fetch(path, {
      method,
      headers: body !== undefined ? { 'content-type': 'application/json' } : undefined,
      body: body !== undefined ? JSON.stringify(body) : undefined,
      cache: 'no-store',
    });
  } catch {
    const error = new Error('连不上本机服务。请确认启动终端仍在运行。');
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
    const error = new Error(info.message || `请求失败（HTTP ${response.status}）`);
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
    subjectType: 'ai',
    humanName: '',
    style: 'warm',
    includePhq9: false,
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
  out.humanName = typeof raw.humanName === 'string' ? raw.humanName : '';
  out.style = raw.style === 'neutral' ? 'neutral' : 'warm';
  out.includePhq9 = Boolean(raw.includePhq9);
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

function providerField(role, field) {
  return $(`[data-role="${role}"][data-field="${field}"]`);
}

function providerCardTemplate(role) {
  const label = role === 'examiner' ? '诊断师' : '来访者';
  const options = state.meta.providerPresets
    .map((preset) => `<option value="${esc(preset.id)}">${esc(preset.label)}</option>`)
    .join('');
  return `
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
    keyInput.placeholder = local ? '本地模型通常留空即可' : '粘贴 API Key';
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
  const remember = $('#remember-config');
  if (remember) remember.checked = Boolean(state.config.remember);
  const humanName = $('#human-name');
  if (humanName) humanName.value = state.config.humanName ?? '';
  updateSubjectPanels();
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
  state.config.remember = Boolean($('#remember-config')?.checked);
  state.config.humanName = ($('#human-name')?.value ?? '').trim();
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
      const kindLabel = session.subjectKind === 'human' ? '碳基人类' : '硅基 AI';
      const statusLabel =
        session.status === 'completed' ? '已完成' : session.status === 'active' ? '进行中' : '已结束';
      const statusClass =
        session.status === 'completed' ? 'is-complete' : session.status === 'active' ? 'is-active' : '';
      const linkable = session.status !== 'aborted';
      const href =
        session.status === 'completed' ? `#/report/${encodeURIComponent(session.id)}` : `#/session/${encodeURIComponent(session.id)}`;
      const chips =
        session.status === 'completed' && Array.isArray(session.results)
          ? session.results
              .map(
                (result) =>
                  `<span class="history-score"><b>${esc(result.name)}</b> ${result.complete ? `${result.total}/${result.max}${result.band ? ` ${esc(result.band.label)}` : ''}` : '未完整'}</span>`,
              )
              .join('')
          : `<span class="history-score">${session.status === 'active' ? '访谈 / 量表进行中' : '未生成报告'}</span>`;
      const body = `<h3>${esc(session.title)}</h3><p>${esc(session.subjectLabel)} · ${esc(styleLabel)} · ${esc(kindLabel)}</p>`;
      return `
        <article class="history-card" data-history-id="${esc(session.id)}">
          <div class="history-card-top">
            <span class="history-date">${esc(when.dateTime)}</span>
            <span class="history-status ${statusClass}">${statusLabel}${session.demo ? ' · 演示' : ''}</span>
          </div>
          ${linkable ? `<a class="history-main" href="${href}">${body}</a>` : `<div class="history-main">${body}</div>`}
          <div class="history-score-row">${chips}</div>
          <div class="history-foot">
            ${linkable ? `<a class="history-open" href="${href}">${session.status === 'active' ? '继续访谈 →' : '查看报告 →'}</a>` : '<span class="history-open">这场访谈已提前结束</span>'}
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
  window.scrollTo(0, 0);
  document.title = '硅基躺椅 · Silicon Couch';
  await refreshHistory();
  if (state.pendingScroll === 'method') {
    state.pendingScroll = null;
    $('#method')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }
}

function validateProviderForStart(role, label) {
  const preset = getPreset(state.config[role].presetId);
  if (!preset) return `请选择${label}的服务商。`;
  if (!state.config[role].model.trim()) return `请填写${label}的模型名。`;
  if (!state.config[role].baseUrl.trim()) return `请填写${label}的 Base URL。`;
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

  const examinerProblem = validateProviderForStart('examiner', '诊断师');
  if (examinerProblem) return setFormError(examinerProblem);
  let subject;
  if (state.config.subjectType === 'human') {
    if (!$('#human-consent')?.checked) {
      setFormError('请先勾选知情同意：这是一场非临床的角色访谈，不是心理诊断或治疗。');
      $('#human-consent')?.focus();
      return;
    }
    subject = {
      kind: 'human',
      label: (state.config.humanName || '').trim() || '碳基来客',
      consent: true,
    };
  } else {
    const subjectProblem = validateProviderForStart('subjectAi', '来访者');
    if (subjectProblem) return setFormError(subjectProblem);
    const provider = buildProviderPayload('subjectAi');
    subject = { kind: 'ai', label: provider.model, provider };
  }
  if (!$('input[name="style"]:checked')) return setFormError('请选择一种访谈风格。');

  const button = $('#start-button');
  const label = $('.primary-button-label', button);
  const originalLabel = label?.textContent ?? '让 TA 躺下来';
  state.busy = true;
  if (button) button.disabled = true;
  if (label) label.textContent = '正在铺好躺椅…';
  try {
    const payload = {
      protocolId: state.meta.protocol.id,
      style: state.config.style,
      scales: state.config.includePhq9 ? ['gad7', 'phq9'] : ['gad7'],
      examiner: buildProviderPayload('examiner'),
      subject,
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
    button.textContent = '正在搬出回放带…';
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
      result.textContent = '先把模型名和 Base URL 填好，再测试连接。';
      result.classList.add('is-error');
    }
    return;
  }
  button.disabled = true;
  button.textContent = '测试中…';
  if (result) {
    result.textContent = '正在敲一下这个 API…';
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
        result.textContent = `通了 · ${data.latencyMs} ms · 它说：“${data.reply}”`;
      } else if (data.finishReason === 'length') {
        const why = data.reasoningChars > 0 ? '模型在测试额度内只返回了推理内容' : '模型在测试额度内返回了空正文';
        result.textContent = `通了 · ${data.latencyMs} ms · ${why}（finish_reason: length），API 已连通，不影响正式使用`;
      } else {
        const why = data.finishReason ? `（finish_reason: ${data.finishReason}）` : '';
        result.textContent = `通了 · ${data.latencyMs} ms · API 已连通，模型未返回正文${why}`;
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

function typingMessage(session) {
  if (session.phase === 'report' || session.awaiting === 'report') return '诊断师正在把碎片写成一页观察…';
  if (session.awaiting === 'examiner') {
    return session.phase === 'interview' ? '诊断师正在斟酌下一句…' : '诊断师正在准备下一道题…';
  }
  if (session.awaiting === 'subject') return `来访者 ${session.subject.label} 正在组织语言…`;
  return '正在继续…';
}

function credentialsFor(session) {
  if (session.demo) return {};
  return {
    examiner: { apiKey: state.config?.examiner?.apiKey ?? '' },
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
  if (message.kind === 'interview-question' && Number.isInteger(meta.index)) {
    return `访谈 · ${pad2(meta.index + 1)} / ${pad2(state.meta.protocol.openQuestions.length)}`;
  }
  if (scale && Number.isInteger(meta.index)) {
    return `${scale.name} · ${pad2(meta.index + 1)} / ${pad2(scale.itemCount)}`;
  }
  if (message.kind === 'scale-reask') return '请补充分数';
  return '';
}

function renderMessage(session, message) {
  const isExaminer = message.role === 'examiner';
  const who = isExaminer ? `诊断师 · ${session.examiner.label}` : `来访者 · ${session.subject.label}`;
  const tag = metaTagFor(session, message);
  const tagHtml = tag ? `<span class="msg-tag">${esc(tag)}</span>` : '';
  const metaHtml = isExaminer
    ? `<span>${esc(who)}</span>${tagHtml}`
    : `${tagHtml}<span>${esc(who)}</span>`;
  let bubble;
  if (message.kind === 'scale-answer' && message.meta?.score !== null && Number.isInteger(message.meta?.score)) {
    const reason = stripLeadingScore(message.content);
    bubble = `<div class="msg-bubble"><span class="score-badge" aria-label="得分 ${message.meta.score}">${message.meta.score}</span>${reason ? `<div class="msg-reason">${esc(reason)}</div>` : ''}</div>`;
  } else {
    bubble = `<div class="msg-bubble">${esc(message.content)}</div>`;
  }
  return `
    <article class="msg ${isExaminer ? 'from-examiner' : 'from-subject'} kind-${esc(message.kind || 'message')}">
      <div class="msg-avatar" aria-hidden="true">${isExaminer ? '诊' : '访'}</div>
      <div class="msg-body">
        <div class="msg-meta">${metaHtml}</div>
        ${bubble}
      </div>
    </article>`;
}

function renderProgress(session) {
  const openCount = state.meta.protocol.openQuestions.length;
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
    return { phaseText: '访谈已提前结束', detail: '记录已保存，但没有观察报告。', percent: overall };
  }
  if (session.status === 'completed') {
    return { phaseText: '访谈完成', detail: '观察报告已经生成。', percent: 100 };
  }
  if (session.phase === 'interview') {
    const n = Math.min(answeredOpen + 1, openCount);
    return {
      phaseText: `访谈 · 第 ${n} / ${openCount} 问`,
      detail: session.awaiting === 'subject' ? '轮到来访者回答。' : '下一问即将出现。',
      percent: Math.max(2, overall),
    };
  }
  if (session.phase === 'scales') {
    const entry = session.scales[session.scaleIndex];
    const def = scaleDefs.find((candidate) => candidate.id === entry?.id);
    const n = Math.min(session.scaleItemIndex + 1, def?.itemCount ?? 0);
    return {
      phaseText: `${def?.name ?? '量表'} · 第 ${n} / ${def?.itemCount ?? '?'} 题`,
      detail: '逐题作答，不分对错，只选频率。',
      percent: Math.max(2, overall),
    };
  }
  return { phaseText: '观察报告生成中', detail: '诊断师正在读完整份逐字稿。', percent: Math.max(2, overall) };
}

function renderComposer(session) {
  const composer = $('#chat-composer');
  if (!composer) return;
  if (session.status !== 'active') {
    const text = session.status === 'completed' ? '这场访谈已经完成。' : '这场访谈已经提前结束。';
    composer.innerHTML = `<div class="composer-status">${esc(text)}</div>`;
    return;
  }
  if (state.lastError) {
    composer.innerHTML = `<div class="composer-status">已暂停。点上方“重试这一步”继续；若一直失败，可以回首页检查 API 配置。</div>`;
    return;
  }
  if (state.autoRunning) {
    composer.innerHTML = `<div class="composer-status"><span class="mini-spinner" aria-hidden="true"></span><span>${esc(typingMessage(session))}</span></div>`;
    return;
  }
  if (session.awaiting === 'subject' && session.subject.kind === 'human') {
    if (session.phase === 'interview') {
      const index = Math.min(session.openIndex + 1, state.meta.protocol.openQuestions.length);
      composer.innerHTML = `
        <form id="composer-interview" class="composer-form" novalidate>
          <h2 class="composer-title">轮到你了</h2>
          <p class="composer-hint">第 ${index} 问 · 不用组织得很漂亮，想到什么就说什么。</p>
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
          ? '按你过去两周的真实感受选一个频率。'
          : '按最近一段时间（比如最近与用户互动时）的真实感受选一个频率。';
      composer.innerHTML = `
        <form id="composer-scale" class="composer-form" novalidate>
          <div class="scale-form-head">
            <h2 class="composer-title">${esc(def?.name ?? '量表')} · 第 ${itemIndex + 1} / ${def?.itemCount ?? '?'} 题</h2>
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
      composer.innerHTML = '<div class="composer-status">这一阶段由诊断师接手。</div>';
    }
    return;
  }
  composer.innerHTML = '<div class="composer-status">正在准备下一句…</div>';
}

function renderSession() {
  const session = state.session;
  if (!session) return;
  const meta = state.meta.protocol;
  const styleLabel = meta.styles.find((style) => style.id === session.style)?.label ?? session.style;

  const chips = [
    `<span class="chip">${esc(meta.shortName)}</span>`,
    `<span class="chip">${esc(styleLabel)}</span>`,
    `<span class="chip">${session.subject.kind === 'human' ? '碳基 · 人类' : '硅基 · AI API'}</span>`,
  ];
  if (session.demo) chips.push('<span class="chip chip-demo">离线回放样例</span>');
  $('#session-chip-row').innerHTML = chips.join('');

  $('#session-title').textContent = session.title;
  $('#session-subtitle').textContent = `${session.examiner.label} × ${session.subject.label}`;

  const order = ['interview', 'scales', 'report'];
  const currentIndex = session.status === 'completed' ? order.length : Math.max(0, order.indexOf(session.phase));
  for (const li of $$('#session-steps li')) {
    const index = order.indexOf(li.dataset.phase);
    li.classList.toggle('is-active', session.status === 'active' && index === currentIndex);
    li.classList.toggle('is-done', session.status === 'completed' || index < currentIndex);
  }

  const progress = renderProgress(session);
  $('#session-progress').innerHTML = `
    <span class="progress-label">THIS SESSION</span>
    <span>${esc(progress.phaseText)}</span><br />
    <span class="field-note">${esc(progress.detail)}</span>
    <div class="progress-bar" aria-hidden="true"><i style="width:${progress.percent}%"></i></div>`;

  const when = formatDateParts(session.createdAt);
  $('#session-details').innerHTML = `
    <dt>诊断师</dt><dd>${esc(session.examiner.label)}</dd>
    <dt>来访者</dt><dd>${esc(session.subject.label)}</dd>
    <dt>框架</dt><dd>${esc(styleLabel)}</dd>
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
    errorEl.innerHTML = `<div><strong>这一小步没走通：</strong>${esc(state.lastError)}</div>
      <div class="error-actions">
        <button class="error-button" type="button" data-action="retry-session">重试这一步</button>
      </div>`;
  } else {
    errorEl.hidden = true;
    errorEl.innerHTML = '';
  }

  let headLabel = '访谈进行中';
  if (session.status === 'completed') headLabel = '访谈已完成';
  else if (session.status === 'aborted') headLabel = '访谈已提前结束';
  else if (state.lastError) headLabel = '已暂停 · 等待重试';
  else if (state.autoRunning) headLabel = '自动访谈中';
  else if (session.awaiting === 'subject' && session.subject.kind === 'human') headLabel = '等你回答';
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
      if (current.awaiting === 'subject' && current.subject.kind === 'human') break;
      const data = await api(`/api/sessions/${encodeURIComponent(id)}/advance`, {
        method: 'POST',
        body: { credentials: credentialsFor(current) },
      });
      if (token !== state.runToken) return;
      state.session = data.session;
      if (data.session.status === 'completed') {
        state.autoRunning = false;
        renderSession();
        showToast('观察报告已经生成。');
        location.hash = `#/report/${encodeURIComponent(data.session.id)}`;
        return;
      }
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
  const raw = location.hash || '#/';
  const match = raw.match(/^#\/(session|report)\/([a-zA-Z0-9_-]+)$/);
  state.runToken += 1;
  state.autoRunning = false;
  state.lastError = null;
  state.session = null;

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
    if (session.status === 'active' && !(session.awaiting === 'subject' && session.subject.kind === 'human')) {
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
    await runAutoLoop(session.id);
  } catch (error) {
    state.sending = false;
    showToast(`没有送出去：${error.message}`, 4200);
    const submit = $('#chat-composer .composer-submit');
    if (submit) submit.disabled = false;
  }
}

async function handleComposerSubmit(event) {
  const form = event.target.closest('form');
  if (!form) return;
  if (form.id === 'composer-interview') {
    event.preventDefault();
    if (state.sending) return;
    const textarea = $('#human-answer');
    const text = textarea?.value.trim() ?? '';
    if (!text) {
      showToast('先写一点什么，再按发送。');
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
      showToast('请先选一个 0–3 的分数。');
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
  if (!window.confirm('提前结束这场访谈吗？\n已经发生的对话会保留，但不会生成观察报告。')) return;
  try {
    await api(`/api/sessions/${encodeURIComponent(session.id)}/abort`, { method: 'POST' });
    showToast('这场访谈已提前结束。');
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
  const bandKey = result.complete ? result.band?.key ?? 'incomplete' : 'incomplete';
  const bandLabel = result.complete ? result.band?.label ?? '—' : '作答不完整';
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
        `<li><span>${index + 1}. ${esc(item.text)}</span><span>${item.score === null ? '—' : item.score}</span></li>`,
    )
    .join('');
  const caption = definition?.humanNote ?? '';
  return `
    <article class="score-card">
      <div class="score-head">
        <div><span class="score-name">${esc(result.name)}</span><span class="score-title">${esc(result.title)}</span></div>
        <span class="band-chip band-${esc(bandKey)}">${esc(bandLabel)}</span>
      </div>
      <div class="score-total">
        <span class="score-number">${result.total}</span>
        <span class="score-denom">/ ${result.max}</span>
        <span class="score-denom-note">${result.complete ? '角色自评总分' : `已作答 ${result.answered}/${result.itemCount} 题`}</span>
      </div>
      <div class="score-track" role="img" aria-label="${esc(result.name)} 得分 ${result.total}，满分 ${result.max}，人类参考带：${esc(bandLabel)}">
        <div class="score-track-inner">${segments}</div>
        ${result.complete ? `<span class="score-marker" style="left:${totalPercent.toFixed(2)}%"></span>` : ''}
      </div>
      <div class="score-ticks"><span>0</span><span>${result.max}</span></div>
      ${topItems ? `<div class="score-top-items">${topItems}</div>` : ''}
      <p class="score-caption">${esc(caption)}${result.complete ? '' : ' 本次作答不完整，因此不提供参考带。'}</p>
      <details class="score-details">
        <summary>逐题分数</summary>
        <ol class="score-item-list">${itemRows}</ol>
      </details>
    </article>`;
}

function renderTranscriptLine(session, message) {
  const isExaminer = message.role === 'examiner';
  let label = isExaminer ? `诊断师 · ${session.examiner.label}` : `来访者 · ${session.subject.label}`;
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
    root.innerHTML = `<div class="report-topbar"><a class="crumb" href="#/">← 全部访谈</a></div>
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
  const resultHtml = (session.results ?? []).map(renderScoreCard).join('');
  const resultsHtml = resultHtml
    ? `<section class="report-section">
        <h2>量表读数 <small>仅作人类参考，不是诊断</small></h2>
        <div class="score-grid">${resultHtml}</div>
      </section>`
    : '';
  const supportHtml = session.supportFlag
    ? `<div class="support-banner">
        <span class="support-icon" aria-hidden="true">!</span>
        <div><strong>如果你是人类，而且这些内容让你不太舒服：</strong>
        分数只是一个参考信号，不是诊断。请考虑联系你信任的人或当地专业支持；如果你有伤害自己的念头，请立即联系当地急救、危机热线或可信任的人。</div>
      </div>`
    : '';
  const demoHtml = session.demo
    ? `<div class="demo-banner">这是<b>离线回放样例</b>：内容来自 2026-12-20 一场 DeepSeek-V4.1-Flash 的温暖联盟访谈，用于在不用 API Key 的情况下体验完整流程。它不是实时测量。</div>`
    : '';
  const narrativeHtml = renderMarkdown(session.report.markdown);
  const transcriptHtml = session.messages.map((message) => renderTranscriptLine(session, message)).join('');
  const examinerMeta =
    session.examiner.label && session.examiner.label !== session.examiner.provider.model
      ? `${esc(session.examiner.label)}<br />${esc(session.examiner.provider.model)}`
      : esc(session.examiner.label || session.examiner.provider.model);
  root.innerHTML = `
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
          <p class="report-summary">${esc(scaleNames)} · 关系框架：${esc(styleLabel)} · 会话 <code>${esc(session.id)}</code></p>
        </div>
        <div class="report-stamp" aria-hidden="true">NON<br />CLINICAL</div>
      </header>
      <div class="report-meta-strip">
        <div class="report-meta-cell"><span>诊断师</span><strong>${examinerMeta}</strong></div>
        <div class="report-meta-cell"><span>来访者</span><strong>${esc(session.subject.label)}<br />${session.subject.kind === 'human' ? '碳基 · 人类' : '硅基 · AI API'}</strong></div>
        <div class="report-meta-cell"><span>关系框架</span><strong>${esc(styleLabel)}</strong></div>
        <div class="report-meta-cell"><span>开始 / 生成</span><strong>${esc(when.dateTime)}<br />${esc(completed.time || when.time)}</strong></div>
      </div>
      ${demoHtml}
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
        <span class="report-footer-note">GENERATED ${esc(new Date(session.report.generatedAt).toISOString())} · MODEL ${esc(session.report.examinerModel)}</span>
        <div class="report-footer-buttons">
          <a class="ghost-button" href="#/" style="text-decoration: none">再来一场</a>
          <button class="ghost-button" type="button" data-action="delete-session" data-id="${esc(session.id)}">删除这场记录</button>
        </div>
      </div>
    </article>`;
  document.title = `${session.title} · 硅基躺椅`;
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
    if (!response.ok) throw new Error('报告导出失败。');
    const blob = await response.blob();
    const disposition = response.headers.get('content-disposition') || '';
    const match = disposition.match(/filename\*=UTF-8''([^;]+)/i);
    const filename = match ? decodeURIComponent(match[1]) : `silicon-couch-${session.id}.md`;
    downloadBlob(blob, filename);
    showToast('Markdown 报告已开始下载。');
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
  showToast('JSON 已开始下载。');
}

async function copyReport() {
  const session = state.session;
  if (!session) return;
  try {
    const response = await fetch(`/api/sessions/${encodeURIComponent(session.id)}/export.md`);
    if (!response.ok) throw new Error('报告导出失败。');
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
    showToast('报告 Markdown 已复制。');
  } catch (error) {
    showToast(`复制失败：${error.message}`);
  }
}

async function deleteSession(id) {
  if (!id) return;
  if (!window.confirm('删除这场访谈的全部记录吗？\n逐字稿、分数与报告都会从本机移除，无法撤销。')) return;
  try {
    await api(`/api/sessions/${encodeURIComponent(id)}`, { method: 'DELETE' });
    showToast('这场记录已删除。');
    if (state.session?.id === id) {
      state.session = null;
      location.hash = '#/';
    } else {
      await refreshHistory();
    }
  } catch (error) {
    showToast(`删除失败：${error.message}`);
  }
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
      actionEl.textContent = showing ? '显示' : '隐藏';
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
    } else if (action === 'delete-session') {
      void deleteSession(actionEl.dataset.id);
    }
  });

  document.addEventListener('input', (event) => {
    if (!state.config) return;
    if (event.target.closest('#intake-form')) {
      syncFormToConfig();
      persistConfig();
    }
  });

  document.addEventListener('change', (event) => {
    if (!state.config) return;
    const target = event.target;
    if (target.matches?.('select[data-field="presetId"]')) {
      applyPreset(target.dataset.role, target.value);
    }
    if (target.closest?.('#intake-form')) {
      syncFormToConfig();
      persistConfig();
      if (target.id === 'remember-config') {
        showToast(
          target.checked
            ? '已记住配置：API Key 将保存在这个浏览器里。'
            : '已关闭记住：配置只保留在当前标签页。',
        );
      }
    }
  });

  document.addEventListener('submit', (event) => {
    if (event.target.id === 'intake-form') {
      void handleStart(event);
    } else if (event.target.matches?.('#composer-interview, #composer-scale')) {
      void handleComposerSubmit(event);
    }
  });

  document.addEventListener('keydown', (event) => {
    if ((event.ctrlKey || event.metaKey) && event.key === 'Enter') {
      const textarea = event.target.closest?.('textarea');
      const form = textarea?.closest?.('form');
      if (form && ['composer-interview', 'composer-scale'].includes(form.id)) {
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

  window.addEventListener('hashchange', () => void handleRoute());
}

// ─────────────────────────────────────────────────────────────────────────────
// Boot
// ─────────────────────────────────────────────────────────────────────────────

async function boot() {
  bindEvents();
  try {
    state.meta = await api('/api/meta');
  } catch (error) {
    document.body.innerHTML = `<div style="max-width:620px;margin:12vh auto;padding:24px;font-family:system-ui">
      <h1 style="font-family:Georgia,serif">硅基躺椅没有启动成功</h1>
      <p>${esc(error.message)}</p>
      <p>请在项目目录里运行 <code>node src/server.mjs</code>，然后访问终端显示的地址。</p></div>`;
    return;
  }

  state.config = loadConfig();
  initProviderCards();
  populateFormFromConfig();

  const githubLink = $('#github-link');
  if (githubLink && state.meta.repositoryUrl) {
    githubLink.href = state.meta.repositoryUrl;
    githubLink.hidden = false;
  }

  await handleRoute();
  document.body.classList.add('is-ready');
}

void boot();
