import { Button } from '@/components/ui';
import { cx } from '../ui/shared';

/** What a list shows when nothing matches: a heading, one sentence and a way out. */
export interface EmptyStateProps {
  title: string;
  body: string;
  action?: { label: string; href: string };
  className?: string;
}

export function EmptyState({ title, body, action, className }: EmptyStateProps) {
  return (
    <div className={cx('vcn-empty', className)}>
      <h2 className="t-heading-2">{title}</h2>
      <p className="t-body vcn-prose">{body}</p>
      {action ? (
        <Button variant="secondary" href={action.href}>
          {action.label}
        </Button>
      ) : null}
    </div>
  );
}
