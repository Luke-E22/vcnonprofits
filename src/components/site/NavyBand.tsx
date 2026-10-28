import type { ComponentPropsWithoutRef } from 'react';
import { cx } from '../ui/shared';

/** A navy band: navy ground, on-navy text, a 1px navy-edge border, inverted buttons inside. */
export function NavyBand({ className, children, ...rest }: ComponentPropsWithoutRef<'div'>) {
  return (
    <div
      {...rest}
      className={cx('vcn-on-navy border-y border-navy-edge bg-navy text-on-navy', className)}
    >
      {children}
    </div>
  );
}
