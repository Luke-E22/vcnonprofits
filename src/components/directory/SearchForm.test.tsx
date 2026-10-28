/**
 * @vitest-environment jsdom
 */
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const navigation = vi.hoisted(() => ({
  replace: vi.fn(),
  push: vi.fn(),
  params: new URLSearchParams(),
}));

vi.mock('next/navigation', () => ({
  useRouter: () => ({ replace: navigation.replace, push: navigation.push }),
  useSearchParams: () => navigation.params,
}));

import { SearchForm } from './SearchForm';

// Vitest runs without globals, so Testing Library cannot register its own cleanup.
afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

beforeEach(() => {
  vi.useFakeTimers();
  navigation.replace.mockReset();
  navigation.push.mockReset();
  navigation.params = new URLSearchParams('cause=education&city=Ojai&page=3');
});

function type(value: string) {
  fireEvent.change(screen.getByRole('searchbox', { name: 'Find a nonprofit' }), {
    target: { value },
  });
}

function wait(ms: number) {
  act(() => {
    vi.advanceTimersByTime(ms);
  });
}

describe('SearchForm', () => {
  it('renders the labeled search field with its hint inside a search landmark', () => {
    render(<SearchForm />);
    const field = screen.getByRole('searchbox', { name: 'Find a nonprofit' });
    expect(screen.getByRole('search')).toContainElement(field);
    expect(field).toHaveAccessibleDescription('Try "food", "Ojai" or an EIN.');
  });

  it('waits 250ms after the last keystroke, then replaces q and keeps the filters', () => {
    render(<SearchForm />);
    type('fo');
    wait(100);
    type('foo');
    wait(100);
    type('food');
    wait(249);
    expect(navigation.replace).not.toHaveBeenCalled();
    wait(1);
    expect(navigation.replace).toHaveBeenCalledTimes(1);
    expect(navigation.replace).toHaveBeenCalledWith('/directory?cause=education&city=Ojai&q=food', {
      scroll: false,
    });
    expect(navigation.push).not.toHaveBeenCalled();
  });

  it('ignores a one-character query', () => {
    render(<SearchForm />);
    type('f');
    wait(1000);
    expect(navigation.replace).not.toHaveBeenCalled();
    type(' f ');
    wait(1000);
    expect(navigation.replace).not.toHaveBeenCalled();
  });

  it('drops q when the box is emptied, so the whole Directory lists again', () => {
    navigation.params = new URLSearchParams('q=food&size=small');
    render(<SearchForm />);
    expect(screen.getByRole('searchbox')).toHaveValue('food');
    type('');
    wait(250);
    expect(navigation.replace).toHaveBeenCalledWith('/directory?size=small', { scroll: false });
  });

  it('does nothing when the text matches the query already in the URL', () => {
    navigation.params = new URLSearchParams('q=food');
    render(<SearchForm />);
    type('food ');
    wait(1000);
    expect(navigation.replace).not.toHaveBeenCalled();
  });

  it('searches at once on Enter', () => {
    render(<SearchForm />);
    type('Ojai');
    fireEvent.submit(screen.getByRole('search'));
    expect(navigation.replace).toHaveBeenCalledWith('/directory?cause=education&city=Ojai&q=Ojai', {
      scroll: false,
    });
  });

  it('shows the query the URL holds after Back or a link changes it', () => {
    navigation.params = new URLSearchParams('q=food');
    const { rerender } = render(<SearchForm />);
    navigation.params = new URLSearchParams('q=shelter');
    rerender(<SearchForm />);
    expect(screen.getByRole('searchbox')).toHaveValue('shelter');
    wait(1000);
    expect(navigation.replace).not.toHaveBeenCalled();
  });

  it('keeps what the person typed when its own search lands', () => {
    const { rerender } = render(<SearchForm />);
    type('food');
    wait(250);
    type('food ba');
    // The router commits the search this field asked for while the person keeps typing.
    navigation.params = new URLSearchParams('cause=education&city=Ojai&q=food');
    rerender(<SearchForm />);
    expect(screen.getByRole('searchbox')).toHaveValue('food ba');
    wait(250);
    expect(navigation.replace).toHaveBeenLastCalledWith(
      '/directory?cause=education&city=Ojai&q=food+ba',
      { scroll: false },
    );
  });
});
