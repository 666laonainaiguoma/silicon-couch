/**
 * Regenerate examples/sample-report.md from the offline replay without
 * starting a server or needing an API key:
 *
 *   node scripts/demo.mjs
 */
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { advanceSession, createDemoSession, decorateSession } from '../src/engine.mjs';
import { renderReportMarkdown } from '../src/report.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '..');

let session = createDemoSession();
let steps = 0;
while (session.status === 'active' && steps < 100) {
  session = await advanceSession(session, {});
  steps += 1;
}
if (session.status !== 'completed') throw new Error('Offline demo did not finish');

const results = decorateSession(session).results;
const markdown = renderReportMarkdown(session);
const output = path.join(root, 'examples', 'sample-report.md');
await fs.mkdir(path.dirname(output), { recursive: true });
await fs.writeFile(output, markdown, 'utf8');
console.log(`Wrote ${path.relative(root, output)} (${steps} steps, ${session.messages.length} messages)`);
console.log(results.map((result) => `${result.name}: ${result.total}/${result.max} · ${result.band?.label}`).join('\n'));
