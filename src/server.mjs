import http from 'node:http';
import fs from 'node:fs/promises';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { Store } from './store.mjs';
import {
  abortSession,
  advanceSession,
  createDemoSession,
  createSession,
  decorateSession,
  examinerMessageSession,
  finishExpertInterview,
  normalizeProviderConfig,
  replySession,
  submitExaminerReport,
  summarizeSession,
} from './engine.mjs';
import { ProviderError, getProviderPresets, testProvider } from './providers.mjs';
import {
  getDefaultProtocolConfig,
  getProtocolInfo,
  normalizeCustomProtocolConfig,
  normalizeLocale,
} from './protocols.mjs';
import { renderReportMarkdown, reportFilename } from './report.mjs';
import { AppError } from './errors.mjs';
import { createUpdateChecker, resolveUpdateFeed } from './updates.mjs';

const require = createRequire(import.meta.url);
const pkg = require('../package.json');
const PACKAGE_REPOSITORY_URL = (() => {
  const raw = typeof pkg.repository === 'string' ? pkg.repository : pkg.repository?.url;
  return raw ? raw.replace(/^git\+/, '').replace(/\.git$/, '') : null;
})();

const __filename = fileURLToPath(import.meta.url);
const ROOT = path.resolve(path.dirname(__filename), '..');
const PUBLIC_DIR = path.join(ROOT, 'public');

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.svg': 'image/svg+xml; charset=utf-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.ico': 'image/x-icon',
  '.json': 'application/json; charset=utf-8',
  '.txt': 'text/plain; charset=utf-8',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
};

const BASE_HEADERS = {
  'x-content-type-options': 'nosniff',
  'referrer-policy': 'no-referrer',
  'permissions-policy': 'camera=(), microphone=(), geolocation=()',
  'x-frame-options': 'DENY',
};

const CSP =
  "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; font-src 'self' data:; connect-src 'self'; base-uri 'none'; frame-ancestors 'none'; form-action 'self'";

const DEFAULT_ALLOWED_HOSTNAMES = ['127.0.0.1', 'localhost', '::1'];

function normalizeHostnameToken(value) {
  return String(value ?? '')
    .trim()
    .toLowerCase()
    .replace(/^\[|\]$/g, '')
    .replace(/\.$/, '');
}

function hostnameFromHostHeader(hostHeader) {
  const raw = String(hostHeader ?? '').trim().toLowerCase();
  if (!raw) return '';
  if (raw.startsWith('[')) {
    const closing = raw.indexOf(']');
    return closing > 0 ? normalizeHostnameToken(raw.slice(0, closing + 1)) : '';
  }
  return normalizeHostnameToken(raw.split(':')[0]);
}

function buildAllowedHostnames(options = {}) {
  const allowed = new Set(DEFAULT_ALLOWED_HOSTNAMES);
  for (const name of options.allowedHostnames ?? []) allowed.add(normalizeHostnameToken(name));
  if (!options.allowedHostnames) {
    for (const name of String(process.env.COUCH_ALLOWED_HOSTS ?? '').split(',')) {
      if (name.trim()) allowed.add(normalizeHostnameToken(name));
    }
    // A non-wildcard HOST is a legitimate name for this server. Wildcard
    // binds require COUCH_ALLOWED_HOSTS (or an explicit option) instead.
    const envHost = normalizeHostnameToken(process.env.HOST ?? '');
    if (envHost && !['0.0.0.0', '::'].includes(envHost)) allowed.add(envHost);
  }
  return allowed;
}

function isAllowedHost(req, allowedHostnames) {
  const hostname = hostnameFromHostHeader(req.headers.host);
  return Boolean(hostname) && allowedHostnames.has(hostname);
}

function isTrustedOrigin(req) {
  const origin = req.headers.origin;
  if (origin) {
    try {
      const parsed = new URL(origin);
      if (parsed.host.toLowerCase() !== String(req.headers.host ?? '').toLowerCase()) return false;
    } catch {
      return false;
    }
  }
  const fetchSite = req.headers['sec-fetch-site'];
  if (fetchSite && !['same-origin', 'none'].includes(String(fetchSite).toLowerCase())) return false;
  return true;
}

function sendJson(res, status, payload) {
  const body = JSON.stringify(payload);
  res.writeHead(status, {
    ...BASE_HEADERS,
    'content-type': 'application/json; charset=utf-8',
    'cache-control': 'no-store',
    'content-length': Buffer.byteLength(body),
  });
  res.end(body);
}

