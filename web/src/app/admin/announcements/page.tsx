import { fetchAllPaginated } from '@/lib/api/pagination';
import type { SystemAnnouncement, PaginatedResponse } from '@/lib/types';
import { serverFetch } from '@/lib/server-api';
import AdminAnnouncementsClient from './page-client';

export default async function AdminAnnouncementsPage() {
  let initialAnnouncements: SystemAnnouncement[] | null = null;

  try {
    initialAnnouncements = await fetchAllPaginated<SystemAnnouncement>(({ page, limit }) =>
      serverFetch<PaginatedResponse<SystemAnnouncement>>(`/admin/announcements?page=${page}&limit=${limit}`),
    );
  } catch {
    // Client has fallback fetch
  }

  return <AdminAnnouncementsClient initialAnnouncements={initialAnnouncements} />;
}
