import type { Metadata } from 'next';
import type { SearchParamsRecord } from '@/lib/admin/organizations';
import { OrganizationsScreen } from './screen';

export const metadata: Metadata = {
  title: 'Organizations',
  description: 'Search, filter and edit every organization in the Directory.',
};

export default async function AdminOrganizationsPage({
  searchParams,
}: {
  searchParams: Promise<SearchParamsRecord>;
}) {
  return OrganizationsScreen({
    searchParams: await searchParams,
    basePath: '/admin/organizations',
  });
}
