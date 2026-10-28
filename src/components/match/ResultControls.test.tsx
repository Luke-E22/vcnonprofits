/**
 * @vitest-environment jsdom
 */
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { EmailMatchesForm, type EmailMatchesAction } from './EmailMatchesForm';
import { EMAIL_INVALID_MESSAGE, type EmailMatchesState } from './email-state';
import { SHARE_COPIED_MESSAGE, SHARE_MANUAL_MESSAGE, ShareLink } from './ShareLink';

// Vitest runs without globals, so Testing Library cannot register its own cleanup.
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

const RESULT_ID = '2ad0e2be-e217-4682-b031-145ac3fa2b41';

function invalidAction(): EmailMatchesAction {
  return vi.fn(
    async (_previous: EmailMatchesState, formData: FormData): Promise<EmailMatchesState> => ({
      status: 'invalid',
      message: EMAIL_INVALID_MESSAGE,
      detail: null,
      email: String(formData.get('email') ?? ''),
    }),
  );
}

describe('EmailMatchesForm', () => {
  it('moves focus to the field with its error when Send my matches finds no address', async () => {
    const user = userEvent.setup();
    render(<EmailMatchesForm resultId={RESULT_ID} action={invalidAction()} />);
    await user.click(screen.getByRole('button', { name: 'Send my matches' }));

    const field = screen.getByLabelText('Email me my matches');
    await waitFor(() => expect(field).toHaveFocus());
    expect(field).toHaveAttribute('aria-invalid', 'true');
    expect(field).toHaveAccessibleDescription(
      new RegExp(EMAIL_INVALID_MESSAGE.replace('.', '\\.')),
    );
  });

  it('announces the field again on a second invalid submit from inside it', async () => {
    const user = userEvent.setup();
    const action = invalidAction();
    render(<EmailMatchesForm resultId={RESULT_ID} action={action} />);
    const field = screen.getByLabelText('Email me my matches');
    await user.type(field, 'donor@example{Enter}');
    await waitFor(() => expect(field).toHaveAttribute('aria-invalid', 'true'));
    const focusEvents = vi.fn();
    field.addEventListener('focus', focusEvents);
    await user.type(field, '{Enter}');
    await waitFor(() => expect(action).toHaveBeenCalledTimes(2));
    await waitFor(() => expect(focusEvents).toHaveBeenCalled());
    expect(field).toHaveFocus();
  });
});

describe('ShareLink', () => {
  it('says the link was copied when the clipboard takes it', async () => {
    // user-event installs its own clipboard on setup, so the spy goes on after it.
    const user = userEvent.setup();
    const writeText = vi.spyOn(navigator.clipboard, 'writeText');
    render(<ShareLink />);
    await user.click(screen.getByRole('button', { name: 'Copy a link to share' }));
    expect(writeText).toHaveBeenCalledWith(window.location.href);
    expect(screen.getByRole('status')).toHaveTextContent(SHARE_COPIED_MESSAGE);
    expect(screen.queryByLabelText('Link to these results')).not.toBeInTheDocument();
  });

  it('says the copy failed and moves focus to the address when the clipboard refuses', async () => {
    const user = userEvent.setup();
    vi.spyOn(navigator.clipboard, 'writeText').mockRejectedValue(
      new Error('Document is not focused'),
    );
    render(<ShareLink />);
    await user.click(screen.getByRole('button', { name: 'Copy a link to share' }));

    expect(screen.getByRole('status')).toHaveTextContent(SHARE_MANUAL_MESSAGE);
    const field = screen.getByLabelText('Link to these results');
    expect(field).toHaveValue(window.location.href);
    await waitFor(() => expect(field).toHaveFocus());
  });
});
