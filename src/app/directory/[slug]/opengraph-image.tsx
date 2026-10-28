import { OG_IMAGE_CACHE_CONTROL, renderOgImage } from '@/components/home/og';
import { site } from '@/config/site';
import { data } from '@/lib/data';

// The Open Graph image of one organization profile (SPEC 5.5, 10): the stacked reverse lockup on
// navy with the organization's name in Newsreader. The profile's generateMetadata sets an
// openGraph object without images, and Next replaces the parent's openGraph with it, so without
// this file a shared profile carried no image at all. Next attaches a segment's own image file
// whenever that segment's openGraph has no images key, and twitter:image follows it.
//
// It reads the organization the way the page does, so a slug the page answers with a 404 (no such
// organization, an IRS status that is not active, an admin hide or merge) is a 404 here too. The
// image goes out with OG_IMAGE_CACHE_CONTROL so the CDN keeps it; the 404 does not.

export const alt = `The name of an organization in the ${site.name} Directory beside the coalition's stacked lockup, on navy.`;
export const size = { width: 1200, height: 630 };
export const contentType = 'image/png';

interface ProfileImageProps {
  params: Promise<{ slug: string }>;
}

export default async function ProfileOpenGraphImage({ params }: ProfileImageProps) {
  const { slug } = await params;
  const org = await data.getOrganizationBySlug(slug);
  if (!org) return new Response('Not found', { status: 404 });
  return renderOgImage({ title: org.name, headers: { 'Cache-Control': OG_IMAGE_CACHE_CONTROL } });
}
