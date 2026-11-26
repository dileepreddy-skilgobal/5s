import PDFDocument = require('pdfkit');
import type PptxGenJSType from 'pptxgenjs';
import sharp = require('../../core/storage/sharp');
import { StepStatus } from './implementation-plan';

// pptxgenjs ships `export default` typings but its CommonJS build exports the class itself
// eslint-disable-next-line @typescript-eslint/no-require-imports
const PptxGenJS: typeof PptxGenJSType = require('pptxgenjs');

/**
 * Storyboard deck of a 5S project: a title slide, then one slide per area laid out like the client's template:
 * a numbered title band with the five S, BEFORE and AFTER (PROPOSED) photo panels with captions, and three panels
 * underneath for key improvements, expected benefits and standardisation & sustainment.
 * The same layout is drawn as PDF (pdfkit) and PowerPoint (pptxgenjs); positions are in inches on a 16:9 slide.
 */

export interface SlideImage {
  data: Buffer; // JPEG, already cropped to the photo panel's shape
  width: number;
  height: number;
}

export interface StoryboardSlide {
  /** Position of the area in the project (the big number on the slide). */
  number: number;
  areaName: string;
  areaCode: string;
  zone: string;
  champion: string | null;
  sortStatus: StepStatus;
  setInOrderStatus: StepStatus;
  /** Status of the Sort … Sustain phases for this area (drawn as the five S icons). */
  pillars: StepStatus[];
  baselineScore: number | null;
  latestScore: number | null;
  before: SlideImage | null;
  beforeCaption: string;
  after: (SlideImage & { kind: 'ACTUAL' | 'PROPOSED'; source: string | null }) | null;
  afterCaption: string;
  keyImprovements: string[];
  expectedBenefits: string[];
  sustainment: string[];
}

export interface StoryboardDeck {
  organization: string;
  projectName: string;
  projectCode: string;
  vision: string | null;
  period: string;
  progressPercent: number;
  champion: string | null;
  generatedBy: string;
  generatedAt: Date;
  slides: StoryboardSlide[];
}

const W = 13.333;
const H = 7.5;
const M = 0.25;
const C = {
  navy: '1B365D',
  navyText: 'DCE6F2',
  yellow: 'FFC72C',
  red: 'C8102E',
  redPill: 'FDE2E4',
  green: '2E7D32',
  greenPill: 'E3F4E4',
  ink: '1F2937',
  muted: '6B7280',
  line: 'D5DEE9',
  numberBox: 'F3F4F6',
  tintBlue: 'EEF4FB',
  tintGreen: 'EEF7EE',
  photoBg: 'E5E7EB',
};
const PILLARS = [
  { label: 'Sort', color: '2E9E5B' },
  { label: 'Set in Order', color: 'F2B705' },
  { label: 'Shine', color: '1E88E5' },
  { label: 'Standardize', color: '7E57C2' },
  { label: 'Sustain', color: 'F57C00' },
];
const STATUS_LABEL: Record<StepStatus, string> = { NOT_STARTED: 'Not started', IN_PROGRESS: 'In progress', DONE: 'Done' };
const MAX_ITEMS = 6;
const MAX_ITEM_CHARS = 110;

// Layout (inches)
const HEAD_Y = 0.18;
const HEAD_H = 0.92;
const NUM_W = 1.45;
const PILLAR_W = 2.55;
const PHOTO_Y = 1.24;
const PHOTO_HEAD_H = 0.46;
const PHOTO_W = (W - 2 * M - 0.16) / 2;
const PHOTO_IMG_H = 2.9;
const PANEL_Y = PHOTO_Y + PHOTO_HEAD_H + PHOTO_IMG_H + 0.16;
const PANEL_W = (W - 2 * M - 0.28) / 3;
const PANEL_HEAD_H = 0.42;
const FOOTER_Y = 7.17;
const PANEL_H = FOOTER_Y - 0.08 - PANEL_Y;
/** Width / height of the photo area; photos are cropped to it so both panels line up. */
export const PHOTO_ASPECT = PHOTO_W / PHOTO_IMG_H;

