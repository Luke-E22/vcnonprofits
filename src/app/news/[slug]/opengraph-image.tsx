import { OG_IMAGE_CACHE_CONTROL, renderOgImage } from '@/components/home/og';
import { site } from '@/config/site';

import { readStory } from './story';

// The Open Graph image of one member or coalition story (SPEC 5.6, 10): the stacked reverse lockup
// on navy with the headline in Newsreader. The story's generateMetadata sets an openGraph object
// without images, and Next replaces the parent's openGraph with it, so without this file a shared
// story carried no image at all. Next attaches a segment's own image file whenever that segment's
// openGraph has no images key, and twitter:image follows it.
//
// It reads the story through readStory, as the page does, so every story the page answers with a
// 404 (an RSS item, a draft, a scheduled or moderated story, a story from a profile the public
// cannot see) is a 404 here too. The image goes out with OG_IMAGE_CACHE_CONTROL so the CDN keeps
// it; the 404 does not.

export const alt = `The headline of a story on ${site.name} News beside the coalition's stacked lockup, on navy.`;
export const size = { width: 1200, height: 630 };
export const contentType = 'image/png';

interface StoryImageProps {
  params: Promise<{ slug: string }>;
}

export default async function StoryOpenGraphImage({ params }: StoryImageProps) {
  const { slug } = await params;
  const story = await readStory(slug);
  if (!story) return new Response('Not found', { status: 404 });
  return renderOgImage({
    title: story.item.headline,
    headers: { 'Cache-Control': OG_IMAGE_CACHE_CONTROL },
  });
}
