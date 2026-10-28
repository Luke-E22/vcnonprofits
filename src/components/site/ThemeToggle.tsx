'use client';

import { useId, useSyncExternalStore } from 'react';
import { THEME_CHOICES, THEME_STORAGE_KEY, type ThemeChoice } from './theme';

const CHANGE_EVENT = 'vcn-theme-change';

// Remembers the choice when storage is unavailable (private windows, blocked storage).
let fallbackChoice: ThemeChoice | null = null;

function readChoice(): ThemeChoice {
  try {
    const stored = window.localStorage.getItem(THEME_STORAGE_KEY);
    return stored === 'light' || stored === 'dark' ? stored : 'system';
  } catch {
    return fallbackChoice ?? 'system';
  }
}

function serverChoice(): ThemeChoice {
  return 'system';
}

/** The attribute half of a choice: data-theme on html, or none to follow the system. */
function setThemeAttribute(choice: ThemeChoice): void {
  const root = document.documentElement;
  if (choice === 'system') root.removeAttribute('data-theme');
  else root.setAttribute('data-theme', choice);
}

function subscribe(onChange: () => void): () => void {
  // Another tab changed the stored choice: apply it to this tab's html, then re-render.
  const onStorage = (event: StorageEvent) => {
    if (event.key !== null && event.key !== THEME_STORAGE_KEY) return;
    setThemeAttribute(readChoice());
    onChange();
  };
  window.addEventListener('storage', onStorage);
  window.addEventListener(CHANGE_EVENT, onChange);
  return () => {
    window.removeEventListener('storage', onStorage);
    window.removeEventListener(CHANGE_EVENT, onChange);
  };
}

function applyChoice(choice: ThemeChoice): void {
  setThemeAttribute(choice);
  try {
    if (choice === 'system') window.localStorage.removeItem(THEME_STORAGE_KEY);
    else window.localStorage.setItem(THEME_STORAGE_KEY, choice);
    fallbackChoice = null;
  } catch {
    fallbackChoice = choice;
  }
  window.dispatchEvent(new Event(CHANGE_EVENT));
}

/** The only theme control on the site. Lives in the footer. */
export function ThemeToggle() {
  const labelId = useId();
  const choice = useSyncExternalStore(subscribe, readChoice, serverChoice);

  return (
    <div role="group" aria-labelledby={labelId} className="flex flex-wrap items-center gap-space-2">
      <span id={labelId} className="t-label me-space-2 text-on-navy-muted">
        Theme
      </span>
      {THEME_CHOICES.map((option) => (
        <button
          key={option.value}
          type="button"
          aria-pressed={choice === option.value}
          onClick={() => applyChoice(option.value)}
          className="vcn-btn vcn-btn-secondary aria-pressed:border-pacific aria-pressed:bg-pacific-soft aria-pressed:text-pacific"
        >
          {option.label}
        </button>
      ))}
    </div>
  );
}
