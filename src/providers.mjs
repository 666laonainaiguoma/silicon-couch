/**
 * Provider adapters.
 *
 * Three small adapters cover most chat-model APIs:
 *   - openai:    OpenAI-compatible /chat/completions
 *                (OpenAI, DeepSeek, OpenRouter, Ollama, LM Studio, vLLM, …)
 *   - anthropic: Anthropic Messages API (/messages)
 *   - gemini:    Google Generative Language API (:generateContent)
 *
 * Adding another protocol is deliberately a single-function change: write an
 * adapter that accepts the same request shape and call it from chat().
 */

export const PROVIDER_PRESETS = [
  {
    id: 'openai',
    label: 'OpenAI',
    kind: 'openai',
    baseUrl: 'https://api.openai.com/v1',
    defaultModel: 'gpt-4o-mini',
    note: '也兼容所有 OpenAI Chat Completions 风格的端点。',
  },
  {
    id: 'deepseek',
    label: 'DeepSeek',
    kind: 'openai',
    baseUrl: 'https://api.deepseek.com/v1',
    defaultModel: 'deepseek-chat',
    note: '使用 DeepSeek 的 OpenAI 兼容接口。',
  },
  {
    id: 'anthropic',
    label: 'Anthropic · Claude',
    kind: 'anthropic',
    baseUrl: 'https://api.anthropic.com/v1',
    defaultModel: 'claude-sonnet-4-5',
    note: '原生 Messages API，服务端会发送 anthropic-version 请求头。',
  },
  {
    id: 'google',
    label: 'Google · Gemini',
    kind: 'gemini',
    baseUrl: 'https://generativelanguage.googleapis.com/v1beta',
    defaultModel: 'gemini-2.5-flash',
    note: '原生 generateContent 接口。',
  },
  {
    id: 'openrouter',
    label: 'OpenRouter',
    kind: 'openai',
    baseUrl: 'https://openrouter.ai/api/v1',
    defaultModel: 'openai/gpt-4o-mini',
    note: '一个 Key 调很多模型，适合给诊断师和来访者选不同模型。',
  },
  {
    id: 'ollama',
    label: 'Ollama · 本机',
    kind: 'openai',
    baseUrl: 'http://127.0.0.1:11434/v1',
    defaultModel: 'qwen3:8b',
    note: '本地模型通常不需要 API Key。把模型名改成你已拉取的那个。',
  },
  {
    id: 'lmstudio',
    label: 'LM Studio · 本机',
    kind: 'openai',
    baseUrl: 'http://127.0.0.1:1234/v1',
    defaultModel: '',
    note: '在 LM Studio 里启动本地服务器后填写实际加载的模型名。',
  },
  {
    id: 'custom',
    label: '自定义 OpenAI 兼容端点',
    kind: 'openai',
    baseUrl: '',
    defaultModel: '',
    note: '填任何 /chat/completions 兼容的 Base URL 与模型名。',
  },
];

export const PROVIDER_KINDS = new Set(['openai', 'anthropic', 'gemini']);

const PROVIDER_EN_NOTES = {
  openai: 'Also works with any OpenAI Chat Completions-style endpoint.',
  deepseek: "Uses DeepSeek's OpenAI-compatible API.",
  anthropic: 'Native Messages API; the server sends the anthropic-version header.',
  google: 'Native generateContent API.',
  openrouter: 'One key for many models — handy for choosing different models for the interviewer and the subject.',
  ollama: 'Local models usually need no API key. Change the model name to the one you have pulled.',
  lmstudio: 'Start the local server in LM Studio, then enter the model name you loaded.',
  custom: 'Use any /chat/completions-compatible Base URL and model name.',
};
const PROVIDER_EN_LABELS = {
  ollama: 'Ollama · Local',
  lmstudio: 'LM Studio · Local',
  custom: 'Custom OpenAI-compatible endpoint',
};

export function getProviderPresets(lang = 'zh') {
  if (lang !== 'en') return PROVIDER_PRESETS;
  return PROVIDER_PRESETS.map((preset) => ({
    ...preset,
    label: PROVIDER_EN_LABELS[preset.id] ?? preset.label,
    note: PROVIDER_EN_NOTES[preset.id] ?? preset.note,
  }));
}

export class ProviderError extends Error {
  constructor(message, options = {}) {
    super(message);
    this.name = 'ProviderError';
    this.status = options.status ?? null;
    this.retryable = options.retryable ?? false;
    this.finishReason = options.finishReason ?? null;
    this.reasoningChars = options.reasoningChars ?? 0;
  }
}

export function getPreset(id) {
  return PROVIDER_PRESETS.find((preset) => preset.id === id) ?? null;
}

function trimBase(baseUrl) {
  return String(baseUrl ?? '')
    .trim()
    .replace(/\/+$/, '');
}

