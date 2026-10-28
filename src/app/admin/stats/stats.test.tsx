import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

const mocks = vi.hoisted(() => ({
  requireAdmin: vi.fn(),
  createAdminClient: vi.fn(),
  revalidatePath: vi.fn(),
}));

vi.mock('server-only', () => ({}));
vi.mock('next/cache', () => ({ revalidatePath: mocks.revalidatePath }));
vi.mock('@/lib/auth/session', () => ({ requireAdmin: mocks.requireAdmin }));
vi.mock('@/lib/supabase/admin', () => ({ createAdminClient: mocks.createAdminClient }));

import { ExtraStatForm } from '@/components/admin/ExtraStatForm';
import {
  actionError,
  formValues,
  IDLE_STATE,
  NO_SERVICE_ROLE_TITLE,
  NOT_CONFIGURED_TITLE,
  type AdminActionState,
} from '@/lib/admin/action-state';
import { HOME_STAT_LABELS, SECTOR_STAT_LABELS } from '@/components/home/stats';
import {
  EXTRA_STATS_CHANGED,
  extraStatsVersion,
  LABEL_RESERVED_MESSAGE,
} from '@/lib/admin/extra-stats';
import {
  fakeSupabase,
  type FakeResponse,
  type RecordedCall,
  type RecordedQuery,
} from '@/lib/admin/test-helpers';
import type { ExtraStat } from '@/lib/data/types';

import { addExtraStat, moveExtraStat, removeExtraStat, updateExtraStat } from './actions';
import AdminStatsPage, { metadata } from './page';

const ADMIN = { id: '99999999-9999-4999-8999-999999999999', role: 'admin' };

const A: ExtraStat = {
  label: 'First example number',
  value: '1,948',
  source: 'Source: Example dataset A, October 2026.',
};
const B: ExtraStat = {
  label: 'Second example number',
  value: '$2.1B',
  source: 'Source: Example dataset B, September 2026.',
};
const C: ExtraStat = {
  label: 'Third example number',
  value: '12',
  source: 'Source: Example dataset C, August 2026.',
};

const NEW = {
  label: 'New example number',
  value: '305',
  source: 'Source: Example dataset D, October 2026.',
};

/** The stored stats.extra value the fake returns; undefined means no row. */
let stored: unknown = [A, B, C];
let fake = fakeSupabase(respond);

function respond(call: RecordedCall): FakeResponse | undefined {
  if (call.kind !== 'query' || call.table !== 'settings') return undefined;
  if (call.action === 'select') return { data: stored === undefined ? null : { value: stored } };
  return { data: null };
}

function useFake(override?: (call: RecordedCall) => FakeResponse | undefined) {
  fake = fakeSupabase((call) => override?.(call) ?? respond(call));
  mocks.createAdminClient.mockReturnValue(fake.client);
  return fake;
}

beforeEach(() => {
  for (const mock of Object.values(mocks)) mock.mockReset();
  stored = [A, B, C];
  mocks.requireAdmin.mockResolvedValue(ADMIN);
  useFake();
});

afterEach(() => cleanup());

function form(values: Record<string, string>): FormData {
  const data = new FormData();
  for (const [key, value] of Object.entries(values)) data.append(key, value);
  return data;
}

function version(list: ExtraStat[] = [A, B, C]): string {
  return extraStatsVersion(list);
}

function upserts(): RecordedQuery[] {
  return fake.calls.filter(
    (call): call is RecordedQuery => call.kind === 'query' && call.action === 'upsert',
  );
}

/** The one write an action made: the single stats.extra row, upserted on key. */
function expectUpsert(value: ExtraStat[]) {
  expect(fake.writes()).toEqual(['upsert settings']);
  const [upsert] = upserts();
  expect(upsert.values).toEqual({ key: 'stats.extra', value });
  expect(upsert.options).toEqual({ onConflict: 'key' });
  expect(mocks.revalidatePath.mock.calls).toEqual([['/about'], ['/'], ['/admin/stats']]);
}