function sendError(res, error) {
  if (res.headersSent) {
    res.destroy();
    return;
  }
  if (error instanceof AppError) {
    sendJson(res, error.status, {
      error: {
        code: error.code,
        message: error.message,
        retryable: Boolean(error.extra?.retryable),
        ...(error.extra?.role ? { role: error.extra.role } : {}),
      },
    });
    return;
  }
  console.error('[silicon-couch] unexpected error:', error?.stack ?? error);
  sendJson(res, 500, {
    error: {
      code: 'INTERNAL_ERROR',
      message:
        res.locale === 'en'
          ? 'Internal server error. Try again, or check the log in the server terminal.'
          : '服务器内部错误。请重试，或查看启动终端里的日志。',
    },
  });
}

async function readJson(req, limit = 1_500_000) {
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > limit) throw new AppError('BODY_TOO_LARGE', '请求内容太大了。', 413);
    chunks.push(chunk);
  }
  if (!size) return {};
  const contentType = String(req.headers['content-type'] ?? '').toLowerCase();
  if (!contentType.includes('application/json')) {
    throw new AppError('UNSUPPORTED_MEDIA_TYPE', '请用 Content-Type: application/json 发送请求体。', 415);
  }
  const text = Buffer.concat(chunks).toString('utf8');
  try {
    const parsed = JSON.parse(text);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      throw new Error('not an object');
    }
    return parsed;
  } catch {
    throw new AppError('INVALID_JSON', '请求体必须是 JSON 对象。');
  }
}

async function serveStatic(req, res, pathname) {
  if (req.method !== 'GET' && req.method !== 'HEAD') {
    res.writeHead(405, { ...BASE_HEADERS, allow: 'GET, HEAD' });
    res.end('Method Not Allowed');
    return;
  }
  let requested = pathname === '/' ? '/index.html' : pathname;
  if (pathname === '/en' || pathname === '/en/') requested = '/index.en.html';
  try {
    requested = decodeURIComponent(requested);
  } catch {
    res.writeHead(400, BASE_HEADERS);
    res.end('Bad Request');
    return;
  }
  const filePath = path.resolve(PUBLIC_DIR, `.${requested}`);
  if (filePath !== PUBLIC_DIR && !filePath.startsWith(PUBLIC_DIR + path.sep)) {
    res.writeHead(403, BASE_HEADERS);
    res.end('Forbidden');
    return;
  }
  let stat;
  try {
    stat = await fs.stat(filePath);
  } catch {
    stat = null;
  }
  if (!stat || !stat.isFile()) {
    res.writeHead(404, { ...BASE_HEADERS, 'content-type': 'text/plain; charset=utf-8' });
    res.end('Not Found');
    return;
  }
  const data = await fs.readFile(filePath);
  const ext = path.extname(filePath).toLowerCase();
  const type = MIME[ext] || 'application/octet-stream';
  const headers = {
    ...BASE_HEADERS,
    'content-type': type,
    'content-length': data.length,
    'cache-control': 'no-cache',
  };
  if (ext === '.html') headers['content-security-policy'] = CSP;
  res.writeHead(200, headers);
  res.end(req.method === 'HEAD' ? undefined : data);
}

function parseSessionSubroute(pathname) {
  const match = pathname.match(/^\/api\/sessions\/([^/]+)(?:\/([^/]+))?$/);
  if (!match) return null;
  return { id: decodeURIComponent(match[1]), action: match[2] ?? null };
}