const clip = (s: string, max: number) => (s.length > max ? `${s.slice(0, max - 1).trimEnd()}…` : s);
const items = (list: string[]) => list.map((s) => s.trim()).filter(Boolean).slice(0, MAX_ITEMS).map((s) => clip(s, MAX_ITEM_CHARS));
const fmtDay = (d: Date) => d.toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' });
const subtitle = (s: StoryboardSlide) => [s.areaCode, s.zone, s.champion ? `Champion: ${s.champion}` : null].filter(Boolean).join('  •  ').toUpperCase();
const statusLine = (s: StoryboardSlide) =>
  [
    `Sort: ${STATUS_LABEL[s.sortStatus]}`,
    `Set in order: ${STATUS_LABEL[s.setInOrderStatus]}`,
    s.baselineScore == null ? 'No audit score yet' : `Initial score ${Math.round(s.baselineScore)}%`,
    s.latestScore == null ? null : `Latest ${Math.round(s.latestScore)}%`,
  ]
    .filter(Boolean)
    .join('   ·   ');
const afterTitle = (s: StoryboardSlide) => (s.after?.kind === 'ACTUAL' ? { main: 'AFTER', sub: '' } : { main: 'AFTER', sub: ' (PROPOSED)' });
const panels = (s: StoryboardSlide) => [
  { title: s.after?.kind === 'ACTUAL' ? 'KEY IMPROVEMENTS' : 'KEY IMPROVEMENTS (PROPOSED)', head: C.navy, tint: C.tintBlue, marker: 'number' as const, list: items(s.keyImprovements) },
  { title: 'EXPECTED BENEFITS', head: C.green, tint: C.tintGreen, marker: 'check' as const, list: items(s.expectedBenefits) },
  { title: 'STANDARDISATION & SUSTAINMENT', head: C.navy, tint: C.tintBlue, marker: 'dot' as const, list: items(s.sustainment) },
];

/** Normalises a stored photo for a slide: upright, cropped to the photo panel's shape (centre), JPEG. */
export async function prepareSlideImage(buffer: Buffer): Promise<SlideImage | null> {
  try {
    const width = 1500;
    const height = Math.round(width / PHOTO_ASPECT);
    const data = await sharp(buffer).rotate().resize(width, height, { fit: 'cover', position: 'centre' }).jpeg({ quality: 82 }).toBuffer();
    return { data, width, height };
  } catch {
    return null;
  }
}

// ---------------------------------------------------------------------------
// PDF
// ---------------------------------------------------------------------------

