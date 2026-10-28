/**
 * @vitest-environment jsdom
 */
import { cleanup, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it } from 'vitest';
import { QuizOptionDemo } from './demos';

// Vitest runs without globals, so Testing Library cannot register its own cleanup.
afterEach(cleanup);

describe('QuizOptionDemo', () => {
  it('is one tab stop whose arrow keys move selection and focus, wrapping at the ends', async () => {
    render(<QuizOptionDemo />);
    const group = screen.getByRole('radiogroup', { name: 'What matters most to you?' });
    const radios = screen.getAllByRole('radio');
    expect(group).toContainElement(radios[0]);
    expect(radios).toHaveLength(4);
    expect(radios[0]).toBeChecked();
    expect(radios[0]).toHaveAttribute('tabindex', '0');
    expect(radios[1]).toHaveAttribute('tabindex', '-1');

    await userEvent.tab();
    expect(radios[0]).toHaveFocus();

    await userEvent.keyboard('{ArrowDown}');
    expect(radios[1]).toHaveFocus();
    expect(radios[1]).toBeChecked();
    expect(radios[1]).toHaveAttribute('tabindex', '0');
    expect(radios[0]).toHaveAttribute('tabindex', '-1');

    await userEvent.keyboard('{ArrowUp}{ArrowUp}');
    expect(radios[3]).toHaveFocus();
    expect(radios[3]).toBeChecked();

    await userEvent.keyboard('{ArrowRight}');
    expect(radios[0]).toHaveFocus();
    expect(radios[0]).toBeChecked();

    await userEvent.tab();
    expect(group).not.toContainElement(document.activeElement as HTMLElement);
  });

  it('selects the focused option with space', async () => {
    render(<QuizOptionDemo />);
    const radios = screen.getAllByRole('radio');
    radios[2].focus();
    await userEvent.keyboard(' ');
    expect(radios[2]).toBeChecked();
    expect(radios[0]).not.toBeChecked();
  });
});
