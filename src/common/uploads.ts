import { promisify } from 'util';
import { gunzip, gzip } from 'zlib';
import { BadRequestException } from '@nestjs/common';
import { UPLOAD_MAX_BYTES } from '@nusa-erp/core-manifest';
import * as sharp from 'sharp';

const pack = promisify(gzip);
const unpack = promisify(gunzip);

const LIMIT = `${UPLOAD_MAX_BYTES / 1024 / 1024} MB`;
/** Largest side of a photo or logo on screen and in a printed document */
const PICTURE_SIDE = 1200;
/** An A4 scan at 200 dpi stays sharp enough to read */
const SCAN_SIDE = 2500;
/** A small file can hold a huge image: this is what may be decoded */
const MAX_PIXELS = 60_000_000;

const SAFE_ATTACHMENT_MIME =
  '(image\\/(?:png|jpe?g|gif|webp|bmp)|application\\/pdf|text\\/(?:plain|csv)|application\\/(?:msword|zip|x-zip-compressed|vnd\\.openxmlformats-officedocument\\.[a-z0-9.-]+|vnd\\.ms-(?:excel|powerpoint)))';
const DATA_URI = new RegExp(`^data:${SAFE_ATTACHMENT_MIME}(;[a-z0-9-]+=[a-z0-9._-]+)*;base64,[A-Za-z0-9+/]*={0,2}$`, 'i');

/** What an image is according to its first bytes; the type the client sent is not trusted */
function imageFormat(buf: Buffer): 'png' | 'jpeg' | 'webp' | null {
  if (buf.length >= 8 && buf.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) return 'png';
  if (buf.length >= 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return 'jpeg';
  if (buf.length >= 12 && buf.toString('latin1', 0, 4) === 'RIFF' && buf.toString('latin1', 8, 12) === 'WEBP') return 'webp';
  return null;
}

/** Encodes an image again, upright and at most `side` pixels, without its metadata (a phone photo carries its location) */
async function compressImage(buf: Buffer, format: 'png' | 'jpeg' | 'webp', side: number): Promise<{ mimeType: string; data: Buffer }> {
  const image = sharp(buf, { limitInputPixels: MAX_PIXELS, failOn: 'error' }).autoOrient().resize({ width: side, height: side, fit: 'inside', withoutEnlargement: true });
  if (format === 'webp') return { mimeType: 'image/webp', data: await image.webp({ quality: 82 }).toBuffer() };
  const jpeg = (from: sharp.Sharp) => from.jpeg({ quality: 82, mozjpeg: true }).toBuffer();
  if (format === 'jpeg') return { mimeType: 'image/jpeg', data: await jpeg(image) };
  // A drawing is smaller as PNG, a photo as JPEG; a transparent image has to stay PNG
  const png = await image.png({ compressionLevel: 9 }).toBuffer();
  const photo = (await sharp(png).stats()).isOpaque ? await jpeg(sharp(png)) : null;
  return photo && photo.length < png.length ? { mimeType: 'image/jpeg', data: photo } : { mimeType: 'image/png', data: png };
}

function assertSize(data: Buffer, label: string) {
  if (data.length > UPLOAD_MAX_BYTES) throw new BadRequestException(`The ${label} can be at most ${LIMIT}`);
}

/** The body of a photo or logo upload, compressed. Only what this server encoded itself is stored. */
export async function readImageUpload(body: unknown, label: string): Promise<{ mimeType: string; data: Buffer }> {
  if (!Buffer.isBuffer(body) || body.length === 0) throw new BadRequestException(`Upload the ${label} as a PNG or JPEG image`);
  assertSize(body, label);
  const format = imageFormat(body);
  if (format !== 'png' && format !== 'jpeg') throw new BadRequestException(`The ${label} must be a PNG or JPEG image`);
  try {
    return await compressImage(body, format, PICTURE_SIDE);
  } catch {
    throw new BadRequestException(`The ${label} is not a valid PNG or JPEG image`);
  }
}

/**
 * The file in a base64 data URI. Nothing else (a javascript: or http: URL, or active HTML/SVG content) may be stored, because the
 * browser opens the file through such a text again.
 */
export function readDataUri(uri: unknown): { mimeType: string; data: Buffer } {
  if (typeof uri !== 'string' || !DATA_URI.test(uri)) throw new BadRequestException('The file must be a document or an image (PDF, Office, PNG, JPG, …)');
  const data = Buffer.from(uri.slice(uri.indexOf(',') + 1), 'base64');
  assertSize(data, 'file');
  return { mimeType: uri.slice(5, uri.indexOf(';')).toLowerCase(), data };
}

/**
 * A file as it is stored. An image is encoded again when that makes it smaller; any other document keeps every byte (a PDF can carry a
 * digital signature) and is only zipped in the database.
 */
export async function packFile(file: { fileName: string; mimeType: string; data: Buffer }) {
  assertSize(file.data, 'file');
  const format = imageFormat(file.data);
  // An animation would lose its frames, and an image that cannot be read is kept as it came
  const image = format
    ? await sharp(file.data, { limitInputPixels: MAX_PIXELS })
        .metadata()
        .then((m) => ((m.pages ?? 1) > 1 ? null : compressImage(file.data, format, SCAN_SIDE)))
        .catch(() => null)
    : null;
  const original = { data: file.data, mimeType: format ? `image/${format}` : file.mimeType };
  const stored = image && image.data.length < file.data.length ? image : original;
  const fileName = stored.mimeType === 'image/jpeg' ? file.fileName.trim().replace(/\.png$/i, '.jpg') : file.fileName.trim();
  return { fileName: fileName.slice(0, 255), mimeType: stored.mimeType, fileSize: stored.data.length, content: await pack(stored.data) };
}

/** Files stored before compression are a base64 data URI in `fileData` */
export async function unpackFile(row: { content: Uint8Array | null; fileData: string | null }): Promise<Buffer> {
  if (row.content) return unpack(row.content);
  const text = row.fileData ?? '';
  return Buffer.from(text.slice(text.indexOf(',') + 1), 'base64');
}
