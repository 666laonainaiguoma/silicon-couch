/**
 * Canvas renderer for the Silicon Couch share card (1080 × 1350, 4:5).
 *
 * Everything is drawn locally: the paper, the typography, the score band, the
 * quote, the QR matrix and the little couch illustration (public/couch.svg).
 * No network request is needed beyond loading that same-origin SVG.
 */

import { createQrMatrix } from './share-card.mjs';

const W = 1080;
const H = 1350;

const FONTS = {
  serif: '"Noto Serif SC", "Songti SC", "STSong", "SimSun", Georgia, "Times New Roman", serif',
  sans: '"Noto Sans SC", "PingFang SC", "Segoe UI", "Microsoft YaHei", sans-serif',
  mono: '"Cascadia Mono", "SFMono-Regular", Consolas, "Liberation Mono", monospace',
};

const C = {
  paper: '#f1eadc',
  paperSoft: '#f8f3e8',
  ink: '#1d1e19',
  inkSoft: '#47463e',
  muted: '#766e60',
  rule: 'rgba(29, 30, 25, 0.22)',
  accent: '#d4552b',
  accentDeep: '#a23b1c',
  goldSoft: '#f3dfb1',
  panel: '#1d1e19',
};

const BAND = {
  minimal: { bar: '#b7cbb5', chipBg: '#dbe7d6', chipFg: '#315d4d' },
  mild: { bar: '#e4c364', chipBg: '#f8ecc4', chipFg: '#7d5b10' },
  moderate: { bar: '#dd9961', chipBg: '#fbe3d1', chipFg: '#a4481c' },
  'moderately-severe': { bar: '#cc7355', chipBg: '#f6d8ce', chipFg: '#8d2b1a' },
  severe: { bar: '#b84a32', chipBg: '#f6d8ce', chipFg: '#8d2b1a' },
  incomplete: { bar: '#9b9487', chipBg: '#e6dcc9', chipFg: '#47463e' },
};

const LAYOUT = {
  left: 72,
  right: 1008,
  headerHairline: 132,
  heroEyebrowBaseline: 188,
  heroTop: 210,
  heroWidth: 598,
  heroSizes: [70, 64, 58, 54, 50, 46, 42, 38, 34],
  sublineGap: 15,
  illustration: { x: 690, y: 186, width: 318, height: 159 },
  score: { x: 72, y: 414, w: 936, h: 274, r: 30, padX: 40 },
  quoteKickerBaseline: 732,
  quoteTop: 760,
  quoteTextX: 104,
  quoteMaxWidth: 900,
  quoteMaxHeight: 270,
  bottomRule: 1100,
  ctaTop: 1122,
  qr: { x: 838, y: 1118, size: 170 },
  footerBaseline: 1334,
};

const FALLBACK_IMAGE = { width: 680, height: 340 };
const couchImages = new Map();

function loadCouchImage(src) {
  if (typeof Image === 'undefined') return Promise.resolve(null);
  if (couchImages.has(src)) return couchImages.get(src);
  const promise = new Promise((resolve) => {
    const image = new Image();
    image.onload = () => resolve(image);
    image.onerror = () => resolve(null);
    image.src = src;
  });
  couchImages.set(src, promise);
  return promise;
}

function fontSpec(size, weight = 400, family = 'sans', style = 'normal') {
  return `${style} ${weight} ${size}px ${FONTS[family] ?? FONTS.sans}`;
}

function setFont(ctx, size, weight = 400, family = 'sans', style = 'normal') {
  ctx.font = fontSpec(size, weight, family, style);
}

function roundRectPath(ctx, x, y, width, height, radius) {
  const r = Math.min(radius, width / 2, height / 2);
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.lineTo(x + width - r, y);
  ctx.quadraticCurveTo(x + width, y, x + width, y + r);
  ctx.lineTo(x + width, y + height - r);
  ctx.quadraticCurveTo(x + width, y + height, x + width - r, y + height);
  ctx.lineTo(x + r, y + height);
  ctx.quadraticCurveTo(x, y + height, x, y + height - r);
  ctx.lineTo(x, y + r);
  ctx.quadraticCurveTo(x, y, x + r, y);
  ctx.closePath();
}

