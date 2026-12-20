import fs from 'node:fs/promises';
import path from 'node:path';
import { AppError } from './errors.mjs';

const ID_PATTERN = /^[a-z0-9_-]{4,80}$/i;

function assertSafeId(id) {
  if (!ID_PATTERN.test(String(id ?? ''))) {
    throw new AppError('VALIDATION_ERROR', '会话编号不合法。', 400);
  }
}

/**
 * Tiny JSON-file store. One file per session, local only, no database.
 */
export class Store {
  constructor(dataDir) {
    if (!dataDir) throw new Error('Store requires a dataDir');
    this.dataDir = path.resolve(dataDir);
    this.sessionsDir = path.join(this.dataDir, 'sessions');
  }

  async init() {
    await fs.mkdir(this.sessionsDir, { recursive: true });
  }

  fileFor(id) {
    assertSafeId(id);
    return path.join(this.sessionsDir, `${id}.json`);
  }

  async list() {
    await this.init();
    let entries;
    try {
      entries = await fs.readdir(this.sessionsDir, { withFileTypes: true });
    } catch (error) {
      if (error.code === 'ENOENT') return [];
      throw error;
    }
    const sessions = [];
    for (const entry of entries) {
      if (!entry.isFile() || !entry.name.endsWith('.json')) continue;
      try {
        const text = await fs.readFile(path.join(this.sessionsDir, entry.name), 'utf8');
        const parsed = JSON.parse(text);
        if (parsed && typeof parsed === 'object' && parsed.id) sessions.push(parsed);
      } catch {
        // A malformed local file must not take the whole history down.
      }
    }
    sessions.sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)));
    return sessions;
  }

  async load(id) {
    assertSafeId(id);
    try {
      const text = await fs.readFile(this.fileFor(id), 'utf8');
      return JSON.parse(text);
    } catch (error) {
      if (error.code === 'ENOENT') throw new AppError('NOT_FOUND', '找不到这场访谈。', 404);
      throw error;
    }
  }

  async save(session) {
    await this.init();
    assertSafeId(session.id);
    const destination = this.fileFor(session.id);
    const temporary = `${destination}.${process.pid}.${Date.now()}.tmp`;
    await fs.writeFile(temporary, `${JSON.stringify(session, null, 2)}\n`, 'utf8');
    await fs.rename(temporary, destination);
    return session;
  }

  async remove(id) {
    assertSafeId(id);
    try {
      await fs.unlink(this.fileFor(id));
    } catch (error) {
      if (error.code === 'ENOENT') throw new AppError('NOT_FOUND', '找不到这场访谈。', 404);
      throw error;
    }
  }
}
