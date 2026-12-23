import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { GlobalFonts, loadImage, PDFDocument } from '@napi-rs/canvas';

const asset = (name) => fileURLToPath(new URL(`../../assets/${name}`, import.meta.url));
// Mukta has English and Hindi. The Noto fonts add the maths and science symbols it does not have.
for (const [name, file] of [
  ['Mukta', 'Mukta_400Regular'], ['Mukta Bold', 'Mukta_700Bold'],
  ['Noto', 'NotoSans_400Regular'], ['Noto Bold', 'NotoSans_700Bold'], ['Noto Math', 'NotoSansMath_400Regular'],
]) GlobalFonts.registerFromPath(asset(`fonts/${file}.ttf`), name);
const logo = await loadImage(readFileSync(asset('logo.png')));

const font = (size, bold) => (bold ? `${size}px "Mukta Bold", "Noto Bold", "Noto Math"` : `${size}px Mukta, Noto, "Noto Math"`);
const WIDTH = 595;
const HEIGHT = 842; // A4
const EDGE = 40;
const BOTTOM = HEIGHT - 46;
const COLOUR = { violet: '#2b1a8f', yellow: '#ffd21f', ink: '#17112e', soft: '#5a5474', wash: '#efedfa', line: '#cfc9e6' };
const letters = new Intl.Segmenter('hi', { granularity: 'grapheme' });

export function wrapText(ctx, value, width) {
  const lines = [];
  for (const paragraph of String(value).split(/\r?\n/)) {
    let line = '';
    for (let word of paragraph.split(/\s+/).filter(Boolean)) {
      const joined = line ? `${line} ${word}` : word;
      if (ctx.measureText(joined).width <= width) {
        line = joined;
        continue;
      }
      if (line) lines.push(line);
      // A word wider than the column is broken between letters, never inside a Hindi letter.
      while (ctx.measureText(word).width > width) {
        let part = '';
        for (const { segment } of letters.segment(word)) {
          if (part && ctx.measureText(part + segment).width > width) break;
          part += segment;
        }
        lines.push(part);
        word = word.slice(part.length);
      }
      line = word;
    }
    if (line) lines.push(line);
  }
  return lines;
}

const STATUS = {
  notAttempted: 'Not answered.',
  extra: 'Extra question. Not counted.',
  notNeeded: 'Not needed. Another choice was answered.',
};