function fillRoundRect(ctx, x, y, width, height, radius, fill) {
  roundRectPath(ctx, x, y, width, height, radius);
  ctx.fillStyle = fill;
  ctx.fill();
}

function strokeRoundRect(ctx, x, y, width, height, radius, stroke, lineWidth = 1.5) {
  roundRectPath(ctx, x, y, width, height, radius);
  ctx.strokeStyle = stroke;
  ctx.lineWidth = lineWidth;
  ctx.stroke();
}

function measureText(ctx, text, tracking = 0) {
  const chars = Array.from(String(text ?? ''));
  if (!chars.length) return 0;
  if (!tracking) return ctx.measureText(chars.join('')).width;
  let width = 0;
  for (const ch of chars) width += ctx.measureText(ch).width + tracking;
  return width - tracking;
}

function drawText(ctx, text, x, y, options = {}) {
  const {
    size = 24,
    weight = 400,
    family = 'sans',
    style = 'normal',
    color = C.ink,
    align = 'left',
    baseline = 'alphabetic',
    tracking = 0,
  } = options;
  setFont(ctx, size, weight, family, style);
  ctx.fillStyle = color;
  ctx.textBaseline = baseline;
  const chars = Array.from(String(text ?? ''));
  if (!tracking) {
    ctx.textAlign = align;
    ctx.fillText(chars.join(''), x, y);
    ctx.textAlign = 'left';
    return measureText(ctx, chars.join(''));
  }
  const width = measureText(ctx, chars.join(''), tracking);
  let cursor = align === 'center' ? x - width / 2 : align === 'right' ? x - width : x;
  ctx.textAlign = 'left';
  for (const ch of chars) {
    ctx.fillText(ch, cursor, y);
    cursor += ctx.measureText(ch).width + tracking;
  }
  return width;
}

function truncateToWidth(ctx, text, maxWidth, tracking = 0) {
  const chars = Array.from(String(text ?? ''));
  if (measureText(ctx, chars.join(''), tracking) <= maxWidth) return chars.join('');
  while (chars.length > 1) {
    chars.pop();
    const candidate = `${chars.join('').replace(/[\s，,、；;：:]+$/, '')}…`;
    if (measureText(ctx, candidate, tracking) <= maxWidth) return candidate;
  }
  return '…';
}

function fitSingleLine(ctx, text, options = {}) {
  const {
    maxWidth,
    sizes,
    weight = 400,
    family = 'sans',
    style = 'normal',
    tracking = 0,
  } = options;
  const value = String(text ?? '');
  let chosen = sizes[sizes.length - 1];
  for (const size of sizes) {
    setFont(ctx, size, weight, family, style);
    if (measureText(ctx, value, tracking) <= maxWidth) {
      chosen = size;
      break;
    }
  }
  setFont(ctx, chosen, weight, family, style);
  const fitted = truncateToWidth(ctx, value, maxWidth, tracking);
  return { size: chosen, text: fitted, width: measureText(ctx, fitted, tracking) };
}

