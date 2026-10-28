/**
 * @vitest-environment jsdom
 */
import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { useFormStatus } from 'react-dom';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import {
  CheckboxField,
  describedBy,
  FieldError,
  FieldHint,
  Fieldset,
  FileField,
  FormMessage,
  Notice,
  SelectField,
  SubmitButton,
  TextArea,
  TextField,
  type TextFieldProps,
} from '@/components/form';

// useFormStatus only reports pending inside a running form action, so the tests set it directly.
vi.mock('react-dom', async (importOriginal) => {
  const actual = await importOriginal<typeof import('react-dom')>();
  return {
    ...actual,
    useFormStatus: vi.fn(() => ({ pending: false, data: null, method: null, action: null })),
  };
});

const FORM_CSS = readFileSync(path.resolve(__dirname, 'form.css'), 'utf8');

/** The declarations of the first rule whose selector list is exactly this selector. */
function cssRule(selector: string): Record<string, string> {
  const escaped = selector.replace(/[.*+?^${}()|[\]\\]/g, (char) => `\\${char}`);
  const match = new RegExp(`(?:^|\\n|\\})\\s*${escaped}\\s*\\{([^}]*)\\}`).exec(FORM_CSS);
  if (!match) throw new Error(`No rule for ${selector} in form.css`);
  const declarations: Record<string, string> = {};
  for (const line of (match[1] ?? '').split(';')) {
    const colon = line.indexOf(':');
    if (colon === -1) continue;
    declarations[line.slice(0, colon).trim()] = line.slice(colon + 1).trim();
  }
  return declarations;
}

function setPending(pending: boolean) {
  vi.mocked(useFormStatus).mockReturnValue(
    pending
      ? { pending: true, data: new FormData(), method: 'post', action: '/claim' }
      : { pending: false, data: null, method: null, action: null },
  );
}

// Vitest runs without globals, so Testing Library cannot register its own cleanup.
afterEach(() => {
  cleanup();
  setPending(false);
});

const CITIES = [
  { value: 'ojai', label: 'Ojai' },
  { value: 'oxnard', label: 'Oxnard' },
];

describe('TextField', () => {
  it('links the hint and the error through aria-describedby and sets aria-invalid', () => {
    render(<TextField id="ein" label="EIN" hint="Nine digits." error="Enter all nine digits." />);
    const input = screen.getByLabelText('EIN');
    expect(input).toHaveAttribute('aria-describedby', 'ein-hint ein-error');
    expect(input).toHaveAttribute('aria-invalid', 'true');
    expect(input).toHaveAccessibleDescription('Nine digits. Enter all nine digits.');
    const error = screen.getByText('Enter all nine digits.').closest('p');
    expect(error).toHaveClass('vcn-form-error');
    expect(error?.querySelector('svg')).toHaveAttribute('aria-hidden', 'true');
  });

  it('describes nothing and is valid when there is no hint or error', () => {
    render(<TextField id="website" label="Website" type="url" placeholder="https://" />);
    const input = screen.getByLabelText('Website');
    expect(input).not.toHaveAttribute('aria-describedby');
    expect(input).not.toHaveAttribute('aria-invalid');
    expect(input).toHaveAttribute('type', 'url');
    expect(input).toHaveAttribute('name', 'website');
  });

  it('keeps a describedby the consumer passed and adds its own ids after it', () => {
    render(<TextField id="city" label="City" hint="Ten choices." aria-describedby="city-note" />);
    expect(screen.getByLabelText('City')).toHaveAttribute(
      'aria-describedby',
      'city-note city-hint',
    );
  });
});

