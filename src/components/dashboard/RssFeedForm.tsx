'use client';

import { useState } from 'react';

import type { TestFetchState } from '@/app/dashboard/_lib/state';
import { FormMessage, Notice, SubmitButton, TextField } from '@/components/form';

import { useDashboardAction, type DashboardAction } from './useDashboardAction';

export interface RssFeedFormProps {
  saveAction: DashboardAction;
  testAction: DashboardAction<TestFetchState>;
  /** The saved feed address, or null when the organization has none. */
  currentUrl: string | null;
}

/** Set the feed address, or test it first without importing anything (SPEC 5.11, 9). */
export function RssFeedForm({ saveAction, testAction, currentUrl }: RssFeedFormProps) {
  // Controlled, so both buttons read the same address and it survives the reset after a submit.
  const [url, setUrl] = useState(currentUrl ?? '');
  // Which button ran last decides whose messages show.
  const [last, setLast] = useState<'save' | 'test' | null>(null);
  const [saveState, save] = useDashboardAction(async (previous, formData) => {
    setLast('save');
    return saveAction(previous, formData);
  });
  const [testState, test] = useDashboardAction<TestFetchState>(async (previous, formData) => {
    setLast('test');
    return testAction(previous, formData);
  });
  const shownSave = last === 'save' ? saveState : null;
  const shownTest = last === 'test' ? testState : null;
  const errors = (shownTest ?? shownSave)?.fieldErrors ?? {};

  return (
    <div className="flex flex-col gap-space-5">
      <form action={save} className="vcn-form" aria-label="Your RSS feed">
        <TextField
          id="url"
          label="Feed address"
          inputMode="url"
          hint="The address of your RSS or Atom feed, often ending in /feed or /rss.xml."
          value={url}
          onChange={(event) => setUrl(event.currentTarget.value)}
          error={errors.url}
        />
        <FormMessage
          error={shownSave?.status === 'error' ? shownSave.message : null}
          success={shownSave?.status === 'success' ? shownSave.message : null}
        />
        <div className="vcn-form-actions">
          <SubmitButton pendingLabel="Saving">{currentUrl ? 'Save feed' : 'Add feed'}</SubmitButton>
          <SubmitButton variant="secondary" pendingLabel="Testing" formAction={test}>
            Test fetch
          </SubmitButton>
        </div>
      </form>
      {shownTest?.status === 'error' && shownTest.message ? (
        <Notice tone="alert" title={shownTest.message} />
      ) : null}
      {shownTest?.status === 'success' && shownTest.preview ? (
        <Notice tone="kelp" title={shownTest.message ?? 'The feed works.'}>
          <p>
            Feed title: <strong>{shownTest.preview.title}</strong>
          </p>
          {shownTest.preview.items.length > 0 ? (
            <>
              <p>
                The first {shownTest.preview.items.length === 1 ? 'story' : 'stories'} it lists:
              </p>
              <ul className="list-disc pl-space-5">
                {shownTest.preview.items.map((title, index) => (
                  <li key={`${index}-${title}`}>{title}</li>
                ))}
              </ul>
            </>
          ) : null}
        </Notice>
      ) : null}
    </div>
  );
}