function expectNoWrite() {
  expect(fake.writes()).toEqual([]);
  expect(mocks.revalidatePath).not.toHaveBeenCalled();
}

describe('the Sector numbers page', () => {
  it('has a title and a description', () => {
    expect(metadata.title).toBe('Sector numbers');
    expect(metadata.description).toBeTruthy();
  });

  it('lists every number in order, drawn with the Stat component as About draws it', async () => {
    render(await AdminStatsPage());
    expect(mocks.requireAdmin).toHaveBeenCalledWith('/admin/stats');
    expect(screen.getByRole('heading', { level: 2, name: 'Sector numbers' })).toBeInTheDocument();
    const list = screen.getByRole('list', { name: 'Extra numbers, in the order About shows them' });
    expect(list.tagName).toBe('OL');
    const rows = within(list).getAllByRole('listitem');
    expect(rows).toHaveLength(3);
    rows.forEach((row, index) => {
      const stat = row.querySelector('.vcn-stat');
      const expected = [A, B, C][index];
      expect(stat?.querySelector('.vcn-stat-value')).toHaveTextContent(expected.value);
      expect(stat?.querySelector('.vcn-stat-label')).toHaveTextContent(expected.label);
      expect(stat?.querySelector('.vcn-stat-source')).toHaveTextContent(expected.source);
    });
    expect(screen.getByText('3 of 8 extra numbers published.')).toHaveClass('t-caption');

    const read = fake.calls[0] as RecordedQuery;
    expect(read).toMatchObject({ table: 'settings', action: 'select' });
    expect(read.filters).toEqual([{ method: 'eq', args: ['key', 'stats.extra'] }]);
    expect(fake.writes()).toEqual([]);
  });

  it('gives each number Edit, Remove and the moves that make sense at its place', async () => {
    render(await AdminStatsPage());
    const rows = within(screen.getByRole('list', { name: /^Extra numbers/ })).getAllByRole(
      'listitem',
    );
    /** The row has exactly these buttons, found by their accessible names. */
    const expectButtons = (row: HTMLElement, names: string[]) => {
      expect(within(row).getAllByRole('button')).toHaveLength(names.length);
      for (const name of names)
        expect(within(row).getByRole('button', { name })).toBeInTheDocument();
    };
    expectButtons(rows[0], [`Move ${A.label} down`, `Remove ${A.label}`, `Save ${A.label}`]);
    expectButtons(rows[1], [
      `Move ${B.label} up`,
      `Move ${B.label} down`,
      `Remove ${B.label}`,
      `Save ${B.label}`,
    ]);
    expectButtons(rows[2], [`Move ${C.label} up`, `Remove ${C.label}`, `Save ${C.label}`]);

    // Edit opens a form holding the number as stored, with its place and the list version.
    const summary = rows[1].querySelector('summary');
    expect(summary).toHaveTextContent(`Edit ${B.label}`);
    const edit = within(rows[1]).getByRole('form', { name: `Edit ${B.label}` });
    expect(within(edit).getByLabelText('Label')).toHaveValue(B.label);
    expect(within(edit).getByLabelText('Number')).toHaveValue(B.value);
    expect(within(edit).getByLabelText('Source')).toHaveValue(B.source);
    expect(edit.querySelector('input[name="index"]')).toHaveValue('1');
    expect(edit.querySelector('input[name="version"]')).toHaveValue(version());
    const move = rows[1].querySelector('input[name="direction"][value="up"]')?.closest('form');
    expect(move?.querySelector('input[name="index"]')).toHaveValue('1');
    expect(move?.querySelector('input[name="version"]')).toHaveValue(version());
  });

  it('offers the add form with the hints BRAND asks for', async () => {
    render(await AdminStatsPage());
    const add = screen.getByRole('form', { name: 'Add a number' });
    expect(within(add).getByLabelText('Label')).toHaveValue('');
    expect(within(add).getByLabelText('Label')).toBeRequired();
    expect(within(add).getByLabelText('Number')).toHaveAccessibleDescription(
      'Type the figure as the source states it, formatted as it should read, such as "$2.1B" or "1,948". Never round it up. Up to 24 characters.',
    );
    expect(within(add).getByLabelText('Source')).toBeRequired();
    expect(within(add).getByLabelText('Source')).toHaveAccessibleDescription(
      'Shown under the number. Name the dataset and the date of the data: "Source: <dataset>, <Month YYYY>." Up to 160 characters.',
    );
    expect(add.querySelector('input[name="index"]')).toBeNull();
    expect(within(add).getByRole('button', { name: 'Add the number' })).toBeInTheDocument();
  });

  it('says so in voice when no extra number is published', async () => {
    stored = undefined;
    render(await AdminStatsPage());
    expect(
      screen.getByText(
        'You have not published any extra numbers. About shows the home page numbers until you add one.',
      ),
    ).toBeInTheDocument();
    expect(screen.queryByRole('list')).toBeNull();
    expect(document.querySelector('.vcn-stat')).toBeNull();
    expect(screen.getByRole('form', { name: 'Add a number' })).toBeInTheDocument();
  });

  it('replaces the add form with a plain line once eight are published', async () => {
    stored = Array.from({ length: 8 }, (_, index) => ({ ...A, label: `Example ${index + 1}` }));
    render(await AdminStatsPage());
    expect(screen.getAllByRole('listitem')).toHaveLength(8);
    expect(screen.queryByRole('form', { name: 'Add a number' })).toBeNull();
    expect(
      screen.getByText('About shows at most 8 extra numbers. Remove one to add another.'),
    ).toBeInTheDocument();
  });

  it('warns about stored entries About leaves out, and never draws one without a source', async () => {
    stored = [A, { label: 'No source here', value: '7' }];
    render(await AdminStatsPage());
    expect(screen.getAllByRole('listitem')).toHaveLength(1);
    expect(screen.queryByText('No source here')).toBeNull();
    const notice = screen.getByText(/1 stored entry is missing a label, a number or a source/);
    expect(notice.closest('.vcn-notice')).toHaveClass('vcn-notice-gold');
  });

  it('shows the not-configured notice in preview mode and reads nothing', async () => {
    mocks.requireAdmin.mockResolvedValue(null);
    render(await AdminStatsPage());
    expect(screen.getByRole('heading', { level: 2, name: 'Sector numbers' })).toBeInTheDocument();
    const notice = screen.getByRole('status');
    expect(notice).toHaveTextContent(NOT_CONFIGURED_TITLE);
    expect(notice).toHaveClass('vcn-notice-pacific');
    expect(mocks.createAdminClient).not.toHaveBeenCalled();
    expect(screen.queryByRole('form')).toBeNull();
  });
});