export async function createAppServer(options = {}) {
  const dataDir = options.dataDir || process.env.COUCH_DATA_DIR || path.join(ROOT, 'data');
  const store = options.store || new Store(dataDir);
  await store.init();
  const updateFeedUrl =
    options.updateFeedUrl === undefined
      ? resolveUpdateFeed({ env: process.env, repoUrl: PACKAGE_REPOSITORY_URL })
      : options.updateFeedUrl
        ? String(options.updateFeedUrl)
        : null;
  const updateChecker = updateFeedUrl
    ? createUpdateChecker({
        currentVersion: pkg.version,
        feedUrl: updateFeedUrl,
        fetchImpl: options.updateFetchImpl,
        timeoutMs: options.updateTimeoutMs,
        ttlMs: options.updateCacheTtlMs,
        now: options.updateNow,
      })
    : null;
  const allowedHostnames = buildAllowedHostnames(options);
  const deps = {};
  if (options.fetchImpl) deps.fetchImpl = options.fetchImpl;
  if (options.timeoutMs) deps.timeoutMs = options.timeoutMs;
  const locks = new Set();

  async function withLock(id, fn) {
    if (locks.has(id)) {
      throw new AppError('SESSION_BUSY', '这场访谈正在处理中，请稍等片刻。', 409, { retryable: true });
    }
    locks.add(id);
    try {
      return await fn();
    } finally {
      locks.delete(id);
    }
  }

  async function handleApi(req, res, url) {
    const { pathname } = url;
    const method = req.method || 'GET';

    if (pathname === '/api/health' && method === 'GET') {
      sendJson(res, 200, { ok: true, name: 'silicon-couch', version: pkg.version, time: new Date().toISOString() });
      return;
    }

    if (pathname === '/api/update-check' && method === 'GET') {
      if (!updateChecker) {
        sendJson(res, 200, { enabled: false, current: pkg.version });
        return;
      }
      const force = /^(1|true|yes)$/i.test(String(url.searchParams.get('force') ?? ''));
      try {
        const result = await updateChecker.check({ force });
        sendJson(res, 200, { enabled: true, ...result });
      } catch {
        throw new AppError('UPDATE_CHECK_FAILED', '检查更新失败，请稍后再试。', 502, { retryable: true });
      }
      return;
    }

    if (pathname === '/api/meta' && method === 'GET') {
      const lang = normalizeLocale(url.searchParams.get('lang'));
      sendJson(res, 200, {
        name: lang === 'en' ? 'Silicon Couch' : '硅基躺椅',
        nameEn: 'Silicon Couch',
        version: pkg.version,
        protocol: getProtocolInfo(lang),
        providerPresets: getProviderPresets(lang),
        repositoryUrl: process.env.COUCH_REPO_URL || PACKAGE_REPOSITORY_URL,
        updateCheckEnabled: Boolean(updateChecker),
        limits: { maxTurns: 30 },
      });
      return;
    }

    if (pathname === '/api/protocol-defaults' && method === 'GET') {
      const lang = normalizeLocale(url.searchParams.get('lang'));
      sendJson(res, 200, { protocolConfig: getDefaultProtocolConfig(lang) });
      return;
    }

    if (pathname === '/api/protocol-normalize' && method === 'POST') {
      const body = await readJson(req);
      const lang = normalizeLocale(body.lang ?? req.headers['x-couch-lang']);
      const protocolConfig = normalizeCustomProtocolConfig(body.protocolConfig ?? body, { lang });
      sendJson(res, 200, { protocolConfig });
      return;
    }

    if (pathname === '/api/sessions' && method === 'GET') {
      const sessions = await store.list();
      sendJson(res, 200, { sessions: sessions.map(summarizeSession) });
      return;
    }

    if (pathname === '/api/sessions' && method === 'POST') {
      const body = await readJson(req);
      const session = createSession(body);
      await store.save(session);
      sendJson(res, 201, { session: decorateSession(session) });
      return;
    }

    if (pathname === '/api/sessions/demo' && method === 'POST') {
      const session = createDemoSession();
      await store.save(session);
      sendJson(res, 201, { session: decorateSession(session) });
      return;
    }

    if (pathname === '/api/test-provider' && method === 'POST') {
      const body = await readJson(req);
      const lang = normalizeLocale(req.headers['x-couch-lang']);
      let safe;
      try {
        safe = normalizeProviderConfig(body.provider);
      } catch (error) {
        if (error instanceof AppError) {
          sendJson(res, 400, { error: { code: error.code, message: error.message } });
          return;
        }
        throw error;
      }
      const provider = { ...safe, apiKey: String(body.provider?.apiKey ?? '') };
      try {
        const result = await testProvider(provider, deps, lang);
        sendJson(res, 200, { ok: true, ...result });
      } catch (error) {
        if (error instanceof ProviderError) {
          sendJson(res, 502, {
            error: {
              code: 'UPSTREAM_ERROR',
              message: lang === 'en' ? `Connection test failed: ${error.message}` : `连接测试失败：${error.message}`,
              retryable: Boolean(error.retryable),
              role: 'test',
            },
          });
          return;
        }
        throw error;
      }
      return;
    }

    const subroute = parseSessionSubroute(pathname);
    if (subroute) {
      const { id, action } = subroute;

      if (!action && method === 'GET') {
        const session = await store.load(id);
        sendJson(res, 200, { session: decorateSession(session) });
        return;
      }

      if (!action && method === 'DELETE') {
        await store.remove(id);
        sendJson(res, 200, { ok: true });
        return;
      }

      if (action === 'advance' && method === 'POST') {
        const body = await readJson(req);
        const next = await withLock(id, async () => {
          const session = await store.load(id);
          if (session.status !== 'active') return session;
          const updated = await advanceSession(session, body.credentials ?? {}, deps);
          await store.save(updated);
          return updated;
        });
        sendJson(res, 200, { session: decorateSession(next) });
        return;
      }

      if (action === 'reply' && method === 'POST') {
        const body = await readJson(req);
        const next = await withLock(id, async () => {
          const session = await store.load(id);
          const updated = replySession(session, body);
          await store.save(updated);
          return updated;
        });
        sendJson(res, 200, { session: decorateSession(next) });
        return;
      }

      if (action === 'examiner-message' && method === 'POST') {
        const body = await readJson(req);
        const next = await withLock(id, async () => {
          const session = await store.load(id);
          const updated = examinerMessageSession(session, body);
          await store.save(updated);
          return updated;
        });
        sendJson(res, 200, { session: decorateSession(next) });
        return;
      }

      if (action === 'finish-interview' && method === 'POST') {
        const next = await withLock(id, async () => {
          const session = await store.load(id);
          const updated = finishExpertInterview(session);
          await store.save(updated);
          return updated;
        });
        sendJson(res, 200, { session: decorateSession(next) });
        return;
      }

      if (action === 'examiner-report' && method === 'POST') {
        const body = await readJson(req);
        const next = await withLock(id, async () => {
          const session = await store.load(id);
          const updated = submitExaminerReport(session, body);
          await store.save(updated);
          return updated;
        });
        sendJson(res, 200, { session: decorateSession(next) });
        return;
      }

      if (action === 'abort' && method === 'POST') {
        const next = await withLock(id, async () => {
          const session = await store.load(id);
          const updated = abortSession(session);
          await store.save(updated);
          return updated;
        });
        sendJson(res, 200, { session: decorateSession(next) });
        return;
      }

      if (action === 'export.md' && method === 'GET') {
        const session = await store.load(id);
        if (!session.report) {
          throw new AppError('REPORT_NOT_READY', '这场访谈还没有生成报告。', 409);
        }
        const markdown = renderReportMarkdown(session);
        const filename = reportFilename(session);
        const body = Buffer.from(markdown, 'utf8');
        res.writeHead(200, {
          ...BASE_HEADERS,
          'content-type': 'text/markdown; charset=utf-8',
          'content-disposition': `attachment; filename="silicon-couch-report.md"; filename*=UTF-8''${encodeURIComponent(filename)}`,
          'content-length': body.length,
          'cache-control': 'no-store',
        });
        res.end(body);
        return;
      }
    }

    throw new AppError('NOT_FOUND', '找不到这个 API。', 404);
  }

  const server = http.createServer(async (req, res) => {
    let url;
    try {
      url = new URL(req.url, 'http://localhost');
    } catch {
      sendJson(res, 400, { error: { code: 'BAD_REQUEST', message: '无效的请求地址。' } });
      return;
    }
    res.locale = normalizeLocale(req.headers['x-couch-lang']);
    try {
      if (!isAllowedHost(req, allowedHostnames)) {
        sendJson(res, 403, {
          error: {
            code: 'HOST_NOT_ALLOWED',
            message: '这个 Host 不在允许列表中。请用 http://127.0.0.1:4317 或 http://localhost:4317 访问。',
          },
        });
        return;
      }
      const mutating = !['GET', 'HEAD', 'OPTIONS'].includes(String(req.method ?? 'GET').toUpperCase());
      if (mutating && !isTrustedOrigin(req)) {
        sendJson(res, 403, {
          error: { code: 'ORIGIN_NOT_ALLOWED', message: '拒绝跨站请求。请从硅基躺椅页面本身发起操作。' },
        });
        return;
      }
      if (url.pathname.startsWith('/api/')) await handleApi(req, res, url);
      else await serveStatic(req, res, url.pathname);
    } catch (error) {
      sendError(res, error);
    }
  });

  server.store = store;
  server.root = ROOT;
  return server;
}

async function main() {
  const host = process.env.HOST || '127.0.0.1';
  const port = Number(process.env.PORT || 4317);
  const server = await createAppServer();
  server.on('error', (error) => {
    if (error.code === 'EADDRINUSE') {
      console.error(`端口 ${port} 已被占用。请换一个端口：PORT=4318 node src/server.mjs`);
    } else {
      console.error(error);
    }
    process.exitCode = 1;
  });
  server.listen(port, host, () => {
    const shownHost = host === '0.0.0.0' || host === '::' ? 'localhost' : host;
    console.log('');
    console.log('  SILICON COUCH · 硅基躺椅');
    console.log(`  http://${shownHost}:${port}`);
    console.log('');
    console.log('  非临床模拟访谈台。Ctrl+C 结束。');
    console.log('');
  });
}

const isMain = process.argv[1] && pathToFileURL(path.resolve(process.argv[1])).href === import.meta.url;
if (isMain) {
  await main();
}
