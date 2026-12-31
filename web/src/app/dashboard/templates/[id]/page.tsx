'use client';

import { useState, useEffect } from 'react';
import { useParams, useRouter, useSearchParams } from 'next/navigation';
import Link from 'next/link';
import { apiClient } from '@/lib/api';
import { samplePreview } from '@/components/templates/samplePreview';
import { useAuth } from '@/lib/hooks/useAuth';
import LoadingSpinner from '@/components/LoadingSpinner';
import TemplateEditor from '@/components/TemplateEditor';
import { Icon } from '@/theme/icons';

const CATEGORIES = ['retail', 'restaurant', 'corporate', 'education', 'healthcare', 'events', 'general'];
const DIFFICULTIES = ['beginner', 'intermediate', 'advanced'];
const ORIENTATIONS = ['landscape', 'portrait', 'both'];

interface TemplateDetail {
  id: string;
  name: string;
  description?: string | null;
  category?: string;
  tags?: string[];
  orientation?: string;
  difficulty?: string;
  thumbnailUrl?: string | null;
  thumbnail?: string | null;
  isFeatured?: boolean;
  sampleData?: Record<string, any>;
  htmlTemplate?: string;
  templateHtml?: string;
  cssTemplate?: string;
  customCss?: string | null;
  variables?: Array<{ name: string; type: string; description?: string; defaultValue?: any }> | Record<string, unknown>[];
  previewUrl?: string | null;
  createdAt?: string;
  updatedAt?: string;
  metadata?: Record<string, unknown>;
}

