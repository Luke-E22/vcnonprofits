// Small text helpers the join pages and the join server actions share. No server-only imports.

/** "A", "A and B" or "A, B, and C" (Intl.ListFormat in English). */
export function listOf(items: readonly string[]): string {
  return new Intl.ListFormat('en', { style: 'long', type: 'conjunction' }).format(items);
}
