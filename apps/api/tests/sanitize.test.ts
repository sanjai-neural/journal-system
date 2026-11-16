import { describe, expect, it } from 'vitest';
import { sanitizedString, sanitizeText } from '../src/utils/sanitize.js';

describe('sanitizeText', () => {
  it('removes tags and the contents of script/style blocks', () => {
    expect(sanitizeText('Hello <b>world</b>')).toBe('Hello world');
    expect(sanitizeText('<script>alert(1)</script>Safe')).toBe('Safe');
    expect(sanitizeText('<style>body{display:none}</style>Visible')).toBe('Visible');
    expect(sanitizeText('<img src=x onerror=alert(1)>text')).toBe('text');
    expect(sanitizeText('<a href="javascript:alert(1)">click</a>')).toBe('click');
  });

  it('preserves legitimate scholarly characters', () => {
    expect(sanitizeText('p < 0.05 and q > 3 & r')).toBe('p < 0.05 and q > 3 & r');
    expect(sanitizeText('AT&T “quotes” and naïve café')).toBe('AT&T “quotes” and naïve café');
  });

  it('cannot be tricked by entity-encoded or double-encoded payloads', () => {
    const payloads = [
      '&lt;script&gt;alert(1)&lt;/script&gt;',
      '&amp;lt;script&amp;gt;alert(1)&amp;lt;/script&amp;gt;',
      '&lt;img src=x onerror=alert(1)&gt;',
      '&amp;amp;lt;b&amp;amp;gt;bold&amp;amp;lt;/b&amp;amp;gt;',
    ];
    for (const payload of payloads) {
      const clean = sanitizeText(payload);
      expect(clean).not.toMatch(/<\/?[a-z!]/i);
    }
  });

  it('removes null bytes and is idempotent', () => {
    expect(sanitizeText('a\u0000b')).toBe('ab');
    const once = sanitizeText('<p>x &amp;lt;i&amp;gt; y</p>');
    expect(sanitizeText(once)).toBe(once);
  });
});

describe('sanitizedString', () => {
  it('enforces length bounds AFTER sanitisation', () => {
    const schema = sanitizedString({ min: 5, max: 10 });
    expect(schema.safeParse('<b>hi</b>').success).toBe(false); // "hi" < 5
    expect(schema.safeParse('<b>hello</b>').success).toBe(true);
    expect(schema.safeParse('<b>hello</b>').success && schema.parse('<b>hello</b>')).toBe('hello');
    expect(schema.safeParse('x'.repeat(11)).success).toBe(false);
  });

  it('bounds raw input size to limit CPU on hostile payloads', () => {
    const schema = sanitizedString({ max: 10, rawMax: 50 });
    expect(schema.safeParse('<'.repeat(51)).success).toBe(false);
  });
});
