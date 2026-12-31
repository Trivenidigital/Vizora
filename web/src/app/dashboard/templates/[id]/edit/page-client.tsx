'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import TemplateEditorCanvas from '@/components/template-editor/TemplateEditorCanvas';
import type { CanvasHandle } from '@/components/template-editor/TemplateEditorCanvas';
import PropertyPanel from '@/components/template-editor/PropertyPanel';
import type { SelectedElement } from '@/components/template-editor/PropertyPanel';
import DisplayPickerModal from '@/components/template-editor/DisplayPickerModal';
import FloatingToolbar from '@/components/template-editor/FloatingToolbar';
import { useEditorHistory } from '@/components/template-editor/useEditorHistory';
import { useCanvasZoom } from '@/components/template-editor/useCanvasZoom';
import type { ZoomPreset } from '@/components/template-editor/useCanvasZoom';
import { apiClient } from '@/lib/api';
import { useAuth } from '@/lib/hooks/useAuth';
import { useToast } from '@/lib/hooks/useToast';

interface EditPageClientProps {
  templateId: string;
}

export default function EditPageClient({ templateId }: EditPageClientProps) {
  const router = useRouter();
  const toast = useToast();
  const { user, loading: authLoading } = useAuth();
  const canManageLibraryTemplates = user?.isSuperAdmin === true;
  const canUseTemplates = user?.role === 'admin' || user?.role === 'manager';
  const routerRef = useRef(router);
  const toastRef = useRef(toast);

  // ── State ────────────────────────────────────────────────────────────
  const [templateName, setTemplateName] = useState('');
  const [isOrgTemplate, setIsOrgTemplate] = useState(false);
  const [previewHtml, setPreviewHtml] = useState('');
  const [loading, setLoading] = useState(true);
  const [editorReady, setEditorReady] = useState(false);
  const [selectedElement, setSelectedElement] = useState<SelectedElement | null>(null);
  const [showDisplayPicker, setShowDisplayPicker] = useState(false);
  const [publishing, setPublishing] = useState(false);
  const [saving, setSaving] = useState(false);
  const canEditTemplate =
    canManageLibraryTemplates ||
    (isOrgTemplate && canUseTemplates);

  // ── Refs ──────────────────────────────────────────────────────────────
  const canvasRef = useRef<CanvasHandle>(null);
  const iframeRef = useRef<HTMLIFrameElement>(null);

  // ── Zoom ────────────────────────────────────────────────────────────────
  const zoom = useCanvasZoom();

  // ── Editor History (undo/redo) ────────────────────────────────────────
  const history = useEditorHistory(iframeRef);

  useEffect(() => {
    routerRef.current = router;
    toastRef.current = toast;
  }, [router, toast]);

  // Populate iframeRef by finding the iframe inside the canvas container
  // after the editor is ready.
  useEffect(() => {
    if (editorReady && zoom.containerRef.current) {
      const iframe = zoom.containerRef.current.querySelector('iframe');
      if (iframe) {
        (iframeRef as React.MutableRefObject<HTMLIFrameElement | null>).current = iframe;
      }
    }
  }, [editorReady, zoom.containerRef]);

  // ── Load template data on mount ──────────────────────────────────────
  useEffect(() => {
    let cancelled = false;

    async function loadData() {
      try {
        setLoading(true);
        const [detail, preview] = await Promise.all([
          apiClient.getTemplateDetail(templateId),
          apiClient.getTemplatePreview(templateId),
        ]);

        if (cancelled) return;

        setTemplateName(detail.name || 'Untitled Template');
        setIsOrgTemplate(detail.metadata?.isLibraryTemplate === false);
        setPreviewHtml(preview.html || '');
      } catch (err: any) {
        if (cancelled) return;
        toastRef.current.error(err.message || 'Failed to load template');
        routerRef.current.push('/dashboard/templates/library');
      } finally {
        if (!cancelled) setLoading(false);
      }
    }

    loadData();
    return () => {
      cancelled = true;
    };
  }, [templateId]);

  // ── Handlers ─────────────────────────────────────────────────────────

  const handleEditorReady = useCallback(() => {
    setEditorReady(true);
  }, []);

  const handleElementSelected = useCallback((element: SelectedElement | null) => {
    setSelectedElement(element);
  }, []);

  const handlePropertyChange = useCallback(
    (elementId: string, property: string, oldValue: string, newValue: string) => {
      canvasRef.current?.sendUpdate(elementId, property, newValue);
      history.pushChange({ elementId, property, oldValue, newValue });
    },
    [history],
  );

  const handleImageUpload = useCallback(async (file: File): Promise<string> => {
    const result = await apiClient.createContent({
      title: file.name,
      type: 'image',
      file,
    });
    // Return the URL of the uploaded content
    return result.url || '';
  }, []);

  const handleSaveDraft = useCallback(async () => {
    if (!canvasRef.current || !canEditTemplate) return;

    setSaving(true);
    try {
      const renderedHtml = await canvasRef.current.serialize();
      const update = canManageLibraryTemplates && !isOrgTemplate
        ? apiClient.updateLibraryTemplate
        : apiClient.updateTemplate;

      await update.call(apiClient, templateId, {
        templateHtml: renderedHtml,
      });

      toast.success('Template saved successfully');
    } catch (err: any) {
      toast.error(err.message || 'Failed to save template');
    } finally {
      setSaving(false);
    }
  }, [canEditTemplate, canManageLibraryTemplates, isOrgTemplate, templateId, toast]);

  const handlePublish = useCallback(
    async (displayIds: string[]) => {
      if (!canvasRef.current || !canEditTemplate) return;

      setPublishing(true);
      try {
        const renderedHtml = await canvasRef.current.serialize();
        const now = new Date();
        const dateLabel = now.toLocaleDateString('en-US', {
          month: 'short',
          day: 'numeric',
          hour: '2-digit',
          minute: '2-digit',
        });

        await apiClient.publishTemplate(templateId, {
          renderedHtml,
          name: `${templateName} - ${dateLabel}`,
          displayIds,
          duration: 30,
        });

        toast.success('Published to screens successfully');
        setShowDisplayPicker(false);
        router.push('/dashboard/content');
      } catch (err: any) {
        toast.error(err.message || 'Failed to publish');
      } finally {
        setPublishing(false);
      }
    },
    [canEditTemplate, templateId, templateName, toast, router],
  );

  // ── Loading state ────────────────────────────────────────────────────

  if (authLoading || loading) {
    return (
      <div className="vz-editor flex h-screen items-center justify-center bg-[var(--background)]">
        <div className="flex flex-col items-center gap-3">
          <svg
            className="h-8 w-8 animate-spin text-[var(--success-ink)]"
            xmlns="http://www.w3.org/2000/svg"
            fill="none"
            viewBox="0 0 24 24"
          >
            <circle
              className="opacity-25"
              cx="12"
              cy="12"
              r="10"
              stroke="currentColor"
              strokeWidth="4"
            />
            <path
              className="opacity-75"
              fill="currentColor"
              d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4z"
            />
          </svg>
          <span className="text-sm text-[var(--foreground-tertiary)]">Loading template...</span>
        </div>
      </div>
    );
  }

  if (!canEditTemplate) {
    return (
      <div className="vz-editor flex h-screen items-center justify-center bg-[var(--background)]">
        <div className="max-w-sm text-center">
          <p className="text-sm font-semibold text-[var(--foreground-tertiary)]">Template editing is not available</p>
          <p className="mt-2 text-sm text-[var(--foreground-tertiary)]">
            Clone this template into your organization before editing it, or use a platform super-admin account for global library templates.
          </p>
          <button
            onClick={() => router.push('/dashboard/templates/library')}
            className="mt-5 rounded-lg bg-[var(--primary)] px-4 py-2 text-sm font-medium text-[var(--primary-contrast)] transition hover:bg-[var(--primary-light)]"
          >
            Back to classic library
          </button>
        </div>
      </div>
    );
  }

  if (!previewHtml) {
    return (
      <div className="vz-editor flex h-screen items-center justify-center bg-[var(--background)]">
        <div className="text-center">
          <p className="text-[var(--foreground-tertiary)]">No template preview available</p>
          <button
            onClick={() => router.back()}
            className="mt-4 rounded-lg bg-[var(--surface-hover)] px-4 py-2 text-sm text-[var(--foreground)] transition hover:bg-[var(--border)]"
          >
            Go Back
          </button>
        </div>
      </div>
    );
  }

  /*
   * ── Full-screen editor layout ────────────────────────────────────────
   *
   * LIGHT CHROME, DARK CANVAS. The settled rule is
   * `tasks/redesign-colour-map.json` notes.darkPanelDecision: "is it showing
   * Vizora, or is it showing the customer's content? Vizora -> light. Customer
   * content -> viewport dark." The toolbar, the property panel and the floating
   * text toolbar are controls, so they are light surfaces; the letterbox that
   * frames the template itself lives in `TemplateEditorCanvas` and stays dark.
   *
   * Two things forced the call rather than taste. (1) The earlier dark-shade
   * sweep had already re-inked this shell to `--foreground-tertiary`, which on
   * the slate panel fill this shell used to carry measured 2.07:1 — a live
   * failure that going light resolves instead of papering over. Naming that
   * class here would make Tailwind emit the dead rule, so it is described
   * rather than quoted. (2) There is no brand
   * accent that works on a dark surface: globals.css records that forest on
   * `--viewport-bg` is under 2:1 and explicitly refuses to invent a second
   * brand green for dark ("how a palette grows a shadow copy of itself"). A
   * dark toolbar would therefore have had no primary button.
   */

  return (
    <div className="vz-editor flex h-screen flex-col bg-[var(--background)] text-[var(--foreground)]">
      {/* ── Toolbar ──────────────────────────────────────────────────── */}
      <div className="flex items-center justify-between border-b border-[var(--border)] bg-[var(--surface)] px-4 py-3">
        {/* Left: back + name */}
        <div className="flex items-center gap-4">
          <button
            onClick={() => router.back()}
            className="flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-sm text-[var(--foreground-secondary)] transition hover:bg-[var(--surface-hover)] hover:text-[var(--foreground)]"
          >
            <svg
              className="h-4 w-4"
              fill="none"
              stroke="currentColor"
              strokeWidth={2}
              viewBox="0 0 24 24"
            >
              <path strokeLinecap="round" strokeLinejoin="round" d="M15 19l-7-7 7-7" />
            </svg>
            Back
          </button>
          <h1 className="text-sm font-semibold text-[var(--foreground)] truncate max-w-xs">
            {templateName}
          </h1>
          {!editorReady && (
            <span className="rounded-full bg-[var(--surface-hover)] px-3 py-1 text-xs text-[var(--foreground-tertiary)]">
              Loading editor...
            </span>
          )}
        </div>

        {/* Center: zoom controls */}
        <div className="flex items-center gap-1">
          {(['fit', '50', '75', '100'] as ZoomPreset[]).map((preset) => (
            <button
              key={preset}
              onClick={() => zoom.setZoomPreset(preset)}
              className={`rounded px-2.5 py-1 text-xs font-medium transition ${
                zoom.zoomPreset === preset
                  ? 'bg-[var(--primary)] text-[var(--primary-contrast)]'
                  : 'text-[var(--foreground-secondary)] hover:bg-[var(--surface-hover)] hover:text-[var(--foreground)]'
              }`}
            >
              {preset === 'fit' ? 'Fit' : `${preset}%`}
            </button>
          ))}
          <span className="ml-2 text-xs text-[var(--foreground-tertiary)] tabular-nums">
            {Math.round(zoom.scale * 100)}%
          </span>
        </div>

        {/* Right: actions */}
        <div className="flex items-center gap-3">
          <button
            onClick={handleSaveDraft}
            disabled={saving || !editorReady}
            className="rounded-lg bg-[var(--surface-hover)] px-4 py-2 text-sm font-medium text-[var(--foreground)] transition hover:bg-[var(--border)] disabled:cursor-not-allowed disabled:opacity-50"
          >
            {saving ? 'Saving...' : 'Save as Draft'}
          </button>
          <button
            onClick={() => setShowDisplayPicker(true)}
            disabled={!editorReady}
            className="rounded-lg bg-[var(--primary)] px-4 py-2 text-sm font-medium text-[var(--primary-contrast)] transition hover:bg-[var(--primary-light)] disabled:cursor-not-allowed disabled:opacity-50"
          >
            Push to Screen →
          </button>
        </div>
      </div>

      {/* ── Main content area ────────────────────────────────────────── */}
      <div className="flex flex-1 overflow-hidden">
        {/* Canvas */}
        <div ref={zoom.containerRef} className="flex-1 min-w-0 overflow-hidden p-4">
          <TemplateEditorCanvas
            ref={canvasRef}
            templateHtml={previewHtml}
            onElementSelected={handleElementSelected}
            onReady={handleEditorReady}
            scale={zoom.scale}
            isScrollable={zoom.isScrollable}
          />
        </div>

        {/* Property Panel */}
        <div className="w-72 shrink-0 border-l border-[var(--border)] bg-[var(--surface)]">
          <PropertyPanel
            selected={selectedElement}
            onPropertyChange={handlePropertyChange}
            onImageUpload={handleImageUpload}
            canUndo={history.canUndo}
            canRedo={history.canRedo}
            onUndo={history.undo}
            onRedo={history.redo}
          />
        </div>
      </div>

      {/* ── Floating Toolbar ──────────────────────────────────────────── */}
      <FloatingToolbar
        iframeRef={iframeRef}
        selectedElement={selectedElement ? {
          elementId: selectedElement.elementId,
          elementType: selectedElement.elementType,
          rect: selectedElement.rect,
          styles: selectedElement.styles,
        } : null}
        onPropertyChange={handlePropertyChange}
        scale={zoom.scale}
        scrollContainerRef={zoom.containerRef}
      />

      {/* ── Display Picker Modal ─────────────────────────────────────── */}
      <DisplayPickerModal
        isOpen={showDisplayPicker}
        onClose={() => setShowDisplayPicker(false)}
        onConfirm={handlePublish}
        loading={publishing}
      />
    </div>
  );
}
