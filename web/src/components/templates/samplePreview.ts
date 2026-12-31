// Older library entries can have sample data but no pre-rendered thumbnail.
// Substitute plain fields only in the sandboxed preview. Editors need the original bindings.
export function samplePreview(
  metadata: Record<string, unknown> | null | undefined,
  source?: string | null,
): string {
  const html = [metadata?.renderedHtml, source, metadata?.templateHtml].find(
    (value): value is string => typeof value === 'string' && value.length > 0,
  );
  if (!html) return '';
  const data = metadata?.sampleData;
  if (!data || typeof data !== 'object') return html;

  return html.replace(/\{\{\s*([\w-]+)\s*\}\}/g, (_, key: string) => {
    if (!Object.prototype.hasOwnProperty.call(data, key)) return '';
    const value = (data as Record<string, unknown>)[key];
    if (
      typeof value !== 'string' &&
      typeof value !== 'number' &&
      typeof value !== 'boolean'
    )
      return '';
    return String(value)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  });
}
