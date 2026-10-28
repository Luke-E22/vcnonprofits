import { renderOgImage } from '@/components/home/og';
import { site } from '@/config/site';

// The default Open Graph image for every page without its own (SPEC 10): the stacked reverse
// lockup on navy with the site tagline in Newsreader. Rendered by src/components/home/og.tsx,
// which other routes can use for their own images.

export const alt = `${site.name}. ${site.tagline}`;
export const size = { width: 1200, height: 630 };
export const contentType = 'image/png';

export default async function OpenGraphImage() {
  return renderOgImage({ title: site.tagline });
}
