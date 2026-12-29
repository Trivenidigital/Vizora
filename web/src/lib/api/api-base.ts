/** The public setting can be an origin or an already-versioned API URL. */
export function serverApiBase(value = process.env.NEXT_PUBLIC_API_URL): string {
  const base = (value || 'http://localhost:3000').replace(/\/+$/, '');
  if (base.endsWith('/api/v1')) return base;
  return base.endsWith('/api') ? `${base}/v1` : `${base}/api/v1`;
}
