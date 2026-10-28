import type { Metadata } from 'next';
import { site } from '@/config/site';
import type { SearchParamsRecord } from '@/lib/admin/organizations';
import { OrganizationsScreen } from './organizations/screen';

export const metadata: Metadata = {
  // The admin layout's title template reaches child segments only, not this page beside it.
  title: { absolute: `Organizations | Admin | ${site.name}` },
  description: 'Search, filter and edit every organization in the Directory.',
};

export default async function AdminHomePage({
  searchParams,
}: {
  searchParams: Promise<SearchParamsRecord>;
}) {
  return OrganizationsScreen({ searchParams: await searchParams, basePath: '/admin' });
}