describe('adding a number', () => {
  it('appends it, trimmed, by upserting the whole stats.extra row', async () => {
    const state = await addExtraStat(
      IDLE_STATE,
      form({ label: ` ${NEW.label} `, value: ` ${NEW.value}`, source: `${NEW.source} ` }),
    );
    expect(state).toMatchObject({
      status: 'ok',
      message: 'Added. About shows it now.',
      values: null,
    });
    expectUpsert([A, B, C, NEW]);
  });

  it('writes the first number when there is no row yet', async () => {
    stored = undefined;
    expect((await addExtraStat(IDLE_STATE, form(NEW))).status).toBe('ok');
    expectUpsert([NEW]);
  });

  it('refuses a ninth number and writes nothing', async () => {
    const eight = Array.from({ length: 8 }, (_, index) => ({
      ...A,
      label: `Example ${index + 1}`,
    }));
    stored = eight;
    const state = await addExtraStat(IDLE_STATE, form(NEW));
    expect(state).toMatchObject({
      status: 'error',
      message: 'About shows at most 8 extra numbers. Remove one before you add another.',
    });
    expect(state.values).toEqual({ label: [NEW.label], value: [NEW.value], source: [NEW.source] });
    expectNoWrite();

    stored = eight.slice(0, 7);
    expect((await addExtraStat(IDLE_STATE, form(NEW))).status).toBe('ok');
    expect((upserts()[0].values as { value: unknown[] }).value).toHaveLength(8);
  });

  it('marks each field that fails and keeps what was typed', async () => {
    const state = await addExtraStat(
      IDLE_STATE,
      form({
        label: '',
        value: `1${String.fromCharCode(0x2014)}2`,
        source: 'Source: Example dataset',
      }),
    );
    expect(state.status).toBe('error');
    expect(state.message).toBe('Check the fields marked below.');
    expect(state.fieldErrors).toEqual({
      label: 'Enter a label.',
      value: 'Use a comma, a period or a colon instead of an em dash.',
      source: `Name the date of the data: the source needs a year from 1990 to ${new Date().getUTCFullYear() + 1}.`,
    });
    expect(state.values?.source).toEqual(['Source: Example dataset']);
    expectNoWrite();
  });

  it('refuses a label already on the list', async () => {
    const state = await addExtraStat(IDLE_STATE, form({ ...NEW, label: A.label.toUpperCase() }));
    expect(state.fieldErrors.label).toBe(
      'Another number already uses this label. Give each one its own.',
    );
    expectNoWrite();
  });

  it.each([...HOME_STAT_LABELS])(
    'refuses the home page label %s, since About shows both',
    async (label) => {
      const state = await addExtraStat(
        IDLE_STATE,
        form({ ...NEW, label: ` ${label.toUpperCase()} ` }),
      );
      expect(state.status).toBe('error');
      expect(state.fieldErrors.label).toBe(LABEL_RESERVED_MESSAGE);
      expect(state.values?.label).toEqual([` ${label.toUpperCase()} `]);
      expectNoWrite();
    },
  );

  it('reports a failed write and does not refresh the pages', async () => {
    useFake((call) =>
      call.kind === 'query' && call.action === 'upsert'
        ? { error: { message: 'permission denied' } }
        : undefined,
    );
    const state = await addExtraStat(IDLE_STATE, form(NEW));
    expect(state).toMatchObject({
      status: 'error',
      message: 'The sector numbers were not saved: permission denied',
    });
    expect(state.values?.label).toEqual([NEW.label]);
    expect(mocks.revalidatePath).not.toHaveBeenCalled();
  });

  it('reports a failed read and writes nothing', async () => {
    useFake((call) =>
      call.kind === 'query' && call.action === 'select'
        ? { error: { message: 'timeout' } }
        : undefined,
    );
    const state = await addExtraStat(IDLE_STATE, form(NEW));
    expect(state.message).toBe('Nothing was saved. Could not read the sector numbers: timeout');
    expectNoWrite();
  });

  it('runs the admin check before anything, and needs Supabase and the service role key', async () => {
    mocks.requireAdmin.mockResolvedValue(null);
    expect(await addExtraStat(IDLE_STATE, form(NEW))).toMatchObject({
      status: 'error',
      message: NOT_CONFIGURED_TITLE,
    });
    expect(mocks.createAdminClient).not.toHaveBeenCalled();

    mocks.requireAdmin.mockResolvedValue(ADMIN);
    mocks.createAdminClient.mockReturnValue(null);
    for (const action of [addExtraStat, updateExtraStat, removeExtraStat, moveExtraStat]) {
      expect((await action(IDLE_STATE, form({ index: '0', version: version() }))).message).toBe(
        NO_SERVICE_ROLE_TITLE,
      );
    }
    expect(fake.calls).toEqual([]);
  });

  it('never runs for someone requireAdmin turns away', async () => {
    mocks.requireAdmin.mockRejectedValue(new Error('NEXT_REDIRECT'));
    await expect(addExtraStat(IDLE_STATE, form(NEW))).rejects.toThrow('NEXT_REDIRECT');
    expect(mocks.createAdminClient).not.toHaveBeenCalled();
  });
});

