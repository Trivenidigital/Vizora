import { redirect } from 'next/navigation';
import type { Metadata } from 'next';
import QuickCreate from '@/components/quick-create/QuickCreate';

export const metadata: Metadata = { title: 'Quick Create' };

export default async function QuickCreatePage({
  searchParams,
}: {
  searchParams: Promise<{ design?: string; draft?: string }>;
}) {
  const { design, draft } = await searchParams;
  if (!design) redirect('/dashboard/templates');
  return <QuickCreate design={design} resume={draft === '1'} />;
}
