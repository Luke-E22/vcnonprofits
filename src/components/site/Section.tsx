import type { ComponentPropsWithoutRef } from 'react';
import { cx } from '../ui/shared';

/** A page section: space-8 tall on mobile, space-9 from 768px. */
export function Section({ className, children, ...rest }: ComponentPropsWithoutRef<'section'>) {
  return (
    <section {...rest} className={cx('py-space-8 md:py-space-9', className)}>
      {children}
    </section>
  );
}
