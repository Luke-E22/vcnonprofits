import Link from 'next/link';
import type { AnchorHTMLAttributes, ButtonHTMLAttributes } from 'react';
import { ArrowRight, Check } from 'lucide-react';
import { cx, isInternalHref } from './shared';

/** Primary at most once per view. `href` renders an anchor. */
export interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: 'primary' | 'secondary' | 'quiet';
  size?: 'md' | 'lg';
  /** Trailing arrow or leading check. */
  icon?: 'arrow' | 'check';
  href?: string;
}

export function Button({
  variant = 'primary',
  size = 'md',
  icon,
  href,
  children,
  className,
  type,
  disabled,
  ...rest
}: ButtonProps) {
  const classes = cx('vcn-btn', `vcn-btn-${variant}`, size === 'lg' && 'vcn-btn-lg', className);
  const content = (
    <>
      {icon === 'check' ? (
        <Check size={16} strokeWidth={1.75} aria-hidden="true" focusable="false" />
      ) : null}
      {children}
      {icon === 'arrow' ? (
        <ArrowRight size={16} strokeWidth={1.75} aria-hidden="true" focusable="false" />
      ) : null}
    </>
  );

  if (href !== undefined) {
    const anchorProps = rest as AnchorHTMLAttributes<HTMLAnchorElement>;
    if (disabled) {
      // A disabled link keeps its look, loses its href and tells assistive tech why.
      return (
        <a {...anchorProps} className={classes} aria-disabled="true">
          {content}
        </a>
      );
    }
    if (isInternalHref(href)) {
      return (
        <Link {...anchorProps} href={href} className={classes}>
          {content}
        </Link>
      );
    }
    return (
      <a {...anchorProps} href={href} className={classes}>
        {content}
      </a>
    );
  }

  return (
    <button {...rest} type={type ?? 'button'} className={classes} disabled={disabled}>
      {content}
    </button>
  );
}
