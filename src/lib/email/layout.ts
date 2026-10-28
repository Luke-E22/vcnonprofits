// The minimal HTML wrapper for every email: sand ground, a raised card, navy headings, 16px body,
// and a one-line footer with the site name and URL. No deductibility or lobbying claim lives here.

import { SITE_NAME, siteUrl } from './site-url';
import { emailColor, emailRadius, emailSpace, emailType, emailTypeCss } from './tokens';

const CARD_MAX_WIDTH = '560px';

export function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export type EmailLayoutInput = {
  /** The document title, usually the subject. */
  title: string;
  /** Already-escaped HTML for the card. */
  bodyHtml: string;
};

export function renderEmailLayout({ title, bodyHtml }: EmailLayoutInput): string {
  const url = siteUrl();
  const body = emailType('body');
  const bodyFont = `font-family:${body.fontFamily};font-size:${body.fontSize};line-height:${body.lineHeight}`;
  return [
    '<!doctype html>',
    '<html lang="en">',
    '<head>',
    '<meta charset="utf-8">',
    '<meta name="viewport" content="width=device-width, initial-scale=1">',
    '<meta name="color-scheme" content="light">',
    `<title>${escapeHtml(title)}</title>`,
    '</head>',
    `<body style="margin:0;padding:0;background:${emailColor('surface')};color:${emailColor('ink')};${bodyFont};">`,
    `<table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="background:${emailColor('surface')};">`,
    `<tr><td align="center" style="padding:${emailSpace('space-6')} ${emailSpace('space-4')};">`,
    `<table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="max-width:${CARD_MAX_WIDTH};">`,
    `<tr><td style="padding:0 0 ${emailSpace('space-4')};${emailTypeCss('label')};text-transform:uppercase;color:${emailColor('ink-muted')};">${escapeHtml(SITE_NAME)}</td></tr>`,
    `<tr><td style="background:${emailColor('surface-raised')};border:1px solid ${emailColor('line')};border-radius:${emailRadius('radius-lg')};padding:${emailSpace('space-5')};color:${emailColor('ink')};${bodyFont};">`,
    bodyHtml,
    '</td></tr>',
    `<tr><td style="padding:${emailSpace('space-4')} 0 0;${emailTypeCss('caption')};color:${emailColor('ink-muted')};">${escapeHtml(SITE_NAME)} &middot; <a href="${escapeHtml(url)}" style="color:${emailColor('ink-muted')};">${escapeHtml(url)}</a></td></tr>`,
    '</table>',
    '</td></tr>',
    '</table>',
    '</body>',
    '</html>',
  ].join('\n');
}
