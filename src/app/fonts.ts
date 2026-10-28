// The two brand faces, self-hosted as variable fonts. No Google Fonts request anywhere.
import localFont from 'next/font/local';

export const newsreader = localFont({
  src: '../../public/fonts/Newsreader-Variable.woff2',
  variable: '--font-newsreader',
  weight: '200 800',
  style: 'normal',
  display: 'swap',
  adjustFontFallback: 'Times New Roman',
});

export const publicSans = localFont({
  src: '../../public/fonts/PublicSans-Variable.woff2',
  variable: '--font-public-sans',
  weight: '100 900',
  style: 'normal',
  display: 'swap',
  adjustFontFallback: 'Arial',
});
