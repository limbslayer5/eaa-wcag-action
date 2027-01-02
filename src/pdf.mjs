import { evaluateProGate } from './license.mjs';
import { targetLabel } from './print.mjs';
import { redactPublisher, summarizeResults } from './report.mjs';

function sanitizeAscii(text) {
  return String(text ?? '')
    .replace(/[\u2018\u2019]/g, "'")
    .replace(/[\u201C\u201D]/g, '"')
    .replace(/[\u2013\u2014]/g, '-')
    .replace(/\u20AC/g, 'EUR ')
    .replace(/[^\x20-\x7E]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function pdfEsc(text) {
  return sanitizeAscii(text)
    .replace(/\\/g, '\\\\')
    .replace(/\(/g, '\\(')
    .replace(/\)/g, '\\)');
}

function wrapLine(text, maxChars = 86) {
  const clean = sanitizeAscii(text);
  if (clean.length <= maxChars) return [clean];
  const words = clean.split(' ');
  const lines = [];
  let cur = '';
  for (const w of words) {
    if (!cur) cur = w;
    else if ((cur + ' ' + w).length <= maxChars) cur += ' ' + w;
    else {
      lines.push(cur);
      cur = w;
    }
  }
  if (cur) lines.push(cur);
  return lines;
}

/**
 * Pure zero-dependency PDF 1.4 Client Report generator for eaa-wcag-action.
 * Gated strictly via evaluateProGate() — requires a valid signed EFP1 Pro/Team/Agency/Enterprise key.
 */
export function generateEaaPdfBuffer(results, options = {}) {
  const list = Array.isArray(results) ? results : [results];
  const summary = summarizeResults(list);
  const gate = evaluateProGate({
    feature: 'white_label_pdf',
    licenseKey: options.licenseKey || '',
    licensed: options.licensed === true,
    requestedSeats: options.seats || 1,
    targetDomain: options.targetDomain || '',
    issues: summary.total,
    publicKeySpkiB64: options.publicKeySpkiB64,
  });

  if (!gate.allowed) {
    throw new Error(gate.message);
  }

  const whiteLabel = Boolean(options.whiteLabel || options.brandName);
  const headerBrand = sanitizeAscii(
    options.brandName
      ? options.brandName
      : (whiteLabel ? 'Digital Accessibility Practice' : `EAA & WCAG 2.2 AA Pro Report (${gate.tier.toUpperCase()})`)
  );
  const clientName = sanitizeAscii(options.clientName || '');
  const dateStr = new Date().toISOString().slice(0, 10);

  const pagesOps = [];
  let ops = [];
  let y = 780;

  const startNewPage = () => {
    if (ops.length) pagesOps.push(ops.join('\n'));
    ops = [];
    y = 790;
  };
  const ensureSpace = (needed) => {
    if (y - needed < 56) startNewPage();
  };
  const drawText = (text, x, size, font = 'F1', rgb = '0.06 0.09 0.16') => {
    const cleaned = whiteLabel ? redactPublisher(sanitizeAscii(text)) : sanitizeAscii(text);
    ops.push(`BT /${font} ${size} Tf ${rgb} rg 1 0 0 1 ${x} ${y} Tm (${pdfEsc(cleaned)}) Tj ET`);
  };

  ops.push('0.06 0.16 0.26 rg 36 736 523 76 re f');
  y = 790;
  drawText(headerBrand, 48, 13, 'F2', '1 1 1');
  y = 771;
  drawText(
    clientName ? `WCAG 2.2 AA & EAA Audit Report | Prepared for: ${clientName}` : 'WCAG 2.2 AA, EAA & Consent Mode v2 Audit Report',
    48,
    10,
    'F1',
    '0.80 0.88 0.94'
  );
  y = 752;
  drawText(
    `Date: ${dateStr} | Score: ${summary.score}/100 (Grade ${summary.grade}) | Targets: ${summary.targets} | Findings: ${summary.total}`,
    48,
    9.5,
    'F2',
    '0.55 0.91 0.84'
  );

  y = 716;
  ops.push('0.95 0.97 0.99 rg 36 668 523 52 re f');
  ops.push('0.83 0.87 0.91 RG 0.5 w 36 668 523 52 re S');
  y = 702;
  drawText(
    `Severity: ${summary.critical} critical | ${summary.serious} serious | ${summary.moderate} moderate | ${summary.minor} minor`,
    48,
    9.5,
    'F2'
  );
  y = 684;
  drawText(
    `Pillars: WCAG/EAA=${summary.pillars.wcag} | Consent Mode v2=${summary.pillars.consent} | EU AI Act Art. 50=${summary.pillars.aiAct}`,
    48,
    8.5,
    'F1',
    '0.28 0.34 0.44'
  );

  y = 644;
  drawText('START HERE - REMEDIATION PRIORITY', 40, 11, 'F2');
  y -= 15;
  for (const step of [
    `1. Resolve critical & serious blockers (${summary.critical + summary.serious}) across shared templates first.`,
    '2. Verify live-browser contrast, keyboard focus-visible rings, and Consent Mode v2 network order.',
    '3. Re-run CI checks after deploy to verify zero regressions across all audited pages.',
  ]) {
    drawText(step, 46, 9, 'F1', '0.15 0.20 0.28');
    y -= 14;
  }

  y -= 10;
  drawText(`DETAILED FINDINGS (${summary.total})`, 40, 11, 'F2');
  y -= 16;

  if (summary.total === 0) {
    drawText('PASS: Zero static WCAG 2.2 AA, EAA, Consent Mode v2, or EU AI Act issues detected.', 46, 9.5, 'F2', '0.02 0.47 0.34');
    y -= 16;
  } else {
    let idx = 0;
    for (const r of list) {
      const label = targetLabel(r.target);
      ensureSpace(26);
      drawText(`Target: ${label} (${r.total} finding(s))`, 42, 9.5, 'F2', '0.09 0.22 0.38');
      y -= 14;
      for (const f of r.findings || []) {
        idx++;
        const titleLines = wrapLine(`${idx}. [${String(f.severity).toUpperCase()}] ${f.ruleId} (line ${f.line}) - ${f.title}`, 86);
        const fixLines = wrapLine(`Fix: ${f.fix}`, 84);
        ensureSpace(titleLines.length * 12 + fixLines.length * 11 + 10);
        const sevColor = f.severity === 'critical' ? '0.72 0.11 0.11' : f.severity === 'serious' ? '0.70 0.33 0.04' : '0.15 0.39 0.92';
        for (const line of titleLines) {
          drawText(line, 46, 8.8, 'F2', sevColor);
          y -= 12;
        }
        for (const line of fixLines) {
          drawText(line, 54, 8.3, 'F1', '0.03 0.40 0.30');
          y -= 11;
        }
        y -= 5;
      }
    }
  }

  ensureSpace(36);
  y -= 8;
  ops.push(`0.83 0.87 0.91 RG 0.5 w 36 ${y + 12} m 559 ${y + 12} l S`);
  const footerLine = whiteLabel
    ? `Prepared by ${headerBrand} | ${dateStr}`
    : `${headerBrand} | License tier: ${gate.tier} (${gate.seatsAllowed} seat(s)) | ${dateStr}`;
  drawText(footerLine, 40, 8.5, 'F1', '0.35 0.40 0.48');

  if (ops.length) pagesOps.push(ops.join('\n'));

  const objects = [];
  const addObj = (body) => {
    objects.push(body);
    return objects.length;
  };
  const catalogId = addObj('');
  const pagesId = addObj('');
  const font1Id = addObj('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>');
  const font2Id = addObj('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold >>');

  const pageIds = [];
  for (const content of pagesOps) {
    const streamBuf = Buffer.from(content, 'latin1');
    const contentId = addObj(`<< /Length ${streamBuf.length} >>\nstream\n${content}\nendstream`);
    const pageId = addObj(
      `<< /Type /Page /Parent ${pagesId} 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 ${font1Id} 0 R /F2 ${font2Id} 0 R >> >> /Contents ${contentId} 0 R >>`
    );
    pageIds.push(pageId);
  }
  objects[catalogId - 1] = `<< /Type /Catalog /Pages ${pagesId} 0 R >>`;
  objects[pagesId - 1] = `<< /Type /Pages /Kids [${pageIds.map((id) => `${id} 0 R`).join(' ')}] /Count ${pageIds.length} >>`;

  const chunks = [Buffer.from('%PDF-1.4\n%\xFF\xFF\xFF\xFF\n', 'binary')];
  const offsets = [0];
  let byteOffset = chunks[0].length;
  for (let i = 0; i < objects.length; i++) {
    offsets.push(byteOffset);
    const buf = Buffer.from(`${i + 1} 0 obj\n${objects[i]}\nendobj\n`, 'latin1');
    chunks.push(buf);
    byteOffset += buf.length;
  }
  const xrefStart = byteOffset;
  const xrefLines = ['xref', `0 ${objects.length + 1}`, '0000000000 65535 f '];
  for (let i = 1; i <= objects.length; i++) {
    xrefLines.push(`${String(offsets[i]).padStart(10, '0')} 00000 n `);
  }
  const trailer = `${xrefLines.join('\n')}\ntrailer\n<< /Size ${objects.length + 1} /Root ${catalogId} 0 R >>\nstartxref\n${xrefStart}\n%%EOF\n`;
  chunks.push(Buffer.from(trailer, 'latin1'));
  return Buffer.concat(chunks);
}
