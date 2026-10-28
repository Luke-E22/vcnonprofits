import Link from 'next/link';
import { ArrowRight } from 'lucide-react';
import { cx, isInternalHref } from './shared';
import { Tag } from './Tag';

/** One nonprofit in the directory grid. Consumer passes data from the organizations table. */
export interface OrgCardProps {
  name: string;
  city?: string;
  /** e.g. "Revenue $1M to $5M" */
  revenueBand?: string;
  /** Up to three shown. */
  causes?: string[];
  mission?: string;
  verified?: boolean;
  /**
   * Paid or founding placement: the gold Featured Tag in the head and a gold top rule (BRAND.md,
   * States). Always labeled; SPEC 5.3 needs it on Donor Match results.
   */
  featured?: boolean;
  href?: string;
  cta?: string;
}

export function OrgCard({
  name,
  city,
  revenueBand,
  causes = [],
  mission,
  verified,
  featured,
  href,
  cta = 'View profile',
}: OrgCardProps) {
  const classes = cx('vcn-org', featured && 'vcn-org-featured');
  const meta = [city, revenueBand].filter(Boolean).join(' · ');
  const shown = causes.slice(0, 3);

  const body = (
    <>
      {/* With both status Tags the head wraps, so the Tags drop below a name that needs the room. */}
      <div className={cx('vcn-org-head', verified && featured && 'vcn-org-head-wrap')}>
        <div>
          <h3 className="vcn-org-name">{name}</h3>
          {meta ? <div className="vcn-org-meta">{meta}</div> : null}
        </div>
        {verified || featured ? (
          <div className="vcn-org-tags">
            {verified ? (
              <Tag tone="kelp" icon="check">
                Verified
              </Tag>
            ) : null}
            {featured ? <Tag tone="gold">Featured</Tag> : null}
          </div>
        ) : null}
      </div>
      {mission ? <p className="vcn-org-mission">{mission}</p> : null}
      {shown.length ? (
        <div className="vcn-org-tags">
          {shown.map((cause) => (
            <Tag key={cause}>{cause}</Tag>
          ))}
        </div>
      ) : null}
      {href ? (
        <span className="vcn-org-cta">
          {cta}
          <ArrowRight size={16} strokeWidth={1.75} aria-hidden="true" focusable="false" />
        </span>
      ) : null}
    </>
  );

  if (href === undefined) return <div className={classes}>{body}</div>;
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
