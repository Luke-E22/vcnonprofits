import { OG_IMAGE_CACHE_CONTROL, renderOgImage } from '@/components/home/og';
import { site } from '@/config/site';
import { data, isPreviewMode } from '@/lib/data';

// The Open Graph image of one Policy Agenda position (SPEC 10): the stacked reverse lockup on
// navy with the position's title in Newsreader, so a shared or quoted position carries its own
// title instead of the site tagline. It reads the position the way the page does: drafts only in
// preview mode, and a 404 for anything the page would not show. The read makes the route render
// per request, so the image goes out with OG_IMAGE_CACHE_CONTROL for the CDN to keep; the 404 does
// not.

export const alt = `The title of a ${site.name} Policy Agenda position beside the coalition's stacked lockup, on navy.`;
export const size = { width: 1200, height: 630 };
export const contentType = 'image/png';

interface PositionImageProps {
  params: Promise<{ slug: string }>;
}

export default async function PositionOpenGraphImage({ params }: PositionImageProps) {
  const { slug } = await params;
  const position = await data.getPolicyPosition(slug, { includeDrafts: isPreviewMode() });
  if (!position) return new Response('Not found', { status: 404 });
  return renderOgImage({
    title: position.title,
    headers: { 'Cache-Control': OG_IMAGE_CACHE_CONTROL },
  });
}
