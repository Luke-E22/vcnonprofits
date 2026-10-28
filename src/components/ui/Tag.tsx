'use client';

import type { ReactNode } from 'react';
import { Check } from 'lucide-react';
import { cx } from './shared';

/** Cause areas, cities, status. A Tag with onClick is a filter chip (button, aria-pressed). */
export interface TagProps {
  tone?: 'neutral' | 'pacific' | 'gold' | 'kelp' | 'alert';
  icon?: 'check';
  onClick?: () => void;
  pressed?: boolean;
  children?: ReactNode;
}

export function Tag({ tone = 'neutral', icon, onClick, pressed, children }: TagProps) {
  const classes = cx('vcn-tag', tone !== 'neutral' && `vcn-tag-${tone}`);
  const check =
    icon === 'check' ? (
      <Check size={16} strokeWidth={1.75} aria-hidden="true" focusable="false" />
    ) : null;

  if (onClick) {
    return (
      <button type="button" className={classes} onClick={onClick} aria-pressed={pressed}>
        {check}
        {children}
      </button>
    );
  }
  return (
    <span className={classes}>
      {check}
      {children}
    </span>
  );
}