const CJK_RE = /[\u2e80-\u9fff\uf900-\ufaff\uff00-\uffef]/;
const CLOSING_RE = /^[，。、；：！？）」』”’…,.!?;:)\]}%]+$/;
const OPENING_RE = /^[“‘「『（(【《〈]$/;

/**
 * Greedy line wrapping with small typographic touches: keep Latin words
 * together, allow CJK breaks between characters, and avoid a line that starts
 * with closing punctuation. Returns null when a single unbreakable token is
 * wider than the box and breakLongWords is false.
 */
function wrapParagraph(ctx, normalized, maxWidth, tracking, breakLongWords) {
  const tokens = [];
  let word = '';
  const flushWord = () => {
    if (word) {
      tokens.push(word);
      word = '';
    }
  };
  for (const ch of Array.from(normalized)) {
    if (ch === ' ') {
      flushWord();
      tokens.push(' ');
    } else if (CJK_RE.test(ch)) {
      flushWord();
      tokens.push(ch);
    } else {
      word += ch;
    }
  }
  flushWord();

  // Keep closing punctuation with the character before it and opening
  // punctuation with the character after it, so a wrapped line never starts
  // with a stray ” or ， (or ends with a dangling “).
  for (let i = 1; i < tokens.length; i += 1) {
    if (CLOSING_RE.test(tokens[i]) && tokens[i - 1] !== ' ') {
      tokens[i - 1] += tokens[i];
      tokens.splice(i, 1);
      i -= 1;
    }
  }
  for (let i = tokens.length - 2; i >= 0; i -= 1) {
    if (OPENING_RE.test(tokens[i]) && tokens[i + 1] !== ' ') {
      tokens[i] += tokens[i + 1];
      tokens.splice(i + 1, 1);
    }
  }

  const lines = [];
  let line = '';
  const pushLine = () => {
    const trimmed = line.replace(/\s+$/, '');
    if (trimmed) lines.push(trimmed);
    line = '';
  };
  for (const token of tokens) {
    if (token === ' ') {
      if (line && !line.endsWith(' ')) line += ' ';
      continue;
    }
    const candidate = line + token;
    const candidateWidth = measureText(ctx, candidate.replace(/\s+$/, ''), tracking);
    if (candidateWidth <= maxWidth || !line.trim()) {
      if (measureText(ctx, token, tracking) > maxWidth && !line.trim()) {
        if (!breakLongWords) return null;
        for (const ch of Array.from(token)) {
          if (line && measureText(ctx, line + ch, tracking) > maxWidth) pushLine();
          line += ch;
        }
      } else {
        line = candidate;
      }
    } else if (CLOSING_RE.test(token) && measureText(ctx, candidate, tracking) <= maxWidth + 26) {
      line = candidate;
      pushLine();
    } else {
      pushLine();
      line = token;
    }
  }
  pushLine();
  return lines;
}

function wrapLines(ctx, text, maxWidth, { tracking = 0, breakLongWords = true } = {}) {
  const paragraphs = String(text ?? '').replace(/\r\n?/g, '\n').split('\n');
  const all = [];
  for (const paragraph of paragraphs) {
    const normalized = paragraph.replace(/\s+/g, ' ').trim();
    if (!normalized) continue;
    const lines = wrapParagraph(ctx, normalized, maxWidth, tracking, breakLongWords);
    if (lines === null) return null;
    all.push(...lines);
  }
  return all;
}

function fitBlock(ctx, text, options = {}) {
  const {
    maxWidth,
    maxLines,
    sizes,
    weight = 400,
    family = 'sans',
    style = 'normal',
    lineHeightRatio = 1.4,
    maxHeight = Infinity,
    breakLongWords = true,
  } = options;
  const value = String(text ?? '');
  let last = null;
  for (const size of sizes) {
    setFont(ctx, size, weight, family, style);
    const lines = wrapLines(ctx, value, maxWidth, { breakLongWords });
    const lineHeight = Math.round(size * lineHeightRatio);
    if (lines && lines.length <= maxLines && lines.length * lineHeight <= maxHeight) {
      return { size, lines, lineHeight, height: lines.length * lineHeight };
    }
  }
  // Fall back to the smallest size, breaking long words if necessary.
  const size = sizes[sizes.length - 1];
  setFont(ctx, size, weight, family, style);
  const lineHeight = Math.round(size * lineHeightRatio);
  let lines = wrapLines(ctx, value, maxWidth, { breakLongWords: true }) ?? [];
  if (!lines.length) lines = [''];
  const allowed = lines.slice(0, maxLines);
  if (lines.length > maxLines) {
    let tail = allowed[allowed.length - 1];
    while (tail.length > 1 && measureText(ctx, `${tail}…`) > maxWidth) tail = tail.slice(0, -1);
    allowed[allowed.length - 1] = `${tail.replace(/[\s，,、；;：:]+$/, '')}…`;
  }
  last = { size, lines: allowed, lineHeight, height: allowed.length * lineHeight };
  return last;
}

function drawBlock(ctx, block, x, y, { color = C.ink, align = 'left' } = {}) {
  ctx.fillStyle = color;
  ctx.textAlign = align;
  ctx.textBaseline = 'top';
  block.lines.forEach((line, index) => {
    ctx.fillText(line, x, y + index * block.lineHeight);
  });
  ctx.textAlign = 'left';
}

function drawFittedLine(ctx, text, x, y, options = {}) {
  const fitted = fitSingleLine(ctx, text, options);
  drawText(ctx, fitted.text, x, y, {
    size: fitted.size,
    weight: options.weight,
    family: options.family,
    style: options.style,
    color: options.color,
    align: options.align,
    baseline: options.baseline,
    tracking: options.tracking,
  });
  return fitted;
}

function seededRandom(seed) {
  let state = seed >>> 0;
  return () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return state / 4294967296;
  };
}