describe('editing a number', () => {
  it('replaces it in place', async () => {
    const edited = {
      label: B.label,
      value: '$2.2B',
      source: 'Source: Example dataset B, October 2026.',
    };
    const state = await updateExtraStat(
      IDLE_STATE,
      form({ index: '1', version: version(), ...edited }),
    );
    expect(state).toMatchObject({ status: 'ok', message: 'Saved. About shows the change now.' });
    expectUpsert([A, edited, C]);
  });

  it('lets the number keep its own label but not take another one', async () => {
    const own = await updateExtraStat(
      IDLE_STATE,
      form({ index: '1', version: version(), ...B, value: '9' }),
    );
    expect(own.status).toBe('ok');
    mocks.revalidatePath.mockReset();
    useFake();
    const taken = await updateExtraStat(
      IDLE_STATE,
      form({ index: '1', version: version(), ...B, label: C.label }),
    );
    expect(taken.fieldErrors.label).toMatch(/already uses this label/);
    expectNoWrite();
  });

  it('refuses to rename a number to a home page label', async () => {
    const state = await updateExtraStat(
      IDLE_STATE,
      form({ index: '1', version: version(), ...B, label: SECTOR_STAT_LABELS.cities }),
    );
    expect(state.fieldErrors.label).toBe(LABEL_RESERVED_MESSAGE);
    expectNoWrite();
  });

  it('refuses an edit made from a page showing an older list', async () => {
    const state = await updateExtraStat(
      IDLE_STATE,
      form({ index: '1', version: version([A, B]), ...NEW }),
    );
    expect(state).toMatchObject({ status: 'error', message: EXTRA_STATS_CHANGED });
    expect(state.values?.label).toEqual([NEW.label]);
    expectNoWrite();
  });

  it('refuses a position the list does not have', async () => {
    const state = await updateExtraStat(
      IDLE_STATE,
      form({ index: '3', version: version(), ...NEW }),
    );
    expect(state.message).toBe(
      'That number is no longer on the list. Reload the page to see the current list.',
    );
    expectNoWrite();
  });

  it('checks the fields before writing', async () => {
    const state = await updateExtraStat(
      IDLE_STATE,
      form({ index: '0', version: version(), ...A, source: '' }),
    );
    expect(state.fieldErrors.source).toBe(
      'Enter the source. A number without a source does not ship.',
    );
    expectNoWrite();
  });
});

