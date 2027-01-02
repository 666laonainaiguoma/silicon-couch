/**
 * Lightweight release checking for Silicon Couch.
 *
 * The app only asks GitHub Releases (or an operator-configured release feed)
 * for the latest public version and a link. Nothing is downloaded or executed,
 * and no session data, API key or usage event is sent. Automatic checks are
 * client-side opt-out and at most once per day; the server caches release
 * metadata briefly so several tabs do not hammer the feed.
 */

export const UPDATE_FETCH_TIMEOUT_MS = 6000;
export const UPDATE_CACHE_TTL_MS = 10 * 60 * 1000;

/** Parse a plain numeric release version (v0.7.0, 0.7, 1.2.3.4). No pre-releases. */
export function parseVersion(value) {
  const raw = String(value ?? '').trim().replace(/^v/i, '');
  const match = raw.match(/^(\d+)(?:\.(\d+))?(?:\.(\d+))?(?:\.(\d+))?$/);
  if (!match) return null;
  return [Number(match[1]), Number(match[2] ?? 0), Number(match[3] ?? 0), Number(match[4] ?? 0)];
}

/** Compare two versions; returns -1, 0 or 1. Throws on invalid input. */
export function compareVersions(a, b) {
  const left = parseVersion(a);
  const right = parseVersion(b);
  if (!left || !right) throw new TypeError('Invalid version');
  for (let index = 0; index < Math.max(left.length, right.length); index += 1) {
    const difference = (left[index] ?? 0) - (right[index] ?? 0);
    if (difference !== 0) return difference > 0 ? 1 : -1;
  }
  return 0;
}

export function isNewerVersion(latest, current) {
  return compareVersions(latest, current) > 0;
}

/** Derive the GitHub Releases API feed from a GitHub repository URL. */
export function githubReleaseFeed(repoUrl) {
  let url;
  try {
    url = new URL(String(repoUrl ?? '').trim().replace(/^git\+/, ''));
  } catch {
    return null;
  }
  if (url.protocol !== 'https:' || url.hostname.toLowerCase() !== 'github.com') return null;
  const parts = url.pathname.replace(/\/+$/, '').replace(/\.git$/i, '').split('/').filter(Boolean);
  if (parts.length < 2) return null;
  const [owner, repo] = parts;
  if (!/^[A-Za-z0-9_.-]+$/.test(owner) || !/^[A-Za-z0-9_.-]+$/.test(repo)) return null;
  return `https://api.github.com/repos/${owner}/${repo}/releases/latest`;
}

/**
 * Resolve the update feed from the environment.
 *   COUCH_UPDATE_CHECK=off            disable update checks entirely
 *   COUCH_UPDATE_FEED=<http(s) URL>   use another release feed (or "off")
 * Otherwise derive it from COUCH_REPO_URL / the package repository URL.
 */
export function resolveUpdateFeed({ env = {}, repoUrl = '' } = {}) {
  if (env.COUCH_UPDATE_CHECK !== undefined && /^(off|0|false|no)$/i.test(String(env.COUCH_UPDATE_CHECK).trim())) {
    return null;
  }
  const override = String(env.COUCH_UPDATE_FEED ?? '').trim();
  if (override) {
    if (/^(off|0|false|no)$/i.test(override)) return null;
    try {
      const url = new URL(override);
      if (url.protocol !== 'https:' && url.protocol !== 'http:') return null;
      if (url.username || url.password) return null;
      return url.toString();
    } catch {
      return null;
    }
  }
  return githubReleaseFeed(env.COUCH_REPO_URL || repoUrl);
}

function safeReleaseUrl(value) {
  try {
    const url = new URL(String(value ?? ''));
    if (url.protocol !== 'https:') return null;
    if (url.username || url.password) return null;
    return url.toString();
  } catch {
    return null;
  }
}

/**
 * Fetch the latest public release and compare it with the running version.
 * Returns { current, latest, hasUpdate, releaseUrl, releaseName, publishedAt }.
 * Throws on network, HTTP, parsing or validation failures.
 */
export async function fetchLatestRelease({
  currentVersion,
  feedUrl,
  fetchImpl = globalThis.fetch,
  timeoutMs = UPDATE_FETCH_TIMEOUT_MS,
} = {}) {
  if (typeof fetchImpl !== 'function') throw new TypeError('fetch is unavailable');
  if (!feedUrl) throw new Error('Update feed is not configured');
  const current = String(currentVersion ?? '').trim().replace(/^v/i, '');
  if (!parseVersion(current)) throw new Error('Current version is invalid');

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  let payload;
  try {
    const response = await fetchImpl(feedUrl, {
      method: 'GET',
      redirect: 'follow',
      signal: controller.signal,
      headers: {
        accept: 'application/vnd.github+json',
        'user-agent': `silicon-couch/${current}`,
        'x-github-api-version': '2022-11-28',
      },
    });
    if (!response || !response.ok) {
      throw new Error(`Update feed returned HTTP ${response?.status ?? 'unknown'}`);
    }
    payload = await response.json();
  } finally {
    clearTimeout(timer);
  }

  const tag = typeof payload?.tag_name === 'string' ? payload.tag_name.trim() : '';
  const latest = tag.replace(/^v/i, '');
  if (!parseVersion(latest)) throw new Error('Update feed returned an invalid version tag');
  const result = {
    current,
    latest,
    hasUpdate: compareVersions(latest, current) > 0,
    releaseUrl: safeReleaseUrl(payload?.html_url),
    releaseName: typeof payload?.name === 'string' ? payload.name.slice(0, 200) : '',
    publishedAt: typeof payload?.published_at === 'string' ? payload.published_at : null,
  };
  if (result.hasUpdate && !result.releaseUrl) throw new Error('Update feed returned no safe HTTPS release URL');
  return result;
}

/**
 * Wrap fetchLatestRelease with a small in-memory cache and in-flight
 * deduplication. `force: true` bypasses the cache (used by manual checks).
 */
export function createUpdateChecker({
  currentVersion,
  feedUrl,
  fetchImpl = globalThis.fetch,
  timeoutMs = UPDATE_FETCH_TIMEOUT_MS,
  ttlMs = UPDATE_CACHE_TTL_MS,
  now = Date.now,
} = {}) {
  let cache = null;
  let inflight = null;
  async function refresh() {
    if (!inflight) {
      inflight = fetchLatestRelease({ currentVersion, feedUrl, fetchImpl, timeoutMs })
        .then((value) => {
          cache = { at: now(), value };
          return value;
        })
        .finally(() => {
          inflight = null;
        });
    }
    return inflight;
  }
  return {
    async check({ force = false } = {}) {
      if (!force && cache && now() - cache.at < ttlMs) return cache.value;
      return refresh();
    },
    clearCache() {
      cache = null;
    },
  };
}