function drawBackground(ctx) {
  ctx.fillStyle = C.paper;
  ctx.fillRect(0, 0, W, H);

  const glow = ctx.createRadialGradient(150, -120, 20, 150, -120, 930);
  glow.addColorStop(0, 'rgba(255, 250, 238, 0.72)');
  glow.addColorStop(1, 'rgba(255, 250, 238, 0)');
  ctx.fillStyle = glow;
  ctx.fillRect(0, 0, W, H);

  const shade = ctx.createLinearGradient(0, H - 320, 0, H);
  shade.addColorStop(0, 'rgba(29, 30, 25, 0)');
  shade.addColorStop(1, 'rgba(29, 30, 25, 0.055)');
  ctx.fillStyle = shade;
  ctx.fillRect(0, H - 320, W, 320);

  // Deterministic paper grain so repeat exports are byte-for-byte stable.
  const random = seededRandom(0x5c0ac4);
  for (let i = 0; i < 2400; i += 1) {
    const alpha = 0.018 + random() * 0.04;
    ctx.fillStyle = `rgba(29, 30, 25, ${alpha.toFixed(3)})`;
    const size = random() > 0.82 ? 1.7 : 1.1;
    ctx.fillRect(random() * W, random() * H, size, size);
  }
}

function drawBrandMark(ctx, x, y) {
  ctx.fillStyle = C.ink;
  roundRectPath(ctx, x, y + 7, 45, 24, 12);
  ctx.fill();
  ctx.strokeStyle = C.ink;
  ctx.lineWidth = 4.2;
  ctx.lineCap = 'round';
  ctx.beginPath();
  ctx.moveTo(x + 11, y + 30);
  ctx.lineTo(x + 11, y + 39);
  ctx.moveTo(x + 34, y + 30);
  ctx.lineTo(x + 34, y + 39);
  ctx.stroke();
  ctx.fillStyle = C.paper;
  ctx.beginPath();
  ctx.arc(x + 13.5, y + 17, 2.4, 0, Math.PI * 2);
  ctx.arc(x + 31.5, y + 17, 2.4, 0, Math.PI * 2);
  ctx.fill();
  ctx.strokeStyle = C.paper;
  ctx.lineWidth = 2.5;
  ctx.beginPath();
  ctx.moveTo(x + 15.5, y + 24);
  ctx.lineTo(x + 29.5, y + 24);
  ctx.stroke();
}

function drawHeader(ctx, model) {
  drawBrandMark(ctx, LAYOUT.left, 55);
  drawText(ctx, model.copy.brandName, 130, 82, {
    size: 31,
    weight: 800,
    family: 'serif',
    color: C.ink,
  });
  drawText(ctx, model.copy.brandLatin, 131, 105, {
    size: 11,
    weight: 700,
    color: C.inkSoft,
    tracking: 2.3,
  });

  drawFittedLine(ctx, model.reportKicker, LAYOUT.right, 74, {
    maxWidth: 560,
    sizes: [15, 14, 13, 12],
    weight: 700,
    color: C.inkSoft,
    align: 'right',
    tracking: 2.0,
  });
  drawFittedLine(ctx, model.date, LAYOUT.right, 104, {
    maxWidth: 320,
    sizes: [20, 19, 18, 17],
    weight: 700,
    color: C.ink,
    align: 'right',
    tracking: 1.4,
  });

  ctx.fillStyle = C.rule;
  ctx.fillRect(LAYOUT.left, LAYOUT.headerHairline, LAYOUT.right - LAYOUT.left, 1.5);
  ctx.fillStyle = C.accent;
  ctx.fillRect(LAYOUT.left, LAYOUT.headerHairline - 1.5, 56, 4);
}