describe('removing a number', () => {
  it('rewrites the list without it', async () => {
    const state = await removeExtraStat(IDLE_STATE, form({ index: '1', version: version() }));
    expect(state).toMatchObject({ status: 'ok', message: 'Removed. About no longer shows it.' });
    expectUpsert([A, C]);
  });

  it('writes an empty list when the last one goes', async () => {
    stored = [A];
    await removeExtraStat(IDLE_STATE, form({ index: '0', version: version([A]) }));
    expectUpsert([]);
  });

  it('refuses a stale page or a missing target', async () => {
    expect(
      (await removeExtraStat(IDLE_STATE, form({ index: '0', version: version([B, A, C]) })))
        .message,
    ).toBe(EXTRA_STATS_CHANGED);
    expect(
      (await removeExtraStat(IDLE_STATE, form({ index: 'x', version: version() }))).message,
    ).toBe('That number is no longer on the list. Reload the page to see the current list.');
    expect((await removeExtraStat(IDLE_STATE, form({ index: '0' }))).message).toBe(
      EXTRA_STATS_CHANGED,
    );
    expectNoWrite();
  });
});

describe('moving a number', () => {
  it('moves one up and one down by rewriting the whole list', async () => {
    const up = await moveExtraStat(
      IDLE_STATE,
      form({ index: '2', version: version(), direction: 'up' }),
    );
    expect(up).toMatchObject({ status: 'ok', message: 'Moved up.' });
    expectUpsert([A, C, B]);

    mocks.revalidatePath.mockReset();
    useFake();
    const down = await moveExtraStat(
      IDLE_STATE,
      form({ index: '0', version: version(), direction: 'down' }),
    );
    expect(down).toMatchObject({ status: 'ok', message: 'Moved down.' });
    expectUpsert([B, A, C]);
  });

  it('refuses to move the first one up or the last one down', async () => {
    const first = await moveExtraStat(
      IDLE_STATE,
      form({ index: '0', version: version(), direction: 'up' }),
    );
    expect(first).toMatchObject({ status: 'error', message: 'That number is already first.' });
    const last = await moveExtraStat(
      IDLE_STATE,
      form({ index: '2', version: version(), direction: 'down' }),
    );
    expect(last).toMatchObject({ status: 'error', message: 'That number is already last.' });
    expectNoWrite();
  });

  it('refuses an unknown direction or a stale page', async () => {
    expect(
      (await moveExtraStat(IDLE_STATE, form({ index: '1', version: version(), direction: 'left' })))
        .status,
    ).toBe('error');
    expect(
      (
        await moveExtraStat(
          IDLE_STATE,
          form({ index: '1', version: version([A, B]), direction: 'up' }),
        )
      ).message,
    ).toBe(EXTRA_STATS_CHANGED);
    expectNoWrite();
  });
});

