// The Open Graph image renderer (SPEC 10): the stacked reverse lockup on a navy ground with a
// title in Newsreader. src/app/opengraph-image.tsx uses it with the site tagline, and the
// opengraph-image files of a profile, a story and a Policy Agenda position with that record's own
// name, headline or title; other routes can import renderOgImage for their own image. Server only: it reads the lockup and
// the font from public/ through the file system. satori reads neither WOFF2 nor variable fonts,
// so the font is decoded (woff2.ts) and drawn as a static instance at the title's weight and
// optical size (font-instance.ts).
//
// This is the one place a hex value is read into JavaScript: an image has no CSS variables, so
// the colors come from src/design/tokens.json at build time instead of being typed here.

import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { ImageResponse } from 'next/og';

import tokens from '@/design/tokens.json';

import { instantiateVariableFont } from './font-instance';
import { decodeWoff2 } from './woff2';

export const OG_IMAGE_SIZE = { width: 1200, height: 630 } as const;
export const OG_IMAGE_CONTENT_TYPE = 'image/png';

/**
 * The Cache-Control for an image drawn from one public record (a profile, a story, a position).
 * Those routes read the database, so they render per request, and ImageResponse's own default
 * (public, max-age=0, must-revalidate) would leave the CDN no copy: every crawler fetch would pay
 * for a read and a render. The record is public and the same for every viewer, so a shared cache
 * may keep the image an hour and serve a stale copy for a day while it fetches a fresh one. A 404
 * is never sent with it.
 */
export const OG_IMAGE_CACHE_CONTROL = 'public, s-maxage=3600, stale-while-revalidate=86400';

const FONT_FILE = path.join('public', 'fonts', 'Newsreader-Variable.woff2');
const LOCKUP_FILE = path.join('public', 'logos', 'vcn-lockup-stacked-reverse.svg');
/** The lockup's own viewBox, 263 by 216, scaled up for the image. Never stretched. */
const LOCKUP_RATIO = 216 / 263;
const LOCKUP_WIDTH = 330;
/** Titles longer than this drop from display-xl to display. */
const LONG_TITLE = 60;
/** Titles longer than this are cut at a word boundary. */
const MAX_TITLE = 120;

type ColorValue = string | { light: string; dark: string };

/** A color token's light value from tokens.json, following an alias such as "{pacific}". */
export function tokenColor(name: string): string {
  const entry = tokens.color.tokens.find((token) => token.name === name);
  if (!entry) throw new Error(`tokens.json has no color token named ${name}`);
  const value = entry.value as ColorValue;
  if (typeof value === 'string') {
    const alias = /^\{(.+)\}$/.exec(value);
    return alias ? tokenColor(alias[1]) : value;
  }
  return value.light;
}

function px(value: string): number {
  const parsed = Number.parseFloat(value);
  if (!Number.isFinite(parsed)) throw new Error(`Not a pixel value: ${value}`);
  return parsed;
}

function spaceToken(name: string): number {
  const entry = tokens.spacing.tokens.find((token) => token.name === name);
  if (!entry) throw new Error(`tokens.json has no spacing token named ${name}`);
  return px(entry.value);
}

type FontWeight = 100 | 200 | 300 | 400 | 500 | 600 | 700 | 800 | 900;

/** A token weight as one of the nine weights the image renderer names fonts by. */
function fontWeightOf(value: unknown): FontWeight {
  const weight = typeof value === 'number' ? Math.round(value / 100) * 100 : 400;
  return Math.min(900, Math.max(100, weight)) as FontWeight;
}

interface TitleStyle {
  fontSize: number;
  fontWeight: FontWeight;
  lineHeight: string;
  letterSpacing: number;
}

function typeStyle(name: 'display-xl' | 'display'): TitleStyle {
  const style = tokens.type.groups
    .flatMap((group) => group.styles as Array<Record<string, unknown>>)
    .find((entry) => entry.name === name);
  if (!style) throw new Error(`tokens.json has no type style named ${name}`);
  const fontSize = px(String(style.fontSize));
  const letterSpacing =
    typeof style.letterSpacing === 'string' ? Number.parseFloat(style.letterSpacing) * fontSize : 0;
  const fontWeight = fontWeightOf(style.fontWeight);
  return { fontSize, fontWeight, lineHeight: `${px(String(style.lineHeight))}px`, letterSpacing };
}

