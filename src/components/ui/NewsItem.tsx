import Link from 'next/link';
import { cx, isInternalHref } from './shared';
import { Tag } from './Tag';

/** One row of the news feed. Row by default; `card` for the home page. */
export interface NewsItemProps {
  source: string;
  date?: string;
  headline: string;
  excerpt?: string;
  href?: string;
  external?: boolean;
  category?: string;
  featured?: boolean;
  card?: boolean;
}

export function NewsItem({
  source,
  date,
  headline,
  excerpt,
  href,
  external,
  category,
  featured,
  card,
}: NewsItemProps) {
  const classes = cx('vcn-news', card && 'vcn-news-card', featured && 'vcn-news-featured');
  const body = (
    <>
      <div className="vcn-news-source">
        <b>{source}</b>
        {date ? <span>{date}</span> : null}
        {featured ? <Tag tone="gold">Featured</Tag> : null}
        {category ? <Tag>{category}</Tag> : null}
      </div>
      <h3 className="vcn-news-headline">{headline}</h3>
      {excerpt ? <p className="vcn-news-excerpt">{excerpt}</p> : null}
    </>
  );

  if (href === undefined) return <article className={classes}>{body}</article>;
  if (external) {
    // Say the story opens elsewhere, as the profile's website and Donate links do.
    return (
      <a className={classes} href={href} target="_blank" rel="noopener">
        {body}
        <span className="sr-only"> (opens in a new tab)</span>
      </a>
    );
  }
  if (isInternalHref(href)) {
    return (
      <Link className={classes} href={href}>
        {body}
      </Link>
    );
  }
  return (
    <a className={classes} href={href}>
      {body}
    </a>
  );
}