export function storyboardPdf(deck: StoryboardDeck): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const pt = (inches: number) => inches * 72;
    const hex = (c: string) => `#${c}`;
    const doc = new PDFDocument({ size: [pt(W), pt(H)], margin: 0, autoFirstPage: false, info: { Title: `${deck.projectName} storyboard`, Author: deck.organization } });
    const chunks: Buffer[] = [];
    doc.on('data', (c: Buffer) => chunks.push(c));
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);
    const total = deck.slides.length + 1;
    /** Largest font size (down to `min`) at which `text` fits in `width` inches. */
    const fitSize = (text: string, font: string, size: number, width: number, min = 9) => {
      doc.font(font);
      let s = size;
      while (s > min && doc.fontSize(s).widthOfString(text) > pt(width)) s -= 0.5;
      return s;
    };
    const check = (cx: number, cy: number, r: number) => {
      doc
        .save()
        .lineWidth(pt(r * 0.28))
        .lineCap('round')
        .lineJoin('round')
        .strokeColor('#FFFFFF')
        .moveTo(pt(cx - r * 0.45), pt(cy + r * 0.02))
        .lineTo(pt(cx - r * 0.1), pt(cy + r * 0.38))
        .lineTo(pt(cx + r * 0.5), pt(cy - r * 0.36))
        .stroke()
        .restore();
    };

    // ---- Title slide
    doc.addPage();
    doc.rect(0, 0, pt(W), pt(H)).fill(hex(C.navy));
    doc.rect(pt(0.8), pt(1.25), pt(1.2), pt(0.07)).fill(hex(C.yellow));
    doc.font('Helvetica-Bold').fontSize(13).fillColor(hex(C.yellow)).text('5S IMPLEMENTATION STORYBOARD', pt(0.8), pt(1.45), { characterSpacing: 2 });
    doc.font('Helvetica-Bold').fontSize(fitSize(deck.projectName, 'Helvetica-Bold', 38, W - 1.6, 20)).fillColor('#FFFFFF').text(deck.projectName, pt(0.8), pt(1.85), { width: pt(W - 1.6), lineBreak: false });
    doc.font('Helvetica').fontSize(14).fillColor(hex(C.navyText)).text(`${deck.organization}  ·  ${deck.projectCode}  ·  ${deck.period}`, pt(0.8), pt(2.6), { width: pt(W - 1.6) });
    if (deck.vision?.trim()) {
      doc.font('Helvetica-Oblique').fontSize(17).fillColor('#FFFFFF').text(`“${clip(deck.vision.trim(), 300)}”`, pt(0.8), pt(3.6), { width: pt(W - 2.4), height: pt(1.8), ellipsis: true });
    }
    PILLARS.forEach((p, i) => {
      const cx = 0.8 + 0.22 + i * 1.5;
      doc.circle(pt(cx), pt(6.1), pt(0.22)).fill(hex(p.color));
      doc.font('Helvetica-Bold').fontSize(11).fillColor('#FFFFFF').text(`${i + 1}S`, pt(cx - 0.22), pt(6.03), { width: pt(0.44), align: 'center', lineBreak: false });
      doc.font('Helvetica').fontSize(10).fillColor(hex(C.navyText)).text(p.label, pt(cx + 0.3), pt(6.03), { lineBreak: false });
    });
    const facts = [`${deck.slides.length} area${deck.slides.length === 1 ? '' : 's'}`, `${deck.progressPercent}% of plan steps done`, ...(deck.champion ? [`Champion: ${deck.champion}`] : [])];
    doc.font('Helvetica-Bold').fontSize(12).fillColor('#FFFFFF').text(facts.join('   ·   '), pt(0.8), pt(6.75), { lineBreak: false });
    doc.font('Helvetica').fontSize(8).fillColor(hex(C.navyText)).text(`1 / ${total}`, pt(W - 1.4), pt(7.05), { width: pt(1), align: 'right', lineBreak: false });

    // ---- One slide per area
    deck.slides.forEach((s, idx) => {
      doc.addPage();
      doc.rect(0, 0, pt(W), pt(H)).fill('#FFFFFF');

      // Title band: number box | title | five S
      doc.rect(pt(M), pt(HEAD_Y), pt(W - 2 * M), pt(HEAD_H)).fill(hex(C.navy));
      doc.rect(pt(M), pt(HEAD_Y), pt(NUM_W), pt(HEAD_H)).fill(hex(C.numberBox));
      doc.font('Helvetica-Bold').fontSize(40).fillColor(hex(C.ink)).text(String(s.number), pt(M), pt(HEAD_Y + 0.2), { width: pt(NUM_W), align: 'center', lineBreak: false });
      const titleX = M + NUM_W + 0.25;
      const titleW = W - M - PILLAR_W - 0.2 - titleX;
      const prefix = '5S IMPLEMENTATION – ';
      const name = clip(s.areaName.toUpperCase(), 48);
      const size = fitSize(prefix + name, 'Helvetica-Bold', 24, titleW, 12);
      doc.font('Helvetica-Bold').fontSize(size).fillColor('#FFFFFF').text(prefix, pt(titleX), pt(HEAD_Y + 0.14), { continued: true, lineBreak: false }).fillColor(hex(C.yellow)).text(name, { lineBreak: false });
      doc.font('Helvetica').fontSize(9.5).fillColor(hex(C.navyText)).text(clip(subtitle(s), 90), pt(titleX), pt(HEAD_Y + 0.6), { width: pt(titleW), characterSpacing: 1.2, lineBreak: false });
      const px = W - M - PILLAR_W - 0.08;
      doc.roundedRect(pt(px), pt(HEAD_Y + 0.08), pt(PILLAR_W), pt(HEAD_H - 0.16), pt(0.08)).fill('#FFFFFF');
      PILLARS.forEach((p, i) => {
        const cx = px + 0.27 + i * ((PILLAR_W - 0.54) / 4);
        const status = s.pillars[i] ?? 'NOT_STARTED';
        doc.save().fillOpacity(status === 'NOT_STARTED' ? 0.3 : 1).circle(pt(cx), pt(HEAD_Y + 0.34), pt(0.16)).fill(hex(p.color)).restore();
        if (status === 'DONE') check(cx, HEAD_Y + 0.34, 0.16);
        else doc.font('Helvetica-Bold').fontSize(8).fillColor('#FFFFFF').text(`${i + 1}S`, pt(cx - 0.16), pt(HEAD_Y + 0.3), { width: pt(0.32), align: 'center', lineBreak: false });
        doc.font('Helvetica').fontSize(6).fillColor(hex(C.ink)).text(p.label, pt(cx - 0.3), pt(HEAD_Y + 0.56), { width: pt(0.6), align: 'center', lineBreak: false });
      });

      // Photo panels
      const after = afterTitle(s);
      const photos = [
        { x: M, color: C.red, pill: C.redPill, main: 'BEFORE', sub: '', caption: s.beforeCaption, img: s.before, empty: 'No before photo yet', ai: false },
        { x: M + PHOTO_W + 0.16, color: C.green, pill: C.greenPill, main: after.main, sub: after.sub, caption: s.afterCaption, img: s.after, empty: 'No after photo yet', ai: s.after?.kind === 'PROPOSED' && s.after.source === 'AI' },
      ];
      for (const p of photos) {
        doc.rect(pt(p.x), pt(PHOTO_Y), pt(PHOTO_W), pt(PHOTO_HEAD_H)).fill(hex(p.color));
        doc.font('Helvetica-Bold').fontSize(19);
        const mainW = doc.widthOfString(p.main) / 72;
        doc.fontSize(11);
        const subW = p.sub ? doc.widthOfString(p.sub) / 72 : 0;
        doc.font('Helvetica-Bold').fontSize(19).fillColor('#FFFFFF').text(p.main, pt(p.x + 0.15), pt(PHOTO_Y + 0.1), { lineBreak: false });
        if (p.sub) doc.fontSize(11).text(p.sub, pt(p.x + 0.15 + mainW), pt(PHOTO_Y + 0.17), { lineBreak: false });
        const pillX = p.x + 0.15 + mainW + subW + 0.18;
        const pillMax = p.x + PHOTO_W - 0.12 - pillX;
        if (p.caption && pillMax > 0.8) {
          const capSize = fitSize(p.caption, 'Helvetica-Bold', 10.5, pillMax - 0.3, 7.5);
          const textW = doc.font('Helvetica-Bold').fontSize(capSize).widthOfString(p.caption, { characterSpacing: 0 }) / 72;
          const capW = Math.min(pillMax, textW + 0.3);
          doc.roundedRect(pt(pillX), pt(PHOTO_Y + 0.08), pt(capW), pt(0.3), pt(0.05)).fill(hex(p.pill));
          // One line only: a little slack in the width stops pdfkit wrapping the last word, the height cuts anything longer
          doc.fillColor(hex(p.color)).text(p.caption, pt(pillX + 0.12), pt(PHOTO_Y + 0.08 + (0.3 - (capSize * 1.15) / 72) / 2 + 0.015), {
            width: pt(capW - 0.18),
            height: (capSize * 1.2),
            characterSpacing: 0,
            ellipsis: true,
          });
        }
        const iy = PHOTO_Y + PHOTO_HEAD_H;
        doc.rect(pt(p.x), pt(iy), pt(PHOTO_W), pt(PHOTO_IMG_H)).fill(hex(C.photoBg));
        if (p.img) doc.image(p.img.data, pt(p.x), pt(iy), { width: pt(PHOTO_W), height: pt(PHOTO_IMG_H) });
        else doc.font('Helvetica-Oblique').fontSize(12).fillColor(hex(C.muted)).text(p.empty, pt(p.x), pt(iy + PHOTO_IMG_H / 2 - 0.1), { width: pt(PHOTO_W), align: 'center' });
        if (p.ai) {
          doc.save().fillOpacity(0.75).roundedRect(pt(p.x + PHOTO_W - 1.75), pt(iy + PHOTO_IMG_H - 0.36), pt(1.63), pt(0.26), pt(0.05)).fill('#000000').restore();
          doc.font('Helvetica').fontSize(8).fillColor('#FFFFFF').text('AI-generated proposal', pt(p.x + PHOTO_W - 1.75), pt(iy + PHOTO_IMG_H - 0.29), { width: pt(1.63), align: 'center', lineBreak: false });
        }
        doc.lineWidth(0.75).strokeColor(hex(p.color)).rect(pt(p.x), pt(PHOTO_Y), pt(PHOTO_W), pt(PHOTO_HEAD_H + PHOTO_IMG_H)).stroke();
      }

      // Three panels
      panels(s).forEach((panel, pi) => {
        const x = M + pi * (PANEL_W + 0.14);
        doc.rect(pt(x), pt(PANEL_Y), pt(PANEL_W), pt(PANEL_HEAD_H)).fill(hex(panel.head));
        doc.font('Helvetica-Bold').fontSize(fitSize(panel.title, 'Helvetica-Bold', 12.5, PANEL_W - 0.3, 9)).fillColor('#FFFFFF').text(panel.title, pt(x + 0.15), pt(PANEL_Y + 0.13), { lineBreak: false });
        const bodyY = PANEL_Y + PANEL_HEAD_H;
        const bodyH = PANEL_H - PANEL_HEAD_H;
        doc.rect(pt(x), pt(bodyY), pt(PANEL_W), pt(bodyH)).fill(hex(panel.tint));
        doc.lineWidth(0.5).strokeColor(hex(C.line)).rect(pt(x), pt(PANEL_Y), pt(PANEL_W), pt(PANEL_H)).stroke();
        if (panel.list.length === 0) {
          doc.font('Helvetica-Oblique').fontSize(10).fillColor(hex(C.muted)).text('Not written yet', pt(x + 0.15), pt(bodyY + 0.15), { lineBreak: false });
          return;
        }
        const rowH = Math.min(0.4, (bodyH - 0.1) / panel.list.length);
        panel.list.forEach((text, i) => {
          const ry = bodyY + 0.05 + i * rowH;
          const cy = ry + rowH / 2;
          const mx = x + 0.28;
          if (panel.marker === 'number') {
            doc.roundedRect(pt(mx - 0.13), pt(cy - 0.13), pt(0.26), pt(0.26), pt(0.04)).fill(hex(panel.head));
            doc.font('Helvetica-Bold').fontSize(9).fillColor('#FFFFFF').text(String(i + 1), pt(mx - 0.13), pt(cy - 0.065), { width: pt(0.26), align: 'center', lineBreak: false });
          } else if (panel.marker === 'check') {
            doc.circle(pt(mx), pt(cy), pt(0.13)).fill(hex(panel.head));
            check(mx, cy, 0.13);
          } else {
            doc.circle(pt(mx), pt(cy), pt(0.13)).fill(hex(panel.head));
            doc.circle(pt(mx), pt(cy), pt(0.045)).fill('#FFFFFF');
          }
          doc.font('Helvetica').fontSize(9.5).fillColor(hex(C.ink));
          const tx = x + 0.55;
          const tw = PANEL_W - 0.65;
          const th = Math.min(doc.heightOfString(text, { width: pt(tw) }), pt(rowH - 0.04));
          doc.text(text, pt(tx), pt(cy) - th / 2, { width: pt(tw), height: pt(rowH - 0.04), ellipsis: true });
          if (i < panel.list.length - 1) doc.lineWidth(0.5).strokeColor(hex(C.line)).moveTo(pt(tx), pt(ry + rowH)).lineTo(pt(x + PANEL_W - 0.12), pt(ry + rowH)).stroke();
        });
      });

      // Footer
      doc.font('Helvetica').fontSize(8).fillColor(hex(C.muted)).text(statusLine(s), pt(M), pt(FOOTER_Y + 0.03), { lineBreak: false });
      doc.text(`${deck.organization}  ·  ${deck.projectCode}  ·  ${fmtDay(deck.generatedAt)}  ·  ${idx + 2} / ${total}`, pt(W / 2), pt(FOOTER_Y + 0.03), { width: pt(W / 2 - M), align: 'right', lineBreak: false });
    });

    doc.end();
  });
}

