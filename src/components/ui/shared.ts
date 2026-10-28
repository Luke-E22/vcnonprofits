// Small helpers shared by the UI components. Not part of the public component API.

export function cx(...parts: Array<string | false | null | undefined>): string {
  return parts.filter(Boolean).join(' ');
}

/** A same-site path that next/link can navigate to on the client. Hashes and absolute URLs are not. */
export function isInternalHref(href: string): boolean {
  return href.startsWith('/') && !href.startsWith('//');
}
