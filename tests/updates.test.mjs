import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import {
  compareVersions,
  createUpdateChecker,
  fetchLatestRelease,
  githubReleaseFeed,
  isNewerVersion,
  parseVersion,
  resolveUpdateFeed,
} from '../src/updates.mjs';
import { createAppServer } from '../src/server.mjs';

const require = createRequire(import.meta.url);
const pkg = require('../package.json');
// Use a per-process directory: other test files also use .test-tmp and may clean
// it up while this file is creating its own case directories.
const TEST_TMP_ROOT = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  '..',
  `.test-tmp-updates-${process.pid}`,
);

function release(overrides = {}) {
  return {
    tag_name: 'v9.9.9',
    name: 'Silicon Couch 9.9.9',
    html_url: 'https://github.com/666laonainaiguoma/silicon-couch/releases/tag/v9.9.9',
    published_at: '2027-01-10T00:00:00Z',
    ...overrides,
  };
}

function jsonResponse(payload, status = 200) {
  return new Response(JSON.stringify(payload), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

async function startApp(t, options = {}) {
  await fs.mkdir(TEST_TMP_ROOT, { recursive: true });
  const dataDir = await fs.mkdtemp(path.join(TEST_TMP_ROOT, 'updates-'));
  const server = await createAppServer({ dataDir, ...options });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const base = `http://127.0.0.1:${server.address().port}`;
  t.after(async () => {
    await new Promise((resolve) => server.close(resolve));
    await fs.rm(dataDir, { recursive: true, force: true });
    try {
      await fs.rmdir(TEST_TMP_ROOT);
    } catch {
      /* another test may still have a case directory open */
    }
  });
  return { base, server };
}

test('version parsing and comparison handle v-prefixes and numeric ordering', () => {
  assert.deepEqual(parseVersion('v0.7.0'), [0, 7, 0, 0]);
  assert.deepEqual(parseVersion('1.2'), [1, 2, 0, 0]);
  assert.deepEqual(parseVersion('1.2.3.4'), [1, 2, 3, 4]);
  assert.equal(parseVersion('0.8.0-beta.1'), null);
  assert.equal(parseVersion(''), null);
  assert.equal(parseVersion('latest'), null);

  assert.equal(compareVersions('0.8.0', '0.7.0'), 1);
  assert.equal(compareVersions('v0.7.0', '0.7.0'), 0);
  assert.equal(compareVersions('0.7', '0.7.0'), 0);
  assert.equal(compareVersions('0.10.0', '0.9.9'), 1);
  assert.equal(compareVersions('1.0.0', '0.99.99'), 1);
  assert.equal(compareVersions('0.7.0', '0.8.0'), -1);
  assert.equal(isNewerVersion('0.8.0', '0.7.0'), true);
  assert.equal(isNewerVersion('0.7.0', '0.7.0'), false);
  assert.equal(isNewerVersion('0.6.9', '0.7.0'), false);
  assert.throws(() => compareVersions('nope', '0.7.0'), /Invalid version/);
});

test('GitHub repository URLs map to the releases/latest API feed', () => {
  assert.equal(
    githubReleaseFeed('https://github.com/666laonainaiguoma/silicon-couch'),
    'https://api.github.com/repos/666laonainaiguoma/silicon-couch/releases/latest',
  );
  assert.equal(
    githubReleaseFeed('git+https://github.com/example/couch.git'),
    'https://api.github.com/repos/example/couch/releases/latest',
  );
  assert.equal(
    githubReleaseFeed('https://github.com/example/couch/'),
    'https://api.github.com/repos/example/couch/releases/latest',
  );
  assert.equal(githubReleaseFeed('https://gitlab.com/example/couch'), null);
  assert.equal(githubReleaseFeed('not a url'), null);
  assert.equal(githubReleaseFeed(''), null);
});

test('update feed resolution honours explicit overrides and disable switches', () => {
  const fallback = 'https://github.com/666laonainaiguoma/silicon-couch';
  assert.equal(
    resolveUpdateFeed({ env: {}, repoUrl: fallback }),
    'https://api.github.com/repos/666laonainaiguoma/silicon-couch/releases/latest',
  );
  assert.equal(
    resolveUpdateFeed({ env: { COUCH_UPDATE_FEED: 'http://127.0.0.1:4399/latest' }, repoUrl: fallback }),
    'http://127.0.0.1:4399/latest',
  );
  assert.equal(resolveUpdateFeed({ env: { COUCH_UPDATE_FEED: 'off' }, repoUrl: fallback }), null);
  assert.equal(resolveUpdateFeed({ env: { COUCH_UPDATE_CHECK: 'off', COUCH_UPDATE_FEED: 'https://example.test/latest' }, repoUrl: fallback }), null);
  assert.equal(resolveUpdateFeed({ env: { COUCH_UPDATE_FEED: 'ftp://example.test/latest' }, repoUrl: fallback }), null);
  assert.equal(resolveUpdateFeed({ env: { COUCH_UPDATE_FEED: 'https://user:pass@example.test/latest' }, repoUrl: fallback }), null);
  assert.equal(resolveUpdateFeed({ env: { COUCH_REPO_URL: 'https://example.test/couch' }, repoUrl: fallback }), null);
});

test('fetchLatestRelease asks only for public release metadata and reports newer versions', async () => {
  let seen = null;
  const fetchImpl = async (url, init) => {
    seen = { url, init };
    return jsonResponse(release());
  };
  const result = await fetchLatestRelease({
    currentVersion: '0.7.0',
    feedUrl: 'https://api.github.com/repos/666laonainaiguoma/silicon-couch/releases/latest',
    fetchImpl,
  });
  assert.equal(seen.url, 'https://api.github.com/repos/666laonainaiguoma/silicon-couch/releases/latest');
  assert.equal(seen.init.method, 'GET');
  assert.equal(seen.init.headers.accept, 'application/vnd.github+json');
  assert.equal(seen.init.headers['user-agent'], 'silicon-couch/0.7.0');
  assert.equal(seen.init.headers.authorization, undefined);
  assert.equal(seen.init.headers.cookie, undefined);
  assert.equal(seen.init.body, undefined);
  assert.ok(seen.init.signal instanceof AbortSignal);
  assert.deepEqual(result, {
    current: '0.7.0',
    latest: '9.9.9',
    hasUpdate: true,
    releaseUrl: 'https://github.com/666laonainaiguoma/silicon-couch/releases/tag/v9.9.9',
    releaseName: 'Silicon Couch 9.9.9',
    publishedAt: '2027-01-10T00:00:00Z',
  });
});

test('fetchLatestRelease reports equal and older releases without an update', async () => {
  const same = await fetchLatestRelease({
    currentVersion: '0.7.0',
    feedUrl: 'https://example.test/latest',
    fetchImpl: async () => jsonResponse(release({ tag_name: 'v0.7.0' })),
  });
  assert.equal(same.hasUpdate, false);
  assert.equal(same.latest, '0.7.0');

  const older = await fetchLatestRelease({
    currentVersion: '0.7.0',
    feedUrl: 'https://example.test/latest',
    fetchImpl: async () => jsonResponse(release({ tag_name: 'v0.6.9' })),
  });
  assert.equal(older.hasUpdate, false);
  assert.equal(older.latest, '0.6.9');
});

test('fetchLatestRelease rejects bad HTTP responses, tags, and unsafe links', async () => {
  await assert.rejects(
    fetchLatestRelease({
      currentVersion: '0.7.0',
      feedUrl: 'https://example.test/latest',
      fetchImpl: async () => jsonResponse({ message: 'rate limit' }, 403),
    }),
    /HTTP 403/,
  );
  await assert.rejects(
    fetchLatestRelease({
      currentVersion: '0.7.0',
      feedUrl: 'https://example.test/latest',
      fetchImpl: async () => jsonResponse(release({ tag_name: 'nightly' })),
    }),
    /invalid version/,
  );
  await assert.rejects(
    fetchLatestRelease({
      currentVersion: '0.7.0',
      feedUrl: 'https://example.test/latest',
      fetchImpl: async () => jsonResponse(release({ html_url: 'javascript:alert(1)' })),
    }),
    /safe HTTPS release URL/,
  );
  await assert.rejects(
    fetchLatestRelease({
      currentVersion: '0.7.0',
      feedUrl: 'https://example.test/latest',
      fetchImpl: async () => jsonResponse(release({ html_url: 'http://github.com/example/couch/releases/tag/v9.9.9' })),
    }),
    /safe HTTPS release URL/,
  );
  await assert.rejects(
    fetchLatestRelease({
      currentVersion: '0.7.0',
      feedUrl: 'https://example.test/latest',
      fetchImpl: async () => {
        throw new Error('offline');
      },
    }),
    /offline/,
  );
});

test('fetchLatestRelease times out stalled requests', async () => {
  const fetchImpl = (url, init) =>
    new Promise((resolve, reject) => {
      init.signal.addEventListener('abort', () => reject(new Error('aborted')), { once: true });
    });
  await assert.rejects(
    fetchLatestRelease({
      currentVersion: '0.7.0',
      feedUrl: 'https://example.test/latest',
      fetchImpl,
      timeoutMs: 20,
    }),
    /aborted/,
  );
});

test('createUpdateChecker caches release metadata and force bypasses the cache', async () => {
  let clock = 1000;
  let calls = 0;
  const checker = createUpdateChecker({
    currentVersion: '0.7.0',
    feedUrl: 'https://example.test/latest',
    ttlMs: 1000,
    now: () => clock,
    fetchImpl: async () => {
      calls += 1;
      return jsonResponse(release({ tag_name: `v0.8.${calls}` }));
    },
  });
  const first = await checker.check();
  assert.equal(calls, 1);
  assert.equal(first.latest, '0.8.1');
  clock += 500;
  const cached = await checker.check();
  assert.equal(calls, 1);
  assert.equal(cached.latest, '0.8.1');
  const forced = await checker.check({ force: true });
  assert.equal(calls, 2);
  assert.equal(forced.latest, '0.8.2');
  clock += 1001;
  const expired = await checker.check();
  assert.equal(calls, 3);
  assert.equal(expired.latest, '0.8.3');
});

test('concurrent checks share one upstream request and failures are not cached', async () => {
  let calls = 0;
  let releaseFirst;
  const gate = new Promise((resolve) => {
    releaseFirst = resolve;
  });
  const checker = createUpdateChecker({
    currentVersion: '0.7.0',
    feedUrl: 'https://example.test/latest',
    fetchImpl: async () => {
      calls += 1;
      await gate;
      return jsonResponse(release());
    },
  });
  const one = checker.check();
  const two = checker.check();
  releaseFirst();
  const [a, b] = await Promise.all([one, two]);
  assert.equal(calls, 1);
  assert.equal(a.latest, '9.9.9');
  assert.equal(b.latest, '9.9.9');

  let attempts = 0;
  const flaky = createUpdateChecker({
    currentVersion: '0.7.0',
    feedUrl: 'https://example.test/latest',
    fetchImpl: async () => {
      attempts += 1;
      if (attempts === 1) throw new Error('offline');
      return jsonResponse(release());
    },
  });
  await assert.rejects(flaky.check(), /offline/);
  const recovered = await flaky.check();
  assert.equal(attempts, 2);
  assert.equal(recovered.hasUpdate, true);
});

test('HTTP /api/update-check, meta flag and force parameter work end to end', async (t) => {
  let calls = 0;
  let payload = release();
  const fetchImpl = async () => {
    calls += 1;
    return jsonResponse(payload);
  };
  const { base } = await startApp(t, {
    updateFeedUrl: 'https://updates.example.test/latest',
    updateFetchImpl: fetchImpl,
  });
  const meta = await (await fetch(`${base}/api/meta`)).json();
  assert.equal(meta.version, pkg.version);
  assert.equal(meta.updateCheckEnabled, true);

  const first = await (await fetch(`${base}/api/update-check`)).json();
  assert.equal(first.enabled, true);
  assert.equal(first.current, pkg.version);
  assert.equal(first.latest, '9.9.9');
  assert.equal(first.hasUpdate, true);
  assert.equal(first.releaseUrl, release().html_url);
  assert.equal(calls, 1);

  const cached = await (await fetch(`${base}/api/update-check`)).json();
  assert.equal(cached.latest, '9.9.9');
  assert.equal(calls, 1);

  payload = release({ tag_name: `v${pkg.version}` });
  const forced = await (await fetch(`${base}/api/update-check?force=1`)).json();
  assert.equal(calls, 2);
  assert.equal(forced.latest, pkg.version);
  assert.equal(forced.hasUpdate, false);
  assert.equal(forced.releaseUrl, release().html_url);
});

test('HTTP update check returns a retryable error when the feed is down', async (t) => {
  const { base } = await startApp(t, {
    updateFeedUrl: 'https://updates.example.test/latest',
    updateFetchImpl: async () => jsonResponse({ message: 'down' }, 500),
  });
  const response = await fetch(`${base}/api/update-check`);
  assert.equal(response.status, 502);
  const data = await response.json();
  assert.equal(data.error.code, 'UPDATE_CHECK_FAILED');
  assert.equal(data.error.retryable, true);
  assert.doesNotMatch(JSON.stringify(data), /updates\.example\.test|HTTP 500/);
});

test('update checks can be disabled for self-hosted deployments', async (t) => {
  const { base } = await startApp(t, { updateFeedUrl: null });
  const meta = await (await fetch(`${base}/api/meta`)).json();
  assert.equal(meta.updateCheckEnabled, false);
  const response = await fetch(`${base}/api/update-check`);
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), { enabled: false, current: pkg.version });
});