// ---------------------------------------------------------------------------
// PowerPoint
// ---------------------------------------------------------------------------

export async function storyboardPptx(deck: StoryboardDeck): Promise<Buffer> {
  const pptx = new PptxGenJS();
  pptx.layout = 'LAYOUT_WIDE';
  pptx.author = deck.generatedBy;
  pptx.company = deck.organization;
  pptx.title = `${deck.projectName} storyboard`;
  const total = deck.slides.length + 1;
  const rect = (slide: PptxGenJSType.Slide, x: number, y: number, w: number, h: number, color: string, line?: string) =>
    slide.addShape(pptx.ShapeType.rect, { x, y, w, h, fill: { color }, line: { color: line ?? color, width: line ? 0.75 : 0 } });

  // ---- Title slide
  const title = pptx.addSlide();
  title.background = { color: C.navy };
  rect(title, 0.8, 1.25, 1.2, 0.07, C.yellow);
  title.addText('5S IMPLEMENTATION STORYBOARD', { x: 0.8, y: 1.4, w: W - 1.6, h: 0.4, fontSize: 13, bold: true, color: C.yellow, charSpacing: 3, margin: 0 });
  title.addText(deck.projectName, { x: 0.8, y: 1.8, w: W - 1.6, h: 0.75, fontSize: 38, bold: true, color: 'FFFFFF', margin: 0, fit: 'shrink' });
  title.addText(`${deck.organization}  ·  ${deck.projectCode}  ·  ${deck.period}`, { x: 0.8, y: 2.6, w: W - 1.6, h: 0.4, fontSize: 14, color: C.navyText, margin: 0 });
  if (deck.vision?.trim()) {
    title.addText(`“${clip(deck.vision.trim(), 300)}”`, { x: 0.8, y: 3.55, w: W - 2.4, h: 1.8, fontSize: 17, italic: true, color: 'FFFFFF', margin: 0, valign: 'top', fit: 'shrink' });
  }
  PILLARS.forEach((p, i) => {
    const cx = 0.8 + 0.22 + i * 1.5;
    title.addText(`${i + 1}S`, { shape: pptx.ShapeType.ellipse, x: cx - 0.22, y: 5.88, w: 0.44, h: 0.44, fill: { color: p.color }, color: 'FFFFFF', bold: true, fontSize: 11, align: 'center', valign: 'middle', margin: 0 });
    title.addText(p.label, { x: cx + 0.3, y: 5.95, w: 1.1, h: 0.3, fontSize: 10, color: C.navyText, margin: 0 });
  });
  const facts = [`${deck.slides.length} area${deck.slides.length === 1 ? '' : 's'}`, `${deck.progressPercent}% of plan steps done`, ...(deck.champion ? [`Champion: ${deck.champion}`] : [])];
  title.addText(facts.join('   ·   '), { x: 0.8, y: 6.65, w: W - 2.4, h: 0.35, fontSize: 12, bold: true, color: 'FFFFFF', margin: 0 });
  title.addText(`1 / ${total}`, { x: W - 1.4, y: 6.95, w: 1, h: 0.3, fontSize: 8, color: C.navyText, align: 'right', margin: 0 });

  // ---- One slide per area
  deck.slides.forEach((s, idx) => {
    const slide = pptx.addSlide();
    slide.background = { color: 'FFFFFF' };

    rect(slide, M, HEAD_Y, W - 2 * M, HEAD_H, C.navy);
    slide.addText(String(s.number), { x: M, y: HEAD_Y, w: NUM_W, h: HEAD_H, fill: { color: C.numberBox }, fontSize: 40, bold: true, color: C.ink, align: 'center', valign: 'middle', margin: 0 });
    const titleX = M + NUM_W + 0.25;
    const titleW = W - M - PILLAR_W - 0.2 - titleX;
    slide.addText(
      [
        { text: '5S IMPLEMENTATION – ', options: { color: 'FFFFFF' } },
        { text: clip(s.areaName.toUpperCase(), 48), options: { color: C.yellow } },
      ],
      { x: titleX, y: HEAD_Y + 0.06, w: titleW, h: 0.52, fontSize: 24, bold: true, margin: 0, fit: 'shrink', valign: 'middle' },
    );
    slide.addText(clip(subtitle(s), 90), { x: titleX, y: HEAD_Y + 0.56, w: titleW, h: 0.28, fontSize: 9.5, color: C.navyText, charSpacing: 1.5, margin: 0 });
    const px = W - M - PILLAR_W - 0.08;
    slide.addShape(pptx.ShapeType.roundRect, { x: px, y: HEAD_Y + 0.08, w: PILLAR_W, h: HEAD_H - 0.16, fill: { color: 'FFFFFF' }, line: { color: 'FFFFFF', width: 0 }, rectRadius: 0.08 });
    PILLARS.forEach((p, i) => {
      const cx = px + 0.27 + i * ((PILLAR_W - 0.54) / 4);
      const status = s.pillars[i] ?? 'NOT_STARTED';
      slide.addText(status === 'DONE' ? '✓' : `${i + 1}S`, {
        shape: pptx.ShapeType.ellipse,
        x: cx - 0.16,
        y: HEAD_Y + 0.18,
        w: 0.32,
        h: 0.32,
        fill: { color: p.color, transparency: status === 'NOT_STARTED' ? 70 : 0 },
        color: 'FFFFFF',
        bold: true,
        fontSize: status === 'DONE' ? 12 : 8,
        align: 'center',
        valign: 'middle',
        margin: 0,
      });
      slide.addText(p.label, { x: cx - 0.32, y: HEAD_Y + 0.52, w: 0.64, h: 0.18, fontSize: 6, color: C.ink, align: 'center', margin: 0 });
    });

    const after = afterTitle(s);
    const photos = [
      { x: M, color: C.red, pill: C.redPill, main: 'BEFORE', sub: '', caption: s.beforeCaption, img: s.before, empty: 'No before photo yet', ai: false },
      { x: M + PHOTO_W + 0.16, color: C.green, pill: C.greenPill, main: after.main, sub: after.sub, caption: s.afterCaption, img: s.after, empty: 'No after photo yet', ai: s.after?.kind === 'PROPOSED' && s.after.source === 'AI' },
    ];
    for (const p of photos) {
      rect(slide, p.x, PHOTO_Y, PHOTO_W, PHOTO_HEAD_H, p.color);
      // Heading width estimated from the character count (pptx has no text measuring)
      const headW = p.main.length * 0.2 + p.sub.length * 0.095 + 0.2;
      slide.addText(
        [{ text: p.main, options: { fontSize: 19, bold: true } }, ...(p.sub ? [{ text: p.sub, options: { fontSize: 11, bold: true } }] : [])],
        { x: p.x + 0.12, y: PHOTO_Y, w: headW, h: PHOTO_HEAD_H, color: 'FFFFFF', valign: 'middle', margin: 0 },
      );
      const pillX = p.x + 0.12 + headW + 0.08;
      const pillMax = p.x + PHOTO_W - 0.12 - pillX;
      if (p.caption && pillMax > 0.8) {
        const capW = Math.min(pillMax, p.caption.length * 0.085 + 0.3);
        slide.addText(p.caption, {
          shape: pptx.ShapeType.roundRect,
          x: pillX,
          y: PHOTO_Y + 0.08,
          w: capW,
          h: 0.3,
          fill: { color: p.pill },
          line: { color: p.pill, width: 0 },
          rectRadius: 0.05,
          color: p.color,
          bold: true,
          fontSize: 10.5,
          align: 'center',
          valign: 'middle',
          margin: 0,
          fit: 'shrink',
        });
      }
      const iy = PHOTO_Y + PHOTO_HEAD_H;
      if (p.img) slide.addImage({ data: `image/jpeg;base64,${p.img.data.toString('base64')}`, x: p.x, y: iy, w: PHOTO_W, h: PHOTO_IMG_H });
      else slide.addText(p.empty, { x: p.x, y: iy, w: PHOTO_W, h: PHOTO_IMG_H, fill: { color: C.photoBg }, fontSize: 12, italic: true, color: C.muted, align: 'center', valign: 'middle' });
      if (p.ai) {
        slide.addText('AI-generated proposal', {
          x: p.x + PHOTO_W - 1.75,
          y: iy + PHOTO_IMG_H - 0.36,
          w: 1.63,
          h: 0.26,
          fill: { color: '000000', transparency: 25 },
          fontSize: 8,
          color: 'FFFFFF',
          align: 'center',
          valign: 'middle',
          margin: 0,
        });
      }
      slide.addShape(pptx.ShapeType.rect, { x: p.x, y: PHOTO_Y, w: PHOTO_W, h: PHOTO_HEAD_H + PHOTO_IMG_H, fill: { type: 'none' }, line: { color: p.color, width: 0.75 } });
    }

    panels(s).forEach((panel, pi) => {
      const x = M + pi * (PANEL_W + 0.14);
      rect(slide, x, PANEL_Y, PANEL_W, PANEL_HEAD_H, panel.head);
      slide.addText(panel.title, { x: x + 0.15, y: PANEL_Y, w: PANEL_W - 0.3, h: PANEL_HEAD_H, fontSize: 12.5, bold: true, color: 'FFFFFF', valign: 'middle', margin: 0, fit: 'shrink' });
      const bodyY = PANEL_Y + PANEL_HEAD_H;
      const bodyH = PANEL_H - PANEL_HEAD_H;
      rect(slide, x, bodyY, PANEL_W, bodyH, panel.tint, C.line);
      if (panel.list.length === 0) {
        slide.addText('Not written yet', { x: x + 0.15, y: bodyY + 0.08, w: PANEL_W - 0.3, h: 0.35, fontSize: 10, italic: true, color: C.muted, margin: 0 });
        return;
      }
      const rowH = Math.min(0.4, (bodyH - 0.1) / panel.list.length);
      panel.list.forEach((text, i) => {
        const ry = bodyY + 0.05 + i * rowH;
        const cy = ry + rowH / 2;
        const mx = x + 0.28;
        slide.addText(panel.marker === 'number' ? String(i + 1) : panel.marker === 'check' ? '✓' : '•', {
          shape: panel.marker === 'number' ? pptx.ShapeType.roundRect : pptx.ShapeType.ellipse,
          x: mx - 0.13,
          y: cy - 0.13,
          w: 0.26,
          h: 0.26,
          fill: { color: panel.head },
          line: { color: panel.head, width: 0 },
          // Corner rounding exists only on rounded rectangles; on a circle PowerPoint rejects it and "repairs" the file
          ...(panel.marker === 'number' ? { rectRadius: 0.04 } : {}),
          color: 'FFFFFF',
          bold: true,
          fontSize: panel.marker === 'dot' ? 14 : 9,
          align: 'center',
          valign: 'middle',
          margin: 0,
        });
        slide.addText(text, { x: x + 0.55, y: ry + 0.02, w: PANEL_W - 0.65, h: rowH - 0.04, fontSize: 9.5, color: C.ink, valign: 'middle', margin: 0, fit: 'shrink' });
        if (i < panel.list.length - 1) slide.addShape(pptx.ShapeType.line, { x: x + 0.55, y: ry + rowH, w: PANEL_W - 0.67, h: 0, line: { color: C.line, width: 0.5 } });
      });
    });

    slide.addText(statusLine(s), { x: M, y: FOOTER_Y, w: W / 2, h: 0.25, fontSize: 8, color: C.muted, margin: 0 });
    slide.addText(`${deck.organization}  ·  ${deck.projectCode}  ·  ${fmtDay(deck.generatedAt)}  ·  ${idx + 2} / ${total}`, {
      x: W / 2,
      y: FOOTER_Y,
      w: W / 2 - M,
      h: 0.25,
      fontSize: 8,
      color: C.muted,
      align: 'right',
      margin: 0,
    });
  });

  return (await pptx.write({ outputType: 'nodebuffer' })) as Buffer;
}
