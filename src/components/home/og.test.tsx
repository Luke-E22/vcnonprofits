/**
 * @vitest-environment node
 */
import { describe, expect, it } from 'vitest';

import OpenGraphImage, { alt, contentType, size } from '@/app/opengraph-image';
import { site } from '@/config/site';
import tokens from '@/design/tokens.json';

import {
  OG_IMAGE_CACHE_CONTROL,
  OG_IMAGE_CONTENT_TYPE,
  OG_IMAGE_SIZE,
  ogTitle,
  renderOgImage,
  tokenColor,
} from './og';

const PNG_SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a];

/** The width and height from a PNG's IHDR chunk. */
function pngSize(bytes: Uint8Array): { width: number; height: number } {
  expect(Array.from(bytes.subarray(0, 8))).toEqual(PNG_SIGNATURE);
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  return { width: view.getUint32(16), height: view.getUint32(20) };
}

describe('renderOgImage', () => {
  it('returns a 1200 by 630 PNG image response', async () => {
    const response = await renderOgImage({ title: site.tagline });
    expect(response.headers.get('content-type')).toBe('image/png');
    expect(pngSize(new Uint8Array(await response.arrayBuffer()))).toEqual({
      width: 1200,
      height: 630,
    });
  }, 20000);

  it('sends the headers it is given in place of the ImageResponse defaults', async () => {
    const plain = await renderOgImage({ title: site.tagline });
    expect(plain.headers.get('cache-control')).not.toContain('s-maxage');
    const cached = await renderOgImage({
      title: site.tagline,
      headers: { 'Cache-Control': OG_IMAGE_CACHE_CONTROL },
    });
    expect(cached.headers.get('cache-control')).toBe(OG_IMAGE_CACHE_CONTROL);
    expect(cached.headers.get('content-type')).toBe('image/png');
    expect(pngSize(new Uint8Array(await cached.arrayBuffer()))).toEqual(OG_IMAGE_SIZE);
  }, 20000);

  it('renders a long page title as well', async () => {
    const response = await renderOgImage({
      title:
        'Boys and Girls Club of Greater Oxnard and Port Hueneme, with a name long enough to be cut at a word boundary',
    });
    expect(response.headers.get('content-type')).toBe(OG_IMAGE_CONTENT_TYPE);
    expect(pngSize(new Uint8Array(await response.arrayBuffer()))).toEqual(OG_IMAGE_SIZE);
  }, 20000);
});

describe('the default opengraph-image route', () => {
  it('exports the size, content type and alt text Next.js reads', () => {
    expect(size).toEqual(OG_IMAGE_SIZE);
    expect(contentType).toBe('image/png');
    expect(alt).toContain(site.name);
    expect(alt).toContain(site.tagline);
  });

  it('renders the tagline image', async () => {
    const response = await OpenGraphImage();
    expect(response.headers.get('content-type')).toBe('image/png');
  }, 20000);
});

describe('og helpers', () => {
  it('reads colors from tokens.json, following aliases', () => {
    const navy = tokens.color.tokens.find((token) => token.name === 'navy');
    expect(tokenColor('navy')).toBe((navy?.value as { light: string }).light);
    expect(tokenColor('link')).toBe(tokenColor('pacific'));
    expect(() => tokenColor('not-a-token')).toThrow();
  });

  it('collapses whitespace and cuts a long title at a word boundary', () => {
    expect(ogTitle('  One   voice\nfor all. ')).toBe('One voice for all.');
    const long = ogTitle('word '.repeat(60));
    expect(long.length).toBeLessThanOrEqual(123);
    expect(long.endsWith('word...')).toBe(true);
  });
});
