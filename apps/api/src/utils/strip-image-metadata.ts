/**
 * Removes what a photo carries besides the picture (GPS position, camera, date, comments, embedded previews, anything
 * appended after the end) without re-encoding it. Only the parts needed to draw it are kept, plus the rotation flag,
 * without which phone photos turn sideways. Returns null for a file whose structure cannot be followed, so that
 * nothing unread is ever stored.
 */
export function stripImageMetadata(image: Buffer, type: 'jpg' | 'png' | 'webp'): Buffer | null {
  if (type === 'jpg') return stripJpeg(image);
  return type === 'png' ? stripPng(image) : stripWebp(image);
}

const EXIF_HEADER = 'Exif\0\0';
const startsWith = (data: Buffer, text: string): boolean =>
  data.toString('latin1', 0, text.length) === text;

/** A new EXIF (TIFF) block holding only the rotation flag of `tiff`; null when the picture is upright anyway. */
function rotationOnly(tiff: Buffer): Buffer | null {
  if (tiff.length < 8) return null;
  const little = startsWith(tiff, 'II');
  const u16 = (at: number) => (little ? tiff.readUInt16LE(at) : tiff.readUInt16BE(at));
  const ifd = little ? tiff.readUInt32LE(4) : tiff.readUInt32BE(4);
  if (ifd + 2 > tiff.length) return null;
  const end = Math.min(ifd + 2 + u16(ifd) * 12, tiff.length);
  for (let at = ifd + 2; at + 12 <= end; at += 12) {
    if (u16(at) !== 0x0112) continue;
    const value = u16(at + 8);
    if (value < 2 || value > 8) return null;
    // prettier-ignore
    return Buffer.from([0x4d, 0x4d, 0, 42, 0, 0, 0, 8, 0, 1, 1, 0x12, 0, 3, 0, 0, 0, 1, 0, value, 0, 0, 0, 0, 0, 0]);
  }
  return null;
}

/** The replacement for one application (APPn) or comment segment, or null to drop it. */
function jpegSegment(marker: number, segment: Buffer): Buffer | null {
  const data = segment.subarray(4);
  if (marker === 0xe0 && startsWith(data, 'JFIF\0')) return segment;
  if (marker === 0xe2 && startsWith(data, 'ICC_PROFILE\0')) return segment; // colours
  if (marker === 0xee && startsWith(data, 'Adobe')) return segment; // needed to decode some files
  if (marker !== 0xe1 || !startsWith(data, EXIF_HEADER)) return null;
  const tiff = rotationOnly(data.subarray(EXIF_HEADER.length));
  if (!tiff) return null;
  const header = Buffer.from([0xff, 0xe1, 0, 2 + EXIF_HEADER.length + tiff.length]);
  return Buffer.concat([header, Buffer.from(EXIF_HEADER, 'latin1'), tiff]);
}

function stripJpeg(image: Buffer): Buffer | null {
  const kept: Buffer[] = [image.subarray(0, 2)];
  let hasPicture = false;
  let at = 2;
  while (at + 1 < image.length) {
    if (image[at] !== 0xff) return null;
    const marker = image[at + 1];
    if (marker === 0xff) {
      at += 1; // fill byte
      continue;
    }
    if (marker === 0xd9) {
      kept.push(image.subarray(at, at + 2));
      break; // whatever follows the end of the picture is dropped
    }
    if (at + 4 > image.length) return null;
    const end = at + 2 + image.readUInt16BE(at + 2);
    if (end < at + 4 || end > image.length) return null;
    if (marker === 0xda) {
      // the compressed picture runs up to the next marker that is neither a stuffed byte nor a restart
      let next = end;
      while (
        next + 1 < image.length &&
        !(
          image[next] === 0xff &&
          image[next + 1] !== 0 &&
          (image[next + 1] < 0xd0 || image[next + 1] > 0xd7)
        )
      ) {
        next += 1;
      }
      if (next + 1 >= image.length) next = image.length;
      kept.push(image.subarray(at, next));
      hasPicture = true;
      at = next;
      continue;
    }
    const segment = image.subarray(at, end);
    const isExtra = (marker >= 0xe0 && marker <= 0xef) || marker === 0xfe;
    const replacement = isExtra ? jpegSegment(marker, segment) : segment;
    if (replacement) kept.push(replacement);
    at = end;
  }
  return hasPicture ? Buffer.concat(kept) : null;
}

const PNG_DRAWING_CHUNKS = new Set(
  'IHDR PLTE IDAT IEND tRNS gAMA cHRM sRGB iCCP sBIT cICP bKGD pHYs acTL fcTL fdAT'.split(' '),
);

function stripPng(image: Buffer): Buffer | null {
  const kept: Buffer[] = [image.subarray(0, 8)];
  let at = 8;
  while (at + 12 <= image.length) {
    const end = at + 12 + image.readUInt32BE(at);
    if (end > image.length) return null;
    const name = image.toString('latin1', at + 4, at + 8);
    if (PNG_DRAWING_CHUNKS.has(name)) kept.push(image.subarray(at, end));
    if (name === 'IEND') return Buffer.concat(kept);
    at = end;
  }
  return null;
}

const webpChunk = (name: string, data: Buffer): Buffer => {
  const header = Buffer.alloc(8);
  header.write(name, 'latin1');
  header.writeUInt32LE(data.length, 4);
  return Buffer.concat([header, data, Buffer.alloc(data.length % 2)]);
};

function stripWebp(image: Buffer): Buffer | null {
  const kept: Buffer[] = [];
  let hasPicture = false;
  let hasRotation = false;
  let at = 12;
  while (at + 8 <= image.length) {
    const name = image.toString('latin1', at, at + 4);
    const size = image.readUInt32LE(at + 4);
    if (at + 8 + size > image.length) return null;
    const data = image.subarray(at + 8, at + 8 + size);
    if (name === 'VP8 ' || name === 'VP8L' || name === 'ANMF') hasPicture = true;
    if (['VP8 ', 'VP8L', 'VP8X', 'ALPH', 'ANIM', 'ANMF', 'ICCP'].includes(name)) {
      kept.push(webpChunk(name, data));
    } else if (name === 'EXIF') {
      const tiff = rotationOnly(
        startsWith(data, EXIF_HEADER) ? data.subarray(EXIF_HEADER.length) : data,
      );
      if (tiff) {
        kept.push(webpChunk(name, tiff));
        hasRotation = true;
      }
    }
    at += 8 + size + (size % 2);
  }
  if (!hasPicture) return null;
  // the extended header says which extra chunks exist: EXIF is 0x08, XMP 0x04
  const extended = kept.find((chunk) => startsWith(chunk, 'VP8X'));
  if (extended) extended[8] = (extended[8] & ~0x0c) | (hasRotation ? 0x08 : 0);
  const body = Buffer.concat([Buffer.from('WEBP', 'latin1'), ...kept]);
  return webpChunk('RIFF', body);
}
