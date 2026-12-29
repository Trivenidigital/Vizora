import { fetchAllPaginated } from '@/lib/api/pagination';
import type { SystemConfig, PaginatedResponse } from '@/lib/types';
import { serverFetch } from '@/lib/server-api';
import AdminConfigClient from './page-client';

export default async function AdminConfigPage() {
  let initialConfigs: SystemConfig[] | null = null;

  try {
    initialConfigs = await fetchAllPaginated<SystemConfig>(({ page, limit }) =>
      serverFetch<PaginatedResponse<SystemConfig>>(`/admin/config?page=${page}&limit=${limit}`),
    );
  } catch {
    // Client has fallback fetch
  }

  return <AdminConfigClient initialConfigs={initialConfigs} />;
}
