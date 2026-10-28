'use client';

import { useActionState } from 'react';
import { CheckboxField, SelectField, SubmitButton, TextArea, TextField } from '@/components/form';
import { NEWS_CATEGORIES } from '@/data/cause-areas';
import {
  checkedDefault,
  IDLE_STATE,
  textDefault,
  type AdminAction,
} from '@/lib/admin/action-state';
import { ActionMessage } from './AdminActionForm';

const CATEGORY_OPTIONS = NEWS_CATEGORIES.map((category) => ({ value: category, label: category }));

/** A coalition announcement for the News feed (SPEC 4 news_items, 5.6). Clears after posting. */
export function CoalitionPostForm({ action }: { action: AdminAction }) {
  const [state, formAction] = useActionState(action, IDLE_STATE);
  const values = state.status === 'error' ? state.values : null;
  const errors = state.fieldErrors;
  return (
    <form action={formAction} className="vcn-form" aria-label="Post a coalition announcement">
      <TextField
        id="headline"
        label="Headline"
        required
        maxLength={200}
        defaultValue={textDefault(values, 'headline', '')}
        error={errors.headline}
      />
      <TextArea
        id="body"
        label="Announcement"
        hint="Markdown. The first paragraph becomes the excerpt on the feed, so lead with the news."
        required
        defaultValue={textDefault(values, 'body', '')}
        error={errors.body}
      />
      <SelectField
        id="category"
        label="Category"
        options={CATEGORY_OPTIONS}
        defaultValue={textDefault(values, 'category', 'Coalition')}
        error={errors.category}
      />
      <CheckboxField
        id="featured"
        label="Feature this announcement"
        hint="Featured announcements carry the gold top rule on the News feed and the home page."
        defaultChecked={checkedDefault(values, 'featured', false)}
      />
      <ActionMessage state={state} />
      <div>
        <SubmitButton pendingLabel="Posting">Post the announcement</SubmitButton>
      </div>
    </form>
  );
}
