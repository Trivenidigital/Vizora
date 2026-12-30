'use client';

import { useState, useEffect, useCallback, useMemo, useRef, type FormEvent } from 'react';
import { useDropzone, type FileRejection } from 'react-dropzone';
import { apiClient } from '@/lib/api';
import type { ContentListParams } from '@/lib/api/content';
import type { StorageInfo } from '@/lib/api/organizations';
import { fetchAllPaginated } from '@/lib/api/pagination';
import { Content, Display, PlaylistSummary, ContentFolder } from '@/lib/types';
import FolderTree from '@/components/FolderTree';
import FolderBreadcrumb from '@/components/FolderBreadcrumb';
import Modal from '@/components/Modal';
import PreviewModal from '@/components/PreviewModal';
import ConfirmDialog from '@/components/ConfirmDialog';
import LoadingSpinner from '@/components/LoadingSpinner';
import EmptyState from '@/components/EmptyState';
import SearchFilter from '@/components/SearchFilter';
import ContentTagger, { ContentTag } from '@/components/ContentTagger';
import ContentLifecyclePanel from '@/components/content/ContentLifecyclePanel';
import DashboardSectionError from '@/components/DashboardSectionError';
import { ViewToggle, getInitialView } from '@/components/ViewToggle';
import { useToast } from '@/lib/hooks/useToast';
import { useAuth } from '@/lib/hooks/useAuth';
import { useDebounce } from '@/lib/hooks/useDebounce';
import { useRealtimeEvents, useOptimisticState, useErrorRecovery } from '@/lib/hooks';
import { contentUploadSchema, validateForm } from '@/lib/validation';
import { getDashboardPermissions } from '@/lib/permissions';
import { Icon } from '@/theme/icons';
import type { IconName } from '@/theme/icons';

interface ModerationMetadata {
  flaggedBy?: string;
  flaggedAt?: string;
  flagReason?: string;
  previousStatus?: string;
  reviewedBy?: string;
  reviewedAt?: string;
  reviewAction?: string;
  reviewNote?: string;
}

type UploadFormType = 'image' | 'video' | 'pdf' | 'url' | 'html' | 'template';
type FileUploadType = Extract<UploadFormType, 'image' | 'video' | 'pdf'>;
type UploadQueueStatus = 'pending' | 'uploading' | 'success' | 'error';
type UploadQueueItem = {
 file: File;
 type: FileUploadType;
 status: UploadQueueStatus;
 progress: number;
 error?: string;
};
type UploadRejectedItem = {
 fileName: string;
 reason: string;
};
type ContentPageMeta = {
 page: number;
 limit: number;
 total: number;
 totalPages: number;
};

const BULK_UPLOAD_CONCURRENCY = 3;
const MAX_UPLOAD_QUEUE_ITEMS = 10;
const CONTENT_PAGE_SIZE = 50;
const EMPTY_CONTENT_META: ContentPageMeta = {
 page: 1,
 limit: CONTENT_PAGE_SIZE,
 total: 0,
 totalPages: 0,
};
const FILE_UPLOAD_LIMITS: Record<FileUploadType, number> = {
 image: 10 * 1024 * 1024,
 video: 100 * 1024 * 1024,
 pdf: 50 * 1024 * 1024,
};
const FILE_UPLOAD_TYPES = new Set<UploadFormType>(['image', 'video', 'pdf']);
const EMPTY_SELECTED_TAG_NAMES: string[] = [];

const isFileUploadType = (type: UploadFormType): type is FileUploadType => FILE_UPLOAD_TYPES.has(type);

const formatUploadType = (type: FileUploadType): string => {
 if (type === 'pdf') return 'PDF';
 return type.charAt(0).toUpperCase() + type.slice(1);
};

const getBulkUploadConcurrency = (items: UploadQueueItem[]): number => (
 items.some(item => item.type === 'video' || item.type === 'pdf') ? 1 : BULK_UPLOAD_CONCURRENCY
);

const getUploadButtonLabel = (queue: UploadQueueItem[]): string => {
 const retryableCount = queue.filter(item => item.status !== 'success').length;
 const failedCount = queue.filter(item => item.status === 'error').length;
 if (failedCount > 0 && retryableCount === failedCount) {
 return `Retry ${failedCount} Failed`;
 }
 return `Upload ${retryableCount} File${retryableCount === 1 ? '' : 's'}`;
};

const formatUploadBytes = (bytes: number): string => {
 if (bytes < 1024) return `${bytes} B`;
 const units = ['KB', 'MB', 'GB', 'TB'];
 let value = bytes / 1024;
 let unitIndex = 0;
 while (value >= 1024 && unitIndex < units.length - 1) {
 value /= 1024;
 unitIndex += 1;
 }
 return `${value.toFixed(value >= 10 ? 0 : 1)} ${units[unitIndex]}`;
};

const getStorageAvailableBytes = (storageInfo: StorageInfo): number => {
 if (storageInfo.quotaBytes <= 0) {
 return 0;
 }
 if (Number.isFinite(storageInfo.availableBytes)) {
 return Math.max(0, storageInfo.availableBytes);
 }
 return Math.max(0, storageInfo.quotaBytes - storageInfo.usedBytes);
};

