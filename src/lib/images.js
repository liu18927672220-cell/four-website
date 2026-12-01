// Safe image uploads: every file is decoded and re-encoded as WebP with a random name.
// This removes hidden data (EXIF/GPS) and anything that is not a real image.
import crypto from 'node:crypto';
import multer from 'multer';
import sharp from 'sharp';
import { SAFE_NAME } from './files.js';

const ALLOWED_FORMATS = new Set(['jpeg', 'png', 'webp', 'avif', 'heif']);
const MAX_PIXELS = 50_000_000;

export class ImageError extends Error {}

/** Express middleware that parses one optional image field. Errors are stored in req.uploadError. */
export function uploadField(config, field) {
  const mw = multer({
    storage: multer.memoryStorage(),
    limits: { fileSize: config.limits.uploadMaxMb * 1024 * 1024, files: 1, fields: 40, fieldSize: 20 * 1024 },
    fileFilter(req, file, cb) {
      if (/^image\/(jpeg|png|webp|avif|heic|heif)$/.test(file.mimetype)) return cb(null, true);
      const err = new Error('unsupported type');
      err.code = 'BAD_TYPE';
      cb(err);
    },
  }).single(field);

  return (req, res, next) => {
    mw(req, res, (err) => {
      if (err) {
        req.uploadError =
          err.code === 'LIMIT_FILE_SIZE'
            ? `حجم الصورة أكبر من ${config.limits.uploadMaxMb} ميگابايت.`
            : err.code === 'BAD_TYPE'
              ? 'نوع الملف غير مدعوم. ارفع صورة JPG أو PNG أو WebP.'
              : 'تعذر رفع الملف. حاول مرة ثانية.';
        req.file = undefined;
      }
      req.body ??= {};
      next();
    });
  };
}

/**
 * Re-encodes an uploaded image and stores it with `files` (see files.js).
 * @param {{ width: number, height?: number, thumbWidth?: number, thumbRatio?: number }} opts
 *   height set → the main image is cropped to exactly width×height.
 */
export async function saveImage(files, buffer, { width, height, thumbWidth, thumbRatio = 0.75 }) {
  let meta;
  try {
    meta = await sharp(buffer, { limitInputPixels: MAX_PIXELS }).metadata();
  } catch {
    throw new ImageError('الملف ليس صورة صالحة.');
  }
  if (!ALLOWED_FORMATS.has(meta.format)) throw new ImageError('نوع الصورة غير مدعوم. استخدم JPG أو PNG أو WebP.');

  const id = crypto.randomBytes(12).toString('hex');
  const image = `${id}.webp`;
  const thumb = thumbWidth ? `${id}-thumb.webp` : '';
  try {
    const main = sharp(buffer, { limitInputPixels: MAX_PIXELS }).rotate();
    if (height) main.resize({ width, height, fit: 'cover' });
    else main.resize({ width, withoutEnlargement: true });
    const mainBuf = await main.webp({ quality: 82 }).toBuffer();
    const thumbBuf = thumb
      ? await sharp(buffer, { limitInputPixels: MAX_PIXELS })
          .rotate()
          .resize({ width: thumbWidth, height: Math.round(thumbWidth * thumbRatio), fit: 'cover' })
          .webp({ quality: 78 })
          .toBuffer()
      : null;
    await files.put(image, mainBuf);
    if (thumb) await files.put(thumb, thumbBuf);
  } catch {
    await deleteImages(files, image, thumb);
    throw new ImageError('تعذرت معالجة الصورة. جرّب صورة JPG أو PNG ثانية.');
  }
  return { image, thumb };
}

export async function deleteImages(files, ...names) {
  for (const name of names) {
    if (!name || !SAFE_NAME.test(name)) continue;
    try {
      await files.remove(name);
    } catch {
      /* already gone */
    }
  }
}
