import Link from 'next/link';
import type { AnchorHTMLAttributes, ButtonHTMLAttributes, HTMLAttributeAnchorTarget } from 'react';
import { ArrowRight, Check } from 'lucide-react';
import { cx, isInternalHref } from './shared';

interface ButtonOwnProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: 'primary' | 'secondary' | 'quiet';
  size?: 'md' | 'lg';
  /** Trailing arrow or leading check. */
  icon?: 'arrow' | 'check';
}

/**
 * With href the Button is a link. target and rel go on the anchor, and target="_blank" without a
 * rel gets rel="noopener". A same-site path still renders next/link.
 */
export interface ButtonLinkProps extends ButtonOwnProps {
  href: string;
  target?: HTMLAttributeAnchorTarget;
  rel?: string;
}

/**
 * The kit's own shape: href is optional, so the Button is a link only when one is given. target is
 * refused here. rel stays the string React's HTMLAttributes (and so the kit's ButtonProps) already
 * allow, and a button without href drops it.
 */
export interface ButtonActionProps extends ButtonOwnProps {
  href?: string;
  target?: never;
}

/**
 * Primary at most once per view. `href` renders an anchor.
 *
 * The kit's props (design/components/index.d.ts, unchanged) all still apply, including a props
 * object typed with the kit's ButtonProps and spread into Button. This port adds target, accepted
 * only beside an href typed string: an href typed string | undefined still type-checks on its
 * own, but not together with target, so narrow it first.
 */
export type ButtonProps = ButtonLinkProps | ButtonActionProps;

export function Button({
  variant = 'primary',
  size = 'md',
  icon,
  href,
  target,
  rel,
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
    const linkRel = rel ?? (target === '_blank' ? 'noopener' : undefined);
    if (isInternalHref(href)) {
      return (
        <Link {...anchorProps} href={href} target={target} rel={linkRel} className={classes}>
          {content}
        </Link>
      );
    }
    return (
      <a {...anchorProps} href={href} target={target} rel={linkRel} className={classes}>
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
