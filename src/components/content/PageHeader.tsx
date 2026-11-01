import type { ReactNode } from 'react';
import { cx } from '../ui/shared';

/**
 * The top of a page: an optional eyebrow, the one h1 in display, the lead once per page, and room
 * for actions. A full-width section with the site container inside, so it drops in above the
 * page's own sections.
 */
export interface PageHeaderProps {
  eyebrow?: string;
  title: string;
  lead?: string;
  children?: ReactNode;
  className?: string;
}

export function PageHeader({ eyebrow, title, lead, children, className }: PageHeaderProps) {
  return (
    <section className={cx('vcn-page-header vcn-gradient-wash', className)}>
      <div className="vcn-container">
        {eyebrow ? <p className="t-label vcn-page-header-eyebrow">{eyebrow}</p> : null}
        <h1 className="t-display">{title}</h1>
        {lead ? <p className="t-lead vcn-prose vcn-page-header-lead">{lead}</p> : null}
        {children ? <div className="vcn-page-header-extra">{children}</div> : null}
      </div>
    </section>
  );
}
