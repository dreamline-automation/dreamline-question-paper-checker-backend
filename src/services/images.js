import sharp from 'sharp';
import { AppError } from './errors.js';

const LONG_EDGE = 2300; // sharp enough for handwriting without wasting storage

// Makes a clean page image, a small preview, and a list of quality warnings.
export async function preparePage(input) {
  let meta;
  let image;
  try {
    const options = { limitInputPixels: 120_000_000, failOn: 'error' };
    meta = await sharp(input, options).metadata();
    if (!['jpeg', 'png', 'webp'].includes(meta.format)) throw new Error('format');
    image = await sharp(input, options)
      .rotate() // use the direction saved by the phone camera; hidden photo details (like location) are dropped
      .flatten({ background: '#fff' })
      .resize({ width: LONG_EDGE, height: LONG_EDGE, fit: 'inside', withoutEnlargement: true })
      .jpeg({ quality: 82 })
      .toBuffer();
  } catch {
    throw new AppError(400, 'BAD_IMAGE', 'This photo is damaged or cannot be opened. Please take it again.');
  }
  const thumb = await sharp(image).resize({ width: 480, height: 640, fit: 'inside' }).jpeg({ quality: 70 }).toBuffer();
  const warnings = await findWarnings(image);
  if (Math.max(meta.width, meta.height) < 1000) warnings.push('small');
  return { image, thumb, warnings };
}

const TILE = 40;

export async function measure(image) {
  const { data, info } = await sharp(image)
    .resize({ width: 1200, height: 1200, fit: 'inside', withoutEnlargement: true })
    .greyscale()
    .raw()
    .toBuffer({ resolveWithObject: true });
  const { width, height } = info;
  const sharpness = [];
  const paper = [];
  // Look only at small squares that contain writing. In sharp writing the change from
  // paper to ink happens within a pixel or two; in blurred writing it is spread out.
  for (let ty = 1; ty + TILE < height; ty += TILE) {
    for (let tx = 1; tx + TILE < width; tx += TILE) {
      let min = 255;
      let max = 0;
      let steepest = 0;
      for (let y = ty; y < ty + TILE; y++) {
        for (let x = tx; x < tx + TILE; x++) {
          const i = y * width + x;
          const v = data[i];
          if (v < min) min = v;
          if (v > max) max = v;
          const step = Math.max(Math.abs(v - data[i - 1]), Math.abs(v - data[i - width]));
          if (step > steepest) steepest = step;
        }
      }
      paper.push(max);
      if (max - min > 45) sharpness.push(steepest / (max - min));
    }
  }
  const middle = (list) => list.sort((a, b) => a - b)[Math.floor(list.length / 2)] ?? 0;
  return { inkShare: sharpness.length / Math.max(1, paper.length), sharpness: middle(sharpness), brightness: middle(paper) };
}

async function findWarnings(image) {
  const m = await measure(image);
  const warnings = [];
  if (m.brightness < 90) warnings.push('dark');
  if (m.inkShare < 0.004) warnings.push('blank');
  else if (m.sharpness < 0.3) warnings.push('blurred');
  return warnings;
}