describe('TextField types', () => {
  it('renders every input type a form in the site needs', () => {
    const types: Array<NonNullable<TextFieldProps['type']>> = [
      'datetime-local',
      'date',
      'number',
      'url',
      'email',
      'tel',
      'search',
    ];
    render(
      <>
        {types.map((type) => (
          <TextField key={type} id={`field-${type}`} label={`Field ${type}`} type={type} />
        ))}
      </>,
    );
    for (const type of types) {
      expect(screen.getByLabelText(`Field ${type}`)).toHaveAttribute('type', type);
    }
  });

  it('takes a datetime-local value for a scheduled post', () => {
    render(
      <TextField
        id="schedule_at"
        label="Publish at"
        type="datetime-local"
        defaultValue="2026-11-02T09:00"
        hint="Pacific time."
      />,
    );
    const input = screen.getByLabelText('Publish at');
    expect(input).toHaveValue('2026-11-02T09:00');
    expect(input).toHaveAccessibleDescription('Pacific time.');
  });
});

describe('field helpers', () => {
  it('exports describedBy, which joins the ids it is given and skips empty ones', () => {
    expect(describedBy('a-hint', false, null, undefined, '', 'a-error')).toBe('a-hint a-error');
    expect(describedBy(false, undefined)).toBeUndefined();
  });

  it('exports FieldHint and FieldError for a custom control', () => {
    render(
      <div>
        <input aria-label="Schedule" aria-describedby={describedBy('s-hint', 's-error')} />
        <FieldHint id="s-hint">Pacific time.</FieldHint>
        <FieldError id="s-error">Choose a time in the future.</FieldError>
      </div>,
    );
    expect(screen.getByRole('textbox', { name: 'Schedule' })).toHaveAccessibleDescription(
      'Pacific time. Choose a time in the future.',
    );
    expect(screen.getByText('Pacific time.')).toHaveClass('vcn-form-hint');
    const error = screen.getByText('Choose a time in the future.').closest('p');
    expect(error).toHaveClass('vcn-form-error');
    expect(error?.querySelector('svg')).toHaveAttribute('aria-hidden', 'true');
  });
});

describe('TextArea', () => {
  it('renders a labeled textarea with the error linked', () => {
    render(<TextArea id="mission" label="Mission" error="Add a mission." />);
    const textarea = screen.getByLabelText('Mission');
    expect(textarea.tagName).toBe('TEXTAREA');
    expect(textarea).toHaveClass('vcn-form-input', 'vcn-form-textarea');
    expect(textarea).toHaveAttribute('aria-describedby', 'mission-error');
    expect(textarea).toHaveAttribute('aria-invalid', 'true');
  });
});

describe('SelectField', () => {
  it('renders the options and the placeholder as a disabled option that starts selected', () => {
    render(
      <SelectField id="city" label="City" placeholder="Choose a city" options={CITIES} required />,
    );
    const select = screen.getByLabelText('City');
    expect(select.tagName).toBe('SELECT');
    expect(select).toHaveValue('');
    const placeholder = screen.getByRole('option', { name: 'Choose a city' });
    expect(placeholder).toBeDisabled();
    expect(placeholder).toHaveValue('');
    expect(screen.getAllByRole('option')).toHaveLength(3);
    expect(screen.getByRole('option', { name: 'Oxnard' })).toHaveValue('oxnard');
  });

  it('starts on the default value when one is given', () => {
    render(
      <SelectField
        id="city"
        label="City"
        placeholder="Choose a city"
        options={CITIES}
        defaultValue="oxnard"
      />,
    );
    expect(screen.getByLabelText('City')).toHaveValue('oxnard');
  });
});