export default function TemplateDetailPage() {
  const params = useParams();
  const router = useRouter();
  const searchParams = useSearchParams();
  const templateId = params.id as string;

  const { user } = useAuth();
  const canManageLibraryTemplates = user?.isSuperAdmin === true;
  const canUseTemplates = user?.role === 'admin' || user?.role === 'manager';
  const startInEditMode = searchParams.get('edit') === 'true';

  const [template, setTemplate] = useState<TemplateDetail | null>(null);
  const [previewHtml, setPreviewHtml] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [previewLoading, setPreviewLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Clone modal state
  const [showCloneModal, setShowCloneModal] = useState(false);
  const [cloneName, setCloneName] = useState('');
  const [cloneDescription, setCloneDescription] = useState('');
  const [cloning, setCloning] = useState(false);
  const [cloneSuccess, setCloneSuccess] = useState(false);
  const [cloneError, setCloneError] = useState<string | null>(null);

  // Edit mode state
  const [editMode, setEditMode] = useState(false);
  const [editName, setEditName] = useState('');
  const [editDescription, setEditDescription] = useState('');
  const [editCategory, setEditCategory] = useState('');
  const [editDifficulty, setEditDifficulty] = useState('');
  const [editOrientation, setEditOrientation] = useState('');
  const [editTags, setEditTags] = useState('');
  const [editHtml, setEditHtml] = useState('');
  const [editSampleData, setEditSampleData] = useState<Record<string, any>>({});
  const [editThumbnailUrl, setEditThumbnailUrl] = useState('');
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [showDeleteModal, setShowDeleteModal] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const isOrgTemplate = template?.metadata?.isLibraryTemplate === false;
  const canEditTemplate =
    canManageLibraryTemplates ||
    (isOrgTemplate && canUseTemplates);
  const canDeleteTemplate = canManageLibraryTemplates && !isOrgTemplate;
  const canCloneTemplate = canUseTemplates && template?.metadata?.isLibraryTemplate !== false;

  useEffect(() => {
    if (templateId) {
      loadTemplate();
      loadPreview();
    }
  }, [templateId]);

  const loadTemplate = async () => {
    try {
      setLoading(true);
      setError(null);
      const data = await apiClient.getTemplateDetail(templateId);
      setTemplate(data);
      setCloneName(data.name ? `${data.name} (Copy)` : '');
      setCloneDescription(data.description || '');
    } catch (err: any) {
      setError(err.message || 'Failed to load template');
    } finally {
      setLoading(false);
    }
  };

  const loadPreview = async () => {
    try {
      setPreviewLoading(true);
      const data = await apiClient.getTemplatePreview(templateId);
      setPreviewHtml(data.html || null);
    } catch (err: any) {
      if (process.env.NODE_ENV === 'development') {
        console.error('[TemplateDetail] Failed to load preview:', err);
      }
    } finally {
      setPreviewLoading(false);
    }
  };

  const enterEditMode = () => {
    if (!template || !canEditTemplate) return;
    setEditName(template.name || '');
    setEditDescription(template.description || '');
    setEditCategory(template.category || 'general');
    setEditDifficulty(template.difficulty || 'beginner');
    setEditOrientation(template.orientation || 'landscape');
    setEditTags((template.tags || []).join(', '));
    setEditHtml(template.templateHtml || template.htmlTemplate || '');
    setEditSampleData(template.sampleData || {});
    setEditThumbnailUrl(template.thumbnailUrl || template.thumbnail || '');
    setEditMode(true);
  };

  // Auto-enter edit mode from URL param
  useEffect(() => {
    if (startInEditMode && template && canEditTemplate && !editMode) {
      enterEditMode();
    }
  }, [template, startInEditMode, canEditTemplate, editMode]);

  const handleSave = async () => {
    try {
      setSaving(true);
      setSaveError(null);
      const update = canManageLibraryTemplates && !isOrgTemplate
        ? apiClient.updateLibraryTemplate
        : apiClient.updateTemplate;
      await update.call(apiClient, templateId, {
        name: editName.trim() || undefined,
        description: editDescription.trim() || undefined,
        templateHtml: editHtml || undefined,
        category: editCategory || undefined,
        difficulty: editDifficulty || undefined,
        orientation: editOrientation || undefined,
        tags: editTags.split(',').map(t => t.trim()).filter(Boolean),
        sampleData: Object.keys(editSampleData).length > 0 ? editSampleData : undefined,
        thumbnailUrl: editThumbnailUrl.trim() || undefined,
      });
      setEditMode(false);
      loadTemplate(); // Refresh data
    } catch (err: any) {
      setSaveError(err.message || 'Failed to save changes');
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async () => {
    try {
      setDeleting(true);
      await apiClient.deleteTemplate(templateId);
      router.push('/dashboard/templates/library');
    } catch (err: any) {
      setSaveError(err.message || 'Failed to delete template');
      setDeleting(false);
    }
  };

  const handlePreview = async () => {
    setPreviewLoading(true);
    try {
      if (editMode) {
        const Handlebars = (await import('handlebars')).default;
        const compiled = Handlebars.compile(editHtml);
        setPreviewHtml(compiled(editSampleData));
      } else {
        const data = await apiClient.getTemplatePreview(templateId);
        setPreviewHtml(data.html || '');
      }
    } catch (err: any) {
      setPreviewHtml(`<div style="color: red; padding: 20px;">Preview error: ${err.message}</div>`);
    } finally {
      setPreviewLoading(false);
    }
  };

  const handleClone = async () => {
    if (!canCloneTemplate) return;
    try {
      setCloning(true);
      setCloneError(null);
      await apiClient.cloneTemplate(templateId, {
        name: cloneName || undefined,
        description: cloneDescription || undefined,
      });
      setCloneSuccess(true);
      setTimeout(() => {
        setShowCloneModal(false);
        setCloneSuccess(false);
        router.push('/dashboard/content');
      }, 1500);
    } catch (err: any) {
      setCloneError(err.message || 'Failed to clone template');
    } finally {
      setCloning(false);
    }
  };

  const getDifficultyColor = (difficulty: string) => {
    switch (difficulty?.toLowerCase()) {
      // Ordered scale, so the semantic ink/fill pairs. Each fill is the one
      // its ink was measured against in globals.css: 5.47 / 5.41 / 4.89:1.
      case 'beginner':
        return 'bg-[var(--status-online-bg)] text-[var(--success-ink)]';
      case 'intermediate':
        return 'bg-[var(--status-error-bg)] text-[var(--warning-ink)]';
      case 'advanced':
        return 'bg-[var(--status-offline-bg)] text-[var(--error-ink)]';
      default:
        return 'bg-[var(--surface-hover)] text-[var(--foreground-secondary)]';
    }
  };

  if (loading) {
    return (
      <div className="flex items-center justify-center min-h-[400px]">
        <LoadingSpinner size="lg" />
      </div>
    );
  }

  if (error || !template) {
    return (
      <div className="space-y-6">
        <Link
          href="/dashboard/templates/library"
          className="inline-flex items-center gap-2 text-sm text-[var(--foreground-secondary)] hover:text-[var(--primary-ink)] transition"
        >
          <Icon name="chevronLeft" size="sm" />
          Back to Template Library
        </Link>
        <div className="bg-[var(--surface)] rounded-lg shadow p-8 text-center">
          <Icon name="error" size="xl" className="text-[var(--error-ink)] mx-auto mb-3" />
          <p className="text-[var(--foreground-secondary)]">{error || 'Template not found'}</p>
          <button
            onClick={loadTemplate}
            className="mt-4 px-4 py-2 bg-[var(--primary)] text-[var(--primary-contrast)] rounded-lg hover:bg-[var(--primary-light)] transition font-medium text-sm"
          >
            Try Again
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      {/* Back link */}
      <Link
        href="/dashboard/templates/library"
        className="inline-flex items-center gap-2 text-sm text-[var(--foreground-secondary)] hover:text-[var(--primary-ink)] transition"
      >
        <Icon name="chevronLeft" size="sm" />
        Back to Template Library
      </Link>

      {/* Header */}
      <div className="flex flex-col lg:flex-row gap-6 items-start justify-between">
        <div className="flex-1">
          <div className="flex items-center gap-3 mb-2">
            <h2 className="text-3xl font-bold text-[var(--foreground)]">{template.name}</h2>
            {template.isFeatured && (
              <span className="px-3 py-1 text-xs font-semibold bg-[var(--primary)] text-[var(--primary-contrast)] rounded-full">
                Featured
              </span>
            )}
          </div>
          {template.description && (
            <p className="text-[var(--foreground-secondary)] mt-1 max-w-2xl">
              {template.description}
            </p>
          )}

          {/* Metadata badges */}
          <div className="flex items-center gap-3 mt-4 flex-wrap">
            {template.category && (
              <span className="px-3 py-1 text-sm bg-[var(--surface-hover)] text-[var(--foreground-secondary)] rounded-lg">
                {template.category}
              </span>
            )}
            {template.difficulty && (
              <span className={`px-3 py-1 text-sm rounded-lg font-medium ${getDifficultyColor(template.difficulty)}`}>
                {template.difficulty}
              </span>
            )}
            {template.orientation && (
              <span className="px-3 py-1 text-sm bg-[var(--surface-hover)] text-[var(--foreground-secondary)] rounded-lg flex items-center gap-1">
                <Icon name="grid" size="sm" />
                {template.orientation}
              </span>
            )}
          </div>

          {/* Tags */}
          {template.tags && template.tags.length > 0 && (
            <div className="flex items-center gap-2 mt-3 flex-wrap">
              {template.tags.map((tag) => (
                <span
                  key={tag}
                  className="px-2 py-0.5 text-xs bg-[var(--background)] text-[var(--foreground-tertiary)] rounded border border-[var(--border)]"
                >
                  {tag}
                </span>
              ))}
            </div>
          )}
        </div>

        {/* Action Buttons */}
        <div className="flex items-center gap-3 flex-shrink-0">
          {canEditTemplate && !editMode && (
            <button
              onClick={enterEditMode}
              className="inline-flex items-center gap-2 px-4 py-2 text-sm font-medium bg-[var(--surface)] border border-[var(--border)] rounded-lg hover:bg-[var(--surface-hover)] transition text-[var(--foreground)]"
            >
              <Icon name="edit" size="sm" className="text-[var(--primary-ink)]" />
              Edit Template
            </button>
          )}

          {editMode ? (
            <div className="flex items-center gap-3">
              {canDeleteTemplate && (
                <button
                  onClick={() => setShowDeleteModal(true)}
                  className="px-4 py-2 text-sm font-medium text-[var(--error-ink)] bg-[var(--surface)] border border-error-ink/20 rounded-lg hover:bg-[var(--status-offline-bg)] transition"
                >
                  Delete
                </button>
              )}
              <button
                onClick={() => setEditMode(false)}
                className="px-4 py-2 text-sm font-medium text-[var(--foreground-secondary)] bg-[var(--surface)] border border-[var(--border)] rounded-lg hover:bg-[var(--surface-hover)] transition"
              >
                Cancel
              </button>
              <button
                onClick={handleSave}
                disabled={saving}
                className="inline-flex items-center gap-2 px-5 py-2 text-sm font-semibold bg-[var(--primary)] text-[var(--primary-contrast)] rounded-lg hover:bg-[var(--primary-light)] transition disabled:opacity-50"
              >
                {saving ? <><LoadingSpinner size="sm" /> Saving...</> : 'Save Changes'}
              </button>
            </div>
          ) : (
            <>
              {canEditTemplate && (
                <Link
                  href={`/dashboard/templates/${templateId}/edit`}
                  className="px-4 py-2 rounded-lg bg-[var(--primary)] text-[var(--primary-contrast)] hover:bg-[var(--primary-light)] text-sm font-medium inline-flex items-center gap-2"
                >
                  <Icon name="edit" size="sm" />
                  Edit Visually
                </Link>
              )}
              {canCloneTemplate && (
                <button
                  onClick={() => setShowCloneModal(true)}
                  className="px-6 py-3 bg-[var(--primary)] text-[var(--primary-contrast)] rounded-lg hover:bg-[var(--primary-light)] transition font-semibold shadow-md hover:shadow-lg flex items-center gap-2"
                >
                  <Icon name="copy" size="md" />
                  Clone to My Content
                </button>
              )}
            </>
          )}
        </div>
      </div>

      {/* Main Content: Preview + Details */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        {/* Left Column (2/3 width) */}
        <div className="lg:col-span-2">
          {editMode ? (
            <div className="space-y-4">
              {saveError && (
                <div className="p-3 bg-[var(--status-offline-bg)] border border-error-ink/20 rounded-lg text-sm text-[var(--error-ink)]">{saveError}</div>
              )}
              <div>
                <label className="block text-sm font-medium text-[var(--foreground-secondary)] mb-2">Name</label>
                <input
                  type="text"
                  value={editName}
                  onChange={(e) => setEditName(e.target.value)}
                  className="w-full px-4 py-2 border border-[var(--border)] rounded-lg focus:ring-2 focus:ring-[var(--primary-ink)] focus:border-transparent text-[var(--foreground)] bg-[var(--background)]"
                />
              </div>
              <div>
                <label className="block text-sm font-medium text-[var(--foreground-secondary)] mb-2">Description</label>
                <textarea
                  value={editDescription}
                  onChange={(e) => setEditDescription(e.target.value)}
                  rows={3}
                  className="w-full px-4 py-2 border border-[var(--border)] rounded-lg focus:ring-2 focus:ring-[var(--primary-ink)] focus:border-transparent text-[var(--foreground)] bg-[var(--background)]"
                />
              </div>
              <TemplateEditor
                initialHtml={editHtml}
                sampleData={editSampleData}
                onHtmlChange={setEditHtml}
                onSampleDataChange={setEditSampleData}
                onPreviewRequest={handlePreview}
                previewHtml={previewHtml ?? undefined}
                previewLoading={previewLoading}
              />
            </div>
          ) : (
            <div className="bg-[var(--surface)] rounded-lg shadow overflow-hidden">
              <div className="px-4 py-3 border-b border-[var(--border)] flex items-center justify-between">
                <h3 className="text-sm font-semibold text-[var(--foreground)] flex items-center gap-2">
                  <Icon name="preview" size="md" className="text-[var(--primary-ink)]" />
                  Template Preview
                </h3>
                <button
                  onClick={loadPreview}
                  className="text-sm text-[var(--foreground-secondary)] hover:text-[var(--primary-ink)] transition flex items-center gap-1"
                >
                  <Icon name="refresh" size="sm" />
                  Refresh
                </button>
              </div>

              <div className="relative bg-[var(--background)] p-4" style={{ minHeight: '400px' }}>
                {previewLoading ? (
                  <div className="flex items-center justify-center h-96">
                    <LoadingSpinner size="lg" />
                  </div>
                ) : previewHtml ? (
                  <div className="mx-auto" style={{ maxWidth: '100%', aspectRatio: '16/9' }}>
                    <iframe
                      srcDoc={samplePreview(template.metadata, previewHtml)}
                      sandbox=""
                      className="w-full h-full border-0 rounded-lg"
                      title={`Preview of ${template.name}`}
                    />
                  </div>
                ) : template.thumbnailUrl ? (
                  <div className="flex items-center justify-center h-96">
                    <img
                      src={template.thumbnailUrl}
                      alt={template.name}
                      className="max-w-full max-h-full object-contain"
                    />
                  </div>
                ) : (
                  <div className="flex flex-col items-center justify-center h-96 text-[var(--foreground-tertiary)]">
                    <Icon name="grid" size="6xl" className="opacity-30 mb-4" />
                    <p className="text-sm">Preview not available</p>
                  </div>
                )}
              </div>
            </div>
          )}
        </div>

        {/* Right Column / Details Sidebar (1/3 width) */}
        <div className="space-y-6">
          {editMode ? (
            <div className="bg-[var(--surface)] rounded-lg shadow border border-[var(--border)] p-5 space-y-4">
              <h3 className="text-sm font-semibold text-[var(--foreground)] uppercase tracking-wider">Metadata</h3>
              <div>
                <label className="block text-xs font-medium text-[var(--foreground-secondary)] mb-1">Category</label>
                <select
                  value={editCategory}
                  onChange={(e) => setEditCategory(e.target.value)}
                  className="w-full px-3 py-2 border border-[var(--border)] rounded-lg text-sm bg-[var(--background)] text-[var(--foreground)] focus:ring-2 focus:ring-[var(--primary-ink)] focus:border-transparent"
                >
                  {CATEGORIES.map(c => <option key={c} value={c}>{c.charAt(0).toUpperCase() + c.slice(1)}</option>)}
                </select>
              </div>
              <div>
                <label className="block text-xs font-medium text-[var(--foreground-secondary)] mb-1">Difficulty</label>
                <select
                  value={editDifficulty}
                  onChange={(e) => setEditDifficulty(e.target.value)}
                  className="w-full px-3 py-2 border border-[var(--border)] rounded-lg text-sm bg-[var(--background)] text-[var(--foreground)] focus:ring-2 focus:ring-[var(--primary-ink)] focus:border-transparent"
                >
                  {DIFFICULTIES.map(d => <option key={d} value={d}>{d.charAt(0).toUpperCase() + d.slice(1)}</option>)}
                </select>
              </div>
              <div>
                <label className="block text-xs font-medium text-[var(--foreground-secondary)] mb-1">Orientation</label>
                <select
                  value={editOrientation}
                  onChange={(e) => setEditOrientation(e.target.value)}
                  className="w-full px-3 py-2 border border-[var(--border)] rounded-lg text-sm bg-[var(--background)] text-[var(--foreground)] focus:ring-2 focus:ring-[var(--primary-ink)] focus:border-transparent"
                >
                  {ORIENTATIONS.map(o => <option key={o} value={o}>{o.charAt(0).toUpperCase() + o.slice(1)}</option>)}
                </select>
              </div>
              <div>
                <label className="block text-xs font-medium text-[var(--foreground-secondary)] mb-1">Tags (comma-separated)</label>
                <input
                  type="text"
                  value={editTags}
                  onChange={(e) => setEditTags(e.target.value)}
                  className="w-full px-3 py-2 border border-[var(--border)] rounded-lg text-sm bg-[var(--background)] text-[var(--foreground)] focus:ring-2 focus:ring-[var(--primary-ink)] focus:border-transparent"
                  placeholder="sale, promotion"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-[var(--foreground-secondary)] mb-1">Thumbnail URL</label>
                <input
                  type="text"
                  value={editThumbnailUrl}
                  onChange={(e) => setEditThumbnailUrl(e.target.value)}
                  className="w-full px-3 py-2 border border-[var(--border)] rounded-lg text-sm bg-[var(--background)] text-[var(--foreground)] focus:ring-2 focus:ring-[var(--primary-ink)] focus:border-transparent"
                  placeholder="https://..."
                />
              </div>
            </div>
          ) : (
            <>
              {/* Template Info Card */}
              <div className="bg-[var(--surface)] rounded-lg shadow p-5">
                <h3 className="text-sm font-semibold text-[var(--foreground)] mb-4 uppercase tracking-wider">
                  Template Details
                </h3>
                <dl className="space-y-3">
                  <div className="flex justify-between">
                    <dt className="text-sm text-[var(--foreground-tertiary)]">Category</dt>
                    <dd className="text-sm font-medium text-[var(--foreground)]">{template.category || 'Uncategorized'}</dd>
                  </div>
                  <div className="flex justify-between">
                    <dt className="text-sm text-[var(--foreground-tertiary)]">Difficulty</dt>
                    <dd>
                      <span className={`px-2 py-0.5 text-xs rounded font-medium ${getDifficultyColor(template.difficulty || '')}`}>
                        {template.difficulty || 'Not specified'}
                      </span>
                    </dd>
                  </div>
                  <div className="flex justify-between">
                    <dt className="text-sm text-[var(--foreground-tertiary)]">Orientation</dt>
                    <dd className="text-sm font-medium text-[var(--foreground)]">{template.orientation || 'Any'}</dd>
                  </div>
                  {template.createdAt && (
                    <div className="flex justify-between">
                      <dt className="text-sm text-[var(--foreground-tertiary)]">Created</dt>
                      <dd className="text-sm font-medium text-[var(--foreground)]">
                        {new Date(template.createdAt).toLocaleDateString()}
                      </dd>
                    </div>
                  )}
                  {template.updatedAt && (
                    <div className="flex justify-between">
                      <dt className="text-sm text-[var(--foreground-tertiary)]">Updated</dt>
                      <dd className="text-sm font-medium text-[var(--foreground)]">
                        {new Date(template.updatedAt).toLocaleDateString()}
                      </dd>
                    </div>
                  )}
                </dl>
              </div>

              {/* Template Variables */}
              {template.variables && template.variables.length > 0 && (
                <div className="bg-[var(--surface)] rounded-lg shadow p-5">
                  <h3 className="text-sm font-semibold text-[var(--foreground)] mb-4 uppercase tracking-wider">
                    Template Variables
                  </h3>
                  <div className="space-y-3">
                    {(template.variables as Array<{ name: string; type: string; description?: string; defaultValue?: any }>).map((variable) => (
                      <div key={variable.name} className="p-3 bg-[var(--background)] rounded-lg border border-[var(--border)]">
                        <div className="flex items-center justify-between mb-1">
                          <span className="text-sm font-medium text-[var(--foreground)]">{variable.name}</span>
                          <span className="text-xs px-2 py-0.5 bg-[var(--surface-hover)] text-[var(--foreground-tertiary)] rounded">
                            {variable.type}
                          </span>
                        </div>
                        {variable.description && (
                          <p className="text-xs text-[var(--foreground-tertiary)]">{variable.description}</p>
                        )}
                        {variable.defaultValue !== undefined && (
                          <p className="text-xs text-[var(--foreground-tertiary)] mt-1">
                            Default: <code className="bg-[var(--surface-hover)] px-1 rounded">{String(variable.defaultValue)}</code>
                          </p>
                        )}
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {/* Sample Data */}
              {template.sampleData && Object.keys(template.sampleData).length > 0 && (
                <div className="bg-[var(--surface)] rounded-lg shadow p-5">
                  <h3 className="text-sm font-semibold text-[var(--foreground)] mb-4 uppercase tracking-wider">
                    Sample Data
                  </h3>
                  <pre className="text-xs text-[var(--foreground-secondary)] bg-[var(--background)] p-3 rounded-lg border border-[var(--border)] overflow-x-auto max-h-64 overflow-y-auto">
                    {JSON.stringify(template.sampleData, null, 2)}
                  </pre>
                </div>
              )}

              {/* Clone CTA (repeated for visibility) */}
              {canCloneTemplate && (
                <div className="bg-gradient-to-br from-brand/10 to-brand/5 rounded-lg p-5 border border-brand/20">
                  <h3 className="text-sm font-semibold text-[var(--foreground)] mb-2">
                    Use this template
                  </h3>
                  <p className="text-xs text-[var(--foreground-secondary)] mb-4">
                    Clone this template to your content library and customize it with your own data.
                  </p>
                  <button
                    onClick={() => setShowCloneModal(true)}
                    className="w-full px-4 py-2.5 bg-[var(--primary)] text-[var(--primary-contrast)] rounded-lg hover:bg-[var(--primary-light)] transition font-semibold text-sm flex items-center justify-center gap-2"
                  >
                    <Icon name="copy" size="sm" />
                    Clone Template
                  </button>
                </div>
              )}
            </>
          )}
        </div>
      </div>

      {/* Clone Modal */}
      {showCloneModal && canCloneTemplate && (
        <div className="fixed inset-0 z-50 flex items-center justify-center">
          {/* Overlay */}
          <div
            className="fixed inset-0 bg-black/50 backdrop-blur-sm"
            onClick={() => !cloning && setShowCloneModal(false)}
          />

          {/* Modal content */}
          <div className="relative bg-[var(--surface)] rounded-lg shadow-xl border border-[var(--border)] w-full max-w-md mx-4 p-6 z-10">
            <div className="flex items-center justify-between mb-4">
              <h3 className="text-lg font-semibold text-[var(--foreground)]">Clone Template</h3>
              <button
                onClick={() => !cloning && setShowCloneModal(false)}
                className="p-1 rounded-lg hover:bg-[var(--surface-hover)] transition text-[var(--foreground-tertiary)]"
              >
                <Icon name="close" size="md" />
              </button>
            </div>

            {cloneSuccess ? (
              <div className="text-center py-6">
                <Icon name="success" size="xl" className="text-[var(--primary-ink)] mx-auto mb-3" />
                <p className="text-[var(--foreground)] font-medium">Template cloned successfully!</p>
                <p className="text-sm text-[var(--foreground-secondary)] mt-1">Redirecting to your content library...</p>
              </div>
            ) : (
              <form
                noValidate
                className="space-y-4"
                onSubmit={(event) => {
                  event.preventDefault();
                  // Mirrors the Clone button's `disabled`.
                  if (!cloning) void handleClone();
                }}
              >
                <p className="text-sm text-[var(--foreground-secondary)]">
                  Clone &quot;{template.name}&quot; to your organization&apos;s content library. You can optionally customize the name and description.
                </p>

                <div>
                  <label className="block text-sm font-medium text-[var(--foreground-secondary)] mb-2">
                    Content Name
                  </label>
                  <input
                    type="text"
                    value={cloneName}
                    onChange={(e) => setCloneName(e.target.value)}
                    className="w-full px-4 py-2 border border-[var(--border)] rounded-lg focus:ring-2 focus:ring-[var(--primary-ink)] focus:border-transparent text-[var(--foreground)] bg-[var(--background)]"
                    placeholder="Enter a name for the cloned content"
                    autoComplete="off"
                  />
                </div>

                <div>
                  <label className="block text-sm font-medium text-[var(--foreground-secondary)] mb-2">
                    Description (optional)
                  </label>
                  <textarea
                    value={cloneDescription}
                    onChange={(e) => setCloneDescription(e.target.value)}
                    rows={3}
                    className="w-full px-4 py-2 border border-[var(--border)] rounded-lg focus:ring-2 focus:ring-[var(--primary-ink)] focus:border-transparent text-[var(--foreground)] bg-[var(--background)] resize-none"
                    placeholder="Describe how you plan to use this template"
                  />
                </div>

                {cloneError && (
                  <div className="p-3 bg-[var(--status-offline-bg)] border border-error-ink/20 rounded-lg">
                    <p className="text-sm text-[var(--error-ink)]">{cloneError}</p>
                  </div>
                )}

                <div className="flex justify-end gap-3 pt-2">
                  <button
                    type="button"
                    onClick={() => setShowCloneModal(false)}
                    disabled={cloning}
                    className="px-4 py-2 text-sm font-medium text-[var(--foreground-secondary)] bg-[var(--surface)] border border-[var(--border)] rounded-lg hover:bg-[var(--surface-hover)] transition disabled:opacity-50"
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    disabled={cloning}
                    className="px-4 py-2 text-sm font-medium bg-[var(--primary)] text-[var(--primary-contrast)] rounded-lg hover:bg-[var(--primary-light)] transition disabled:opacity-50 flex items-center gap-2"
                  >
                    {cloning ? (
                      <>
                        <LoadingSpinner size="sm" />
                        Cloning...
                      </>
                    ) : (
                      <>
                        <Icon name="copy" size="sm" />
                        Clone Template
                      </>
                    )}
                  </button>
                </div>
              </form>
            )}
          </div>
        </div>
      )}

      {/* Delete Confirmation Modal */}
      {showDeleteModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center">
          <div className="fixed inset-0 bg-black/50 backdrop-blur-sm" onClick={() => !deleting && setShowDeleteModal(false)} />
          <div className="relative bg-[var(--surface)] rounded-lg shadow-xl border border-[var(--border)] w-full max-w-sm mx-4 p-6 z-10">
            <h3 className="text-lg font-semibold text-[var(--foreground)] mb-2">Delete Template</h3>
            <p className="text-sm text-[var(--foreground-secondary)] mb-6">
              Are you sure? This will remove &quot;{template?.name}&quot; from the global library.
            </p>
            <div className="flex justify-end gap-3">
              <button
                onClick={() => setShowDeleteModal(false)}
                disabled={deleting}
                className="px-4 py-2 text-sm font-medium text-[var(--foreground-secondary)] bg-[var(--surface)] border border-[var(--border)] rounded-lg hover:bg-[var(--surface-hover)] transition disabled:opacity-50"
              >
                Cancel
              </button>
              <button
                onClick={handleDelete}
                disabled={deleting}
                className="px-4 py-2 text-sm font-medium bg-[var(--danger-solid)] text-white rounded-lg hover:bg-[var(--danger-solid-hover)] transition disabled:opacity-50 flex items-center gap-2"
              >
                {deleting ? <><LoadingSpinner size="sm" /> Deleting...</> : 'Delete Template'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
