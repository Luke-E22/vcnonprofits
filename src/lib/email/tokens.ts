// Design tokens for email. Email clients cannot read CSS variables, so this is the one place in
// the app where hex values appear, and they are read from tokens.json, never typed by hand.

import tokens from '@/design/tokens.json';

type ColorValue = string | { light: string; dark: string };
type ColorToken = { name: string; value: ColorValue };
type SimpleToken = { name: string; value: string };
type TypeStyle = {
  name: string;
  fontSize: string;
  lineHeight: string;
  fontWeight: number;
  letterSpacing?: string;
  fontStyle?: string;
};
type TypeGroup = { family: 'serif' | 'sans' | 'mono'; styles: TypeStyle[] };

const colorTokens = tokens.color.tokens as unknown as ColorToken[];
const spacingTokens = tokens.spacing.tokens as unknown as SimpleToken[];
const radiusTokens = tokens.radius.tokens as unknown as SimpleToken[];
const typeGroups = tokens.type.groups as unknown as TypeGroup[];
const families = tokens.type.families as Record<'serif' | 'sans' | 'mono', string>;

function find<T extends { name: string }>(list: T[], name: string, kind: string): T {
  const token = list.find((entry) => entry.name === name);
  if (!token) throw new Error(`Unknown ${kind} token: ${name}`);
  return token;
}

/** The hex value of a color token for one theme. Aliases such as "{pacific}" resolve. */
export function emailColor(name: string, theme: 'light' | 'dark' = 'light'): string {
  const { value } = find(colorTokens, name, 'color');
  if (typeof value === 'string') {
    const alias = /^\{(.+)\}$/.exec(value);
    return alias ? emailColor(alias[1], theme) : value;
  }
  return value[theme];
}

export function emailSpace(name: string): string {
  return find(spacingTokens, name, 'spacing').value;
}

export function emailRadius(name: string): string {
  return find(radiusTokens, name, 'radius').value;
}

/** A type style with its font family stack resolved from tokens.json. */
export function emailType(name: string): TypeStyle & { fontFamily: string } {
  for (const group of typeGroups) {
    const style = group.styles.find((entry) => entry.name === name);
    if (style) return { ...style, fontFamily: families[group.family] };
  }
  throw new Error(`Unknown type style: ${name}`);
}

/** Inline CSS for a type style: family, size, line height, weight, spacing, style. */
export function emailTypeCss(name: string): string {
  const style = emailType(name);
  const parts = [
    `font-family:${style.fontFamily}`,
    `font-size:${style.fontSize}`,
    `line-height:${style.lineHeight}`,
    `font-weight:${style.fontWeight}`,
  ];
  if (style.letterSpacing) parts.push(`letter-spacing:${style.letterSpacing}`);
  if (style.fontStyle) parts.push(`font-style:${style.fontStyle}`);
  return parts.join(';');
}