function drawIllustration(ctx, image) {
  if (!image) return;
  const box = LAYOUT.illustration;
  const ratio = image.naturalWidth && image.naturalHeight
    ? image.naturalWidth / image.naturalHeight
    : FALLBACK_IMAGE.width / FALLBACK_IMAGE.height;
  let width = box.width;
  let height = width / ratio;
  if (height > box.height) {
    height = box.height;
    width = height * ratio;
  }
  const x = box.x + (box.width - width) / 2;
  const y = box.y + (box.height - height) / 2;
  ctx.save();
  ctx.globalAlpha = 0.97;
  ctx.drawImage(image, x, y, width, height);
  ctx.restore();
}

function drawHero(ctx, model, image) {
  // Eyebrow: orange square + tracked caps.
  ctx.fillStyle = C.accent;
  ctx.fillRect(LAYOUT.left, LAYOUT.heroEyebrowBaseline - 14, 9, 9);
  drawFittedLine(ctx, model.intervieweeLine, LAYOUT.left + 18, LAYOUT.heroEyebrowBaseline, {
    maxWidth: LAYOUT.heroWidth,
    sizes: [19, 18, 17, 16],
    weight: 700,
    color: C.accentDeep,
    tracking: 2.1,
  });

  const name = fitBlock(ctx, model.modelName, {
    maxWidth: LAYOUT.heroWidth,
    maxLines: 2,
    sizes: LAYOUT.heroSizes,
    weight: 800,
    family: 'serif',
    lineHeightRatio: 1.06,
    breakLongWords: false,
  });
  drawBlock(ctx, name, LAYOUT.left, LAYOUT.heroTop, { color: C.ink });

  const sublineY = LAYOUT.heroTop + name.height + LAYOUT.sublineGap + 23;
  drawFittedLine(ctx, model.subline, LAYOUT.left, sublineY, {
    maxWidth: LAYOUT.heroWidth,
    sizes: [24, 23, 22, 21, 20, 19, 18],
    weight: 500,
    color: C.inkSoft,
  });

  drawIllustration(ctx, image);
}

