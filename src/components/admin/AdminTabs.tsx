'use client';

import { usePathname } from 'next/navigation';
import { AdminTabList } from './AdminTabList';

/** The admin tabs with aria-current on the section you are in. */
export function AdminTabs() {
  const pathname = usePathname();
  return <AdminTabList current={pathname} />;
}
