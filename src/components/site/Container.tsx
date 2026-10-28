import type { ComponentPropsWithoutRef } from 'react';
import { cx } from '../ui/shared';

/** The one page container: container-max wide, centered, with the responsive gutters. */
export function Container({ className, children, ...rest }: ComponentPropsWithoutRef<'div'>) {
  return (
    <div {...rest} className={cx('vcn-container', className)}>
      {children}
    </div>
  );
}
