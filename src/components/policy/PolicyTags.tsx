import { Tag } from '@/components/ui';

import { deadlineLabel } from './format';

/**
 * The status Tags of a position: gold Draft (shown only in preview mode, where drafts are read),
 * kelp Adopted with the check, and the gold deadline. Renders nothing when none applies.
 */
export interface PolicyTagsProps {
  status: string;
  deadline: string | null;
  className?: string;
}

export function hasPolicyTags({ status, deadline }: Pick<PolicyTagsProps, 'status' | 'deadline'>) {
  return status === 'draft' || status === 'adopted' || deadlineLabel(deadline) !== null;
}

export function PolicyTags({ status, deadline, className }: PolicyTagsProps) {
  if (!hasPolicyTags({ status, deadline })) return null;
  const deadlineText = deadlineLabel(deadline);
  return (
    <div
      className={['flex flex-wrap items-center gap-space-2', className].filter(Boolean).join(' ')}
    >
      {status === 'draft' ? <Tag tone="gold">Draft</Tag> : null}
      {status === 'adopted' ? (
        <Tag tone="kelp" icon="check">
          Adopted
        </Tag>
      ) : null}
      {deadlineText ? <Tag tone="gold">{deadlineText}</Tag> : null}
    </div>
  );
}
