import type { ReactNode } from 'react';
import { Check, CircleAlert } from 'lucide-react';
import { cx } from '../ui/shared';

export type NoticeTone = 'pacific' | 'kelp' | 'gold' | 'alert';

/**
 * A panel that tells the reader where things stand. Pacific informs, kelp confirms, gold asks for
 * attention, alert reports an error. Only the alert tone interrupts assistive tech.
 */
export interface NoticeProps {
  tone?: NoticeTone;
  title: string;
  children?: ReactNode;
  className?: string;
}

export function Notice({ tone = 'pacific', title, children, className }: NoticeProps) {
  const Icon = tone === 'kelp' ? Check : tone === 'alert' ? CircleAlert : null;
  return (
    <div
      role={tone === 'alert' ? 'alert' : 'status'}
      className={cx('vcn-notice', `vcn-notice-${tone}`, className)}
    >
      {Icon ? <Icon size={20} strokeWidth={1.75} aria-hidden="true" focusable="false" /> : null}
      <div className="vcn-notice-text">
        <p className="vcn-notice-title">{title}</p>
        {children ? <div className="vcn-notice-body">{children}</div> : null}
      </div>
    </div>
  );
}