describe('CheckboxField', () => {
  it('renders a checkbox with a visible label and a linked hint', () => {
    render(
      <CheckboxField
        id="countywide"
        label="We serve the whole county"
        hint="Check this if your programs reach all ten cities."
        defaultChecked
      />,
    );
    const box = screen.getByRole('checkbox', { name: 'We serve the whole county' });
    expect(box).toBeChecked();
    expect(box).toHaveAccessibleDescription('Check this if your programs reach all ten cities.');
    expect(screen.getByText('We serve the whole county').tagName).toBe('LABEL');
  });

  it('makes the label the 44px target that fills the row beside the box', () => {
    const { container } = render(<CheckboxField id="featured" label="Featured comp" />);
    const row = container.querySelector('.vcn-form-check');
    const label = screen.getByText('Featured comp');
    expect(row?.lastElementChild).toBe(label);
    expect(label).toHaveAttribute('for', 'featured');

    // Vitest loads no CSS, so the rule is read from form.css as text.
    expect(cssRule('.vcn-form-check')).toMatchObject({
      display: 'flex',
      'align-items': 'center',
      'min-height': '44px',
    });
    const rule = cssRule('.vcn-form-check label');
    // Fills the row, stays a block so inline content flows as text, and one 26px line is 44px tall.
    expect(rule).toMatchObject({
      flex: 'auto',
      display: 'block',
      'padding-block': 'calc((44px - 26px) / 2)',
      'line-height': '26px',
      cursor: 'pointer',
    });
  });
});

describe('FileField', () => {
  it('renders a labeled file input with its accept list', () => {
    render(<FileField id="logo" label="Logo" accept="image/png,image/jpeg" hint="PNG or JPG." />);
    const input = screen.getByLabelText('Logo');
    expect(input).toHaveAttribute('type', 'file');
    expect(input).toHaveAttribute('accept', 'image/png,image/jpeg');
    expect(input).toHaveAccessibleDescription('PNG or JPG.');
  });
});

describe('Fieldset', () => {
  it('renders a group named by its legend and described by its hint', () => {
    render(
      <Fieldset legend="Cities served" hint="Check every city your programs reach.">
        <CheckboxField id="ojai" name="cities" value="ojai" label="Ojai" />
      </Fieldset>,
    );
    const group = screen.getByRole('group', { name: 'Cities served' });
    expect(group).toHaveAccessibleDescription('Check every city your programs reach.');
    expect(group).toContainElement(screen.getByRole('checkbox', { name: 'Ojai' }));
  });
});

describe('Fieldset error', () => {
  it('shows the error under the legend and describes the group by its hint and error', () => {
    render(
      <Fieldset
        id="cause_areas"
        legend="Cause areas"
        hint="Choose up to five."
        error="Choose five or fewer."
      >
        <CheckboxField id="cause-arts" name="cause_areas" value="arts_culture" label="Arts" />
      </Fieldset>,
    );
    const group = screen.getByRole('group', { name: 'Cause areas' });
    expect(group).toHaveAttribute('id', 'cause_areas');
    expect(group).toHaveAttribute('aria-describedby', 'cause_areas-hint cause_areas-error');
    expect(group).toHaveAccessibleDescription('Choose up to five. Choose five or fewer.');
    const error = screen.getByText('Choose five or fewer.').closest('p');
    expect(error).toHaveAttribute('id', 'cause_areas-error');
    expect(error).toHaveClass('vcn-form-error');
    // Legend, hint, error, then the fields.
    const children = Array.from(group.children);
    expect(children[0]?.tagName).toBe('LEGEND');
    expect(children[1]).toHaveClass('vcn-form-hint');
    expect(children[2]).toBe(error);
    expect(children[3]).toHaveClass('vcn-form-fieldset-body');
  });

  it('links an error without a hint, with a generated id when none is given', () => {
    render(
      <Fieldset legend="Cities served" error="Choose at least one city.">
        <CheckboxField id="city-ojai" name="cities" value="ojai" label="Ojai" />
      </Fieldset>,
    );
    const group = screen.getByRole('group', { name: 'Cities served' });
    expect(group).not.toHaveAttribute('id');
    expect(group).toHaveAccessibleDescription('Choose at least one city.');
    const describedById = group.getAttribute('aria-describedby') ?? '';
    expect(describedById).toMatch(/-error$/);
    expect(document.getElementById(describedById)).toHaveTextContent('Choose at least one city.');
  });

  it('describes nothing when there is no hint or error', () => {
    render(
      <Fieldset legend="Flags" error={null}>
        <CheckboxField id="flag-countywide" name="countywide" label="Countywide" />
      </Fieldset>,
    );
    expect(screen.getByRole('group', { name: 'Flags' })).not.toHaveAttribute('aria-describedby');
  });
});