function drawScorePanel(ctx, model) {
  const S = LAYOUT.score;
  const score = model.score;
  const band = BAND[score.bandKey] ?? BAND.incomplete;
  const padX = S.padX;
  const textX = S.x + padX;

  fillRoundRect(ctx, S.x + 6, S.y + 8, S.w, S.h, S.r, 'rgba(29, 30, 25, 0.12)');
  fillRoundRect(ctx, S.x, S.y, S.w, S.h, S.r, C.panel);
  // Faint warm corner glow inside the dark panel.
  ctx.save();
  roundRectPath(ctx, S.x, S.y, S.w, S.h, S.r);
  ctx.clip();
  const glow = ctx.createRadialGradient(S.x + S.w - 60, S.y + S.h + 40, 20, S.x + S.w - 60, S.y + S.h + 40, 360);
  glow.addColorStop(0, 'rgba(212, 85, 43, 0.20)');
  glow.addColorStop(1, 'rgba(212, 85, 43, 0)');
  ctx.fillStyle = glow;
  ctx.fillRect(S.x, S.y, S.w, S.h);
  ctx.restore();

  // GAD-7 label + scale name.
  const labelY = S.y + 50;
  const labelWidth = drawText(ctx, 'GAD-7', textX, labelY, {
    size: 31,
    weight: 800,
    family: 'sans',
    color: C.goldSoft,
    tracking: 2.0,
  });
  drawFittedLine(ctx, score.title, textX + labelWidth + 18, labelY - 2, {
    maxWidth: S.w - padX * 2 - labelWidth - 18 - 230,
    sizes: [20, 19, 18, 17, 16],
    weight: 400,
    color: 'rgba(248, 243, 232, 0.68)',
  });

  // Band chip, flush right.
  setFont(ctx, 22, 700, 'sans');
  const chipTextWidth = measureText(ctx, score.bandLabel);
  const chipWidth = Math.max(84, chipTextWidth + 38);
  const chipX = S.x + S.w - padX - chipWidth;
  const chipY = S.y + 28;
  fillRoundRect(ctx, chipX, chipY, chipWidth, 44, 22, band.chipBg);
  drawText(ctx, score.bandLabel, chipX + chipWidth / 2, chipY + 30, {
    size: 22,
    weight: 700,
    color: band.chipFg,
    align: 'center',
  });

  // Big score + denominator.
  const numberY = S.y + 194;
  const number = String(score.value ?? '—');
  const numberWidth = drawText(ctx, number, textX - 4, numberY, {
    size: number.length > 2 ? 108 : 156,
    weight: 800,
    family: 'serif',
    color: C.paperSoft,
  });
  drawText(ctx, `/ ${score.max}`, textX + numberWidth + 20, numberY - 14, {
    size: 40,
    weight: 600,
    family: 'sans',
    color: 'rgba(248, 243, 232, 0.62)',
  });

  if (score.showGauge) {
    const gauge = { x: textX - 4, y: S.y + 210, width: S.w - padX * 2 + 8, height: 12 };
    ctx.save();
    ctx.globalAlpha = score.complete ? 1 : 0.38;
    let previous = 0;
    const gap = 4;
    score.bands.forEach((entry, index) => {
      const start = gauge.x + (previous / score.max) * gauge.width;
      const end = gauge.x + (entry.max / score.max) * gauge.width;
      const color = BAND[entry.key]?.bar ?? BAND.incomplete.bar;
      const width = Math.max(4, end - start - (index < score.bands.length - 1 ? gap : 0));
      fillRoundRect(ctx, start, gauge.y, width, gauge.height, 6, color);
      previous = entry.max;
    });
    ctx.restore();
    if (score.marker !== null && score.marker !== undefined) {
      const markerX = gauge.x + (score.marker / score.max) * gauge.width;
      const markerY = gauge.y + gauge.height / 2;
      ctx.beginPath();
      ctx.arc(markerX, markerY, 12, 0, Math.PI * 2);
      ctx.fillStyle = C.paperSoft;
      ctx.fill();
      ctx.strokeStyle = C.ink;
      ctx.lineWidth = 3;
      ctx.stroke();
      ctx.beginPath();
      ctx.arc(markerX, markerY, 4.6, 0, Math.PI * 2);
      ctx.fillStyle = C.accent;
      ctx.fill();
    }
  }

  drawFittedLine(ctx, score.caption, textX, S.y + S.h - 27, {
    maxWidth: S.w - padX * 2,
    sizes: [19, 18, 17, 16],
    weight: 500,
    color: 'rgba(248, 243, 232, 0.6)',
  });
}

function drawQuote(ctx, model) {
  const quote = model.quote;
  ctx.fillStyle = C.accent;
  ctx.fillRect(LAYOUT.left, LAYOUT.quoteKickerBaseline - 12, 9, 9);
  drawFittedLine(ctx, quote ? quote.kicker : model.copy.quoteFallback, LAYOUT.left + 18, LAYOUT.quoteKickerBaseline, {
    maxWidth: LAYOUT.right - LAYOUT.left - 18,
    sizes: [20, 19, 18, 17, 16, 15],
    weight: 700,
    color: C.accentDeep,
    tracking: 1.2,
  });

  const text = quote ? quote.text : model.quoteNone;
  const block = fitBlock(ctx, text, {
    maxWidth: LAYOUT.quoteMaxWidth,
    maxLines: 5,
    maxHeight: LAYOUT.quoteMaxHeight,
    sizes: [68, 62, 56, 51, 47, 43, 39, 35, 32],
    weight: 700,
    family: 'serif',
    style: quote ? 'normal' : 'italic',
    lineHeightRatio: 1.46,
    breakLongWords: true,
  });
  // The accent bar sits to the left of the quote, sized to the text block.
  if (quote) {
    const barHeight = Math.max(block.height - 10, block.lineHeight * 0.7);
    fillRoundRect(ctx, LAYOUT.left, LAYOUT.quoteTop + 2, 5, barHeight, 2.5, C.accent);
  }
  drawBlock(ctx, block, LAYOUT.quoteTextX, LAYOUT.quoteTop, { color: C.ink });

  if (quote) {
    drawFittedLine(ctx, quote.attribution, LAYOUT.right, LAYOUT.quoteTop + block.height + 42, {
      maxWidth: LAYOUT.quoteMaxWidth,
      sizes: [26, 25, 24, 23, 22, 20, 18],
      weight: 500,
      color: C.inkSoft,
      align: 'right',
    });
  }
}

