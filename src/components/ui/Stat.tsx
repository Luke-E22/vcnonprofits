/** A sourced number. Never ship one without `source`. */
export interface StatProps {
  value: string;
  label: string;
  source?: string;
}

/**
 * A Stat without a source does not ship (CLAUDE.md). In development a missing source throws so
 * the gap shows on the page; everywhere else the Stat renders nothing rather than an unsourced
 * number. Pages that may lack a figure skip the Stat (SPEC 5.1: two Stats, not a placeholder).
 */
export function Stat({ value, label, source }: StatProps) {
  if (!source) {
    if (process.env.NODE_ENV === 'development') {
      throw new Error(`Stat "${label}" has no source. A Stat without a source does not ship.`);
    }
    return null;
  }
  return (
    <div className="vcn-stat">
      <div className="vcn-stat-value">{value}</div>
      <div className="vcn-stat-label">{label}</div>
      <div className="vcn-stat-source">{source}</div>
    </div>
  );
}
