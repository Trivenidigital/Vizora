import { fetchAllPaginated } from '@/lib/api/pagination';
import type { AdminPlan, PaginatedResponse } from '@/lib/types';
import { serverFetch } from '@/lib/server-api';
import AdminPlansClient from './page-client';

export default async function AdminPlansPage() {
  let initialPlans: AdminPlan[] | null = null;

  try {
    initialPlans = await fetchAllPaginated<AdminPlan>(({ page, limit }) =>
      serverFetch<PaginatedResponse<AdminPlan>>(`/admin/plans?page=${page}&limit=${limit}`),
    );
  } catch {
    // Client has fallback fetch
  }

  return <AdminPlansClient initialPlans={initialPlans} />;
}