/** The title as the image shows it: whitespace collapsed, cut at a word boundary when long. */
export function ogTitle(title: string): string {
  const clean = title.replace(/\s+/g, ' ').trim();
  if (clean.length <= MAX_TITLE) return clean;
  const cut = clean.slice(0, MAX_TITLE);
  const space = cut.lastIndexOf(' ');
  return `${(space > MAX_TITLE / 2 ? cut.slice(0, space) : cut).replace(/[\s,.;:]+$/, '')}...`;
}

interface OgAssets {
  /** Newsreader as TrueType, still variable. */
  font: Uint8Array;
  lockup: string;
  /** Static instances already drawn, by weight and optical size. */
  instances: Map<string, ArrayBuffer>;
}

let assets: Promise<OgAssets> | null = null;

async function loadAssets(root: string): Promise<OgAssets> {
  const [woff2, svg] = await Promise.all([
    readFile(path.join(root, FONT_FILE)),
    readFile(path.join(root, LOCKUP_FILE)),
  ]);
  const font = decodeWoff2(new Uint8Array(woff2.buffer, woff2.byteOffset, woff2.byteLength));
  return {
    font,
    lockup: `data:image/svg+xml;base64,${svg.toString('base64')}`,
    instances: new Map(),
  };
}

/**
 * Newsreader at the title's weight, with its optical size following the font size (BRAND.md).
 * satori draws static fonts only, so the variable font is instanced here, once per style.
 */
function fontFor(assets: OgAssets, style: TitleStyle): ArrayBuffer {
  const key = `${style.fontWeight}/${style.fontSize}`;
  let instance = assets.instances.get(key);
  if (!instance) {
    const bytes = instantiateVariableFont(assets.font, {
      wght: style.fontWeight,
      opsz: style.fontSize,
    });
    instance = bytes.buffer.slice(
      bytes.byteOffset,
      bytes.byteOffset + bytes.byteLength,
    ) as ArrayBuffer;
    assets.instances.set(key, instance);
  }
  return instance;
}

/** The decoded font and the lockup, read once per process. A failed read is retried next time. */
function getAssets(root: string): Promise<OgAssets> {
  if (!assets) {
    assets = loadAssets(root).catch((error: unknown) => {
      assets = null;
      throw error;
    });
  }
  return assets;
}

export interface RenderOgImageOptions {
  /** The page title, or the site tagline for the default image. */
  title: string;
  /** The project root that holds public/. Defaults to the working directory. */
  root?: string;
  /** Response headers that replace ImageResponse's defaults, such as OG_IMAGE_CACHE_CONTROL. */
  headers?: Record<string, string>;
}

/** A 1200 by 630 PNG: the stacked reverse lockup and the title on navy. */
export async function renderOgImage({
  title,
  root = process.cwd(),
  headers,
}: RenderOgImageOptions): Promise<ImageResponse> {
  const loaded = await getAssets(root);
  const text = ogTitle(title);
  const style = typeStyle(text.length > LONG_TITLE ? 'display' : 'display-xl');
  const font = fontFor(loaded, style);
  const lockupHeight = Math.round(LOCKUP_WIDTH * LOCKUP_RATIO);

  return new ImageResponse(
    <div
      style={{
        width: '100%',
        height: '100%',
        display: 'flex',
        alignItems: 'center',
        gap: spaceToken('space-8'),
        padding: `${spaceToken('space-8')}px ${spaceToken('space-9')}px`,
        background: tokenColor('navy'),
        color: tokenColor('on-navy'),
        fontFamily: 'Newsreader',
      }}
    >
      {/* Decorative inside the image; the route's alt export describes the whole picture. */}
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img src={loaded.lockup} width={LOCKUP_WIDTH} height={lockupHeight} alt="" />
      <div
        style={{
          display: 'flex',
          flex: 1,
          fontSize: style.fontSize,
          fontWeight: style.fontWeight,
          lineHeight: style.lineHeight,
          letterSpacing: style.letterSpacing,
        }}
      >
        {text}
      </div>
    </div>,
    {
      ...OG_IMAGE_SIZE,
      fonts: [{ name: 'Newsreader', data: font, style: 'normal', weight: style.fontWeight }],
      ...(headers ? { headers } : {}),
    },
  );
}