export function createReport(result) {
  const pdf = new PDFDocument({ title: `Report card: ${result.name}`, author: 'Dreamline Achiever Academy' });
  let ctx;
  let y;
  let pageNumber = 0;

  const text = (value, x, at, { size = 11, bold, colour = COLOUR.ink, align = 'left' } = {}) => {
    ctx.font = font(size, bold);
    ctx.fillStyle = colour;
    ctx.textAlign = align;
    ctx.fillText(value, x, at);
    ctx.textAlign = 'left';
  };
  const box = (x, top, w, h, colour) => {
    ctx.fillStyle = colour;
    ctx.fillRect(x, top, w, h);
  };
  const endPage = () => {
    text(`${result.name}, ${result.subject}, Test ${result.testNumber}`.slice(0, 90), EDGE, HEIGHT - 22, { size: 9, colour: COLOUR.soft });
    text(`Page ${pageNumber}`, WIDTH - EDGE, HEIGHT - 22, { size: 9, colour: COLOUR.soft, align: 'right' });
    pdf.endPage();
  };
  const newPage = () => {
    if (pageNumber) endPage();
    ctx = pdf.beginPage(WIDTH, HEIGHT);
    pageNumber += 1;
    y = EDGE;
  };
  // Lines of one block, moving to a new page when the page is full.
  const paragraph = (value, x, width, options = {}) => {
    const size = options.size ?? 11;
    const height = size * 1.45;
    ctx.font = font(size, options.bold);
    for (const line of wrapText(ctx, value, width)) {
      if (y + height > BOTTOM) newPage();
      y += height;
      text(line, x, y - size * 0.35, options);
    }
  };
  const heading = (value) => {
    if (y + 70 > BOTTOM) newPage();
    y += 26;
    text(value, EDGE, y, { size: 15, bold: true, colour: COLOUR.violet });
    y += 6;
  };

  // Top band
  newPage();
  box(0, 0, WIDTH, 104, COLOUR.violet);
  box(0, 104, WIDTH, 4, COLOUR.yellow);
  ctx.save();
  ctx.beginPath();
  ctx.arc(EDGE + 40, 52, 40, 0, Math.PI * 2);
  ctx.clip();
  ctx.drawImage(logo, EDGE, 12, 80, 80);
  ctx.restore();
  text('Dreamline Achiever Academy', EDGE + 96, 50, { size: 23, bold: true, colour: '#fff' });
  text('Your Dream, Our Passion', EDGE + 96, 74, { size: 13, colour: COLOUR.yellow });

  // Student details and total
  y = 124;
  const details = [
    ['Name', result.name], ['Roll number', result.rollNo], ['Class', result.className],
    ['Subject', result.subject], ['Test number', result.testNumber],
    ['Date', new Intl.DateTimeFormat('en-IN', { dateStyle: 'long', timeZone: 'Asia/Kolkata' }).format(result.approvedAt)],
  ].filter(([, value]) => value);
  for (const [label, value] of details) {
    const top = y;
    paragraph(value, EDGE + 84, 236, { bold: true });
    text(label, EDGE, top + 12, { colour: COLOUR.soft });
  }
  box(WIDTH - EDGE - 170, 124, 170, 92, COLOUR.wash);
  const middle = WIDTH - EDGE - 85;
  text(`${result.total} / ${result.maximum}`, middle, 168, { size: 29, bold: true, colour: COLOUR.violet, align: 'center' });
  text(`${result.percentage}%`, middle, 198, { size: 17, bold: true, align: 'center' });
  y = Math.max(y, 216);

  heading('Topics to improve');
  if (!result.topics.length) paragraph('No weak topic in this test. Well done!', EDGE, WIDTH - EDGE * 2);
  for (const t of result.topics) paragraph(`• ${t.topic} (${t.marks} out of ${t.maxMarks})`, EDGE, WIDTH - EDGE * 2);

  heading('Marks for each question');
  const LEFT = EDGE + 130;
  const COLUMN = WIDTH - EDGE - LEFT;
  for (const r of result.rows) {
    if (y + 44 > BOTTOM) newPage();
    y += 6;
    ctx.strokeStyle = COLOUR.line;
    ctx.lineWidth = 0.75;
    ctx.beginPath();
    ctx.moveTo(EDGE, y);
    ctx.lineTo(WIDTH - EDGE, y);
    ctx.stroke();
    y += 4;
    const counted = r.status === 'counted' || r.status === 'notAttempted';
    text(`Q ${r.label}`, EDGE, y + 13, { bold: true });
    text(counted ? `${r.marks} / ${r.maxMarks}` : '–', LEFT - 14, y + 13, { bold: true, colour: COLOUR.violet, align: 'right' });
    if (STATUS[r.status]) paragraph(STATUS[r.status], LEFT, COLUMN);
    if (r.status === 'counted' && !r.mistake && r.marks === r.maxMarks) paragraph('Correct.', LEFT, COLUMN);
    if (counted) {
      for (const [label, value] of [['Mistake', r.mistake], ['Correct method', r.correctMethod], ['Feedback', r.feedback]]) {
        if (!value) continue;
        if (y + 32 > BOTTOM) newPage(); // keep the small heading with its text
        paragraph(label, LEFT, COLUMN, { size: 9, colour: COLOUR.soft });
        paragraph(value, LEFT, COLUMN);
      }
    }
    y += 2;
  }
  endPage();
  return pdf.close();
}