describe('the number form', () => {
  it('keeps what was typed and shows each error under its field', async () => {
    const user = userEvent.setup();
    const action = vi.fn(async (_state: AdminActionState, formData: FormData) =>
      actionError(
        'Check the fields marked below.',
        { source: 'Name the date of the data: the source needs a year from 1990 to 2027.' },
        [],
        formValues(formData),
      ),
    );
    render(
      <ExtraStatForm action={action} aria-label="Add a number" submitLabel="Add the number" />,
    );
    await user.type(screen.getByLabelText('Label'), NEW.label);
    await user.type(screen.getByLabelText('Number'), NEW.value);
    await user.type(screen.getByLabelText('Source'), 'Source: Example dataset');
    await user.click(screen.getByRole('button', { name: 'Add the number' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Check the fields marked below.');
    expect(screen.getByLabelText('Source')).toHaveValue('Source: Example dataset');
    expect(screen.getByLabelText('Source')).toHaveAttribute('aria-invalid', 'true');
    expect(screen.getByLabelText('Source')).toHaveAccessibleDescription(
      'Shown under the number. Name the dataset and the date of the data: "Source: <dataset>, <Month YYYY>." Up to 160 characters. Name the date of the data: the source needs a year from 1990 to 2027.',
    );
    expect(screen.getByLabelText('Label')).toHaveValue(NEW.label);
    expect(action).toHaveBeenCalledTimes(1);
  });

  it('shows the number now in its place, not stale typing, once the list has changed', async () => {
    const user = userEvent.setup();
    const action = vi.fn(async (_state: AdminActionState, formData: FormData) =>
      actionError(
        'Check the fields marked below.',
        { value: 'Enter the number.' },
        [],
        formValues(formData),
      ),
    );
    const { rerender } = render(
      <ExtraStatForm
        action={action}
        edit={{ stat: A, index: 0, version: version() }}
        aria-label={`Edit ${A.label}`}
        submitLabel="Save"
      />,
    );
    await user.type(screen.getByLabelText('Number'), ' typed');
    await user.click(screen.getByRole('button', { name: `Save ${A.label}` }));
    await screen.findByRole('alert');
    expect(screen.getByLabelText('Number')).toHaveValue(`${A.value} typed`);
    expect(screen.getByLabelText('Number')).toHaveAttribute('aria-invalid', 'true');
    // Another change moved B into this place: the form shows B, without the old error.
    rerender(
      <ExtraStatForm
        action={action}
        edit={{ stat: B, index: 0, version: version([B, A, C]) }}
        aria-label={`Edit ${B.label}`}
        submitLabel="Save"
      />,
    );
    expect(screen.getByLabelText('Label')).toHaveValue(B.label);
    expect(screen.getByLabelText('Number')).toHaveValue(B.value);
    expect(screen.getByLabelText('Number')).not.toHaveAttribute('aria-invalid');
  });
});