function drawQr(ctx, url) {
  const { x, y, size: box } = LAYOUT.qr;
  const matrix = createQrMatrix(url);
  fillRoundRect(ctx, x + 4, y + 5, box, box, 16, 'rgba(29, 30, 25, 0.16)');
  fillRoundRect(ctx, x, y, box, box, 16, '#fffdf8');
  strokeRoundRect(ctx, x, y, box, box, 16, 'rgba(29, 30, 25, 0.24)', 1.5);

  const maxInner = box - 36;
  let scale = Math.max(2, Math.floor(maxInner / matrix.size));
  // Keep a reasonably large fraction of the box filled on longer URLs.
  while (matrix.size * scale < maxInner * 0.72 && matrix.size * (scale + 1) <= maxInner) scale += 1;
  const total = matrix.size * scale;
  const originX = Math.round(x + (box - total) / 2);
  const originY = Math.round(y + (box - total) / 2);
  ctx.fillStyle = C.ink;
  for (let row = 0; row < matrix.size; row += 1) {
    const line = matrix.rows[row];
    for (let column = 0; column < matrix.size; column += 1) {
      if (line[column] === '1') {
        ctx.fillRect(originX + column * scale, originY + row * scale, scale, scale);
      }
    }
  }
}

function drawCta(ctx, model) {
  ctx.fillStyle = C.rule;
  ctx.fillRect(LAYOUT.left, LAYOUT.bottomRule, LAYOUT.right - LAYOUT.left, 1.5);

  const width = LAYOUT.qr.x - LAYOUT.left - 40;
  drawFittedLine(ctx, model.ctaEyebrow, LAYOUT.left, LAYOUT.ctaTop + 22, {
    maxWidth: width,
    sizes: [18, 17, 16, 15],
    weight: 800,
    color: C.accentDeep,
    tracking: 2.0,
  });
  const titleTop = LAYOUT.ctaTop + 38;
  const title = fitBlock(ctx, model.ctaTitle, {
    maxWidth: width,
    maxLines: 2,
    sizes: [42, 39, 36, 33, 30, 28],
    weight: 800,
    family: 'serif',
    lineHeightRatio: 1.2,
    breakLongWords: false,
  });
  drawBlock(ctx, title, LAYOUT.left, titleTop, { color: C.ink });

  const bodyTop = titleTop + title.height + 13;
  const body = fitBlock(ctx, model.ctaBody, {
    maxWidth: width,
    maxLines: 2,
    sizes: [22, 21, 20, 19, 18],
    weight: 500,
    family: 'sans',
    lineHeightRatio: 1.5,
    breakLongWords: true,
  });
  drawBlock(ctx, body, LAYOUT.left, bodyTop, { color: C.inkSoft });

  drawQr(ctx, model.repoUrl);

  drawFittedLine(ctx, model.footer, W / 2, LAYOUT.footerBaseline, {
    maxWidth: LAYOUT.right - LAYOUT.left,
    sizes: [19, 18, 17, 16, 15],
    weight: 500,
    color: C.muted,
    align: 'center',
  });
}

/**
 * Draw the card. Pass `couchImage: null` to skip the illustration or supply a
 * loaded image to control loading; otherwise /couch.svg is loaded on demand.
 */
export async function renderShareCard(canvas, model, options = {}) {
  if (!canvas || typeof canvas.getContext !== 'function') throw new TypeError('A canvas element is required.');
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Canvas 2D is not available in this browser.');
  canvas.width = W;
  canvas.height = H;
  let image = options.couchImage;
  if (image === undefined) {
    try {
      image = await loadCouchImage(options.couchSrc ?? '/couch.svg');
    } catch {
      image = null;
    }
  }
  ctx.save();
  ctx.clearRect(0, 0, W, H);
  drawBackground(ctx);
  drawHeader(ctx, model);
  drawHero(ctx, model, image);
  drawScorePanel(ctx, model);
  drawQuote(ctx, model);
  drawCta(ctx, model);
  ctx.restore();
  return { width: W, height: H, filename: model.filename };
}
