import type { ComponentPropsWithoutRef } from 'react';
import { cx } from '../ui/shared';

export interface NavyBandProps extends ComponentPropsWithoutRef<'div'> {
  /**
   * Which navy gradient from tokens.json: 'hero' for the home hero, 'band' (the default) for every
   * other navy band. Both keep on-navy and on-navy-muted text at 4.5:1 (tests/e2e/gradients.spec.ts).
   */
  gradient?: 'band' | 'hero';
}

/** A navy band: a navy gradient ground, on-navy text, a 1px navy-edge border, inverted buttons inside. */
export function NavyBand({ gradient = 'band', className, children, ...rest }: NavyBandProps) {
  return (
    <div
      {...rest}
      className={cx(
        'vcn-on-navy border-y border-navy-edge text-on-navy',
        gradient === 'hero' ? 'vcn-gradient-hero' : 'vcn-gradient-band',
        className,
      )}
    >
      {children}
    </div>
  );
}
