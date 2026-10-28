// A Notice from the join flow with its way forward as a button under it. The button sits outside
// the Notice because the Notice styles its links as underlined text.

import { Notice } from '@/components/form';
import { Button } from '@/components/ui';

import { cx } from '../ui/shared';
import type { JoinNoticeContent } from './types';

export interface JoinNoticeProps {
  notice: JoinNoticeContent;
  className?: string;
}

export function JoinNotice({ notice, className }: JoinNoticeProps) {
  const { tone, title, body, action } = notice;
  return (
    <div className={cx('flex flex-col items-start gap-space-3', className)}>
      <Notice tone={tone} title={title} className="w-full">
        {body ? <p>{body}</p> : null}
      </Notice>
      {action ? (
        <Button variant="secondary" href={action.href}>
          {action.label}
        </Button>
      ) : null}
    </div>
  );
}
