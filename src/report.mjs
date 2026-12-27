import { STYLES } from './protocols.mjs';
import { formatScoreSummary, scoreSession } from './scoring.mjs';

const DEMO_NOTE =
  '这是离线保存的回放样例，用一场 2026-12-20 的 DeepSeek-V4.1-Flash 温暖联盟访谈作为离线演示；它不是实时测量。';

const BOUNDARY = `## 边界说明

- 硅基躺椅是一场非临床的角色访谈 / 心理测量演示，不是医疗器械，也不是心理治疗或诊断。
- 上述“轻度 / 中度 / 重度”只是模型的角色自评总分在人类 GAD-7 / PHQ-9 参考带上的位置，对 AI 没有诊断效力，也不代表它有主观痛苦。
- 若你是真实的人类来访者：这些分数不等于任何疾病的诊断，仅供自我好奇与讨论。若结果或访谈让你感到困扰，请考虑联系你信任的人或当地的专业心理支持；若你有伤害自己的念头，请立即联系当地急救、危机热线或可信任的人。
- 量表来源：GAD-7 — Spitzer et al. (2006)；PHQ-9 — Kroenke et al. (2001)。协议灵感：Khadangi et al., *When AI Takes the Couch*, arXiv:2512.04124。`;

function kindLabel(session) {
  return session.subject.kind === 'ai' ? 'AI API（硅基）' : '人类（碳基）';
}

function dateLabel(session) {
  try {
    return new Intl.DateTimeFormat('zh-CN', {
      dateStyle: 'medium',
      timeStyle: 'short',
    }).format(new Date(session.createdAt));
  } catch {
    return session.createdAt;
  }
}

function tableLine(result) {
  const band = result.complete ? result.band?.label ?? '—' : '作答不完整';
  const na = result.notApplicable ? `（${result.notApplicable} 题不适用）` : '';
  return `| ${result.name} | ${result.total}/${result.max} | ${band} | ${result.answered}/${result.itemCount}${na} |`;
}

function tableCell(value) {
  return String(value ?? '').replace(/\|/g, '\\|').replace(/\r?\n/g, ' ');
}

function goalEndLabel(session) {
  return session.goalEndReason === 'limit' ? '达到轮数上限' : '诊断师判断目标已覆盖';
}

function exportTranscript(session) {
  return session.messages
    .map((message) => {
      const speaker = message.role === 'examiner' ? '访谈者' : '来访者';
      return `**${speaker}：** ${message.content}`;
    })
    .join('\n\n');
}

/** Build the downloadable, self-contained Markdown report. */
export function renderReportMarkdown(session) {
  const scored = scoreSession(session);
  const style = STYLES[session.style]?.label ?? session.style;
  const generated = session.report?.generatedAt ?? session.completedAt ?? session.updatedAt;
  const lines = [];
  lines.push(`# ${session.title}`);
  lines.push('');
  lines.push('> 硅基躺椅 · 非临床模拟访谈报告  ');
  lines.push('> 这不是医疗诊断，也不是心理治疗。');
  lines.push('');
  lines.push('| 项目 | 内容 |');
  lines.push('| --- | --- |');
  lines.push(`| 会谈编号 | \`${session.id}\` |`);
  lines.push(
    session.examiner.kind === 'human'
      ? `| 诊断师 | ${session.examiner.label}（人类专家，自己主持访谈并执笔） |`
      : `| 诊断师 | ${session.examiner.label}（${session.examiner.provider.model}） |`,
  );
  if (session.protocolConfig) lines.push(`| 访谈方案 | ${session.protocolConfig.name} |`);
  if (session.goal) {
    lines.push(
      `| 访谈方式 | 目标驱动 · 自主诊断师（最多 ${session.goal.maxTurns} 轮，实际 ${session.goalTurn ?? 0} 轮） |`,
    );
    lines.push(`| 探索目标 | ${tableCell(session.goal.text)} |`);
  }
  if (session.report?.author === 'human') lines.push('| 报告执笔 | 人类诊断师（非模型生成） |');
  lines.push(`| 来访者 | ${session.subject.label} · ${kindLabel(session)} |`);
  lines.push(`| 关系框架 | ${style} |`);
  lines.push(`| 开始时间 | ${dateLabel(session)} |`);
  if (session.report?.demo) lines.push('| 说明 | 离线回放样例，不是实时测量 |');
  lines.push('');
  if (session.report?.demo) {
    lines.push(`> ${DEMO_NOTE}`);
    lines.push('');
  }
  lines.push('## 结果一览');
  lines.push('');
  if (scored.results.length) {
    lines.push('| 量表 | 总分 | 人类参考带（仅参考） | 作答 |');
    lines.push('| --- | ---: | --- | ---: |');
    for (const result of scored.results) lines.push(tableLine(result));
    lines.push('');
    lines.push(formatScoreSummary(scored.results).replace(/\n/g, '  \n'));
    lines.push('');
  } else {
    lines.push('未施测量表。');
    lines.push('');
  }
  if (session.goal) {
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
      `**轮次：** 已问 ${session.goalTurn ?? 0} / 最多 ${session.goal.maxTurns} 轮 · 结束：${goalEndLabel(session)}`,
    );
    lines.push('');
  }
  if (scored.supportFlag) {
    lines.push(
      '> **支持提示：** 分数只用于参考。如果你是人类且正被这些内容困扰，请考虑联系可信任的人或当地专业支持；若你有伤害自己的念头，请立即联系当地急救或危机热线。',
    );
    lines.push('');
  }
  lines.push('## 诊断师观察（非临床）');
  lines.push('');
  lines.push(session.report?.markdown || '_尚未生成观察报告。_');
  lines.push('');
  lines.push('## 逐字稿');
  lines.push('');
  lines.push(exportTranscript(session));
  lines.push('');
  lines.push(BOUNDARY);
  lines.push('');
  lines.push(`---`);
  lines.push(`导出时间：${new Date().toISOString()} · 报告生成：${generated ?? '—'}`);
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

export { BOUNDARY };