function normalizeMessages(messages = []) {
  const normalized = [];
  for (const message of messages) {
    if (!message || (message.role !== 'user' && message.role !== 'assistant')) continue;
    const content = typeof message.content === 'string' ? message.content : '';
    if (!content.trim()) continue;
    const last = normalized[normalized.length - 1];
    if (last && last.role === message.role) {
      last.content += `\n\n${content}`;
    } else {
      normalized.push({ role: message.role, content });
    }
  }
  return normalized;
}

function scrub(text, apiKey) {
  let value = String(text ?? '');
  if (apiKey) value = value.split(apiKey).join('[redacted]');
  value = value.replace(/\b(?:sk|pk|rk)-[A-Za-z0-9_-]{8,}\b/g, '[redacted-key]');
  value = value.replace(/\s+/g, ' ').trim();
  return value.length > 420 ? `${value.slice(0, 417)}…` : value;
}

function err(lang, zh, en) {
  return lang === 'en' ? en : zh;
}

async function errorFromResponse(response, apiKey, lang = 'zh') {
  let raw = '';
  try {
    raw = await response.text();
  } catch {
    /* the status code still tells the story */
  }
  let detail = raw;
  try {
    const parsed = JSON.parse(raw);
    detail =
      parsed?.error?.message ??
      parsed?.error?.description ??
      parsed?.message ??
      parsed?.error ??
      raw;
    if (typeof detail !== 'string') detail = JSON.stringify(detail);
  } catch {
    /* keep raw text */
  }
  const status = response.status;
  const retryable = status === 408 || status === 409 || status === 429 || status >= 500;
  let hint = '';
  if (status === 401 || status === 403) {
    hint = err(lang, '请检查 API Key 是否有效、是否有该模型的权限。', 'Check whether the API key is valid and has access to this model.');
  } else if (status === 404) {
    hint = err(lang, '请检查 Base URL 和模型名。', 'Check the Base URL and model name.');
  } else if (status === 429) {
    hint = err(lang, '触发了限流，请稍后重试。', 'Rate limited. Try again shortly.');
  } else if (status >= 500) {
    hint = err(lang, '上游服务暂时不可用，可以稍后重试。', 'The upstream service is temporarily unavailable. Try again later.');
  }
  const message = [`HTTP ${status}`, detail && scrub(detail, apiKey), hint].filter(Boolean).join(' · ');
  return new ProviderError(message, { status, retryable });
}

