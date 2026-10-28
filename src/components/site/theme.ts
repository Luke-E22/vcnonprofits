// Theme plumbing shared by the root layout (inline script) and the footer toggle.
// data-theme on <html> is "light", "dark" or absent (follow the system).

export const THEME_STORAGE_KEY = 'vcn-theme';

export type ThemeChoice = 'system' | 'light' | 'dark';

export const THEME_CHOICES: ReadonlyArray<{ value: ThemeChoice; label: string }> = [
  { value: 'system', label: 'System' },
  { value: 'light', label: 'Light' },
  { value: 'dark', label: 'Dark' },
];

/** Runs inline before first paint so a stored choice never flashes. Never throws. */
export const THEME_INIT_SCRIPT =
  '(function(){try{var t=localStorage.getItem("' +
  THEME_STORAGE_KEY +
  '");if(t==="light"||t==="dark"){document.documentElement.setAttribute("data-theme",t);}}catch(e){}})();';
