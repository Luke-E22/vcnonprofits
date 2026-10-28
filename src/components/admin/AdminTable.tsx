import type { ReactNode, TdHTMLAttributes } from 'react';
import { cx } from '@/components/ui/shared';

/**
 * A plain admin table: body-sm rows on surface-raised, label-style headers on a surface-sunken
 * row, tabular figures, and its own horizontal scroll so a wide table never widens the page.
 */
export interface AdminTableProps {
  /** Names the table for assistive tech. Shown as a caption when `showCaption` is set. */
  caption: string;
  showCaption?: boolean;
  columns: ReadonlyArray<string | { label: string; className?: string }>;
  children: ReactNode;
  className?: string;
}

export function AdminTable({
  caption,
  showCaption,
  columns,
  children,
  className,
}: AdminTableProps) {
  return (
    <div
      className={cx('overflow-x-auto rounded-md border border-line bg-surface-raised', className)}
    >
      <table className="t-body-sm w-full border-collapse text-left tabular-nums">
        <caption
          className={
            showCaption ? 't-caption px-space-3 py-space-2 text-left text-ink-muted' : 'sr-only'
          }
        >
          {caption}
        </caption>
        <thead className="bg-surface-sunken">
          <tr>
            {columns.map((column) => {
              const label = typeof column === 'string' ? column : column.label;
              const extra = typeof column === 'string' ? undefined : column.className;
              return (
                <th
                  key={label}
                  scope="col"
                  className={cx(
                    't-label whitespace-nowrap px-space-3 py-space-2 text-ink-muted',
                    extra,
                  )}
                >
                  {label}
                </th>
              );
            })}
          </tr>
        </thead>
        <tbody>{children}</tbody>
      </table>
    </div>
  );
}

/** A body cell with the table's padding and a line between rows. */
export function AdminCell({
  className,
  children,
  ...rest
}: TdHTMLAttributes<HTMLTableCellElement>) {
  return (
    <td {...rest} className={cx('border-t border-line px-space-3 py-space-2 align-top', className)}>
      {children}
    </td>
  );
}

/** A row-heading cell, for the column that names the row. */
export function AdminRowHeader({
  className,
  children,
}: {
  className?: string;
  children: ReactNode;
}) {
  return (
    <th
      scope="row"
      className={cx(
        'border-t border-line px-space-3 py-space-2 text-left align-top font-semibold',
        className,
      )}
    >
      {children}
    </th>
  );
}
