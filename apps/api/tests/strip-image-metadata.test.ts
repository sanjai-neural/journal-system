import { describe, expect, it } from 'vitest';
import { stripImageMetadata } from '../src/utils/strip-image-metadata.js';

const bytes = (text: string) => Buffer.from(text, 'latin1');
const SECRET = 'GPS-51.5074N';

/** A big-endian EXIF block with one entry, the orientation, followed by a stand-in for private data. */
const exif = (orientation: number) =>
  Buffer.concat([
    bytes('MM\0\x2a\0\0\0\x08\0\x01\x01\x12\0\x03\0\0\0\x01\0'),
    Buffer.from([orientation]),
    bytes(`\0\0\0\0\0\0${SECRET}`),
  ]);

const segment = (marker: number, data: Buffer) =>
  Buffer.concat([
    Buffer.from([0xff, marker, (data.length + 2) >> 8, (data.length + 2) & 0xff]),
    data,
  ]);
const SOI = Buffer.from([0xff, 0xd8]);
// two scans, as a progressive JPEG has, with a table between them; a stuffed byte and a restart marker stay whole
const SCAN = Buffer.from(
  [
    [0xff, 0xda, 0, 2, 0x11, 0xff, 0, 0x22, 0xff, 0xd0, 0x33],
    [0xff, 0xc4, 0, 4, 1, 2],
    [0xff, 0xda, 0, 2, 0x44, 0x55],
  ].flat(),
);
const EOI = Buffer.from([0xff, 0xd9]);
const jfif = segment(0xe0, bytes('JFIF\0\x01\x02'));
const table = segment(0xdb, bytes('\0\x01\x02\x03'));

const jpeg = (orientation: number) =>
  Buffer.concat([
    SOI,
    jfif,
    segment(0xe1, Buffer.concat([bytes('Exif\0\0'), exif(orientation)])),
    segment(0xe1, bytes(`http://ns.adobe.com/xap/1.0/\0${SECRET}`)),
    segment(0xed, bytes(SECRET)),
    segment(0xfe, bytes(SECRET)),
    table,
    SCAN,
    EOI,
    bytes(`appended ${SECRET}`),
  ]);

const pngChunk = (name: string, data: string) => {
  const head = Buffer.alloc(8);
  head.writeUInt32BE(data.length);
  head.write(name, 4, 'latin1');
  return Buffer.concat([head, bytes(data), Buffer.alloc(4)]);
};
const PNG_HEAD = bytes('\x89PNG\r\n\x1a\n');

const riffChunk = (name: string, data: Buffer) => {
  const head = Buffer.alloc(8);
  head.write(name, 'latin1');
  head.writeUInt32LE(data.length, 4);
  return Buffer.concat([head, data, Buffer.alloc(data.length % 2)]);
};
const webp = (...chunks: Buffer[]) => riffChunk('RIFF', Buffer.concat([bytes('WEBP'), ...chunks]));
const vp8x = (flags: number) => riffChunk('VP8X', Buffer.from([flags, 0, 0, 0, 0, 0, 0, 0, 0, 0]));
const pixels = riffChunk('VP8L', bytes('\x2f\x01\x02\x03\x04'));

describe('stripImageMetadata', () => {
  it('keeps only what draws a JPEG', () => {
    const clean = stripImageMetadata(jpeg(1), 'jpg')!;
    expect(clean.equals(Buffer.concat([SOI, jfif, table, SCAN, EOI]))).toBe(true);
  });

  it('keeps the rotation of a sideways JPEG and nothing else from its EXIF', () => {
    const clean = stripImageMetadata(jpeg(6), 'jpg')!;
    expect(clean.includes(SECRET)).toBe(false);
    const rotated = clean.indexOf('Exif\0\0', 0, 'latin1');
    expect(rotated).toBeGreaterThan(0);
    expect(clean[rotated + 6 + 19]).toBe(6);
    // cleaning a cleaned file changes nothing
    expect(stripImageMetadata(clean, 'jpg')!.equals(clean)).toBe(true);
  });

  it('keeps only the drawing chunks of a PNG', () => {
    const picture = [pngChunk('IHDR', 'h'.repeat(13)), pngChunk('IDAT', 'pixels')];
    const end = pngChunk('IEND', '');
    const dirty = Buffer.concat([
      PNG_HEAD,
      picture[0],
      pngChunk('tEXt', SECRET),
      pngChunk('eXIf', SECRET),
      picture[1],
      end,
      bytes(SECRET),
    ]);
    expect(
      stripImageMetadata(dirty, 'png')!.equals(Buffer.concat([PNG_HEAD, ...picture, end])),
    ).toBe(true);
  });

  it('removes EXIF and XMP from a WebP and corrects its header', () => {
    const dirty = webp(
      vp8x(0x0c),
      pixels,
      riffChunk('EXIF', exif(1)),
      riffChunk('XMP ', bytes(SECRET)),
    );
    expect(stripImageMetadata(dirty, 'webp')!.equals(webp(vp8x(0), pixels))).toBe(true);

    const sideways = stripImageMetadata(
      webp(vp8x(0x08), pixels, riffChunk('EXIF', exif(8))),
      'webp',
    )!;
    expect(sideways.includes(SECRET)).toBe(false);
    expect(sideways.includes('EXIF')).toBe(true);
    expect(sideways[20]).toBe(0x08);
  });

  it('refuses a file it cannot follow', () => {
    expect(stripImageMetadata(jpeg(1).subarray(0, 8), 'jpg')).toBeNull();
    expect(stripImageMetadata(Buffer.concat([SOI, EOI]), 'jpg')).toBeNull();
    expect(stripImageMetadata(Buffer.concat([PNG_HEAD, pngChunk('IHDR', 'x')]), 'png')).toBeNull();
    expect(stripImageMetadata(webp(vp8x(0)), 'webp')).toBeNull();
    expect(stripImageMetadata(webp(pixels).subarray(0, 22), 'webp')).toBeNull();
  });
});