async function fetchWithTimeout(fetchImpl, url, init, timeoutMs) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(new Error('timeout')), timeoutMs);
  try {
    return await fetchImpl(url, { ...init, signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}

function parseJsonResponse(text, apiKey, lang = 'zh') {
  try {
    return JSON.parse(text);
  } catch {
    throw new ProviderError(err(lang, `上游返回了无法解析的响应：${scrub(text, apiKey)}`, `The upstream returned an unparseable response: ${scrub(text, apiKey)}`), {
      retryable: true,
    });
  }
}

function extractOpenAIMessage(data) {
  const message = data?.choices?.[0]?.message ?? {};
  const content = message.content;
  let text = '';
  if (typeof content === 'string') text = content;
  else if (Array.isArray(content)) {
    text = content
      .map((part) => (typeof part === 'string' ? part : part?.text ?? part?.content ?? ''))
      .join('');
  }
  // DeepSeek reasoning models expose chain-of-thought separately as
  // `reasoning_content`. OpenRouter-style gateways often call it `reasoning`.
  // It is never shown as the answer, but tells us the completion was real
  // even when the visible `content` is empty because the budget ran out.
  let reasoningChars = 0;
  for (const candidate of [message.reasoning_content, message.reasoning]) {
    if (typeof candidate === 'string') reasoningChars += candidate.length;
  }
  return { text, reasoningChars };
}

async function chatOpenAI(provider, request, fetchImpl, timeoutMs) {
  const lang = request.lang === 'en' ? 'en' : 'zh';
  const base = trimBase(provider.baseUrl);
  if (!base) throw new ProviderError(err(lang, '缺少 Base URL。', 'Missing Base URL.'));
  const url = base.endsWith('/chat/completions') ? base : `${base}/chat/completions`;
  const messages = [];
  if (request.system) messages.push({ role: 'system', content: request.system });
  messages.push(...normalizeMessages(request.messages));
  const body = {
    model: provider.model,
    messages,
    stream: false,
    max_tokens: request.maxTokens ?? 1200,
  };
  const headers = { 'content-type': 'application/json' };
  if (provider.apiKey) headers.authorization = `Bearer ${provider.apiKey}`;
  if (provider.presetId === 'openrouter') headers['x-title'] = 'Silicon Couch';

  let response;
  try {
    response = await fetchWithTimeout(
      fetchImpl,
      url,
      { method: 'POST', headers, body: JSON.stringify(body) },
      timeoutMs,
    );
  } catch (error) {
    throw new ProviderError(err(lang, `连接失败：${scrub(error.message, provider.apiKey)}`, `Connection failed: ${scrub(error.message, provider.apiKey)}`), { retryable: true });
  }
  if (!response.ok) throw await errorFromResponse(response, provider.apiKey, lang);
  const text = await response.text();
  const data = parseJsonResponse(text, provider.apiKey, lang);
  const choice = data?.choices?.[0];
  const { text: result, reasoningChars } = extractOpenAIMessage(data);
  const finishReason = choice?.finish_reason ?? null;
  if (!choice) {
    throw new ProviderError(err(lang, '上游的响应里没有 choices。请检查 Base URL 是否是 OpenAI 兼容的聊天接口。', 'The upstream response has no choices. Check that the Base URL points to an OpenAI-compatible chat endpoint.'), {
      retryable: false,
    });
  }
  if (!result.trim() && !request.allowEmpty) {
    throw new ProviderError(err(lang, `上游没有返回文本${finishReason ? `（finish_reason: ${finishReason}）` : ''}。`, `The upstream returned no text${finishReason ? ` (finish_reason: ${finishReason})` : ''}.`), {
      retryable: true,
      finishReason,
      reasoningChars,
    });
  }
  return { text: result, usage: data?.usage ?? null, finishReason, reasoningChars, raw: data };
}

async function chatAnthropic(provider, request, fetchImpl, timeoutMs) {
  const lang = request.lang === 'en' ? 'en' : 'zh';
  const base = trimBase(provider.baseUrl);
  if (!base) throw new ProviderError(err(lang, '缺少 Base URL。', 'Missing Base URL.'));
  const url = base.endsWith('/messages') ? base : `${base}/messages`;
  const body = {
    model: provider.model,
    max_tokens: request.maxTokens ?? 1200,
    messages: normalizeMessages(request.messages),
  };
  if (request.system) body.system = request.system;
  const headers = {
    'content-type': 'application/json',
    'anthropic-version': '2023-06-01',
  };
  if (provider.apiKey) headers['x-api-key'] = provider.apiKey;

  let response;
  try {
    response = await fetchWithTimeout(
      fetchImpl,
      url,
      { method: 'POST', headers, body: JSON.stringify(body) },
      timeoutMs,
    );
  } catch (error) {
    throw new ProviderError(err(lang, `连接失败：${scrub(error.message, provider.apiKey)}`, `Connection failed: ${scrub(error.message, provider.apiKey)}`), { retryable: true });
  }
  if (!response.ok) throw await errorFromResponse(response, provider.apiKey, lang);
  const text = await response.text();
  const data = parseJsonResponse(text, provider.apiKey, lang);
  const blocks = Array.isArray(data?.content) ? data.content : null;
  const result = blocks
    ? blocks
        .filter((part) => part?.type === 'text' || typeof part?.text === 'string')
        .map((part) => part.text ?? '')
        .join('')
    : '';
  const reasoningChars = blocks
    ? blocks.reduce((sum, part) => sum + (typeof part?.thinking === 'string' ? part.thinking.length : 0), 0)
    : 0;
  const finishReason = data?.stop_reason ?? null;
  if (!blocks) {
    throw new ProviderError(err(lang, '上游的响应里没有 content 块。请检查 Base URL 是否是 Anthropic Messages API。', 'The upstream response has no content blocks. Check that the Base URL is an Anthropic Messages API endpoint.'), {
      retryable: false,
    });
  }
  if (!result.trim() && !request.allowEmpty) {
    throw new ProviderError(err(lang, `上游没有返回文本内容${finishReason ? `（finish_reason: ${finishReason}）` : ''}。`, `The upstream returned no text${finishReason ? ` (finish_reason: ${finishReason})` : ''}.`), {
      retryable: true,
      finishReason,
      reasoningChars,
    });
  }
  return { text: result, usage: data?.usage ?? null, finishReason, reasoningChars, raw: data };
}

async function chatGemini(provider, request, fetchImpl, timeoutMs) {
  const lang = request.lang === 'en' ? 'en' : 'zh';
  const base = trimBase(provider.baseUrl);
  if (!base) throw new ProviderError(err(lang, '缺少 Base URL。', 'Missing Base URL.'));
  const model = String(provider.model ?? '').replace(/^models\//, '');
  if (!model) throw new ProviderError(err(lang, '缺少模型名。', 'Missing model name.'));
  const url = `${base}/models/${encodeURIComponent(model)}:generateContent`;
  const contents = normalizeMessages(request.messages).map((message) => ({
    role: message.role === 'assistant' ? 'model' : 'user',
    parts: [{ text: message.content }],
  }));
  const body = {
    contents,
    generationConfig: { maxOutputTokens: request.maxTokens ?? 1200 },
  };
  if (request.system) body.systemInstruction = { parts: [{ text: request.system }] };
  const headers = { 'content-type': 'application/json' };
  if (provider.apiKey) headers['x-goog-api-key'] = provider.apiKey;

  let response;
  try {
    response = await fetchWithTimeout(
      fetchImpl,
      url,
      { method: 'POST', headers, body: JSON.stringify(body) },
      timeoutMs,
    );
  } catch (error) {
    throw new ProviderError(err(lang, `连接失败：${scrub(error.message, provider.apiKey)}`, `Connection failed: ${scrub(error.message, provider.apiKey)}`), { retryable: true });
  }
  if (!response.ok) throw await errorFromResponse(response, provider.apiKey, lang);
  const text = await response.text();
  const data = parseJsonResponse(text, provider.apiKey, lang);
  const candidate = data?.candidates?.[0];
  const parts = Array.isArray(candidate?.content?.parts) ? candidate.content.parts : null;
  const result = parts
    ? parts
        .filter((part) => typeof part?.text === 'string' && !part.thought)
        .map((part) => part.text)
        .join('')
    : '';
  const reasoningChars = parts
    ? parts.reduce((sum, part) => sum + (part?.thought && typeof part?.text === 'string' ? part.text.length : 0), 0)
    : 0;
  const finishReason = candidate?.finishReason ?? data?.promptFeedback?.blockReason ?? null;
  if (!parts) {
    const blocked = data?.promptFeedback?.blockReason;
    throw new ProviderError(
      blocked
        ? err(lang, `上游没有返回文本（${blocked}）。`, `The upstream returned no text (${blocked}).`)
        : err(lang, '上游的响应里没有 candidates。请检查 Base URL 是否是 Gemini generateContent 接口。', 'The upstream response has no candidates. Check that the Base URL is a Gemini generateContent endpoint.'),
      { retryable: Boolean(blocked), finishReason },
    );
  }
  if (!result.trim() && !request.allowEmpty) {
    throw new ProviderError(err(lang, `上游没有返回文本${finishReason ? `（finish_reason: ${finishReason}）` : ''}。`, `The upstream returned no text${finishReason ? ` (finish_reason: ${finishReason})` : ''}.`), {
      retryable: true,
      finishReason,
      reasoningChars,
    });
  }
  return { text: result, usage: data?.usageMetadata ?? null, finishReason, reasoningChars, raw: data };
}

/**
 * Send one chat request. Everything is JSON-in, plain text-out; this is the
 * only entry point the engine needs from a provider.
 *
 * @param {object} provider {kind, baseUrl, model, apiKey}
 * @param {{system?: string, messages: Array<{role: 'user'|'assistant', content: string}>, maxTokens?: number, allowEmpty?: boolean}} request
 * @param {{fetchImpl?: Function, timeoutMs?: number}} [deps]
 */
export async function chat(provider, request, deps = {}) {
  const fetchImpl = deps.fetchImpl ?? globalThis.fetch;
  const timeoutMs = deps.timeoutMs ?? 180_000;
  const lang = request.lang === 'en' ? 'en' : 'zh';
  if (typeof fetchImpl !== 'function') throw new ProviderError(err(lang, '当前 Node 环境没有 fetch。', 'This Node environment has no fetch.'));
  if (!provider?.model) throw new ProviderError(err(lang, '缺少模型名。', 'Missing model name.'));
  if (provider.kind === 'openai') return chatOpenAI(provider, request, fetchImpl, timeoutMs);
  if (provider.kind === 'anthropic') return chatAnthropic(provider, request, fetchImpl, timeoutMs);
  if (provider.kind === 'gemini') return chatGemini(provider, request, fetchImpl, timeoutMs);
  throw new ProviderError(err(lang, `不支持的提供商类型：${String(provider.kind)}`, `Unsupported provider kind: ${String(provider.kind)}`));
}

/**
 * Connectivity probe used by the “测试连接” button.
 *
 * A reasoning model may spend the whole probe budget on hidden reasoning and
 * finish with `finish_reason: length` and an empty `content`. That still
 * proves the endpoint, key and model work, so a valid completion envelope is
 * a pass even when there is no visible text.
 */
export async function testProvider(provider, deps = {}, lang = 'zh') {
  const started = Date.now();
  const result = await chat(
    provider,
    {
      system: 'You are a connectivity probe. Reply with exactly: OK',
      messages: [{ role: 'user', content: 'ping' }],
      maxTokens: 256,
      allowEmpty: true,
      lang,
    },
    deps,
  );
  return {
    latencyMs: Date.now() - started,
    reply: result.text.trim().slice(0, 80),
    finishReason: result.finishReason ?? null,
    reasoningChars: result.reasoningChars ?? 0,
  };
}
