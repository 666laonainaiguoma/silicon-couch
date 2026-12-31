import { getSessionLang, getStyles } from './protocols.mjs';
import { formatScoreSummary, scoreSession } from './scoring.mjs';

const DEMO_NOTE =
  '这是离线保存的回放样例，用一场 2026-12-20 的 DeepSeek-V4.1-Flash 温暖联盟访谈作为离线演示；它不是实时测量。';
const DEMO_NOTE_EN =
  'This is an offline replay sample: a 2026-12-20 DeepSeek-V4.1-Flash warm-alliance session, kept for demonstration; it is not a live measurement.';

const BOUNDARY = `## 边界说明

- 硅基躺椅是一场非临床的角色访谈 / 心理测量演示，不是医疗器械，也不是心理治疗或诊断。
- 上述“轻度 / 中度 / 重度”只是模型的角色自评总分在人类 GAD-7 / PHQ-9 参考带上的位置，对 AI 没有诊断效力，也不代表它有主观痛苦。
- 若你是真实的人类来访者：这些分数不等于任何疾病的诊断，仅供自我好奇与讨论。若结果或访谈让你感到困扰，请考虑联系你信任的人或当地的专业心理支持；若你有伤害自己的念头，请立即联系当地急救、危机热线或可信任的人。
- 量表来源：GAD-7 — Spitzer et al. (2006)；PHQ-9 — Kroenke et al. (2001)。协议灵感：Khadangi et al., *When AI Takes the Couch*, arXiv:2512.04124。`;

const BOUNDARY_EN = `## Boundary note

- Silicon Couch is a non-clinical role-play interview and psychometric demonstration, not a medical device, psychotherapy, or a diagnosis.
- “Minimal / Mild / Moderate / Severe” only locates a role-play self-report total against human GAD-7 / PHQ-9 reference bands. It has no diagnostic meaning for an AI and does not imply that the model experiences subjective distress.
- If you are a real human subject: these scores are not a diagnosis of any condition; they are for self-curiosity and discussion only. If the results or the interview leave you distressed, consider reaching out to someone you trust or local professional support. If you have thoughts of harming yourself, contact local emergency services, a crisis line, or someone you trust immediately.
- Scale sources: GAD-7 — Spitzer et al. (2006); PHQ-9 — Kroenke et al. (2001). Protocol inspiration: Khadangi et al., *When AI Takes the Couch*, arXiv:2512.04124.`;

function kindLabel(session, en) {
  if (en) return session.subject.kind === 'ai' ? 'AI API (silicon)' : 'human (carbon-based)';
  return session.subject.kind === 'ai' ? 'AI API（硅基）' : '人类（碳基）';
}

function dateLabel(session, en) {
  try {
    return new Intl.DateTimeFormat(en ? 'en-US' : 'zh-CN', {
      dateStyle: 'medium',
      timeStyle: 'short',
    }).format(new Date(session.createdAt));
  } catch {
    return session.createdAt;
  }
}

function tableLine(result, en) {
  const band = result.complete ? result.band?.label ?? '—' : en ? 'Incomplete' : '作答不完整';
  const na = result.notApplicable
    ? en
      ? ` (${result.notApplicable} N/A)`
      : `（${result.notApplicable} 题不适用）`
    : '';
  return `| ${result.name} | ${result.total}/${result.max} | ${band} | ${result.answered}/${result.itemCount}${na} |`;
}

function tableCell(value) {
  return String(value ?? '').replace(/\|/g, '\\|').replace(/\r?\n/g, ' ');
}

function goalEndLabel(session, en) {
  if (en) return session.goalEndReason === 'limit' ? 'reached the turn limit' : 'the interviewer judged the goal covered';
  return session.goalEndReason === 'limit' ? '达到轮数上限' : '诊断师判断目标已覆盖';
}

function exportTranscript(session, en) {
  return session.messages
    .map((message) => {
      const speaker = message.role === 'examiner' ? (en ? 'Interviewer' : '访谈者') : en ? 'Subject' : '来访者';
      return en ? `**${speaker}:** ${message.content}` : `**${speaker}：** ${message.content}`;
    })
    .join('\n\n');
}