describe('Notice', () => {
  it('uses role alert for the alert tone only and role status for the rest', () => {
    render(
      <>
        <Notice tone="pacific" title="Your draft is saved" />
        <Notice tone="kelp" title="Profile updated" />
        <Notice tone="gold" title="Action needed on your claim" />
        <Notice tone="alert" title="We could not save your changes" />
      </>,
    );
    expect(screen.getByRole('alert')).toHaveTextContent('We could not save your changes');
    const statuses = screen.getAllByRole('status');
    expect(statuses).toHaveLength(3);
    expect(statuses.map((el) => el.className)).toEqual([
      'vcn-notice vcn-notice-pacific',
      'vcn-notice vcn-notice-kelp',
      'vcn-notice vcn-notice-gold',
    ]);
  });

  it('draws the check on kelp and the alert icon on alert, nothing on pacific', () => {
    render(
      <>
        <Notice tone="pacific" title="Saved" />
        <Notice tone="kelp" title="Verified" />
        <Notice tone="alert" title="Failed">
          Try again.
        </Notice>
      </>,
    );
    const [pacific, kelp] = screen.getAllByRole('status');
    expect(pacific.querySelector('svg')).toBeNull();
    expect(kelp.querySelector('svg')).toHaveAttribute('aria-hidden', 'true');
    const alert = screen.getByRole('alert');
    expect(alert.querySelector('svg')).not.toBeNull();
    expect(alert).toHaveTextContent('Try again.');
  });
});

describe('SubmitButton', () => {
  it('renders a submit button with its label when nothing is pending', () => {
    render(
      <form>
        <SubmitButton pendingLabel="Saving">Save profile</SubmitButton>
      </form>,
    );
    const button = screen.getByRole('button', { name: 'Save profile' });
    expect(button).toHaveAttribute('type', 'submit');
    expect(button).not.toHaveAttribute('aria-busy');
    expect(button).not.toHaveAttribute('aria-disabled');
    expect(button).toHaveClass('vcn-btn-primary');
  });

  it('shows the pending label, aria-busy and aria-disabled while useFormStatus reports pending', async () => {
    setPending(true);
    const onClick = vi.fn();
    render(
      <form>
        <SubmitButton pendingLabel="Saving" onClick={onClick}>
          Save profile
        </SubmitButton>
      </form>,
    );
    const button = screen.getByRole('button', { name: 'Saving' });
    expect(button).toHaveAttribute('aria-busy', 'true');
    expect(button).toHaveAttribute('aria-disabled', 'true');
    expect(button).not.toBeDisabled();
    await userEvent.click(button);
    expect(onClick).not.toHaveBeenCalled();
  });
});

describe('SubmitButton props', () => {
  it('is a button, so it refuses the link-only target', () => {
    render(
      <form>
        {/* @ts-expect-error target belongs to a Button with href, which a submit control never has. */}
        <SubmitButton target="_blank">Save profile</SubmitButton>
      </form>,
    );
    expect(screen.getByRole('button', { name: 'Save profile' })).toHaveAttribute('type', 'submit');
  });
});

describe('FormMessage', () => {
  it('renders nothing with no messages', () => {
    const { container } = render(<FormMessage />);
    expect(container).toBeEmptyDOMElement();
  });

  it('renders the alert Notice for an error and the kelp Notice for success', () => {
    const { rerender } = render(<FormMessage error="We could not save your changes" />);
    expect(screen.getByRole('alert')).toHaveTextContent('We could not save your changes');
    rerender(<FormMessage success="Profile updated" />);
    expect(screen.queryByRole('alert')).toBeNull();
    expect(screen.getByRole('status')).toHaveClass('vcn-notice-kelp');
  });
});
