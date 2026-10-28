'use client';

// The Share control on a results page (SPEC 5.3). Results pages are public by their unguessable
// id, so sharing is copying the address. Where the clipboard is not available, the address is
// shown in a read-only field to copy by hand: the status line says so and focus moves to the
// field, which selects its text, so a keyboard or screen reader user is told and lands on it.

import { useEffect, useId, useState, type FocusEvent } from 'react';

import { TextField } from '@/components/form';
import { Button } from '@/components/ui';

export const SHARE_COPIED_MESSAGE = 'Link copied. Anyone with the link can see these results.';
export const SHARE_MANUAL_MESSAGE =
  'Your browser did not let us copy the link. Copy it from the field below.';

type ShareState = { state: 'idle' } | { state: 'copied' } | { state: 'manual'; url: string };

export function ShareLink() {
  const fieldId = useId();
  const [share, setShare] = useState<ShareState>({ state: 'idle' });

  useEffect(() => {
    if (share.state === 'manual') document.getElementById(fieldId)?.focus();
  }, [share, fieldId]);

  async function copy() {
    const url = window.location.href;
    try {
      if (!navigator.clipboard?.writeText) throw new Error('No clipboard');
      await navigator.clipboard.writeText(url);
      setShare({ state: 'copied' });
    } catch {
      setShare({ state: 'manual', url });
    }
  }

  function selectAll(event: FocusEvent<HTMLInputElement>) {
    event.currentTarget.select();
  }

  return (
    <div className="flex flex-col gap-space-3">
      <div>
        <Button variant="secondary" onClick={copy}>
          Copy a link to share
        </Button>
      </div>
      <p role="status" className="t-body-sm text-ink-muted">
        {share.state === 'copied' ? SHARE_COPIED_MESSAGE : null}
        {share.state === 'manual' ? SHARE_MANUAL_MESSAGE : null}
      </p>
      {share.state === 'manual' ? (
        <TextField
          id={fieldId}
          name="share-url"
          type="url"
          label="Link to these results"
          hint="Copy this address to share your results. Anyone with it can see them."
          value={share.url}
          readOnly
          onFocus={selectAll}
          className="max-w-[560px]"
        />
      ) : null}
    </div>
  );
}