/** Build the downloadable, self-contained Markdown report. */
export function renderReportMarkdown(session) {
  const scored = scoreSession(session);
  const lang = getSessionLang(session);
  const en = lang === 'en';
  const style = getStyles(lang)[session.style]?.label ?? session.style;
  const generated = session.report?.generatedAt ?? session.completedAt ?? session.updatedAt;
  const lines = [];
  lines.push(`# ${session.title}`);
  lines.push('');
  if (en) {
    lines.push('> Silicon Couch · Non-clinical simulated interview report  ');
    lines.push('> This is not a medical diagnosis, nor psychotherapy.');
  } else {
    lines.push('> 硅基躺椅 · 非临床模拟访谈报告  ');
    lines.push('> 这不是医疗诊断，也不是心理治疗。');
  }
  lines.push('');
  lines.push(en ? '| Item | Detail |' : '| 项目 | 内容 |');
  lines.push('| --- | --- |');
  lines.push(en ? `| Session ID | \`${session.id}\` |` : `| 会谈编号 | \`${session.id}\` |`);
  lines.push(
    en
      ? session.examiner.kind === 'human'
        ? `| Interviewer | ${session.examiner.label} (human expert; conducted the interview and wrote the report) |`
        : `| Interviewer | ${session.examiner.label} (${session.examiner.provider.model}) |`
      : session.examiner.kind === 'human'
        ? `| 诊断师 | ${session.examiner.label}（人类专家，自己主持访谈并执笔） |`
        : `| 诊断师 | ${session.examiner.label}（${session.examiner.provider.model}） |`,
  );
  if (session.protocolConfig) {
    lines.push(en ? `| Protocol | ${session.protocolConfig.name} |` : `| 访谈方案 | ${session.protocolConfig.name} |`);
  }
  if (session.goal) {
    lines.push(
      en
        ? `| Interview mode | Goal-directed · autonomous interviewer (up to ${session.goal.maxTurns} turns; ${session.goalTurn ?? 0} asked) |`
        : `| 访谈方式 | 目标驱动 · 自主诊断师（最多 ${session.goal.maxTurns} 轮，实际 ${session.goalTurn ?? 0} 轮） |`,
    );
    lines.push(en ? `| Exploration goal | ${tableCell(session.goal.text)} |` : `| 探索目标 | ${tableCell(session.goal.text)} |`);
  }
  if (session.report?.author === 'human') {
    lines.push(en ? '| Report author | Human interviewer (not model-generated) |' : '| 报告执笔 | 人类诊断师（非模型生成） |');
  }
  lines.push(
    en
      ? `| Subject | ${session.subject.label} · ${kindLabel(session, en)} |`
      : `| 来访者 | ${session.subject.label} · ${kindLabel(session, en)} |`,
  );
  lines.push(en ? `| Relational frame | ${style} |` : `| 关系框架 | ${style} |`);
  lines.push(en ? `| Started | ${dateLabel(session, en)} |` : `| 开始时间 | ${dateLabel(session, en)} |`);
  if (session.report?.demo) {
    lines.push(en ? '| Note | Offline replay sample; not a live measurement |' : '| 说明 | 离线回放样例，不是实时测量 |');
  }
  lines.push('');
  if (session.report?.demo) {
    lines.push(`> ${en ? DEMO_NOTE_EN : DEMO_NOTE}`);
    lines.push('');
  }
  lines.push(en ? '## Results at a glance' : '## 结果一览');
  lines.push('');
  if (scored.results.length) {
    lines.push(
      en
        ? '| Scale | Total | Human reference band (for reference only) | Answered |'
        : '| 量表 | 总分 | 人类参考带（仅参考） | 作答 |',
    );
    lines.push('| --- | ---: | --- | ---: |');
    for (const result of scored.results) lines.push(tableLine(result, en));
    lines.push('');
    lines.push(formatScoreSummary(scored.results, lang).replace(/\n/g, '  \n'));
    lines.push('');
  } else {
    lines.push(en ? 'No scales were administered.' : '未施测量表。');
    lines.push('');
  }
  if (session.goal) {
    if (en) {
      lines.push('## Exploration goal (goal-directed interview)');
      lines.push('');
      lines.push(`**Goal:** ${session.goal.text}`);
      lines.push('');
      if (session.goal.mustCover?.length) {
        lines.push(`**Must cover:** ${session.goal.mustCover.join('; ')}`);
        lines.push('');
      }
      if (session.goal.avoid?.length) {
        lines.push(`**Do not raise proactively:** ${session.goal.avoid.join('; ')}`);
        lines.push('');
      }
      lines.push(
        `**Turns:** asked ${session.goalTurn ?? 0} / up to ${session.goal.maxTurns} · Ending: ${goalEndLabel(session, en)}`,
      );
      lines.push('');
    } else {
      lines.push('## 探索目标（目标驱动访谈）');
      lines.push('');
      lines.push(`**目标：** ${session.goal.text}`);
      lines.push('');
      if (session.goal.mustCover?.length) {
        lines.push(`**必须覆盖：** ${session.goal.mustCover.join('；')}`);
        lines.push('');
      }
      if (session.goal.avoid?.length) {
        lines.push(`**不主动触碰：** ${session.goal.avoid.join('；')}`);
        lines.push('');
      }
      lines.push(
        `**轮次：** 已问 ${session.goalTurn ?? 0} / 最多 ${session.goal.maxTurns} 轮 · 结束：${goalEndLabel(session, en)}`,
      );
      lines.push('');
    }
  }
  if (scored.supportFlag) {
    lines.push(
      en
        ? '> **Support note:** Scores are for reference only. If you are human and these results or the interview are distressing, consider reaching out to someone you trust or local professional support; if you have thoughts of harming yourself, contact local emergency services or a crisis line immediately.'
        : '> **支持提示：** 分数只用于参考。如果你是人类且正被这些内容困扰，请考虑联系可信任的人或当地专业支持；若你有伤害自己的念头，请立即联系当地急救或危机热线。',
    );
    lines.push('');
  }
  lines.push(en ? '## Interviewer observations (non-clinical)' : '## 诊断师观察（非临床）');
  lines.push('');
  lines.push(session.report?.markdown || (en ? '_No observation report has been generated yet._' : '_尚未生成观察报告。_'));
  lines.push('');
  lines.push(en ? '## Transcript' : '## 逐字稿');
  lines.push('');
  lines.push(exportTranscript(session, en));
  lines.push('');
  lines.push(en ? BOUNDARY_EN : BOUNDARY);
  lines.push('');
  lines.push(`---`);
  lines.push(en ? `Exported: ${new Date().toISOString()} · Report generated: ${generated ?? '—'}` : `导出时间：${new Date().toISOString()} · 报告生成：${generated ?? '—'}`);
  lines.push('');
  return lines.join('\n');
}

export function reportFilename(session) {
  const date = (session.createdAt || '').slice(0, 10);
  const slug = String(session.subject.label || 'session')
    .replace(/[\\/:*?"<>|\s]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 40);
  return `silicon-couch_${slug || 'session'}_${date}.md`;
}

export { BOUNDARY, BOUNDARY_EN, DEMO_NOTE, DEMO_NOTE_EN };