export default function ContentClient() {
 const toast = useToast();
 const { showToast } = toast;
 const { user } = useAuth();
 const permissions = getDashboardPermissions(user);
 const canSelectContent = permissions.canManageContent || permissions.canDeleteContent;
 const [content, setContent] = useState<Content[]>([]);
 const [contentMeta, setContentMeta] = useState<ContentPageMeta>(EMPTY_CONTENT_META);
 const [contentPage, setContentPage] = useState(1);
 const [loading, setLoading] = useState(true);
 const [contentLoadError, setContentLoadError] = useState<Error | null>(null);
 const [selectedContent, setSelectedContent] = useState<Content | null>(null);
 const [contentDetailLoadingId, setContentDetailLoadingId] = useState<string | null>(null);
 const [isUploadModalOpen, setIsUploadModalOpen] = useState(false);
 const [isEditModalOpen, setIsEditModalOpen] = useState(false);
 const [isDeleteModalOpen, setIsDeleteModalOpen] = useState(false);
 const [isBulkDeleteModalOpen, setIsBulkDeleteModalOpen] = useState(false);
 const [isBulkDurationModalOpen, setIsBulkDurationModalOpen] = useState(false);
 const [bulkDurationValue, setBulkDurationValue] = useState(10);
 const [isPushModalOpen, setIsPushModalOpen] = useState(false);
 const [isAddToPlaylistModalOpen, setIsAddToPlaylistModalOpen] = useState(false);
 const [isPreviewModalOpen, setIsPreviewModalOpen] = useState(false);
 const [devices, setDevices] = useState<Display[]>([]);
 const [playlists, setPlaylists] = useState<PlaylistSummary[]>([]);
 const [devicesLoading, setDevicesLoading] = useState(false);
 const [playlistsLoading, setPlaylistsLoading] = useState(false);
 const [devicesLoadError, setDevicesLoadError] = useState<string | null>(null);
 const [playlistsLoadError, setPlaylistsLoadError] = useState<string | null>(null);
 const [selectedDevices, setSelectedDevices] = useState<string[]>([]);
 const [selectedPlaylist, setSelectedPlaylist] = useState('');
 const [pushDuration, setPushDuration] = useState(5);
 const [uploadForm, setUploadForm] = useState({
 title: '',
 type: 'image' as UploadFormType,
 url: '',
 file: null as File | null,
 });
 const [editDuration, setEditDuration] = useState<number>(10);
 const [actionLoading, setActionLoading] = useState(false);
 const [filterType, setFilterType] = useState<string>('all');
 const [filterStatus, setFilterStatus] = useState<string>('all');
 const [filterDateRange, setFilterDateRange] = useState<'all' | '7days' | '30days' | '90days'>('all');
 const [showAdvancedFilters, setShowAdvancedFilters] = useState(false);
 const [searchQuery, setSearchQuery] = useState('');
 const debouncedSearch = useDebounce(searchQuery, 300);
 const [viewMode, setViewMode] = useState<'grid' | 'list'>(getInitialView);
 const [selectedItems, setSelectedItems] = useState<Set<string>>(new Set());
 const [formErrors, setFormErrors] = useState<Record<string, string>>({});
 const [uploadProgress, setUploadProgress] = useState<number>(0);
 const [uploadQueue, setUploadQueue] = useState<UploadQueueItem[]>([]);
 const [uploadRejections, setUploadRejections] = useState<UploadRejectedItem[]>([]);
 const [tags, setTags] = useState<ContentTag[]>([]);
 const [tagsLoading, setTagsLoading] = useState(false);
 const [tagsLoadError, setTagsLoadError] = useState<string | null>(null);
 const [selectedTags, setSelectedTags] = useState<string[]>([]);
 const [showTagFilter, setShowTagFilter] = useState(false);
 const [realtimeStatus, setRealtimeStatus] = useState<'connected' | 'reconnecting' | 'offline'>('offline');

 // Moderation state
 const [isFlagModalOpen, setIsFlagModalOpen] = useState(false);
 const [isReviewModalOpen, setIsReviewModalOpen] = useState(false);
 const [flagReason, setFlagReason] = useState('');
 const [reviewReason, setReviewReason] = useState('');

 // Folder state
 const [folders, setFolders] = useState<ContentFolder[]>([]);
 const [selectedFolderId, setSelectedFolderId] = useState<string | null>(null);
 const [isCreateFolderModalOpen, setIsCreateFolderModalOpen] = useState(false);
 const [isMoveToFolderModalOpen, setIsMoveToFolderModalOpen] = useState(false);
 const [newFolderName, setNewFolderName] = useState('');
 const [newFolderParentId, setNewFolderParentId] = useState<string | null>(null);
 const [targetFolderId, setTargetFolderId] = useState<string | null>(null);
 const [folderToRename, setFolderToRename] = useState<ContentFolder | null>(null);
 const [renameFolderName, setRenameFolderName] = useState('');
 const [folderToDelete, setFolderToDelete] = useState<ContentFolder | null>(null);

 // Bulk tag state
 const [isBulkTagModalOpen, setIsBulkTagModalOpen] = useState(false);
 const [bulkTagIds, setBulkTagIds] = useState<string[]>([]);

 // Real-time event handling
 const reconnectTimerRef = useRef<NodeJS.Timeout | null>(null);
 const loadContentRequestRef = useRef(0);
 const contentDetailRequestRef = useRef(0);
 const contentDetailPromiseRef = useRef<{
 id: string;
 requestId: number;
 promise: Promise<Content | null>;
 } | null>(null);
 const devicesLoadedRef = useRef(false);
 const playlistsLoadedRef = useRef(false);
 const devicesLoadPromiseRef = useRef<Promise<void> | null>(null);
 const playlistsLoadPromiseRef = useRef<Promise<void> | null>(null);
 const lastContentFilterKeyRef = useRef('');
 useEffect(() => {
   return () => {
     if (reconnectTimerRef.current) clearTimeout(reconnectTimerRef.current);
   };
 }, []);
 const handleConnectionChange = useCallback((connected: boolean | null) => {
 if (reconnectTimerRef.current) {
 clearTimeout(reconnectTimerRef.current);
 reconnectTimerRef.current = null;
 }
 if (connected === true) {
 setRealtimeStatus('connected');
 } else if (connected === false) {
 setRealtimeStatus('offline');
 } else {
 // null = reconnecting (WebSocket dropped but browser is online)
 setRealtimeStatus('reconnecting');
 // After 15s of reconnecting, show offline to set proper expectations
 reconnectTimerRef.current = setTimeout(() => setRealtimeStatus('offline'), 15000);
 }
 }, [toast]);

 // eslint-disable-next-line @typescript-eslint/no-unused-vars
 const { isConnected: _isConnected, isOffline: _isOffline } = useRealtimeEvents({
 enabled: true,
 onConnectionChange: handleConnectionChange,
 });

 // Optimistic state management
 const {
 updateOptimistic,
 commitOptimistic,
 rollbackOptimistic,
 getPendingCount,
 } = useOptimisticState<Content[]>(content);

 // Error recovery
 const { retry, recordError } = useErrorRecovery({
 onError: (errorInfo) => {
 if (errorInfo.severity === 'critical') {
 toast.error(`Error: ${errorInfo.error}`);
 }
 },
 retryConfig: {
 maxAttempts: 3,
 initialDelay: 1000,
 },
 });

 const selectedTagNames = useMemo(() => {
 if (selectedTags.length === 0) {
 return EMPTY_SELECTED_TAG_NAMES;
 }
 return tags
 .filter(tag => selectedTags.includes(tag.id))
 .map(tag => tag.name);
 }, [tags, selectedTags]);

 const buildContentListParams = useCallback((): ContentListParams => ({
 page: contentPage,
 limit: CONTENT_PAGE_SIZE,
 ...(filterType !== 'all' ? { type: filterType } : {}),
 ...(filterStatus !== 'all' ? { status: filterStatus } : {}),
 ...(filterDateRange !== 'all' ? { dateRange: filterDateRange } : {}),
 ...(debouncedSearch.trim() ? { search: debouncedSearch.trim() } : {}),
 ...(selectedTags.length > 0 ? { tagIds: selectedTags } : {}),
 }), [contentPage, debouncedSearch, filterDateRange, filterStatus, filterType, selectedTags]);
 const contentFilterKey = `${selectedFolderId ?? 'root'}|${filterType}|${filterStatus}|${filterDateRange}|${debouncedSearch.trim()}|${selectedTags.join(',')}`;

 const loadContent = useCallback(async () => {
 if (lastContentFilterKeyRef.current && lastContentFilterKeyRef.current !== contentFilterKey && contentPage !== 1) {
 setContentPage(1);
 return;
 }
 lastContentFilterKeyRef.current = contentFilterKey;

 const requestId = ++loadContentRequestRef.current;
 const folderId = selectedFolderId;
 try {
 setLoading(true);
 setContentLoadError(null);
 const params = buildContentListParams();
 const response = folderId
 ? await apiClient.getFolderContent(folderId, params)
 : await apiClient.getContent(params);
 const items = response.data ?? [];
 const limit = response.meta?.limit ?? params.limit ?? CONTENT_PAGE_SIZE;
 const total = response.meta?.total ?? items.length;
 const meta = {
 page: response.meta?.page ?? params.page ?? 1,
 limit,
 total,
 totalPages: response.meta?.totalPages ?? (total > 0 ? Math.ceil(total / limit) : 0),
 };
 if (requestId !== loadContentRequestRef.current) {
 return;
 }
 if (meta.totalPages > 0 && meta.page > meta.totalPages) {
 setContentPage(meta.totalPages);
 return;
 }
 setContent(items);
 setContentMeta(meta);
 setContentLoadError(null);
 setSelectedItems(previous => {
 const visibleIds = new Set(items.map(item => item.id));
 return new Set(Array.from(previous).filter(id => visibleIds.has(id)));
 });
 } catch (error: any) {
 if (requestId !== loadContentRequestRef.current) {
 return;
 }
 const message = error.message || 'Failed to load content';
 setContentLoadError(error instanceof Error ? error : new Error(message));
  showToast(message, 'error');
  } finally {
 if (requestId === loadContentRequestRef.current) {
 setLoading(false);
  }
  }
  }, [buildContentListParams, contentFilterKey, contentPage, selectedFolderId, showToast]);

 const invalidateContentDetailRequest = useCallback(() => {
 contentDetailRequestRef.current += 1;
 contentDetailPromiseRef.current = null;
 setContentDetailLoadingId(null);
 }, []);

  const loadContentDetail = useCallback(async (item: Content) => {
 const existingRequest = contentDetailPromiseRef.current;
 if (existingRequest?.id === item.id) {
 setSelectedContent(item);
 return existingRequest.promise;
 }
 const requestId = ++contentDetailRequestRef.current;
 setSelectedContent(item);
 setContentDetailLoadingId(item.id);
 const promise = (async () => {
 try {
 const detail = await apiClient.getContentItem(item.id);
 if (requestId !== contentDetailRequestRef.current) {
 return null;
 }
 setSelectedContent(detail);
 return detail;
 } catch (error) {
 if (requestId === contentDetailRequestRef.current) {
 toast.error(error instanceof Error ? error.message : 'Failed to load content details');
 }
 return null;
 } finally {
 if (contentDetailPromiseRef.current?.requestId === requestId) {
 contentDetailPromiseRef.current = null;
 }
 if (requestId === contentDetailRequestRef.current) {
 setContentDetailLoadingId(null);
 }
  }
 })();
 contentDetailPromiseRef.current = {
 id: item.id,
 requestId,
 promise,
 };
 return promise;
 }, [toast]);

 useEffect(() => {
 invalidateContentDetailRequest();
 setIsPreviewModalOpen(false);
 setIsReviewModalOpen(false);
 }, [contentFilterKey, contentPage, invalidateContentDetailRequest]);

 const loadFolders = useCallback(async () => {
 try {
 const folderList = await apiClient.getFolders({ format: 'tree' });
 setFolders(folderList || []);
 } catch (error: any) {
 if (process.env.NODE_ENV === 'development') {
  console.error('[ContentPage] Failed to load folders:', error);
 }
 }
 }, []);

 const loadContentTags = useCallback(async () => {
 try {
 setTagsLoading(true);
 setTagsLoadError(null);
 const tagList = await apiClient.getContentTags();
 const nextTags = tagList.map((tag) => ({
 id: tag.id,
 name: tag.name,
 color: tag.color || 'blue',
 }));
 setTags(nextTags);
 setSelectedTags(prev => {
 const nextSelected = prev.filter(id => nextTags.some(tag => tag.id === id));
 if (
 nextSelected.length === prev.length &&
 nextSelected.every((id, index) => id === prev[index])
 ) {
 return prev;
 }
 return nextSelected;
 });
 } catch (error: any) {
 const message = error.message || 'Could not load content tags';
 setTagsLoadError(message);
 if (process.env.NODE_ENV === 'development') {
  console.error('[ContentPage] Failed to load content tags:', error);
 }
 } finally {
 setTagsLoading(false);
 }
 }, []);

 const handleCreateFolder = async () => {
 if (!newFolderName.trim()) {
 toast.error('Folder name is required');
 return;
 }

 try {
 setActionLoading(true);
 await apiClient.createFolder({
 name: newFolderName.trim(),
 parentId: newFolderParentId || undefined,
 });
 toast.success('Folder created successfully');
 setIsCreateFolderModalOpen(false);
 setNewFolderName('');
 setNewFolderParentId(null);
 loadFolders();
 } catch (error: any) {
 toast.error(error.message || 'Failed to create folder');
 } finally {
 setActionLoading(false);
 }
 };

 const handleMoveToFolder = async () => {
 if (selectedItems.size === 0 || !targetFolderId) return;

 try {
 setActionLoading(true);
 await apiClient.moveContentToFolder(targetFolderId, Array.from(selectedItems));
 toast.success(`${selectedItems.size} item(s) moved to folder`);
 setIsMoveToFolderModalOpen(false);
 setSelectedItems(new Set());
 setTargetFolderId(null);
 loadContent();
 loadFolders();
 } catch (error: any) {
 toast.error(error.message || 'Failed to move content');
 } finally {
 setActionLoading(false);
 }
 };

 const openRenameFolder = (folder: ContentFolder) => {
 setFolderToRename(folder);
 setRenameFolderName(folder.name);
 };

 const closeRenameFolder = () => {
 if (actionLoading) return;
 setFolderToRename(null);
 setRenameFolderName('');
 };

 const handleRenameFolder = async (event: FormEvent<HTMLFormElement>) => {
 event.preventDefault();
 if (!folderToRename) return;
 const name = renameFolderName.trim();
 if (!name) {
 toast.error('Folder name is required');
 return;
 }

 try {
 setActionLoading(true);
 await apiClient.updateFolder(folderToRename.id, { name });
 toast.success('Folder renamed');
 setFolderToRename(null);
 setRenameFolderName('');
 loadFolders();
 } catch (error: any) {
 toast.error(error.message || 'Failed to rename folder');
 } finally {
 setActionLoading(false);
 }
 };

 /**
 * The server does NOT delete a folder's content: `FoldersService.remove` moves
 * the folder's content and its child folders up to the folder's parent (or to
 * the top level), then deletes only the folder. The confirmation copy states
 * exactly that, so it must change if the server semantics ever do.
 */
 const confirmDeleteFolder = async () => {
 if (!folderToDelete) return;
 const deleted = folderToDelete;
 try {
 await apiClient.deleteFolder(deleted.id);
 } catch (error: any) {
 toast.error(error.message || 'Failed to delete folder');
 throw error; // keeps the confirmation open for a retry
 }
 toast.success(`Folder "${deleted.name}" deleted`);
 setFolderToDelete(null);
 if (selectedFolderId === deleted.id) {
 resetPendingDetailForListChange();
 setSelectedFolderId(null);
 setSelectedItems(new Set());
 setContentPage(1);
 } else {
 // The current listing may have just received the deleted folder's content.
 void loadContent();
 }
 loadFolders();
 };

 const findFolderById = (list: ContentFolder[], id: string): ContentFolder | null => {
 for (const folder of list) {
 if (folder.id === id) return folder;
 const match = folder.children ? findFolderById(folder.children, id) : null;
 if (match) return match;
 }
 return null;
 };

 const folderDeleteMessage = (folder: ContentFolder | null): string => {
 if (!folder) return '';
 const parent = folder.parentId ? findFolderById(folders, folder.parentId) : null;
 const destination = parent ? `the "${parent.name}" folder` : 'the top level (All Content)';
 return `Delete the folder "${folder.name}"? No content is deleted: everything in it, including any subfolders, moves to ${destination}.`;
 };

 /** Throws after reporting, so ContentTagger keeps its form open on failure (e.g. 409). */
 const handleCreateTag = async (name: string, color: string) => {
 try {
 const created = await apiClient.createContentTag(name, color);
 toast.success(`Tag "${created.name}" created`);
 await loadContentTags();
 return created;
 } catch (error: any) {
 toast.error(error.message || 'Failed to create tag');
 throw error;
 }
 };

 const openBulkTagModal = () => {
 setBulkTagIds([]);
 setIsBulkTagModalOpen(true);
 };

 const applyBulkTags = async (operation: 'add' | 'remove') => {
 if (selectedItems.size === 0 || bulkTagIds.length === 0) return;
 const selectedIds = Array.from(selectedItems);
 const tagLabel = `${bulkTagIds.length} tag${bulkTagIds.length === 1 ? '' : 's'}`;
 const itemLabel = `${selectedIds.length} item${selectedIds.length === 1 ? '' : 's'}`;
 try {
 setActionLoading(true);
 await apiClient.bulkTagContent(selectedIds, bulkTagIds, operation);
 toast.success(operation === 'add' ? `Added ${tagLabel} to ${itemLabel}` : `Removed ${tagLabel} from ${itemLabel}`);
 setIsBulkTagModalOpen(false);
 setBulkTagIds([]);
 setSelectedItems(new Set());
 void loadContent();
 // Usage counts changed.
 void loadContentTags();
 } catch (error: any) {
 toast.error(error.message || 'Failed to update tags');
 } finally {
 setActionLoading(false);
 }
 };

 const loadDevices = async () => {
 try {
 setDevicesLoading(true);
 setDevicesLoadError(null);
 const devicesList = await fetchAllPaginated((params) => apiClient.getDisplays(params));
 setDevices(devicesList);
 devicesLoadedRef.current = true;
 } catch (error: any) {
 const message = error.message || 'Could not load devices list';
 setDevicesLoadError(message);
 if (process.env.NODE_ENV === 'development') {
  console.error('[ContentPage] Failed to load devices:', error);
 }
 toast.error(message);
 } finally {
 setDevicesLoading(false);
 }
 };

 useEffect(() => {
 loadFolders();
 }, [loadFolders]);

 useEffect(() => {
 loadContentTags();
 }, [loadContentTags]);

 useEffect(() => {
 loadContent();
 }, [loadContent]);

 // ESC key handler for preview modal
 useEffect(() => {
 const handleEscape = (e: KeyboardEvent) => {
 if (e.key === 'Escape' && isPreviewModalOpen) {
 setIsPreviewModalOpen(false);
 }
 };

 window.addEventListener('keydown', handleEscape);
 return () => window.removeEventListener('keydown', handleEscape);
 }, [isPreviewModalOpen]);

 const loadPlaylists = async () => {
 try {
 setPlaylistsLoading(true);
 setPlaylistsLoadError(null);
 const playlistList = await fetchAllPaginated((params) => apiClient.getPlaylists(params));
 setPlaylists(playlistList);
 playlistsLoadedRef.current = true;
 } catch (error: any) {
 const message = error.message || 'Could not load playlists list';
 setPlaylistsLoadError(message);
 if (process.env.NODE_ENV === 'development') {
  console.error('[ContentPage] Failed to load playlists:', error);
 }
 toast.error(message);
 } finally {
 setPlaylistsLoading(false);
 }
 };

 const ensureDevicesLoaded = async (forceRefresh = false) => {
 if (!forceRefresh && devicesLoadedRef.current) return;
 if (!devicesLoadPromiseRef.current) {
 devicesLoadPromiseRef.current = loadDevices().finally(() => {
 devicesLoadPromiseRef.current = null;
 });
 }
 await devicesLoadPromiseRef.current;
 };

  const ensurePlaylistsLoaded = async (forceRefresh = false) => {
 if (!forceRefresh && playlistsLoadedRef.current) return;
 if (!playlistsLoadPromiseRef.current) {
 playlistsLoadPromiseRef.current = loadPlaylists().finally(() => {
 playlistsLoadPromiseRef.current = null;
 });
 }
  await playlistsLoadPromiseRef.current;
  };

  const hasUploadQuotaForBytes = async (bytes: number): Promise<boolean> => {
  if (bytes <= 0) return true;

  try {
  const storageInfo = await apiClient.getStorageInfo();
  const availableBytes = getStorageAvailableBytes(storageInfo);
  if (bytes <= availableBytes) return true;

  toast.error(`Not enough storage for upload. Need ${formatUploadBytes(bytes)}, only ${formatUploadBytes(availableBytes)} available.`);
  return false;
  } catch (error) {
  if (process.env.NODE_ENV === 'development') {
  console.warn('Storage quota preflight failed; backend quota reservation will enforce the upload.', error);
  }
  return true;
  }
  };

  const handleBulkUpload = async () => {
  if (uploadQueue.length === 0) {
  toast.error('No files in queue');
  return;
  }

  setActionLoading(true);
  const uploadTargets = uploadQueue
  .map((item, index) => ({ item, index }))
  .filter(({ item }) => item.status !== 'success');
  const results: Array<'success' | 'error'> = [];
  let nextUploadIndex = 0;

 const uploadOne = async (item: UploadQueueItem, index: number) => {
 setUploadQueue(prev => prev.map((q, idx) =>
 idx === index ? { ...q, status: 'uploading' as const, progress: 0, error: undefined } : q
 ));

 try {
 const title = item.file.name.replace(/\.[^/.]+$/, '');

 await apiClient.uploadContentWithProgress(
 { title, type: item.type, file: item.file },
 (percent) => {
 setUploadQueue(prev => prev.map((q, idx) =>
 idx === index ? { ...q, progress: percent } : q
 ));
 },
 );

 setUploadQueue(prev => prev.map((q, idx) =>
 idx === index ? { ...q, status: 'success' as const, progress: 100 } : q
 ));
 results.push('success');
 } catch (error: any) {
 setUploadQueue(prev => prev.map((q, idx) =>
 idx === index ? { ...q, status: 'error' as const, error: error.message || 'Upload failed' } : q
 ));
 results.push('error');
 }
 };

 const worker = async () => {
 while (nextUploadIndex < uploadTargets.length) {
 const current = uploadTargets[nextUploadIndex];
 nextUploadIndex += 1;
 await uploadOne(current.item, current.index);
 }
  };

  try {
  const retryableBytes = uploadTargets.reduce((total, { item }) => total + item.file.size, 0);
  if (!(await hasUploadQuotaForBytes(retryableBytes))) {
  return;
  }

  const workerCount = Math.min(
  getBulkUploadConcurrency(uploadTargets.map(({ item }) => item)),
  uploadTargets.length,
 );
 await Promise.all(Array.from({ length: workerCount }, () => worker()));
 } finally {
 setActionLoading(false);
 }

 const successCount = results.filter(r => r === 'success').length;
 const errorCount = results.filter(r => r === 'error').length;
 
 if (errorCount === 0) {
 toast.success(`${successCount} file(s) uploaded successfully`);
 setIsUploadModalOpen(false);
 setUploadQueue([]);
 if (uploadForm.url.startsWith('blob:')) {
 URL.revokeObjectURL(uploadForm.url);
 }
 setUploadForm({ title: '', type: 'image', url: '', file: null });
 loadContent();
 } else {
 if (successCount > 0) {
 loadContent();
 toast.error(`${successCount} file(s) uploaded, ${errorCount} failed`);
 } else {
 toast.error(`${errorCount} file(s) failed to upload`);
 }
 }
 };

 const clearSelectedUploadFile = () => {
 if (uploadForm.url.startsWith('blob:')) {
 URL.revokeObjectURL(uploadForm.url);
 }
 setUploadForm(prev => ({
 ...prev,
 file: null,
 url: prev.url.startsWith('blob:') ? '' : prev.url,
 }));
 };

 const clearUploadQueue = () => {
 setUploadQueue([]);
 setUploadRejections([]);
 clearSelectedUploadFile();
 };

 const removeUploadQueueItem = (index: number) => {
 const removedItem = uploadQueue[index];
 setUploadQueue(prev => prev.filter((_, i) => i !== index));
 if (removedItem && uploadForm.file === removedItem.file) {
 clearSelectedUploadFile();
 }
 };

 const handleUpload = async () => {
 // If queue has files, use bulk upload
 if (uploadQueue.length > 0) {
 return handleBulkUpload();
 }

 // Otherwise, single file upload
 const errors = validateForm(contentUploadSchema, uploadForm);
 setFormErrors(errors);
 
  if (Object.keys(errors).length > 0) {
  toast.error('Please fix the errors before submitting');
  return;
  }

  try {
  setActionLoading(true);
  setUploadProgress(0);

  if (uploadForm.file && isFileUploadType(uploadForm.type)) {
  const hasQuota = await hasUploadQuotaForBytes(uploadForm.file.size);
  if (!hasQuota) {
  return;
  }
  }

  if (uploadForm.file && isFileUploadType(uploadForm.type)) {
 // Use progress-tracking upload for file uploads
 await apiClient.uploadContentWithProgress(
 { title: uploadForm.title, type: uploadForm.type, file: uploadForm.file },
 (percent) => setUploadProgress(percent),
 );
 } else {
 // URL-based content creation
 await apiClient.createContent({
 title: uploadForm.title,
 type: uploadForm.type,
 url: uploadForm.url,
 });
 }

 toast.success('Content uploaded successfully');
 setIsUploadModalOpen(false);
 setUploadProgress(0);
 if (uploadForm.url.startsWith('blob:')) {
 URL.revokeObjectURL(uploadForm.url);
 }
 setUploadForm({ title: '', type: 'image', url: '', file: null });
 setFormErrors({});
 loadContent();
 } catch (error: any) {
 toast.error(error.message || 'Failed to upload content');
 } finally {
 setActionLoading(false);
 setUploadProgress(0);
 }
 };

 const handlePreview = (item: Content) => {
 if (hasPendingDetailLoad(item.id)) {
 return;
 }
 setIsPreviewModalOpen(false);
 void (async () => {
 const detail = await loadContentDetail(item);
 if (detail) {
 setIsPreviewModalOpen(true);
 }
 })();
 };

 const handleEdit = (item: Content) => {
 if (hasPendingDetailLoad(item.id)) {
 return;
 }
 setIsEditModalOpen(false);
 void (async () => {
 const detail = await loadContentDetail(item);
 if (!detail) {
 return;
 }
 setSelectedContent(detail);
 setUploadForm({
 title: detail.title,
 type: detail.type as UploadFormType,
 url: detail.url || '',
 file: null,
 });
 setEditDuration(typeof detail.duration === 'number' && detail.duration > 0 ? detail.duration : 10);
 setFormErrors({});
 setIsEditModalOpen(true);
 })();
 };

 const handleSaveEdit = async () => {
 if (!selectedContent) return;

 // Validate form
 const errors = validateForm(contentUploadSchema, uploadForm);
 setFormErrors(errors);

 if (Object.keys(errors).length > 0) {
 toast.error('Please fix the errors before saving');
 return;
 }

 try {
 setActionLoading(true);
 const updateId = `edit_${selectedContent.id}_${Date.now()}`;

 // Apply optimistic update
 updateOptimistic(updateId, (prev) =>
 prev.map((item) =>
 item.id === selectedContent.id
 ? { ...item, title: uploadForm.title }
 : item
 )
 );

 // Send update with retry
 await retry(
 updateId,
 async () => {
 await apiClient.updateContent(selectedContent.id, {
 title: uploadForm.title,
 duration: editDuration,
 });
 return true;
 },
 () => {
 // Commit optimistic update and sync rendered state
 commitOptimistic(updateId);
 setContent(prev => prev.map(item =>
  item.id === selectedContent.id ? { ...item, title: uploadForm.title, duration: editDuration } : item
 ));
 toast.success('Content updated successfully');
 setIsEditModalOpen(false);
 },
 (error) => {
 // Rollback on failure
 rollbackOptimistic(updateId);
 toast.error('Failed to update content: ' + (error.message || 'Unknown error'));
 recordError(updateId, error, 'warning');
 }
 );
 } catch (error: any) {
 toast.error(error.message || 'Failed to update content');
 } finally {
 setActionLoading(false);
 }
 };

 const handleDelete = (item: Content) => {
 invalidateContentDetailRequest();
 setSelectedContent(item);
 setIsDeleteModalOpen(true);
 };

 const confirmDelete = async () => {
 if (!selectedContent) return;

 try {
 setActionLoading(true);
 const deleteId = `delete_${selectedContent.id}_${Date.now()}`;
 const deletedContentId = selectedContent.id;

 // Apply optimistic update (remove from list immediately)
 updateOptimistic(deleteId, (prev) =>
 prev.filter((item) => item.id !== deletedContentId)
 );

 // Send deletion with retry
 await retry(
 deleteId,
 async () => {
 await apiClient.deleteContent(deletedContentId);
 return true;
 },
 () => {
 // Commit optimistic deletion and update rendered state
 commitOptimistic(deleteId);
 const wasOnlyVisibleItem = content.length <= 1;
 setContent(prev => prev.filter(item => item.id !== deletedContentId));
 if (wasOnlyVisibleItem && contentPage > 1) {
 setContentPage(page => Math.max(1, page - 1));
 } else {
 void loadContent();
 }
 toast.success('Content deleted successfully');
 setIsDeleteModalOpen(false);
 setSelectedContent(null);
 },
 (error) => {
 // Rollback on failure - reload list
 rollbackOptimistic(deleteId);
 toast.error('Failed to delete content: ' + (error.message || 'Unknown error'));
 recordError(deleteId, error, 'warning');
 loadContent(); // Reload to sync state
 }
 );
 } catch (error: any) {
 toast.error(error.message || 'Failed to delete content');
 } finally {
 setActionLoading(false);
 }
 };

 const handlePushToDevice = (item: Content) => {
 invalidateContentDetailRequest();
 setSelectedContent(item);
 setSelectedDevices([]);
 setPushDuration(5);
 setIsPushModalOpen(true);
 void ensureDevicesLoaded(true);
 };

 const confirmPush = async () => {
 if (!selectedContent || selectedDevices.length === 0) return;

 try {
 setActionLoading(true);
 // Push content directly to each selected device (temporary override)
 await Promise.all(
 selectedDevices.map((deviceId) =>
 apiClient.pushContentToDisplay(deviceId, selectedContent.id, pushDuration)
 )
 );

 toast.success(`Content pushed to ${selectedDevices.length} device(s) for ${pushDuration} min`);
 setIsPushModalOpen(false);
 } catch (error: any) {
 toast.error(error.message || 'Failed to push content');
 } finally {
 setActionLoading(false);
 }
 };

 const handleAddToPlaylist = (item: Content) => {
 invalidateContentDetailRequest();
 setSelectedContent(item);
 setSelectedPlaylist('');
 setIsAddToPlaylistModalOpen(true);
 void ensurePlaylistsLoaded(true);
 };

 const confirmAddToPlaylist = async () => {
 if (!selectedContent || !selectedPlaylist) return;

 try {
 setActionLoading(true);
 await apiClient.addPlaylistItem(selectedPlaylist, selectedContent.id);
 toast.success('Content added to playlist');
 setIsAddToPlaylistModalOpen(false);
 playlistsLoadedRef.current = false;
 } catch (error: any) {
 toast.error(error.message || 'Failed to add to playlist');
 } finally {
 setActionLoading(false);
 }
 };

 // Moderation handlers
 const handleFlag = (item: Content) => {
 invalidateContentDetailRequest();
 setSelectedContent(item);
 setFlagReason('');
 setIsFlagModalOpen(true);
 };

 const confirmFlag = async () => {
 if (!selectedContent) return;
 try {
 setActionLoading(true);
 await apiClient.flagContent(selectedContent.id, flagReason || undefined);
 toast.success('Content flagged for review');
 setIsFlagModalOpen(false);
 setSelectedContent(null);
 setFlagReason('');
 loadContent();
 } catch (error: any) {
 toast.error(error.message || 'Failed to flag content');
 } finally {
 setActionLoading(false);
 }
 };

 const handleReview = (item: Content) => {
 if (hasPendingDetailLoad(item.id)) {
 return;
 }
 setReviewReason('');
 setIsReviewModalOpen(false);
 void (async () => {
 const detail = await loadContentDetail(item);
 if (detail) {
 setIsReviewModalOpen(true);
 }
 })();
 };

 const confirmReview = async (action: 'approve' | 'reject') => {
 if (!selectedContent) return;
 try {
 setActionLoading(true);
 await apiClient.reviewContent(selectedContent.id, action, reviewReason || undefined);
 toast.success(action === 'approve' ? 'Content approved' : 'Content rejected and removed from playlists');
 setIsReviewModalOpen(false);
 setSelectedContent(null);
 setReviewReason('');
 loadContent();
 } catch (error: any) {
 toast.error(error.message || `Failed to ${action} content`);
 } finally {
 setActionLoading(false);
 }
 };

 // Bulk selection handlers
 const toggleSelectItem = (id: string) => {
 const newSelected = new Set(selectedItems);
 if (newSelected.has(id)) {
 newSelected.delete(id);
 } else {
 newSelected.add(id);
 }
 setSelectedItems(newSelected);
 };

 const toggleSelectAll = () => {
 if (selectedItems.size === filteredContent.length) {
 setSelectedItems(new Set());
 } else {
 setSelectedItems(new Set(filteredContent.map(item => item.id)));
 }
 };

 const handleBulkDelete = async () => {
 if (selectedItems.size === 0) return;

 setIsBulkDeleteModalOpen(true);
 };

 const confirmBulkDelete = async () => {
 if (selectedItems.size === 0) {
 setIsBulkDeleteModalOpen(false);
 return;
 }

 const selectedIds = Array.from(selectedItems);

 try {
 setActionLoading(true);
 // Route through the safe server-side bulk endpoint: it performs
 // storage-aware, quota-adjusting deletes and reports partial failures
 // instead of firing N independent hard-delete requests that can leave
 // orphaned MinIO objects behind.
 const result = await apiClient.bulkDeleteContent(selectedIds);
 if (result.failed > 0) {
 toast.warning(`${result.deleted} deleted, ${result.failed} could not be deleted`);
 } else {
 toast.success(`${result.deleted} item${result.deleted === 1 ? '' : 's'} deleted`);
 }
 setSelectedItems(new Set());
 setIsBulkDeleteModalOpen(false);
 void loadContent();
 } catch (error: any) {
 toast.error(error.message || 'Failed to delete some items');
 throw error;
 } finally {
 setActionLoading(false);
 }
 };

 const handleBulkArchive = async () => {
 if (selectedItems.size === 0) return;
 const selectedIds = Array.from(selectedItems);
 try {
 setActionLoading(true);
 const result = await apiClient.bulkArchiveContent(selectedIds);
 toast.success(`${result.archived} item${result.archived === 1 ? '' : 's'} archived`);
 setSelectedItems(new Set());
 void loadContent();
 } catch (error: any) {
 toast.error(error.message || 'Failed to archive items');
 } finally {
 setActionLoading(false);
 }
 };

 const confirmBulkSetDuration = async () => {
 if (selectedItems.size === 0) {
 setIsBulkDurationModalOpen(false);
 return;
 }
 const selectedIds = Array.from(selectedItems);
 const duration = Math.max(1, Math.round(bulkDurationValue) || 1);
 try {
 setActionLoading(true);
 const result = await apiClient.bulkSetContentDuration(selectedIds, duration);
 toast.success(`Duration set to ${duration}s for ${result.updated} item${result.updated === 1 ? '' : 's'}`);
 setIsBulkDurationModalOpen(false);
 setSelectedItems(new Set());
 void loadContent();
 } catch (error: any) {
 toast.error(error.message || 'Failed to update duration');
 } finally {
 setActionLoading(false);
 }
 };

 const getTypeIcon = (type: string): IconName => {
 switch (type) {
 case 'image':
 return 'image';
 case 'video':
 return 'video';
 case 'pdf':
 return 'document';
 case 'url':
 return 'link';
 case 'html':
 case 'template':
 return 'document';
 default:
 return 'folder';
 }
 };

 /*
  * STATUS BADGES — the five recorded tones, on two forms.
  *
  * Nine statuses, and `globals.css` deliberately offers only five low-chroma
  * status tints: "callers that need more distinctions than six get them from
  * FORM instead". So the second axis does the work, and it carries a meaning
  * rather than just breaking a tie: a FILLED pill is a state the system put the
  * item in, an OUTLINED pill is a state that records or awaits a HUMAN
  * decision (flagged, rejected, pending approval, draft).
  *
  * Two of these names never existed. `eh-badge-danger` and `eh-badge-muted`
  * are defined nowhere in the repo, so `error`, `archived` and the default
  * branch have been shipping an unstyled box — no fill and no ink — while
  * looking like they had a tone. They are `eh-badge-error` / `-neutral`.
  *
  * `processing` moves from the warning tone to info. It is not a warning, and
  * holding warning for `expired` is what makes nine statuses fit in ten slots
  * without a collision.
  */
 const getStatusColor = (status: string) => {
 switch (status) {
 case 'ready':
 case 'active':
 return 'eh-badge-success';
 case 'processing':
 return 'eh-badge-info';
 case 'error':
 return 'eh-badge-error';
 case 'flagged':
 return 'eh-badge-warning eh-badge-outline';
 case 'rejected':
 return 'eh-badge-error eh-badge-outline';
 case 'expired':
 return 'eh-badge-warning';
 case 'pending_approval':
 return 'eh-badge-info eh-badge-outline';
 case 'draft':
 return 'eh-badge-neutral eh-badge-outline';
 case 'archived':
 return 'eh-badge-neutral';
 default:
 return 'eh-badge-neutral';
 }
 };

 // Dropzone configuration
 const getAcceptedFileTypes = (): Record<string, string[]> => {
 if (uploadForm.type === 'image') return { 'image/*': ['.png', '.jpg', '.jpeg', '.gif', '.webp'] };
 if (uploadForm.type === 'video') return { 'video/*': ['.mp4', '.mov', '.avi', '.webm'] };
 if (uploadForm.type === 'pdf') return { 'application/pdf': ['.pdf'] };
 return {};
 };

 const { getRootProps, getInputProps, isDragActive } = useDropzone({
 accept: getAcceptedFileTypes() as any,
 multiple: true, // Enable multiple file selection
 maxSize: isFileUploadType(uploadForm.type) ? FILE_UPLOAD_LIMITS[uploadForm.type] : undefined,
 disabled: actionLoading || !isFileUploadType(uploadForm.type),
 useFsAccessApi: false,
 onDrop: (acceptedFiles) => {
 if (!isFileUploadType(uploadForm.type)) return;
 const queuedType = uploadForm.type;
 const remainingSlots = Math.max(0, MAX_UPLOAD_QUEUE_ITEMS - uploadQueue.length);
 const filesToQueue = acceptedFiles.slice(0, remainingSlots);
 const overflowCount = acceptedFiles.length - filesToQueue.length;
 if (overflowCount > 0) {
 toast.warning(`Upload queue limit is ${MAX_UPLOAD_QUEUE_ITEMS} files. ${overflowCount} file(s) were not added to the upload queue.`);
 }
 if (filesToQueue.length === 0) return;
 setUploadRejections([]);
 // Add files to upload queue
 const newQueueItems = filesToQueue.map(file => ({
 file,
 type: queuedType,
 status: 'pending' as const,
 progress: 0,
 }));
 setUploadQueue(prev => [...prev, ...newQueueItems]);
 
 // For backward compatibility, set first file to uploadForm
 if (filesToQueue.length > 0 && !uploadForm.file) {
 const file = filesToQueue[0];
 if (uploadForm.url && uploadForm.url.startsWith('blob:')) {
 URL.revokeObjectURL(uploadForm.url);
 }
 setUploadForm(prev => ({
 ...prev,
 file,
 url: URL.createObjectURL(file),
 }));
 if (!uploadForm.title) {
 setUploadForm(prev => ({
 ...prev,
 title: file.name.replace(/\.[^/.]+$/, '')
 }));
 }
 }
 },
 onDropRejected: (fileRejections: FileRejection[]) => {
 const rejected = fileRejections.map(({ file, errors }) => ({
 fileName: file.name,
 reason: errors[0]?.message || 'File rejected',
 }));
 setUploadRejections(rejected);
 },
 });

 const filteredContent = content;
 const isContentDetailLoading = (itemId: string) => contentDetailLoadingId === itemId;

 const resetPendingDetailForListChange = () => {
 invalidateContentDetailRequest();
 setIsPreviewModalOpen(false);
 setIsReviewModalOpen(false);
 };

 const hasPendingDetailLoad = (itemId: string) => contentDetailPromiseRef.current?.id === itemId;

 const clearAllFilters = () => {
 resetPendingDetailForListChange();
 setFilterType('all');
 setFilterStatus('all');
 setFilterDateRange('all');
 setSearchQuery('');
 setSelectedTags([]);
 setSelectedItems(new Set());
 setContentPage(1);
 };

 const hasActiveFilters = filterType !== 'all' || filterStatus !== 'all' || filterDateRange !== 'all' || searchQuery !== '' || selectedTags.length > 0;
 const retryableUploadCount = uploadQueue.filter(item => item.status !== 'success').length;
 const onlineDeviceCount = devices.filter(d => d.status === 'online').length;
 const deviceSelectionLabel = devicesLoading
 ? 'Select Devices (loading...)'
 : devicesLoadError
 ? 'Select Devices'
 : `Select Devices (${onlineDeviceCount} online)`;
 const totalContentItems = contentMeta.total;
 const currentPageStart = totalContentItems === 0 ? 0 : (contentMeta.page - 1) * contentMeta.limit + 1;
 const currentPageEnd = totalContentItems === 0 ? 0 : Math.min(currentPageStart + content.length - 1, totalContentItems);
 const canGoToPreviousPage = contentMeta.page > 1;
 const canGoToNextPage = contentMeta.page < contentMeta.totalPages;
 const goToPreviousPage = () => {
 if (canGoToPreviousPage) {
 resetPendingDetailForListChange();
 setContentPage(page => Math.max(1, page - 1));
 }
 };
 const goToNextPage = () => {
 if (canGoToNextPage) {
 resetPendingDetailForListChange();
 setContentPage(page => page + 1);
 }
 };

 // Each dialog's submit guard mirrors its primary button's `disabled`, so Enter
 // cannot reach a handler the disabled button used to keep out of reach.
 const uploadSubmitDisabled =
 actionLoading || (uploadQueue.length > 0 ? retryableUploadCount === 0 : (!uploadForm.title || !uploadForm.url));
 const editSubmitDisabled = actionLoading || !uploadForm.title;
 const pushSubmitDisabled = actionLoading || selectedDevices.length === 0;
 const addToPlaylistSubmitDisabled = actionLoading || !selectedPlaylist;
 const createFolderSubmitDisabled = actionLoading || !newFolderName.trim();
 const moveToFolderSubmitDisabled = actionLoading || !targetFolderId;

 return (
 <div className="flex h-full">
 {/* Folder Sidebar - hidden on mobile */}
 <div role="region" aria-label="Content folders" className="hidden lg:block w-64 flex-shrink-0 bg-[var(--surface)] border border-[var(--border)] rounded-xl p-3">
 <FolderTree
 folders={folders}
 selectedFolderId={selectedFolderId}
 onSelectFolder={(folderId) => {
 resetPendingDetailForListChange();
 setSelectedFolderId(folderId);
 setSelectedItems(new Set());
 setContentPage(1);
 }}
 onCreateFolder={permissions.canManageContent ? () => setIsCreateFolderModalOpen(true) : undefined}
 onRenameFolder={permissions.canManageContent ? openRenameFolder : undefined}
 onDeleteFolder={permissions.canManageContent ? setFolderToDelete : undefined}
 />
 </div>

 {/* Main Content Area */}
 <div className="flex-1 min-w-0 overflow-auto lg:pl-6 space-y-6">
 <toast.ToastContainer />

 <div className="vz-page-heading flex justify-between items-center">
 <div>
 <h2 className="eh-dash-title text-2xl">Content Library</h2>
 <p className="mt-1 text-sm text-[var(--foreground-secondary)] flex items-center gap-2">
 {totalContentItems} items
 {realtimeStatus === 'connected' && (
 <span className="inline-flex items-center gap-1" title="Real-time sync enabled">
 <span className="w-2 h-2 bg-[var(--success-ink)] rounded-full animate-pulse"></span>
 </span>
 )}
 {realtimeStatus === 'reconnecting' && (
 <span className="inline-flex items-center gap-1" title="Reconnecting...">
 <span className="w-2 h-2 bg-[var(--warning-ink)] rounded-full animate-pulse"></span>
 </span>
 )}
 {realtimeStatus === 'offline' && (
 <span className="inline-flex items-center gap-1" title="Live updates unavailable">
 <span className="w-2 h-2 bg-[var(--error-ink)] rounded-full"></span>
 </span>
 )}
 {getPendingCount() > 0 && (
 <span className="inline-flex items-center gap-1 text-xs text-[var(--primary-ink)]">
 {getPendingCount()} pending
 </span>
 )}
 </p>
 </div>
 {permissions.canManageContent && (
 <button
 onClick={() => setIsUploadModalOpen(true)}
 className="eh-btn-neon px-6 py-3 rounded-xl flex items-center gap-2"
 >
 <Icon name="add" size="lg" />
 <span>Upload Content</span>
 </button>
 )}
 </div>

 {/* Unified Toolbar */}
 <div className="eh-toolbar flex-wrap gap-3">
 {/* Search - takes available space */}
 <div className="flex-1 min-w-[min(245px,100%)]">
 <SearchFilter
 value={searchQuery}
 onChange={(value) => {
 resetPendingDetailForListChange();
 setSearchQuery(value);
 setSelectedItems(new Set());
 }}
 placeholder="Search content by title..."
 />
 </div>

 {/* Type filter pills - inline */}
 <div className="flex flex-wrap gap-1.5">
 {['all', 'image', 'video', 'pdf', 'url'].map((type) => (
 <button
 key={type}
 onClick={() => {
 resetPendingDetailForListChange();
 setFilterType(type);
 setSelectedItems(new Set());
 setContentPage(1);
 }}
 className={filterType === type ? 'eh-filter-pill eh-filter-pill-active' : 'eh-filter-pill'}
 >
 {type.charAt(0).toUpperCase() + type.slice(1)}
 </button>
 ))}
 </div>

 {/* Tag filter dropdown button */}
 <button
 onClick={() => setShowTagFilter(!showTagFilter)}
 className="eh-filter-pill flex items-center gap-1.5"
 >
 Tags {selectedTags.length > 0 && <span className="text-xs font-semibold">({selectedTags.length})</span>}
 </button>

 {/* Advanced filters toggle */}
 <button
 onClick={() => setShowAdvancedFilters(!showAdvancedFilters)}
 className="eh-filter-pill flex items-center gap-1.5"
 >
 Filters
 <svg className={`w-3.5 h-3.5 transition-transform ${showAdvancedFilters ? 'rotate-180' : ''}`} fill="currentColor" viewBox="0 0 20 20">
 <path fillRule="evenodd" d="M5.293 7.293a1 1 0 011.414 0L10 10.586l3.293-3.293a1 1 0 111.414 1.414l-4 4a1 1 0 01-1.414 0l-4-4a1 1 0 010-1.414z" clipRule="evenodd" />
 </svg>
 </button>

 {/* View toggle */}
 <ViewToggle view={viewMode} onChange={setViewMode} />

 {/* Clear all link */}
 {hasActiveFilters && (
 <button onClick={clearAllFilters} className="text-sm text-[var(--primary-ink)] hover:underline whitespace-nowrap">
 Clear all
 </button>
 )}
 </div>

 {/* Tag filter panel - expands below toolbar */}
 {showTagFilter && (
 <div className="eh-dash-card p-4">
 {tagsLoading ? (
 <div className="text-sm text-[var(--foreground-secondary)]">Loading tags...</div>
 ) : tagsLoadError ? (
 <div className="flex items-center justify-between gap-3">
 <p className="text-sm text-[var(--error-ink)]">{tagsLoadError}</p>
 <button
 type="button"
 onClick={loadContentTags}
 className="text-sm text-[var(--primary-ink)] hover:underline"
 >
 Retry
 </button>
 </div>
 ) : tags.length === 0 && !permissions.canManageContent ? (
 <div className="text-sm text-[var(--foreground-secondary)]">
 No content tags yet. An admin or manager can create them.
 </div>
 ) : (
 <>
 {tags.length === 0 && (
 <p className="mb-3 text-sm text-[var(--foreground-secondary)]">
 No content tags yet. Create one here, then select content and choose Tag to apply it.
 </p>
 )}
 <ContentTagger
 tags={tags}
 selectedTags={selectedTags}
 onChange={(tagIds) => {
 resetPendingDetailForListChange();
 setSelectedTags(tagIds);
 setSelectedItems(new Set());
 setContentPage(1);
 }}
 onCreateTag={permissions.canManageContent ? handleCreateTag : undefined}
 />
 </>
 )}
 {selectedTags.length > 0 && (
 <button
 onClick={() => {
 resetPendingDetailForListChange();
 setSelectedTags([]);
 setSelectedItems(new Set());
 setContentPage(1);
 }}
 className="mt-3 text-sm text-[var(--primary-ink)] hover:underline"
 >
 Clear tag filters
 </button>
 )}
 </div>
 )}

 {/* Advanced filters panel */}
 {showAdvancedFilters && (
 <div className="eh-dash-card p-4">
 <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
 <div>
 <label className="block text-sm font-medium text-[var(--foreground-secondary)] mb-2">Status</label>
 <select value={filterStatus} onChange={(e) => {
 resetPendingDetailForListChange();
 setFilterStatus(e.target.value);
 setSelectedItems(new Set());
 setContentPage(1);
 }} className="eh-select">
 <option value="all">All Statuses</option>
 <option value="active">Active</option>
 <option value="ready">Ready</option>
 <option value="processing">Processing</option>
 <option value="error">Error</option>
 <option value="draft">Draft</option>
 <option value="flagged">Flagged</option>
 <option value="pending_approval">Pending Approval</option>
 <option value="rejected">Rejected</option>
 <option value="archived">Archived</option>
 <option value="expired">Expired</option>
 </select>
 </div>
 <div>
 <label className="block text-sm font-medium text-[var(--foreground-secondary)] mb-2">Upload Date</label>
 <select value={filterDateRange} onChange={(e) => {
 resetPendingDetailForListChange();
 setFilterDateRange(e.target.value as 'all' | '7days' | '30days' | '90days');
 setSelectedItems(new Set());
 setContentPage(1);
 }} className="eh-select">
 <option value="all">All Time</option>
 <option value="7days">Last 7 days</option>
 <option value="30days">Last 30 days</option>
 <option value="90days">Last 90 days</option>
 </select>
 </div>
 </div>
 </div>
 )}

 {/* Active filters chips */}
 {hasActiveFilters && (
 <div className="flex items-center gap-2 flex-wrap">
 <span className="text-xs text-[var(--foreground-tertiary)]">Active:</span>
 {filterType !== 'all' && <span className="eh-filter-chip">Type: {filterType}</span>}
 {filterStatus !== 'all' && <span className="eh-filter-chip">Status: {filterStatus}</span>}
 {filterDateRange !== 'all' && <span className="eh-filter-chip">Date: {filterDateRange}</span>}
 {searchQuery && <span className="eh-filter-chip">Search: &quot;{searchQuery}&quot;</span>}
 {selectedTagNames.map(tagName => <span key={tagName} className="eh-filter-chip">Tag: {tagName}</span>)}
 </div>
 )}

 {/* Search results count */}
 {debouncedSearch && (
 <p className="text-sm text-[var(--foreground-secondary)]">
 {totalContentItems} {totalContentItems === 1 ? 'result' : 'results'} found
 </p>
 )}

 {/* Folder Breadcrumb */}
 <FolderBreadcrumb
 folders={folders}
 currentFolderId={selectedFolderId}
 onNavigate={(folderId) => {
 resetPendingDetailForListChange();
 setSelectedFolderId(folderId);
 setSelectedItems(new Set());
 setContentPage(1);
 }}
 />

 {/* Bulk Actions Toolbar */}
 {selectedItems.size > 0 && canSelectContent && (
 <div className="eh-bulk-bar">
 <div className="flex items-center gap-4">
 <span className="text-sm font-medium">
 {selectedItems.size} item{selectedItems.size > 1 ? 's' : ''} selected
 </span>
 <button
 onClick={() => setSelectedItems(new Set())}
 className="text-sm text-[var(--primary-ink)] hover:underline"
 >
 Clear selection
 </button>
 </div>
 <div className="flex items-center gap-2">
 {permissions.canManageContent && (
 <button
 onClick={() => setIsMoveToFolderModalOpen(true)}
 disabled={actionLoading}
 className="eh-btn-secondary px-4 py-2 text-sm font-medium disabled:opacity-50 flex items-center gap-2"
 >
 <Icon name="folder" size="md" />
 Move to Folder
 </button>
 )}
 {permissions.canManageContent && (
 <button
 type="button"
 onClick={openBulkTagModal}
 disabled={actionLoading}
 className="eh-btn-secondary px-4 py-2 text-sm font-medium disabled:opacity-50 flex items-center gap-2"
 >
 <Icon name="tag" size="md" />
 Tag
 </button>
 )}
 {permissions.canManageContent && (
 <button
 onClick={() => setIsBulkDurationModalOpen(true)}
 disabled={actionLoading}
 className="eh-btn-secondary px-4 py-2 text-sm font-medium disabled:opacity-50 flex items-center gap-2"
 >
 <Icon name="clock" size="md" />
 Set Duration
 </button>
 )}
 {permissions.canManageContent && (
 <button
 onClick={handleBulkArchive}
 disabled={actionLoading}
 className="eh-btn-secondary px-4 py-2 text-sm font-medium disabled:opacity-50 flex items-center gap-2"
 >
 {actionLoading && <LoadingSpinner size="sm" />}
 <Icon name="storage" size="md" />
 Archive
 </button>
 )}
 {permissions.canDeleteContent && (
 <button
 onClick={handleBulkDelete}
 disabled={actionLoading}
 className="eh-btn-danger px-4 py-2 text-sm font-medium disabled:opacity-50 flex items-center gap-2"
 >
 {actionLoading && <LoadingSpinner size="sm" />}
 <Icon name="delete" size="md" />
 Delete Selected
 </button>
 )}
 </div>
 </div>
 )}

 {!loading && totalContentItems > 0 && (
 <div className="flex flex-col gap-3 text-sm text-[var(--foreground-secondary)] sm:flex-row sm:items-center sm:justify-between">
 <span>
 {currentPageStart}-{currentPageEnd} of {totalContentItems} items
 </span>
 <div className="flex flex-wrap items-center gap-2">
 <button
 type="button"
 aria-label="Previous page"
 onClick={goToPreviousPage}
 disabled={!canGoToPreviousPage}
 className="eh-btn-secondary px-3 py-1.5 text-sm disabled:opacity-50"
 >
 Previous
 </button>
 <span className="text-xs text-[var(--foreground-tertiary)]">
 Page {contentMeta.page} of {Math.max(contentMeta.totalPages, 1)}
 </span>
 <button
 type="button"
 aria-label="Next page"
 onClick={goToNextPage}
 disabled={!canGoToNextPage}
 className="eh-btn-secondary px-3 py-1.5 text-sm disabled:opacity-50"
 >
 Next
 </button>
 </div>
 </div>
 )}

 {/* Content Grid */}
 {loading ? (
 <div className="eh-dash-card p-12">
 <LoadingSpinner size="lg" />
 </div>
 ) : contentLoadError ? (
 <DashboardSectionError
 section="Content Library"
 error={contentLoadError}
 reset={() => {
 void loadContent();
 }}
 />
 ) : filteredContent.length === 0 ? (
 <EmptyState
 icon="folder"
 title={hasActiveFilters ? 'No matching content' : 'No content yet'}
 description={hasActiveFilters ? 'Try changing or clearing your filters' : 'Start by uploading your first media file'}
 action={permissions.canManageContent ? {
 label: 'Upload Content',
 onClick: () => setIsUploadModalOpen(true),
 } : undefined}
 />
 ) : viewMode === 'list' ? (
 <div className="eh-dash-card overflow-hidden">
 <table className="min-w-full divide-y divide-[var(--border)]">
 <thead>
 <tr>
 {canSelectContent && (
 <th className="eh-th">
 <input
 type="checkbox"
 aria-label="Select all content items"
 checked={selectedItems.size === filteredContent.length && filteredContent.length > 0}
 onChange={toggleSelectAll}
 className="rounded border-[var(--border)] text-[var(--primary-ink)] focus:ring-[var(--primary-ink)]"
 />
 </th>
 )}
 <th className="eh-th">Content</th>
 <th className="eh-th">Type</th>
 <th className="eh-th">Status</th>
 <th className="eh-th">Uploaded</th>
 <th className="eh-th text-right">Actions</th>
 </tr>
 </thead>
 <tbody className="divide-y divide-[var(--border)]">
 {filteredContent.map((item) => (
 <tr key={item.id} className="eh-tr-hover">
 {canSelectContent && (
 <td className="eh-td">
 <input
 type="checkbox"
 aria-label={`Select ${item.title}`}
 checked={selectedItems.has(item.id)}
 onChange={() => toggleSelectItem(item.id)}
 className="rounded border-[var(--border)] text-[var(--primary-ink)] focus:ring-[var(--primary-ink)]"
 onClick={(e) => e.stopPropagation()}
 />
 </td>
 )}
 <td className="eh-td">
 <div
 role="button"
 tabIndex={0}
 aria-label={`Preview ${item.title}`}
 className="flex items-center gap-3 cursor-pointer focus:outline-none focus:ring-2 focus:ring-[var(--primary-ink)] rounded"
 aria-busy={isContentDetailLoading(item.id)}
 aria-disabled={isContentDetailLoading(item.id)}
 onClick={() => handlePreview(item)}
 onKeyDown={(e) => {
 if (e.key === 'Enter' || e.key === ' ') {
 e.preventDefault();
 handlePreview(item);
 }
 }}
 >
 <div className="w-12 h-12 bg-gradient-to-br from-[var(--viewport-surface)] to-[var(--viewport-bg)] rounded flex items-center justify-center flex-shrink-0 overflow-hidden">
 {item.thumbnailUrl ? (
 <img src={item.thumbnailUrl} alt={item.title} className="w-full h-full object-cover" />
 ) : (
 <Icon name={getTypeIcon(item.type)} size="xl" className="text-[var(--viewport-ink)]" />
 )}
 </div>
 <div className="min-w-0">
 <div className="text-sm font-medium text-[var(--foreground)] truncate" title={item.title}>
 {item.title}
 </div>
 {item.duration && (
 <div className="text-xs text-[var(--foreground-tertiary)]">{item.duration}s</div>
 )}
 </div>
 </div>
 </td>
 <td className="eh-td">
 <span className="px-2 py-1 text-xs font-medium uppercase text-[var(--foreground-secondary)] bg-[var(--background-secondary)] rounded">
 {item.type}
 </span>
 </td>
 <td className="eh-td">
 <span className={`px-2 py-1 text-xs font-semibold rounded ${getStatusColor(item.status)}`}>
 {item.status}
 </span>
 </td>
 <td className="eh-td text-sm text-[var(--foreground-tertiary)]">
 {item.createdAt ? new Date(item.createdAt).toLocaleDateString() : '—'}
 </td>
 <td className="eh-td text-right text-sm font-medium">
 <div className="flex justify-end gap-2">
 {item.status === 'flagged' && permissions.canReviewContent ? (
 <button
 onClick={() => handleReview(item)}
 disabled={isContentDetailLoading(item.id)}
 className="eh-icon-btn"
 title="Review flagged content"
 >
 <Icon name="shield" size="md" />
 </button>
 ) : item.status !== 'flagged' && item.status !== 'archived' && item.status !== 'rejected' ? (
 <button
 onClick={() => handleFlag(item)}
 className="eh-icon-btn"
 title="Flag for review"
 >
 <Icon name="warning" size="md" />
 </button>
 ) : null}
 {permissions.canManageContent && (
 <button
 onClick={() => handlePushToDevice(item)}
 className="eh-icon-btn"
 title="Push to device"
 >
 <Icon name="push" size="md" />
 </button>
 )}
 {permissions.canManageContent && (
 <button
 onClick={() => handleAddToPlaylist(item)}
 className="eh-icon-btn"
 title="Add to playlist"
 >
 <Icon name="add" size="md" />
 </button>
 )}
 {permissions.canManageContent && (
 <button
 onClick={() => handleEdit(item)}
 disabled={isContentDetailLoading(item.id)}
 className="eh-icon-btn"
 title="Edit"
 >
 <Icon name="edit" size="md" />
 </button>
 )}
 {permissions.canDeleteContent && (
 <button
 onClick={() => handleDelete(item)}
 className="eh-icon-btn-danger"
 title="Delete"
 >
 <Icon name="delete" size="md" />
 </button>
 )}
 </div>
 </td>
 </tr>
 ))}
 </tbody>
 </table>
 </div>
 ) : (
 <div className="vz-content-grid">
 {filteredContent.map((item) => (
 <div
 key={item.id}
 className="eh-dash-card overflow-hidden hover:-translate-y-[2px] hover:border-brand/20 hover:shadow-md transition-all duration-300"
 >
 <div
 className="aspect-video bg-gradient-to-br from-[var(--viewport-surface)] to-[var(--viewport-bg)] flex items-center justify-center relative overflow-hidden cursor-pointer"
 aria-busy={isContentDetailLoading(item.id)}
 aria-disabled={isContentDetailLoading(item.id)}
 onClick={() => handlePreview(item)}
 title="Click to preview"
 >
 {item.thumbnailUrl ? (
 <img
 src={item.thumbnailUrl}
 alt={item.title}
 className="w-full h-full object-cover"
 onError={(e) => {
 // Fallback to icon if thumbnail fails to load
 e.currentTarget.style.display = 'none';
 e.currentTarget.nextElementSibling?.classList.remove('hidden');
 }}
 />
 ) : null}
 <Icon name={getTypeIcon(item.type)} size="6xl" className={`text-[var(--viewport-ink)] ${item.thumbnailUrl ? 'hidden' : ''}`} />
 {canSelectContent && (
 <div className="absolute top-3 left-3">
 <input
 type="checkbox"
 checked={selectedItems.has(item.id)}
 onChange={() => toggleSelectItem(item.id)}
 onClick={(e) => e.stopPropagation()}
 className="w-5 h-5 rounded border-[var(--border)] text-[var(--primary-ink)] focus:ring-[var(--primary-ink)] bg-[var(--surface)] shadow-sm"
 />
 </div>
 )}
 <span
 className={`absolute top-3 right-3 px-3 py-1 text-xs rounded-full font-semibold ${getStatusColor(
 item.status
 )}`}
 >
 {item.status}
 </span>
 </div>
 <div className="p-5">
 <h3 className="text-base font-semibold text-[var(--foreground)] mb-2 truncate" title={item.title}>
 {item.title}
 </h3>
 <div className="flex items-center justify-between text-sm text-[var(--foreground-tertiary)] mb-2">
 <span className="uppercase">{item.type}</span>
 {item.duration && <span>{item.duration}s</span>}
 </div>
 {item.createdAt && (
 <div className="text-xs text-[var(--foreground-tertiary)] mb-4">
 Uploaded {new Date(item.createdAt).toLocaleDateString()}
 </div>
 )}
 <div className="grid grid-cols-2 gap-3">
 {item.status === 'flagged' && permissions.canReviewContent ? (
 <button
 onClick={() => handleReview(item)}
 disabled={isContentDetailLoading(item.id)}
 className="eh-icon-btn text-sm py-2 rounded-lg font-medium flex items-center justify-center gap-1 col-span-2"
 >
 <Icon name="shield" size="sm" />
 Review
 </button>
 ) : item.status !== 'flagged' && item.status !== 'archived' && item.status !== 'rejected' ? (
 <button
 onClick={() => handleFlag(item)}
 className="eh-icon-btn text-sm py-2 rounded-lg font-medium flex items-center justify-center gap-1"
 >
 <Icon name="warning" size="sm" />
 Flag
 </button>
 ) : (
 <div />
 )}
 {permissions.canManageContent && (
 <button
 onClick={() => handlePushToDevice(item)}
 className="eh-icon-btn text-sm py-2 rounded-lg font-medium flex items-center justify-center gap-1"
 >
 <Icon name="push" size="sm" />
 Push
 </button>
 )}
 {permissions.canManageContent && (
 <button
 onClick={() => handleAddToPlaylist(item)}
 className="eh-icon-btn text-sm py-2 rounded-lg font-medium flex items-center justify-center gap-1"
 >
 <Icon name="add" size="sm" />
 Playlist
 </button>
 )}
 {permissions.canManageContent && (
 <button
 onClick={() => handleEdit(item)}
 disabled={isContentDetailLoading(item.id)}
 className="eh-icon-btn text-sm py-2 rounded-lg font-medium flex items-center justify-center gap-1"
 >
 <Icon name="edit" size="sm" />
 Edit
 </button>
 )}
 {permissions.canDeleteContent && (
 <button
 onClick={() => handleDelete(item)}
 className="eh-icon-btn-danger text-sm py-2 rounded-lg font-medium flex items-center justify-center gap-1"
 >
 <Icon name="delete" size="sm" />
 Delete
 </button>
 )}
 </div>
 </div>
 </div>
 ))}
 </div>
 )}

 {/* Upload Modal */}
 <Modal
 isOpen={isUploadModalOpen && permissions.canManageContent}
 onClose={() => {
 if (actionLoading) return;
 if (uploadForm.url.startsWith('blob:')) {
 URL.revokeObjectURL(uploadForm.url);
 }
 setUploadForm({ title: '', type: 'image', url: '', file: null });
 clearUploadQueue();
 setIsUploadModalOpen(false);
 }}
 title="Upload Content"
 size="lg"
 >
 <form
   noValidate
   className="space-y-4"
   onSubmit={(event) => {
     event.preventDefault();
     if (!uploadSubmitDisabled) void handleUpload();
   }}
 >
 <div>
 <label className="block text-sm font-medium text-[var(--foreground-secondary)] mb-2">
 Content Title
 </label>
 <input
 type="text"
 value={uploadForm.title}
 onChange={(e) => {
 setUploadForm({ ...uploadForm, title: e.target.value });
 // Clear error on change
 if (formErrors.title) {
 setFormErrors({ ...formErrors, title: '' });
 }
 }}
 onBlur={() => {
 // Validate on blur
 const errors = validateForm(contentUploadSchema, uploadForm);
 if (errors.title) {
 setFormErrors({ ...formErrors, title: errors.title });
 }
 }}
 className={`w-full px-4 py-2 border rounded-lg focus:ring-2 focus:ring-[var(--primary-ink)] focus:border-transparent text-[var(--foreground)] ${
 formErrors.title ? 'border-[var(--error)]' : 'border-[var(--border)]'
 }`}
 placeholder="e.g., Summer Sale Banner"
 autoComplete="off"
 />
 {formErrors.title && (
 <p className="mt-1 text-sm text-[var(--error-ink)]">{formErrors.title}</p>
 )}
 </div>
 <div>
 <label className="block text-sm font-medium text-[var(--foreground-secondary)] mb-2">
 Content Type
 </label>
 <select
 value={uploadForm.type}
 onChange={(e) => {
 const nextType = e.target.value as UploadFormType;
 if (uploadQueue.length > 0 && !isFileUploadType(nextType)) return;
 setUploadForm({ ...uploadForm, type: nextType });
 }}
 disabled={actionLoading}
 className="w-full px-4 py-2 border border-[var(--border)] rounded-lg focus:ring-2 focus:ring-[var(--primary-ink)] focus:border-transparent text-[var(--foreground)]"
 >
 <option value="image">Image</option>
 <option value="video">Video</option>
 <option value="pdf">PDF</option>
 <option value="url" disabled={uploadQueue.length > 0}>URL/Web Page</option>
 </select>
 </div>
 
 {/* File Upload Section - Drag and Drop */}
 {uploadForm.type !== 'url' && (
 <div>
 <label className="block text-sm font-medium text-[var(--foreground-secondary)] mb-2">
 Upload File
 </label>
 <div
 {...getRootProps()}
 className={`border-2 border-dashed rounded-lg p-6 text-center transition-all ${
 actionLoading ? 'cursor-not-allowed opacity-70' : 'cursor-pointer'
 } ${
 isDragActive
 ? 'border-[var(--primary-ink)] bg-brand/5'
 : 'border-[var(--border)] hover:border-[var(--primary-ink)] hover:bg-[var(--surface-hover)]'
 }`}
 >
 <input {...getInputProps()} />
 <svg
 className="w-12 h-12 text-[var(--foreground-tertiary)] mb-3 mx-auto"
 stroke="currentColor"
 fill="none"
 viewBox="0 0 48 48"
 >
 <path
 d="M28 8H12a4 4 0 00-4 4v20m32-12v8m0 0v8a4 4 0 01-4 4H12a4 4 0 01-4-4v-4m32-4l-3.172-3.172a4 4 0 00-5.656 0L28 28M8 32l9.172-9.172a4 4 0 015.656 0L28 28m0 0l4 4m4-24h8m-4-4v8m-12 4h.02"
 strokeWidth={2}
 strokeLinecap="round"
 strokeLinejoin="round"
 />
 </svg>
 {isDragActive ? (
 <p className="text-sm font-medium text-[var(--primary-ink)]">
 Drop the file here...
 </p>
 ) : (
 <>
 <p className="text-sm font-medium text-[var(--primary-ink)] mb-1">
 Drag & drop file here, or click to browse
 </p>
 <p className="text-xs text-[var(--foreground-tertiary)]">
 {uploadForm.type === 'image' && 'PNG, JPG, GIF up to 10MB'}
 {uploadForm.type === 'video' && 'MP4, MOV, AVI up to 100MB'}
 {uploadForm.type === 'pdf' && 'PDF up to 50MB'}
 </p>
 </>
 )}
 </div>
 
 {uploadRejections.length > 0 && (
 <div className="mt-4 space-y-2" aria-live="polite">
 {uploadRejections.map((rejection) => (
 <div
 key={`${rejection.fileName}-${rejection.reason}`}
 role="alert"
 className="rounded border border-error/30 bg-error/10 p-3 text-sm text-[var(--error-ink)]"
 >
 <p className="font-medium">{rejection.fileName}</p>
 <p className="text-xs">{rejection.reason}</p>
 </div>
 ))}
 </div>
 )}

 {/* Upload Queue */}
 {uploadQueue.length > 0 && (
 <div className="mt-4 space-y-2">
 <div className="flex items-center justify-between">
 <p className="text-sm font-medium text-[var(--foreground-secondary)]">
 Upload Queue ({uploadQueue.length} file{uploadQueue.length > 1 ? 's' : ''})
 </p>
 <button
 type="button"
 onClick={clearUploadQueue}
 disabled={actionLoading}
 className="text-xs text-[var(--error)] hover:text-[var(--error-ink)] disabled:opacity-50 disabled:cursor-not-allowed"
 >
 Clear All
 </button>
 </div>
 <div className="max-h-48 overflow-y-auto space-y-2">
 {uploadQueue.map((item, idx) => (
 <div
 key={idx}
 className="flex items-center justify-between p-2 bg-[var(--background)] rounded border border-[var(--border)]"
 >
 <div className="flex-1 min-w-0">
 <p className="text-sm font-medium text-[var(--foreground)] truncate">
 {item.file.name}
 </p>
 <p className="text-xs text-[var(--foreground-tertiary)]">
 {(item.file.size / 1024).toFixed(1)} KB - {formatUploadType(item.type)}
 </p>
 {item.status === 'uploading' && (
 <div className="mt-2 h-1.5 w-full overflow-hidden rounded-full bg-[var(--border)]">
 <div
 className="h-full rounded-full bg-[var(--primary)] transition-all duration-300"
 style={{ width: `${item.progress}%` }}
 />
 </div>
 )}
 {item.status === 'error' && item.error && (
 <p className="mt-1 text-xs text-[var(--error-ink)]">{item.error}</p>
 )}
 </div>
 <div className="ml-4 flex items-center gap-2">
 {item.status === 'pending' && (
 <span className="text-xs text-[var(--foreground-tertiary)]">Pending</span>
 )}
 {item.status === 'uploading' && (
 <span className="flex items-center gap-2 text-xs text-[var(--primary-ink)]">
 <LoadingSpinner size="sm" />
 {item.progress}%
 </span>
 )}
 {item.status === 'success' && (
 <span className="text-[var(--success-ink)]">✓</span>
 )}
 {item.status === 'error' && (
 <span className="text-[var(--error-ink)]" title={item.error}>✗</span>
 )}
 <button
 type="button"
 onClick={() => removeUploadQueueItem(idx)}
 disabled={actionLoading}
 aria-label={`Remove ${item.file.name} from upload queue`}
 className="text-[var(--foreground-tertiary)] hover:text-[var(--error-ink)] disabled:opacity-50 disabled:cursor-not-allowed"
 >
 ×
 </button>
 </div>
 </div>
 ))}
 </div>
 </div>
 )}
 </div>
 )}
 
 {/* URL Input (for URL type or fallback) */}
 {uploadForm.type === 'url' && (
 <div>
 <label className="block text-sm font-medium text-[var(--foreground-secondary)] mb-2">
 URL
 </label>
 <input
 type="url"
 value={uploadForm.url}
 onChange={(e) => {
 setUploadForm({ ...uploadForm, url: e.target.value });
 if (formErrors.url) {
 setFormErrors({ ...formErrors, url: '' });
 }
 }}
 onBlur={() => {
 const errors = validateForm(contentUploadSchema, uploadForm);
 if (errors.url) {
 setFormErrors({ ...formErrors, url: errors.url });
 }
 }}
 className={`w-full px-4 py-2 border rounded-lg focus:ring-2 focus:ring-[var(--primary-ink)] focus:border-transparent text-[var(--foreground)] ${
 formErrors.url ? 'border-[var(--error)]' : 'border-[var(--border)]'
 }`}
 placeholder="https://example.com/page"
 autoComplete="off"
 />
 {formErrors.url && (
 <p className="mt-1 text-sm text-[var(--error-ink)]">{formErrors.url}</p>
 )}
 </div>
 )}
 
 {/* Upload Progress Bar */}
 {actionLoading && uploadProgress > 0 && (
 <div className="space-y-2">
 <div className="flex justify-between text-sm">
 <span className="text-[var(--foreground-secondary)]">Uploading...</span>
 <span className="font-medium text-[var(--primary-ink)]">{uploadProgress}%</span>
 </div>
 <div className="w-full bg-[var(--border)] rounded-full h-2.5 overflow-hidden">
 <div
 className="bg-[var(--primary)] h-2.5 rounded-full transition-all duration-300 ease-out"
 style={{ width: `${uploadProgress}%` }}
 />
 </div>
 </div>
 )}

 <div className="flex justify-end gap-3 pt-4">
 <button
 type="button"
 onClick={() => {
 if (uploadForm.url.startsWith('blob:')) {
 URL.revokeObjectURL(uploadForm.url);
 }
 setUploadForm({ title: '', type: 'image', url: '', file: null });
 clearUploadQueue();
 setUploadProgress(0);
 setIsUploadModalOpen(false);
 }}
 className="px-4 py-2 text-sm font-medium text-[var(--foreground-secondary)] bg-[var(--surface)] border border-[var(--border)] rounded-lg hover:bg-[var(--surface-hover)] transition"
 disabled={actionLoading}
 >
 Cancel
 </button>
 <button
 type="submit"
 className="px-4 py-2 text-sm font-medium bg-[var(--primary)] text-[var(--primary-contrast)] rounded-lg hover:bg-[var(--primary-light)] transition disabled:opacity-50 flex items-center gap-2"
 disabled={uploadSubmitDisabled}
 >
 {actionLoading && <LoadingSpinner size="sm" />}
 {uploadQueue.length > 0
 ? getUploadButtonLabel(uploadQueue)
 : 'Upload Content'
 }
 </button>
 </div>
 </form>
 </Modal>

 {/* Edit Content Modal */}
 <Modal
 isOpen={isEditModalOpen && permissions.canManageContent}
 onClose={() => {
 setIsEditModalOpen(false);
 setFormErrors({});
 }}
 title="Edit Content"
 >
 <form
   noValidate
   className="space-y-4"
   onSubmit={(event) => {
     event.preventDefault();
     if (!editSubmitDisabled) void handleSaveEdit();
   }}
 >
 <div>
 <label className="block text-sm font-medium text-[var(--foreground-secondary)] mb-2">
 Content Title
 </label>
 <input
 type="text"
 value={uploadForm.title}
 onChange={(e) => {
 setUploadForm({ ...uploadForm, title: e.target.value });
 if (formErrors.title) {
 setFormErrors({ ...formErrors, title: '' });
 }
 }}
 onBlur={() => {
 const errors = validateForm(contentUploadSchema, uploadForm);
 if (errors.title) {
 setFormErrors({ ...formErrors, title: errors.title });
 }
 }}
 className={`w-full px-4 py-2 border rounded-lg focus:ring-2 focus:ring-[var(--primary-ink)] focus:border-transparent text-[var(--foreground)] ${
 formErrors.title ? 'border-[var(--error)]' : 'border-[var(--border)]'
 }`}
 placeholder="e.g., Summer Sale Banner"
 autoComplete="off"
 />
 {formErrors.title && (
 <p className="mt-1 text-sm text-[var(--error-ink)]">{formErrors.title}</p>
 )}
 </div>
 
 <div className="bg-[var(--background)] p-3 rounded-lg">
 <p className="text-sm text-[var(--foreground-secondary)]">
 <strong>Type:</strong> {uploadForm.type}
 </p>
 <p className="text-xs text-[var(--foreground-tertiary)] mt-1">
 Content type cannot be changed after upload
 </p>
 </div>

 {/* Playback duration (seconds) */}
 <div>
 <label className="block text-sm font-medium text-[var(--foreground-secondary)] mb-2">
 Playback Duration (seconds)
 </label>
 <input
 type="number"
 min={1}
 value={editDuration}
 onChange={(e) => setEditDuration(Math.max(1, parseInt(e.target.value, 10) || 1))}
 className="w-32 px-4 py-2 border border-[var(--border)] rounded-lg bg-[var(--surface)] text-[var(--foreground)] focus:ring-2 focus:ring-[var(--primary-ink)] focus:border-transparent"
 />
 <p className="mt-1 text-xs text-[var(--foreground-tertiary)]">
 How long this item shows in a playlist before advancing.
 </p>
 </div>

 {selectedContent && (
 // The lifecycle panel saves through its own buttons. Enter in one of its
 // fields must not submit this form's title/duration save (which closes the
 // modal and discards the unsaved lifecycle edit) — it stays inert, as before.
 <div
 onKeyDown={(event) => {
 const target = event.target;
 if (event.key === 'Enter' && target instanceof HTMLInputElement && target.type !== 'file') {
 event.preventDefault();
 }
 }}
 >
 <ContentLifecyclePanel
 content={selectedContent}
 replacementCandidates={content}
 disabled={actionLoading}
 onChanged={() => {
 void loadContent();
 const editedId = selectedContent.id;
 void apiClient
 .getContentItem(editedId)
 .then((fresh) => {
 setSelectedContent(fresh);
 setEditDuration(
 typeof fresh.duration === 'number' && fresh.duration > 0 ? fresh.duration : 10,
 );
 })
 .catch(() => {
 /* list already refreshed; detail refetch is best-effort */
 });
 }}
 />
 </div>
 )}

 <div className="flex justify-end gap-3 pt-4">
 <button
 type="button"
 onClick={() => {
 setIsEditModalOpen(false);
 setFormErrors({});
 }}
 className="px-4 py-2 text-sm font-medium text-[var(--foreground-secondary)] bg-[var(--surface)] border border-[var(--border)] rounded-lg hover:bg-[var(--surface-hover)] transition"
 >
 Cancel
 </button>
 <button
 type="submit"
 className="px-4 py-2 text-sm font-medium bg-[var(--primary)] text-[var(--primary-contrast)] rounded-lg hover:bg-[var(--primary-light)] transition disabled:opacity-50 flex items-center gap-2"
 disabled={editSubmitDisabled}
 >
 {actionLoading && <LoadingSpinner size="sm" />}
 Save Changes
 </button>
 </div>
 </form>
 </Modal>

 {/* Push to Device Modal */}
 <Modal
 isOpen={isPushModalOpen && permissions.canManageContent}
 onClose={() => setIsPushModalOpen(false)}
 title="Push Content to Devices"
 >
 <form
   noValidate
   className="space-y-4"
   onSubmit={(event) => {
     event.preventDefault();
     if (!pushSubmitDisabled) void confirmPush();
   }}
 >
 <p className="text-[var(--foreground-secondary)]">
 Push "{selectedContent?.title || 'Untitled'}" directly to devices. The content will display for the specified duration, then the previous playlist will resume.
 </p>

 {/* Duration Input */}
 <div>
 <label className="block text-sm font-medium text-[var(--foreground-secondary)] mb-2">
 Display Duration (minutes)
 </label>
 <div className="flex items-center gap-2">
 <input
 type="number"
 min={1}
 max={60}
 value={pushDuration}
 onChange={(e) => setPushDuration(Math.max(1, Math.min(60, parseInt(e.target.value) || 5)))}
 className="w-24 px-3 py-2 border border-[var(--border)] rounded-lg bg-[var(--surface)] text-[var(--foreground)] focus:ring-2 focus:ring-[var(--primary-ink)] focus:border-transparent"
 />
 <div className="flex gap-1">
 {[1, 5, 15, 30].map((min) => (
 <button
 type="button"
 key={min}
 onClick={() => setPushDuration(min)}
 className={`px-2 py-1 text-xs rounded ${
 pushDuration === min
 ? 'bg-[var(--primary)] text-[var(--primary-contrast)]'
 : 'bg-[var(--background-secondary)] text-[var(--foreground-secondary)] hover:bg-[var(--surface-hover)]'
 }`}
 >
 {min}m
 </button>
 ))}
 </div>
 </div>
 <p className="mt-1 text-xs text-[var(--foreground-tertiary)]">
 Min: 1 min, Max: 60 min (1 hour)
 </p>
 </div>

 {/* Device Selection */}
 <div>
 <label className="block text-sm font-medium text-[var(--foreground-secondary)] mb-2">
 {deviceSelectionLabel}
 </label>
 <div className="max-h-48 overflow-y-auto space-y-2 border border-[var(--border)] rounded-lg p-2">
 {devicesLoading ? (
 <div className="py-4 flex justify-center"><LoadingSpinner size="sm" /></div>
 ) : devicesLoadError ? (
 <div className="py-4 text-center space-y-3">
 <p className="text-sm text-[var(--error-ink)]">{devicesLoadError}</p>
 <button
 type="button"
 onClick={() => void ensureDevicesLoaded(true)}
 className="px-3 py-1.5 text-sm font-medium bg-[var(--surface)] border border-[var(--border)] rounded-lg hover:bg-[var(--surface-hover)] transition"
 >
 Retry loading devices
 </button>
 </div>
 ) : devices.length === 0 ? (
 <p className="text-sm text-[var(--foreground-tertiary)] text-center py-4">No devices available</p>
 ) : (
 devices.map((device) => (
 <label
 key={device.id}
 className={`flex items-center p-3 border rounded-lg cursor-pointer transition ${
 device.status === 'online'
 ? 'border-[var(--border)] hover:bg-[var(--surface-hover)]'
 : 'border-[var(--border)] bg-[var(--background)] opacity-60'
 }`}
 >
 <input
 type="checkbox"
 checked={selectedDevices.includes(device.id)}
 onChange={(e) => {
 if (e.target.checked) {
 setSelectedDevices([...selectedDevices, device.id]);
 } else {
 setSelectedDevices(selectedDevices.filter((id) => id !== device.id));
 }
 }}
 className="mr-3 h-4 w-4 rounded border-[var(--border)] text-[var(--primary-ink)] focus:ring-[var(--primary-ink)]"
 />
 <div className="flex-1">
 <div className="font-medium text-[var(--foreground)]">{device.nickname}</div>
 <div className="text-xs text-[var(--foreground-tertiary)]">{device.location || 'No location'}</div>
 </div>
 <span
 className={`px-2 py-1 text-xs rounded-full ${
 device.status === 'online'
 ? 'bg-success/10 text-[var(--success-ink)]'
 : 'bg-[var(--background-secondary)] text-[var(--foreground-secondary)]'
 }`}
 >
 {device.status}
 </span>
 </label>
 ))
 )}
 </div>
 </div>

 <div className="flex justify-end gap-3 pt-4">
 <button
 type="button"
 onClick={() => setIsPushModalOpen(false)}
 className="px-4 py-2 text-sm font-medium text-[var(--foreground-secondary)] bg-[var(--surface)] border border-[var(--border)] rounded-lg hover:bg-[var(--surface-hover)] transition"
 >
 Cancel
 </button>
 <button
 type="submit"
 className="px-4 py-2 text-sm font-medium bg-[var(--primary)] text-[var(--primary-contrast)] rounded-lg hover:bg-[var(--primary-light)] transition disabled:opacity-50 flex items-center gap-2"
 disabled={pushSubmitDisabled}
 >
 {actionLoading && <LoadingSpinner size="sm" />}
 <Icon name="push" size="md" />
 Push to {selectedDevices.length} Device{selectedDevices.length !== 1 ? 's' : ''}
 </button>
 </div>
 </form>
 </Modal>

 {/* Add to Playlist Modal */}
 <Modal
 isOpen={isAddToPlaylistModalOpen && permissions.canManageContent}
 onClose={() => setIsAddToPlaylistModalOpen(false)}
 title="Add to Playlist"
 >
 <form
   noValidate
   className="space-y-4"
   onSubmit={(event) => {
     event.preventDefault();
     if (!addToPlaylistSubmitDisabled) void confirmAddToPlaylist();
   }}
 >
 <p className="text-[var(--foreground-secondary)]">
 Add "{selectedContent?.title || 'Untitled'}" to a playlist:
 </p>
 <select
 value={selectedPlaylist}
 onChange={(e) => setSelectedPlaylist(e.target.value)}
 disabled={playlistsLoading || !!playlistsLoadError}
 className="w-full px-4 py-2 border border-[var(--border)] rounded-lg focus:ring-2 focus:ring-[var(--primary-ink)] focus:border-transparent"
 >
 <option value="">
 {playlistsLoading
 ? 'Loading playlists...'
 : playlistsLoadError
 ? 'Unable to load playlists'
 : 'Select a playlist'}
 </option>
 {playlists.map((playlist) => (
 <option key={playlist.id} value={playlist.id}>
 {playlist.name} ({playlist.items?.length || 0} items)
 </option>
 ))}
 </select>
 {playlistsLoadError && (
 <div className="mt-3 text-center space-y-3">
 <p className="text-sm text-[var(--error-ink)]">{playlistsLoadError}</p>
 <button
 type="button"
 onClick={() => void ensurePlaylistsLoaded(true)}
 className="px-3 py-1.5 text-sm font-medium bg-[var(--surface)] border border-[var(--border)] rounded-lg hover:bg-[var(--surface-hover)] transition"
 >
 Retry loading playlists
 </button>
 </div>
 )}
 <div className="flex justify-end gap-3 pt-4">
 <button
 type="button"
 onClick={() => setIsAddToPlaylistModalOpen(false)}
 className="px-4 py-2 text-sm font-medium text-[var(--foreground-secondary)] bg-[var(--surface)] border border-[var(--border)] rounded-lg hover:bg-[var(--surface-hover)] transition"
 >
 Cancel
 </button>
 <button
 type="submit"
 className="px-4 py-2 text-sm font-medium text-[var(--primary-contrast)] bg-[var(--primary)] rounded-lg hover:bg-[var(--primary-light)] transition disabled:opacity-50 flex items-center gap-2"
 disabled={addToPlaylistSubmitDisabled}
 >
 {actionLoading && <LoadingSpinner size="sm" />}
 Add to Playlist
 </button>
 </div>
 </form>
 </Modal>

 <PreviewModal
 isOpen={isPreviewModalOpen}
 onClose={() => setIsPreviewModalOpen(false)}
 content={selectedContent}
 />

 {/* Delete Confirmation */}
 <ConfirmDialog
 isOpen={isDeleteModalOpen && permissions.canDeleteContent}
 onClose={() => setIsDeleteModalOpen(false)}
 onConfirm={confirmDelete}
 title="Delete Content"
 message={`Are you sure you want to delete "${selectedContent?.title || 'Untitled'}"? This action cannot be undone.`}
 confirmText="Delete"
 type="danger"
 />

 <ConfirmDialog
 isOpen={isBulkDeleteModalOpen && permissions.canDeleteContent}
 onClose={() => {
 if (!actionLoading) setIsBulkDeleteModalOpen(false);
 }}
 onConfirm={confirmBulkDelete}
 title="Delete Selected Content"
 message={`Are you sure you want to delete ${selectedItems.size} selected content item${selectedItems.size === 1 ? '' : 's'}? This action cannot be undone.`}
 confirmText={`Delete ${selectedItems.size} Item${selectedItems.size === 1 ? '' : 's'}`}
 type="danger"
 />

 {/* Bulk Set Duration Modal */}
 <Modal
 isOpen={isBulkDurationModalOpen && permissions.canManageContent}
 onClose={() => {
 if (!actionLoading) setIsBulkDurationModalOpen(false);
 }}
 title="Set Playback Duration"
 >
 <form
   noValidate
   className="space-y-4"
   onSubmit={(event) => {
     event.preventDefault();
     if (!actionLoading) void confirmBulkSetDuration();
   }}
 >
 <p className="text-sm text-[var(--foreground-secondary)]">
 Apply a playback duration to {selectedItems.size} selected item{selectedItems.size === 1 ? '' : 's'}.
 </p>
 <div>
 <label className="block text-sm font-medium text-[var(--foreground-secondary)] mb-2">
 Duration (seconds)
 </label>
 <input
 type="number"
 min={1}
 value={bulkDurationValue}
 onChange={(e) => setBulkDurationValue(Math.max(1, parseInt(e.target.value, 10) || 1))}
 className="w-32 px-4 py-2 border border-[var(--border)] rounded-lg bg-[var(--surface)] text-[var(--foreground)] focus:ring-2 focus:ring-[var(--primary-ink)] focus:border-transparent"
 />
 </div>
 <div className="flex justify-end gap-3 pt-2">
 <button
 type="button"
 onClick={() => setIsBulkDurationModalOpen(false)}
 disabled={actionLoading}
 className="px-4 py-2 text-sm font-medium text-[var(--foreground-secondary)] bg-[var(--surface)] border border-[var(--border)] rounded-lg hover:bg-[var(--surface-hover)] transition disabled:opacity-50"
 >
 Cancel
 </button>
 <button
 type="submit"
 disabled={actionLoading}
 className="px-4 py-2 text-sm font-medium bg-[var(--primary)] text-[var(--primary-contrast)] rounded-lg hover:bg-[var(--primary-light)] transition disabled:opacity-50 flex items-center gap-2"
 >
 {actionLoading && <LoadingSpinner size="sm" />}
 Apply
 </button>
 </div>
 </form>
 </Modal>

 {/* Bulk Tag Modal */}
 <Modal
 isOpen={isBulkTagModalOpen && permissions.canManageContent}
 onClose={() => {
 if (!actionLoading) setIsBulkTagModalOpen(false);
 }}
 title="Tag Selected Content"
 >
 <div className="space-y-4">
 <p className="text-sm text-[var(--foreground-secondary)]">
 Choose tags to add to, or remove from, {selectedItems.size} selected item{selectedItems.size === 1 ? '' : 's'}.
 </p>
 {tagsLoadError ? (
 <p className="text-sm text-[var(--error-ink)]">{tagsLoadError}</p>
 ) : tags.length === 0 ? (
 <p className="text-sm text-[var(--foreground-secondary)]">No tags yet. Create one to get started.</p>
 ) : null}
 <ContentTagger
 tags={tags}
 selectedTags={bulkTagIds}
 onChange={setBulkTagIds}
 onCreateTag={async (name, color) => {
 const created = await handleCreateTag(name, color);
 setBulkTagIds(prev => (prev.includes(created.id) ? prev : [...prev, created.id]));
 }}
 />
 {/* A sibling of ContentTagger's own create <form>, not its parent: forms cannot nest. */}
 <form
 onSubmit={(event) => {
 event.preventDefault();
 void applyBulkTags('add');
 }}
 className="flex justify-end gap-3 pt-2"
 >
 <button
 type="button"
 onClick={() => setIsBulkTagModalOpen(false)}
 disabled={actionLoading}
 className="px-4 py-2 text-sm font-medium text-[var(--foreground-secondary)] bg-[var(--surface)] border border-[var(--border)] rounded-lg hover:bg-[var(--surface-hover)] transition disabled:opacity-50"
 >
 Cancel
 </button>
 <button
 type="button"
 onClick={() => void applyBulkTags('remove')}
 disabled={actionLoading || bulkTagIds.length === 0}
 className="px-4 py-2 text-sm font-medium text-[var(--foreground-secondary)] bg-[var(--surface)] border border-[var(--border)] rounded-lg hover:bg-[var(--surface-hover)] transition disabled:opacity-50"
 >
 Remove from Selected
 </button>
 <button
 type="submit"
 disabled={actionLoading || bulkTagIds.length === 0}
 className="px-4 py-2 text-sm font-medium bg-[var(--primary)] text-[var(--primary-contrast)] rounded-lg hover:bg-[var(--primary-light)] transition disabled:opacity-50 flex items-center gap-2"
 >
 {actionLoading && <LoadingSpinner size="sm" />}
 Add to Selected
 </button>
 </form>
 </div>
 </Modal>

 {/* Rename Folder Modal */}
 <Modal
 isOpen={folderToRename !== null && permissions.canManageContent}
 onClose={closeRenameFolder}
 title="Rename Folder"
 >
 <form onSubmit={handleRenameFolder} className="space-y-4">
 <div>
 <label htmlFor="rename-folder-name" className="block text-sm font-medium text-[var(--foreground-secondary)] mb-2">
 Folder Name
 </label>
 <input
 id="rename-folder-name"
 type="text"
 value={renameFolderName}
 onChange={(e) => setRenameFolderName(e.target.value)}
 maxLength={100}
 autoComplete="off"
 autoFocus
 className="w-full px-4 py-2 border border-[var(--border)] rounded-lg focus:ring-2 focus:ring-[var(--primary-ink)] focus:border-transparent text-[var(--foreground)]"
 />
 </div>
 <div className="flex justify-end gap-3 pt-4">
 <button
 type="button"
 onClick={closeRenameFolder}
 disabled={actionLoading}
 className="px-4 py-2 text-sm font-medium text-[var(--foreground-secondary)] bg-[var(--surface)] border border-[var(--border)] rounded-lg hover:bg-[var(--surface-hover)] transition disabled:opacity-50"
 >
 Cancel
 </button>
 <button
 type="submit"
 disabled={actionLoading || !renameFolderName.trim()}
 className="px-4 py-2 text-sm font-medium text-[var(--primary-contrast)] bg-[var(--primary)] rounded-lg hover:bg-[var(--primary-light)] transition disabled:opacity-50 flex items-center gap-2"
 >
 {actionLoading && <LoadingSpinner size="sm" />}
 Rename
 </button>
 </div>
 </form>
 </Modal>

 {/* Delete Folder Confirmation */}
 <ConfirmDialog
 isOpen={folderToDelete !== null && permissions.canManageContent}
 onClose={() => setFolderToDelete(null)}
 onConfirm={confirmDeleteFolder}
 title="Delete Folder"
 message={folderDeleteMessage(folderToDelete)}
 confirmText="Delete Folder"
 type="danger"
 />

 {/* Create Folder Modal */}
 <Modal
 isOpen={isCreateFolderModalOpen && permissions.canManageContent}
 onClose={() => {
 setIsCreateFolderModalOpen(false);
 setNewFolderName('');
 setNewFolderParentId(null);
 }}
 title="Create New Folder"
 >
 <form
   noValidate
   className="space-y-4"
   onSubmit={(event) => {
     event.preventDefault();
     if (!createFolderSubmitDisabled) void handleCreateFolder();
   }}
 >
 <div>
 <label className="block text-sm font-medium text-[var(--foreground-secondary)] mb-2">
 Folder Name
 </label>
 <input
 type="text"
 value={newFolderName}
 onChange={(e) => setNewFolderName(e.target.value)}
 className="w-full px-4 py-2 border border-[var(--border)] rounded-lg focus:ring-2 focus:ring-[var(--primary-ink)] focus:border-transparent text-[var(--foreground)]"
 placeholder="e.g., Marketing Materials"
 autoComplete="off"
 />
 </div>
 <div>
 <label className="block text-sm font-medium text-[var(--foreground-secondary)] mb-2">
 Parent Folder (optional)
 </label>
 <select
 value={newFolderParentId || ''}
 onChange={(e) => setNewFolderParentId(e.target.value || null)}
 className="w-full px-4 py-2 border border-[var(--border)] rounded-lg focus:ring-2 focus:ring-[var(--primary-ink)] focus:border-transparent text-[var(--foreground)]"
 >
 <option value="">Root (No Parent)</option>
 {folders.map((folder) => (
 <option key={folder.id} value={folder.id}>
 {folder.name}
 </option>
 ))}
 </select>
 </div>
 <div className="flex justify-end gap-3 pt-4">
 <button
 type="button"
 onClick={() => {
 setIsCreateFolderModalOpen(false);
 setNewFolderName('');
 setNewFolderParentId(null);
 }}
 className="px-4 py-2 text-sm font-medium text-[var(--foreground-secondary)] bg-[var(--surface)] border border-[var(--border)] rounded-lg hover:bg-[var(--surface-hover)] transition"
 >
 Cancel
 </button>
 <button
 type="submit"
 disabled={createFolderSubmitDisabled}
 className="px-4 py-2 text-sm font-medium bg-[var(--primary)] text-[var(--primary-contrast)] rounded-lg hover:bg-[var(--primary-light)] transition disabled:opacity-50 flex items-center gap-2"
 >
 {actionLoading && <LoadingSpinner size="sm" />}
 Create Folder
 </button>
 </div>
 </form>
 </Modal>

 {/* Flag Content Modal */}
 <Modal
 isOpen={isFlagModalOpen}
 onClose={() => {
 setIsFlagModalOpen(false);
 setFlagReason('');
 }}
 title="Flag Content for Review"
 >
 <form
   noValidate
   className="space-y-4"
   onSubmit={(event) => {
     event.preventDefault();
     if (!actionLoading) void confirmFlag();
   }}
 >
 <p className="text-[var(--foreground-secondary)]">
 Flag <strong>{selectedContent?.title || 'Untitled'}</strong> for review by an admin.
 </p>
 <div>
 <label className="block text-sm font-medium text-[var(--foreground-secondary)] mb-2">
 Reason (optional)
 </label>
 <textarea
 value={flagReason}
 onChange={(e) => setFlagReason(e.target.value)}
 className="w-full px-4 py-2 border border-[var(--border)] rounded-lg focus:ring-2 focus:ring-[var(--primary-ink)] focus:border-transparent text-[var(--foreground)] bg-[var(--surface)]"
 placeholder="Why are you flagging this content?"
 rows={3}
 maxLength={500}
 />
 </div>
 <div className="flex justify-end gap-3 pt-4">
 <button
 type="button"
 onClick={() => {
 setIsFlagModalOpen(false);
 setFlagReason('');
 }}
 className="px-4 py-2 text-sm font-medium text-[var(--foreground-secondary)] bg-[var(--surface)] border border-[var(--border)] rounded-lg hover:bg-[var(--surface-hover)] transition"
 >
 Cancel
 </button>
 <button
 type="submit"
 disabled={actionLoading}
 className="px-4 py-2 text-sm font-medium text-white bg-warning-800 rounded-lg hover:bg-warning-900 transition disabled:opacity-50 flex items-center gap-2"
 >
 {actionLoading && <LoadingSpinner size="sm" />}
 <Icon name="warning" size="md" className="text-white" />
 Flag for Review
 </button>
 </div>
 </form>
 </Modal>

 {/* Review Flagged Content Modal */}
 <Modal
 isOpen={isReviewModalOpen && permissions.canReviewContent}
 onClose={() => {
 setIsReviewModalOpen(false);
 setReviewReason('');
 }}
 title="Review Flagged Content"
 >
 <div className="space-y-4">
 <div className="p-3 bg-warning/10 border border-warning/20 rounded-lg">
 <p className="text-[var(--warning-ink)] text-sm font-medium flex items-center gap-2">
 <Icon name="warning" size="md" />
 This content has been flagged for review
 </p>
 {(() => {
   const moderation = (selectedContent?.metadata as { moderation?: ModerationMetadata })?.moderation;
   return moderation?.flagReason ? (
     <p className="text-sm text-[var(--foreground-secondary)] mt-2">
       Reason: {moderation.flagReason}
     </p>
   ) : null;
 })()}
 </div>
 <p className="text-[var(--foreground-secondary)]">
 Reviewing: <strong>{selectedContent?.title || 'Untitled'}</strong>
 </p>
 <div>
 <label className="block text-sm font-medium text-[var(--foreground-secondary)] mb-2">
 Review note (optional)
 </label>
 <textarea
 value={reviewReason}
 onChange={(e) => setReviewReason(e.target.value)}
 className="w-full px-4 py-2 border border-[var(--border)] rounded-lg focus:ring-2 focus:ring-[var(--primary-ink)] focus:border-transparent text-[var(--foreground)] bg-[var(--surface)]"
 placeholder="Add a note for the review decision..."
 rows={3}
 maxLength={500}
 />
 </div>
 <div className="flex justify-end gap-3 pt-4">
 <button
 onClick={() => {
 setIsReviewModalOpen(false);
 setReviewReason('');
 }}
 className="px-4 py-2 text-sm font-medium text-[var(--foreground-secondary)] bg-[var(--surface)] border border-[var(--border)] rounded-lg hover:bg-[var(--surface-hover)] transition"
 >
 Cancel
 </button>
 <button
 onClick={() => confirmReview('reject')}
 disabled={actionLoading}
 className="px-4 py-2 text-sm font-medium text-white bg-[var(--danger-solid)] rounded-lg hover:bg-[var(--danger-solid-hover)] transition disabled:opacity-50 flex items-center gap-2"
 >
 {actionLoading && <LoadingSpinner size="sm" />}
 <Icon name="close" size="md" className="text-white" />
 Reject
 </button>
 <button
 onClick={() => confirmReview('approve')}
 disabled={actionLoading}
 className="px-4 py-2 text-sm font-medium text-[var(--primary-contrast)] bg-[var(--primary)] rounded-lg hover:bg-[var(--primary-light)] transition disabled:opacity-50 flex items-center gap-2"
 >
 {actionLoading && <LoadingSpinner size="sm" />}
 <Icon name="check" size="md" />
 Approve
 </button>
 </div>
 </div>
 </Modal>

 {/* Move to Folder Modal */}
 <Modal
 isOpen={isMoveToFolderModalOpen && permissions.canManageContent}
 onClose={() => {
 setIsMoveToFolderModalOpen(false);
 setTargetFolderId(null);
 }}
 title="Move Content to Folder"
 >
 <form
   noValidate
   className="space-y-4"
   onSubmit={(event) => {
     event.preventDefault();
     if (!moveToFolderSubmitDisabled) void handleMoveToFolder();
   }}
 >
 <p className="text-[var(--foreground-secondary)]">
 Move {selectedItems.size} item{selectedItems.size > 1 ? 's' : ''} to a folder:
 </p>
 <div>
 <label className="block text-sm font-medium text-[var(--foreground-secondary)] mb-2">
 Select Destination Folder
 </label>
 <select
 value={targetFolderId || ''}
 onChange={(e) => setTargetFolderId(e.target.value || null)}
 className="w-full px-4 py-2 border border-[var(--border)] rounded-lg focus:ring-2 focus:ring-[var(--primary-ink)] focus:border-transparent text-[var(--foreground)]"
 >
 <option value="">Select a folder...</option>
 {folders.map((folder) => (
 <option key={folder.id} value={folder.id}>
 {folder.name} ({folder.contentCount || 0} items)
 </option>
 ))}
 </select>
 </div>
 <div className="flex justify-end gap-3 pt-4">
 <button
 type="button"
 onClick={() => {
 setIsMoveToFolderModalOpen(false);
 setTargetFolderId(null);
 }}
 className="px-4 py-2 text-sm font-medium text-[var(--foreground-secondary)] bg-[var(--surface)] border border-[var(--border)] rounded-lg hover:bg-[var(--surface-hover)] transition"
 >
 Cancel
 </button>
 <button
 type="submit"
 disabled={moveToFolderSubmitDisabled}
 className="px-4 py-2 text-sm font-medium text-[var(--primary-contrast)] bg-[var(--primary)] rounded-lg hover:bg-[var(--primary-light)] transition disabled:opacity-50 flex items-center gap-2"
 >
 {actionLoading && <LoadingSpinner size="sm" />}
 <Icon name="folder" size="md" />
 Move to Folder
 </button>
 </div>
 </form>
 </Modal>
 </div>
 </div>
 );
}
