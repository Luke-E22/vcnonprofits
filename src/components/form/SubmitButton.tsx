'use client';

import type { MouseEvent } from 'react';
import { useFormStatus } from 'react-dom';
import { Button, type ButtonActionProps } from '@/components/ui';

/**
 * The submit control of a form. While the form's action runs it shows the pending label, tells
 * assistive tech it is busy and ignores further clicks, without leaving the tab order. Both labels
 * share one grid cell so the button keeps its width.
 */
export interface SubmitButtonProps extends Omit<
  ButtonActionProps,
  'href' | 'type' | 'target' | 'rel'
> {
  pendingLabel?: string;
}

export function SubmitButton({
  children,
  pendingLabel = 'Saving',
  onClick,
  ...rest
}: SubmitButtonProps) {
  const { pending } = useFormStatus();

  function handleClick(event: MouseEvent<HTMLButtonElement>) {
    if (pending) {
      event.preventDefault();
      return;
    }
    onClick?.(event);
  }

  return (
    <Button
      {...rest}
      type="submit"
      aria-disabled={pending || undefined}
      aria-busy={pending || undefined}
      onClick={handleClick}
    >
      <span className="vcn-submit">
        <span
          className={pending ? 'vcn-submit-hidden' : undefined}
          aria-hidden={pending || undefined}
        >
          {children}
        </span>
        <span
          className={pending ? undefined : 'vcn-submit-hidden'}
          aria-hidden={!pending || undefined}
        >
          {pendingLabel}
        </span>
      </span>
    </Button>
  );
}
