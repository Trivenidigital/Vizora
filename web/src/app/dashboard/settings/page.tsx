'use client';

import { useState, useEffect, useRef } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { apiClient } from '@/lib/api';
import { Icon } from '@/theme/icons';
import { semanticColors } from '@/theme/colors';
import Modal from '@/components/Modal';
import { useToast } from '@/lib/hooks/useToast';
import { useCustomization } from '@/components/providers/CustomizationProvider';
import { brandTextInk, onFillInk } from '@/lib/customization';
import {
 DEFAULT_DURATION_MAX_SECONDS,
 DEFAULT_DURATION_MIN_SECONDS,
 validateDefaultDuration,
} from '@/lib/validation';

export const dynamic = 'force-dynamic';

export default function SettingsPage() {
 const toast = useToast();
 const [settings, setSettings] = useState({
 organizationName: 'My Organization',
 email: '',
 timezone: 'America/New_York',
 defaultDuration: 30,
 notifications: true,
 country: 'US',
 organizationId: '',
 });

 // Change password modal state
 const [showChangePasswordModal, setShowChangePasswordModal] = useState(false);
 const [passwordForm, setPasswordForm] = useState({ currentPassword: '', newPassword: '', confirmPassword: '' });
 const [passwordLoading, setPasswordLoading] = useState(false);

 // Delete account modal state
 const [showDeleteAccountModal, setShowDeleteAccountModal] = useState(false);
 const [deleteForm, setDeleteForm] = useState({ password: '', confirmation: '' });
 const [deleteLoading, setDeleteLoading] = useState(false);
 const [deleteError, setDeleteError] = useState('');
 const router = useRouter();

 const [saving, setSaving] = useState(false);
 // Organization settings start as placeholder defaults; Save is only allowed
 // once the real values have been loaded over them.
 const [orgSettingsStatus, setOrgSettingsStatus] = useState<'loading' | 'loaded' | 'error'>('loading');
 const [defaultDurationError, setDefaultDurationError] = useState<string | null>(null);
 const [exporting, setExporting] = useState(false);

 // Profile state
 const [profileForm, setProfileForm] = useState({ firstName: '', lastName: '' });
 const [profileSaving, setProfileSaving] = useState(false);

 // Avatar state
 const [avatarUrl, setAvatarUrl] = useState<string | null>(null);
 const [avatarUploading, setAvatarUploading] = useState(false);
 const fileInputRef = useRef<HTMLInputElement>(null);

 // Branding state
 const { brandConfig, updateBrandConfig, organizationId: brandOrgId } = useCustomization();
 const [brandingForm, setBrandingForm] = useState({
   companyName: '',
   primaryColor: '#00E5A0',
   logoPreview: null as string | null,
 });
 const [brandingSaving, setBrandingSaving] = useState(false);
 const [logoUploading, setLogoUploading] = useState(false);
 const logoInputRef = useRef<HTMLInputElement>(null);

 const getUserInitials = () => {
   if (profileForm.firstName && profileForm.lastName) {
     return (profileForm.firstName[0] + profileForm.lastName[0]).toUpperCase();
   }
   if (profileForm.firstName) return profileForm.firstName[0].toUpperCase();
   return 'U';
 };

 const handleAvatarSelect = async (e: React.ChangeEvent<HTMLInputElement>) => {
   const file = e.target.files?.[0];
   if (!file) return;

   const allowedTypes = ['image/jpeg', 'image/png', 'image/webp'];
   if (!allowedTypes.includes(file.type)) {
     toast.error('Only JPG, PNG, and WebP images are allowed');
     return;
   }

   if (file.size > 2 * 1024 * 1024) {
     toast.error('Image must be smaller than 2MB');
     return;
   }

   setAvatarUploading(true);
   try {
     const result = await apiClient.uploadAvatar(file);
     setAvatarUrl(result.avatarUrl);
     toast.success('Avatar updated!');
     router.refresh();
   } catch (error: any) {
     toast.error(error.message || 'Failed to upload avatar');
   } finally {
     setAvatarUploading(false);
     if (fileInputRef.current) fileInputRef.current.value = '';
   }
 };

 const handleRemoveAvatar = async () => {
   setAvatarUploading(true);
   try {
     await apiClient.deleteAvatar();
     setAvatarUrl(null);
     toast.success('Avatar removed');
     router.refresh();
   } catch (error: any) {
     toast.error(error.message || 'Failed to remove avatar');
   } finally {
     setAvatarUploading(false);
   }
 };

 // Fetch real settings on mount. Organization fields come from GET
 // /organizations/current, NOT the /auth/me snapshot: that one is cached
 // server-side and is not invalidated by PATCH /organizations/:id, so reading
 // it showed the pre-save values after a reload, and the next Save (which sends
 // the whole settings object) silently reverted the change.
 useEffect(() => {
   async function loadUser() {
     try {
       const user = await apiClient.getCurrentUser();
       // organizationId is only a fallback for branding; the org-settings Save
       // is gated on orgSettingsStatus, not on this id being present.
       setSettings(prev => ({
         ...prev,
         email: user.email || prev.email,
         organizationId: prev.organizationId || user.organizationId || '',
       }));
       setProfileForm({
         firstName: user.firstName || '',
         lastName: user.lastName || '',
       });
       if (user.avatarUrl) {
         setAvatarUrl(user.avatarUrl);
       }
     } catch (err) {
       if (process.env.NODE_ENV === 'development') {
         console.error('Failed to load user:', err);
       }
     }
   }

   async function loadOrganization() {
     try {
       const org = await apiClient.getOrganization();
       if (!org?.id) throw new Error('No organization returned');
       const orgSettings = (org.settings as Record<string, any>) || {};
       setSettings(prev => ({
         ...prev,
         organizationName: org.name || prev.organizationName,
         organizationId: org.id,
         country: org.country || prev.country,
         defaultDuration: orgSettings.defaultDuration ?? prev.defaultDuration,
         timezone: orgSettings.timezone ?? prev.timezone,
         notifications: orgSettings.notifications ?? prev.notifications,
       }));
       setOrgSettingsStatus('loaded');
     } catch (err) {
       // The form still holds placeholder defaults; saving them would overwrite
       // the organization's real settings, so Save stays disabled.
       setOrgSettingsStatus('error');
       if (process.env.NODE_ENV === 'development') {
         console.error('Failed to load organization settings:', err);
       }
     }
   }

   void loadUser();
   void loadOrganization();
 }, []);

 // Sync branding form with context when brandConfig loads
 useEffect(() => {
   if (brandConfig) {
     setBrandingForm(prev => ({
       ...prev,
       companyName: brandConfig.name || '',
       primaryColor: brandConfig.primaryColor || '#00E5A0',
       logoPreview: brandConfig.logo || null,
     }));
   }
 }, [brandConfig]);

 const handleLogoSelect = async (e: React.ChangeEvent<HTMLInputElement>) => {
   const file = e.target.files?.[0];
   if (!file) return;

   const allowedTypes = ['image/jpeg', 'image/png', 'image/webp'];
   if (!allowedTypes.includes(file.type)) {
     toast.error('Only PNG, JPEG, and WebP logos are allowed');
     return;
   }
   if (file.size > 1024 * 1024) {
     toast.error('Logo must be smaller than 1MB');
     return;
   }

   const orgId = brandOrgId || settings.organizationId;
   if (!orgId) {
     toast.error('Organization not loaded yet');
     return;
   }

   setLogoUploading(true);
   try {
     const result = await apiClient.uploadBrandingLogo(orgId, file);
     setBrandingForm(prev => ({ ...prev, logoPreview: result.logoUrl }));
     toast.success('Logo uploaded');
   } catch (error: any) {
     toast.error(error.message || 'Failed to upload logo');
   } finally {
     setLogoUploading(false);
     if (logoInputRef.current) logoInputRef.current.value = '';
   }
 };

 const handleSaveBranding = async () => {
   const orgId = brandOrgId || settings.organizationId;
   if (!orgId) {
     toast.error('Organization not loaded yet');
     return;
   }
   setBrandingSaving(true);
   try {
     await apiClient.updateBranding(orgId, {
       name: brandingForm.companyName.trim() || 'Vizora',
       primaryColor: brandingForm.primaryColor,
       secondaryColor: brandConfig?.secondaryColor || '#00B4D8',
       showPoweredBy: brandConfig?.showPoweredBy ?? true,
       logoUrl: brandingForm.logoPreview || undefined,
     });
     // Update the context so header/sidebar reflect changes immediately
     updateBrandConfig({
       name: brandingForm.companyName.trim() || 'Vizora',
       primaryColor: brandingForm.primaryColor,
       logo: brandingForm.logoPreview || undefined,
     });
     toast.success('Branding updated');
   } catch (error: any) {
     toast.error(error.message || 'Failed to save branding');
   } finally {
     setBrandingSaving(false);
   }
 };

 const handleSaveProfile = async () => {
   if (!profileForm.firstName.trim()) {
     toast.error('First name is required');
     return;
   }
   setProfileSaving(true);
   try {
     await apiClient.updateProfile({
       firstName: profileForm.firstName.trim(),
       lastName: profileForm.lastName.trim(),
     });
     toast.success('Profile updated!');
     // Force layout to re-fetch user data so header shows updated name
     router.refresh();
   } catch (error: any) {
     toast.error(error.message || 'Failed to update profile');
   } finally {
     setProfileSaving(false);
   }
 };

 const handleChangePassword = async () => {
   if (passwordForm.newPassword !== passwordForm.confirmPassword) {
     toast.error('New passwords do not match');
     return;
   }
   if (passwordForm.newPassword.length < 8) {
     toast.error('New password must be at least 8 characters');
     return;
   }
   setPasswordLoading(true);
   try {
     await apiClient.changePassword({
       currentPassword: passwordForm.currentPassword,
       newPassword: passwordForm.newPassword,
     });
     toast.success('Password changed successfully');
     setShowChangePasswordModal(false);
     setPasswordForm({ currentPassword: '', newPassword: '', confirmPassword: '' });
   } catch (error: any) {
     toast.error(error.message || 'Failed to change password');
   } finally {
     setPasswordLoading(false);
   }
 };

 const handleExportData = async () => {
   setExporting(true);
   try {
     const data = await apiClient.exportUserData();
     const blob = new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' });
     const url = URL.createObjectURL(blob);
     const a = document.createElement('a');
     a.href = url;
     a.download = `vizora-data-export-${new Date().toISOString().slice(0, 10)}.json`;
     document.body.appendChild(a);
     a.click();
     document.body.removeChild(a);
     URL.revokeObjectURL(url);
     toast.success('Data export downloaded');
   } catch (error: any) {
     toast.error(error.message || 'Failed to export data');
   } finally {
     setExporting(false);
   }
 };

 const handleDeleteAccount = async () => {
   setDeleteError('');
   if (deleteForm.confirmation !== 'DELETE MY ACCOUNT') {
     setDeleteError('Please type "DELETE MY ACCOUNT" exactly');
     return;
   }
   if (!deleteForm.password) {
     setDeleteError('Password is required');
     return;
   }
   setDeleteLoading(true);
   try {
     await apiClient.deleteAccount({
       password: deleteForm.password,
       confirmation: deleteForm.confirmation,
     });
     // Clear auth state and redirect to login
     apiClient.setAuthenticated(false);
     router.push('/login?deleted=1');
   } catch (error: any) {
     setDeleteError(error.message || 'Failed to delete account. Please check your password.');
   } finally {
     setDeleteLoading(false);
   }
 };

 // Each dialog's submit guard mirrors its primary button's `disabled`, so Enter
 // cannot reach a handler the disabled button used to keep out of reach. For
 // account deletion that keeps the typed "DELETE MY ACCOUNT" gate load-bearing.
 const passwordSubmitDisabled =
   passwordLoading || !passwordForm.currentPassword || !passwordForm.newPassword || !passwordForm.confirmPassword;
 const deleteSubmitDisabled =
   deleteLoading || deleteForm.confirmation !== 'DELETE MY ACCOUNT' || !deleteForm.password;

 return (
 <div className="space-y-8">
 <div>
 <h2 className="eh-dash-title font-sora text-2xl text-[var(--foreground)]">Settings</h2>
 <p className="mt-2 text-[var(--foreground-secondary)]">
 Manage your account and preferences
 </p>
 </div>

 {/* Profile Settings */}
 <div className="eh-dash-card bg-[var(--surface)] rounded-lg shadow-md p-6">
 <h3 className="eh-dash-subtitle text-lg font-semibold text-[var(--foreground)] mb-4">Profile</h3>
 <div className="space-y-4">
 {/* Avatar */}
 <div className="flex items-center gap-5">
   <div className="relative">
     {avatarUrl ? (
       <img
         src={avatarUrl}
         alt="Profile avatar"
         className="w-20 h-20 rounded-full object-cover border-2 border-[var(--border)]"
       />
     ) : (
       <div className="w-20 h-20 bg-gradient-to-br from-[var(--primary)] to-[var(--primary-light)] rounded-full flex items-center justify-center border-2 border-[var(--border)]">
         <span className="text-[var(--primary-contrast)] text-2xl font-semibold">{getUserInitials()}</span>
       </div>
     )}
     {avatarUploading && (
       <div className="absolute inset-0 bg-black/50 rounded-full flex items-center justify-center">
         <div className="w-6 h-6 border-2 border-white border-t-transparent rounded-full animate-spin" />
       </div>
     )}
   </div>
   <div className="space-y-2">
     <div className="flex gap-2">
       <button
         onClick={() => fileInputRef.current?.click()}
         disabled={avatarUploading}
         className="px-3 py-1.5 text-sm font-medium bg-[var(--background)] text-[var(--foreground-secondary)] border border-[var(--border)] rounded-lg hover:bg-[var(--surface-hover)] transition disabled:opacity-50"
       >
         {avatarUploading ? 'Uploading...' : 'Change Avatar'}
       </button>
       {avatarUrl && (
         <button
           onClick={handleRemoveAvatar}
           disabled={avatarUploading}
           className="px-3 py-1.5 text-sm font-medium text-[var(--error-ink)] border border-error-ink/30 rounded-lg hover:bg-error/10 transition disabled:opacity-50"
         >
           Remove
         </button>
       )}
     </div>
     <p className="text-xs text-[var(--foreground-tertiary)]">
       JPG, PNG, or WebP. Max 2MB.
     </p>
     <input
       ref={fileInputRef}
       type="file"
       accept="image/jpeg,image/png,image/webp"
       onChange={handleAvatarSelect}
       className="hidden"
     />
   </div>
 </div>
 <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
 <div>
 <label className="block text-sm font-semibold text-[var(--foreground-secondary)] mb-2">
 First Name
 </label>
 <input
 type="text"
 value={profileForm.firstName}
 onChange={(e) => setProfileForm({ ...profileForm, firstName: e.target.value })}
 className="eh-input w-full px-4 py-2 border border-[var(--border)] bg-[var(--surface)] text-[var(--foreground)] rounded-lg focus:ring-2 focus:ring-[var(--primary-ink)] focus:border-transparent"
 />
 </div>
 <div>
 <label className="block text-sm font-semibold text-[var(--foreground-secondary)] mb-2">
 Last Name
 </label>
 <input
 type="text"
 value={profileForm.lastName}
 onChange={(e) => setProfileForm({ ...profileForm, lastName: e.target.value })}
 className="eh-input w-full px-4 py-2 border border-[var(--border)] bg-[var(--surface)] text-[var(--foreground)] rounded-lg focus:ring-2 focus:ring-[var(--primary-ink)] focus:border-transparent"
 />
 </div>
 </div>
 <div className="flex justify-end">
 <button
   onClick={handleSaveProfile}
   disabled={profileSaving}
   className="eh-btn-neon rounded-xl px-4 py-2 text-sm font-medium transition disabled:opacity-50"
 >
   {profileSaving ? 'Saving...' : 'Update Profile'}
 </button>
 </div>
 </div>
 </div>

 {/* Organization Settings */}
 <div className="eh-dash-card bg-[var(--surface)] rounded-lg shadow-md p-6">
 <h3 className="eh-dash-subtitle text-lg font-semibold text-[var(--foreground)] mb-4">Organization</h3>
 <div className="space-y-4">
 <div>
 <label className="block text-sm font-semibold text-[var(--foreground-secondary)] mb-2">
 Organization Name
 </label>
 <input
 type="text"
 value={settings.organizationName}
 onChange={(e) =>
 setSettings({ ...settings, organizationName: e.target.value })
 }
 className="eh-input w-full px-4 py-2 border border-[var(--border)] bg-[var(--surface)] text-[var(--foreground)] rounded-lg focus:ring-2 focus:ring-[var(--primary-ink)] focus:border-transparent"
 />
 </div>
 <div>
 <label
 htmlFor="settings-account-email"
 className="block text-sm font-semibold text-[var(--foreground-secondary)] mb-2"
 >
 Account Email
 </label>
 <input
 id="settings-account-email"
 type="email"
 value={settings.email}
 readOnly
 aria-readonly="true"
 aria-describedby="settings-account-email-help"
 placeholder="Not loaded yet"
 className="eh-input w-full cursor-default px-4 py-2 border border-[var(--border)] bg-[var(--background)] text-[var(--foreground-secondary)] rounded-lg focus:ring-0 focus:border-[var(--border)]"
 />
 <p id="settings-account-email-help" className="mt-2 text-xs text-[var(--foreground-tertiary)]">
 Signed-in account email
 </p>
 </div>
 <div>
   <label htmlFor="settings-region" className="block text-sm font-semibold text-[var(--foreground-secondary)] mb-2">
     Region
   </label>
   <select
     id="settings-region"
     value={settings.country || 'US'}
     onChange={(e) => setSettings({ ...settings, country: e.target.value })}
     className="eh-select w-full px-4 py-2 border border-[var(--border)] bg-[var(--surface)] text-[var(--foreground)] rounded-lg focus:ring-2 focus:ring-[var(--primary-ink)] focus:border-transparent"
   >
     <option value="US">United States (USD)</option>
     <option value="IN">India (INR)</option>
   </select>
   <p className="mt-2 text-xs text-[var(--foreground-tertiary)]">
     Determines your billing currency and payment methods
   </p>
 </div>
 </div>
 </div>

 {/* Theme Settings */}
 <div className="eh-dash-card bg-[var(--surface)] rounded-lg shadow-md p-6">
 <h3 className="eh-dash-subtitle text-lg font-semibold text-[var(--foreground)] mb-4">Appearance</h3>
 <div className="space-y-4">
 {/*
 Theme preference control REMOVED — dark mode was dropped (plan §3 D1), so a
 three-way light/dark/system radio would offer two options that no longer
 exist. The card keeps its "Appearance" heading and the colour preview below,
 which still describe something real.
 */}
 {/* Color Preview */}
 <div>
 <label className="block text-sm font-semibold text-[var(--foreground-secondary)] mb-3">
 Semantic Colors Preview
 </label>
 <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-3">
 {[
 { name: 'primary', color: semanticColors.primary },
 { name: 'success', color: semanticColors.success },
 { name: 'warning', color: semanticColors.warning },
 { name: 'error', color: semanticColors.error },
 { name: 'info', color: semanticColors.info },
 ].map(({ name, color }) => (
 <div key={name} className="space-y-2">
 <div className="flex items-center gap-2">
 {/*
   One swatch, not two. This pair used to render color.light beside
   color.dark as a theme pair. Dark mode was removed (plan D1), so the
   second swatch showed a colour that can never appear anywhere in the
   product -- a live-looking artefact of a theme that no longer exists,
   the same shape as the --brand-ink-dark variable deleted in Phase 1.
 */}
 <div
 className="w-8 h-8 rounded-md border border-[var(--border)]"
 style={{ backgroundColor: color.light }}
 title={name}
 />
 </div>
 <p className="text-xs font-medium text-[var(--foreground-secondary)] capitalize">{name}</p>
 </div>
 ))}
 </div>
 </div>
 </div>
 </div>

 {/* Branding / Customization */}
 <div className="eh-dash-card bg-[var(--surface)] rounded-lg shadow-md p-6">
 <h3 className="eh-dash-subtitle text-lg font-semibold text-[var(--foreground)] mb-4">Customization</h3>
 <p className="text-sm text-[var(--foreground-secondary)] mb-6">
   Customize your dashboard with your organization&apos;s brand colors, logo, and name.
 </p>
 <div className="space-y-6">
   {/* Company Name */}
   <div>
     <label className="block text-sm font-semibold text-[var(--foreground-secondary)] mb-2">
       Company Name
     </label>
     <input
       type="text"
       value={brandingForm.companyName}
       onChange={(e) => setBrandingForm({ ...brandingForm, companyName: e.target.value })}
       placeholder="Vizora"
       maxLength={100}
       className="eh-input w-full px-4 py-2 border border-[var(--border)] bg-[var(--surface)] text-[var(--foreground)] rounded-lg focus:ring-2 focus:ring-[var(--primary-ink)] focus:border-transparent"
     />
     <p className="mt-1 text-xs text-[var(--foreground-tertiary)]">
       Replaces &quot;Vizora&quot; in the sidebar and header
     </p>
   </div>

   {/* Primary Color */}
   <div>
     <label htmlFor="brand-hex" className="block text-sm font-semibold text-[var(--foreground-secondary)] mb-2">
       Primary Color
     </label>
     <div className="flex flex-wrap items-center gap-3">
       <input
         type="color"
         aria-label="Choose primary color"
         value={brandingForm.primaryColor}
         onChange={(e) => setBrandingForm({ ...brandingForm, primaryColor: e.target.value })}
         className="w-10 h-10 rounded-lg border border-[var(--border)] cursor-pointer p-0.5"
       />
       <input
         type="text"
         id="brand-hex"
         value={brandingForm.primaryColor}
         onChange={(e) => {
           const v = e.target.value;
           if (/^#[0-9A-Fa-f]{0,6}$/.test(v)) {
             setBrandingForm({ ...brandingForm, primaryColor: v });
           }
         }}
         maxLength={7}
         className="eh-input w-32 px-3 py-2 border border-[var(--border)] bg-[var(--surface)] text-[var(--foreground)] rounded-lg focus:ring-2 focus:ring-[var(--primary-ink)] focus:border-transparent font-mono text-sm"
       />
       {/* Quick presets */}
       <div className="flex flex-wrap gap-1.5">
         {['#154C38', '#00E5A0', '#3B82F6', '#8B5CF6', '#EF4444', '#F59E0B', '#EC4899'].map(color => (
           <button
             key={color}
             onClick={() => setBrandingForm({ ...brandingForm, primaryColor: color })}
             className={`w-7 h-7 rounded-md border-2 transition ${brandingForm.primaryColor === color ? 'border-[var(--foreground)] scale-110' : 'border-[var(--border)] hover:scale-105'}`}
             style={{ backgroundColor: color }}
             title={color}
             aria-label={color}
             aria-pressed={brandingForm.primaryColor === color}
           />
         ))}
       </div>
     </div>
     <p className="mt-1 text-xs text-[var(--foreground-tertiary)]">
       Used as the accent color throughout the dashboard
     </p>
   </div>

   {/* Logo Upload */}
   <div>
     <label className="block text-sm font-semibold text-[var(--foreground-secondary)] mb-2">
       Logo
     </label>
     <div className="flex items-center gap-4">
       <div className="relative w-16 h-16 rounded-lg border-2 border-dashed border-[var(--border)] flex items-center justify-center overflow-hidden bg-[var(--background)]">
         {brandingForm.logoPreview ? (
           <img
             src={brandingForm.logoPreview}
             alt="Logo preview"
             className="w-full h-full object-contain p-1"
           />
         ) : (
           <Icon name="content" size="lg" className="text-[var(--foreground-tertiary)]" />
         )}
         {logoUploading && (
           <div className="absolute inset-0 bg-black/50 flex items-center justify-center">
             <div className="w-5 h-5 border-2 border-white border-t-transparent rounded-full animate-spin" />
           </div>
         )}
       </div>
       <div className="space-y-2">
         <div className="flex gap-2">
           <button
             onClick={() => logoInputRef.current?.click()}
             disabled={logoUploading}
             className="px-3 py-1.5 text-sm font-medium bg-[var(--background)] text-[var(--foreground-secondary)] border border-[var(--border)] rounded-lg hover:bg-[var(--surface-hover)] transition disabled:opacity-50"
           >
             {logoUploading ? 'Uploading...' : 'Upload Logo'}
           </button>
           {brandingForm.logoPreview && (
             <button
               onClick={() => setBrandingForm({ ...brandingForm, logoPreview: null })}
               className="px-3 py-1.5 text-sm font-medium text-[var(--error-ink)] border border-error-ink/30 rounded-lg hover:bg-error/10 transition"
             >
               Remove
             </button>
           )}
         </div>
         <p className="text-xs text-[var(--foreground-tertiary)]">
           PNG, JPEG, or WebP. Max 1MB. Recommended: 256x256px.
         </p>
         <input
           ref={logoInputRef}
           type="file"
           accept="image/png,image/jpeg,image/webp"
           onChange={handleLogoSelect}
           className="hidden"
         />
       </div>
     </div>
   </div>

   {/* Live Preview */}
   <div>
     <label className="block text-sm font-semibold text-[var(--foreground-secondary)] mb-2">
       Preview
     </label>
     <div className="p-4 rounded-lg border border-[var(--border)] bg-[var(--background)]">
       <div className="flex items-center gap-2">
         {brandingForm.logoPreview ? (
           <img src={brandingForm.logoPreview} alt="Preview" className="w-8 h-8 rounded-lg object-contain" />
         ) : (
           <div
             className="w-8 h-8 rounded-lg flex items-center justify-center"
             style={{ background: `linear-gradient(135deg, ${brandingForm.primaryColor}, #00B4D8)` }}
           >
             {/* Same panel, inverse pairing: this letter sits ON the fill, so it
                 takes the on-fill ink. White measured 1.65:1 on the unbranded
                 default and 1.36:1 on neon. RESIDUAL: the gradient's second stop
                 is a hardcoded cyan unrelated to the tenant, and for a DARK brand
                 no single ink clears both ends (ivory is 11.50 on navy and 2.14 on
                 the cyan; the dark ink is the reverse). The fix for that is the
                 stop, not the ink — it should read `secondaryColor`, which B5
                 already recorded as a functional bug. Left as recorded. */}
             <span
               className="font-bold text-lg"
               style={{ color: onFillInk(brandingForm.primaryColor) }}
             >
               {(brandingForm.companyName || 'V').charAt(0).toUpperCase()}
             </span>
           </div>
         )}
         {/* The preview is a promise about what the app will render, so the name
             resolves through the same derivation the app uses rather than the raw
             fill. Raw, the server's unbranded default measured 1.47:1 here and a
             neon brand 1.20:1; derived, the four matrix tenants are 4.52 / 11.75
             / 4.60 / 4.50 on this panel. The swatches and the hex field below
             keep showing the literal — those are the DATA. */}
         <span
           className="text-2xl font-bold"
           style={{ color: brandTextInk(brandingForm.primaryColor) }}
         >
           {brandingForm.companyName || 'Vizora'}
         </span>
       </div>
     </div>
   </div>

   <div className="flex justify-end">
     <button
       onClick={handleSaveBranding}
       disabled={brandingSaving}
       className="eh-btn-neon rounded-xl px-4 py-2 text-sm font-medium transition disabled:opacity-50"
     >
       {brandingSaving ? 'Saving...' : 'Save Branding'}
     </button>
   </div>
 </div>
 </div>

 {/* Display Settings */}
 <div className="eh-dash-card bg-[var(--surface)] rounded-lg shadow-md p-6">
 <h3 className="eh-dash-subtitle text-lg font-semibold text-[var(--foreground)] mb-4">Display Settings</h3>
 <div className="space-y-4">
 <div>
 <label htmlFor="settings-default-duration" className="block text-sm font-semibold text-[var(--foreground-secondary)] mb-2">
 Default Content Duration (seconds)
 </label>
 {/* An emptied field is NaN, not 0: it renders blank and validation
     rejects it on save. `Number` rather than `parseInt` so 1.5 is
     rejected instead of silently truncated to 1. */}
 <input
 id="settings-default-duration"
 type="number"
 min={DEFAULT_DURATION_MIN_SECONDS}
 max={DEFAULT_DURATION_MAX_SECONDS}
 step={1}
 value={Number.isNaN(settings.defaultDuration) ? '' : settings.defaultDuration}
 onChange={(e) => {
 setSettings({
 ...settings,
 defaultDuration: e.target.value === '' ? Number.NaN : Number(e.target.value),
 });
 if (defaultDurationError) setDefaultDurationError(null);
 }}
 aria-invalid={defaultDurationError ? true : undefined}
 aria-describedby={defaultDurationError ? 'settings-default-duration-help settings-default-duration-error' : 'settings-default-duration-help'}
 className={`eh-input w-full px-4 py-2 border border-[var(--border)] bg-[var(--surface)] text-[var(--foreground)] rounded-lg focus:ring-2 focus:ring-[var(--primary-ink)] focus:border-transparent ${defaultDurationError ? '!border-[var(--error-ink)]' : ''}`}
 />
 <p id="settings-default-duration-help" className="mt-2 text-xs text-[var(--foreground-tertiary)]">
 How long each piece of content displays by default ({DEFAULT_DURATION_MIN_SECONDS}–{DEFAULT_DURATION_MAX_SECONDS} seconds)
 </p>
 {defaultDurationError && (
 <p id="settings-default-duration-error" role="alert" className="mt-1 text-sm text-[var(--error-ink)]">
 {defaultDurationError}
 </p>
 )}
 </div>
 <div>
 <label htmlFor="settings-timezone" className="block text-sm font-semibold text-[var(--foreground-secondary)] mb-2">
 Timezone
 </label>
 <select
 id="settings-timezone"
 value={settings.timezone}
 onChange={(e) => setSettings({ ...settings, timezone: e.target.value })}
 className="eh-select w-full px-4 py-2 border border-[var(--border)] bg-[var(--surface)] text-[var(--foreground)] rounded-lg focus:ring-2 focus:ring-[var(--primary-ink)] focus:border-transparent"
 >
 <option value="America/New_York">Eastern Time (US & Canada)</option>
 <option value="America/Chicago">Central Time (US & Canada)</option>
 <option value="America/Denver">Mountain Time (US & Canada)</option>
 <option value="America/Los_Angeles">Pacific Time (US & Canada)</option>
 <option value="UTC">UTC</option>
 </select>
 </div>
 </div>
 </div>

 {/* Notification Settings */}
 <div className="eh-dash-card bg-[var(--surface)] rounded-lg shadow-md p-6">
 <h3 className="eh-dash-subtitle text-lg font-semibold text-[var(--foreground)] mb-4">Notifications</h3>
 <div className="space-y-4">
 <label className="flex items-center justify-between p-4 bg-[var(--background)] rounded-lg cursor-pointer hover:bg-[var(--surface-hover)] transition">
 <div>
 <div className="font-medium text-[var(--foreground)]">Email Notifications</div>
 <div className="text-sm text-[var(--foreground-secondary)]">
 Receive alerts about device status and content updates
 </div>
 </div>
 <input
 type="checkbox"
 checked={settings.notifications}
 onChange={(e) =>
 setSettings({ ...settings, notifications: e.target.checked })
 }
 className="w-5 h-5"
 />
 </label>
 </div>
 </div>

 {/* Team & Activity. Deliberately NOT titled "Organization": the organization
 settings card above already carries that h3, and two cards sharing a heading
 is ambiguous for anyone navigating by heading. */}
 <div className="eh-dash-card bg-[var(--surface)] rounded-lg shadow-md p-6">
 <h3 className="eh-dash-subtitle text-lg font-semibold text-[var(--foreground)] mb-4">Team &amp; Activity</h3>
 <div className="space-y-3">
 <Link
 href="/dashboard/settings/team"
 className="w-full px-4 py-3 text-sm bg-[var(--background)] text-[var(--foreground-secondary)] rounded-lg hover:bg-[var(--surface-hover)] transition font-medium text-left flex items-center gap-2"
 >
 <Icon name="users" size="md" className="text-[var(--foreground-secondary)]" />
 Team Members
 <span className="ml-auto text-[var(--foreground-tertiary)]">
 <Icon name="chevronRight" size="md" />
 </span>
 </Link>
 <Link
 href="/dashboard/settings/audit-log"
 className="w-full px-4 py-3 text-sm bg-[var(--background)] text-[var(--foreground-secondary)] rounded-lg hover:bg-[var(--surface-hover)] transition font-medium text-left flex items-center gap-2"
 >
 <Icon name="document" size="md" className="text-[var(--foreground-secondary)]" />
 Audit Log
 <span className="ml-auto text-[var(--foreground-tertiary)]">
 <Icon name="chevronRight" size="md" />
 </span>
 </Link>
 </div>
 </div>

 {/* Alerts */}
 <div className="eh-dash-card bg-[var(--surface)] rounded-lg shadow-md p-6">
 <h3 className="eh-dash-subtitle text-lg font-semibold text-[var(--foreground)] mb-4">Alerts</h3>
 <div className="space-y-3">
 <Link
 href="/dashboard/settings/alerts"
 className="w-full px-4 py-3 text-sm bg-[var(--background)] text-[var(--foreground-secondary)] rounded-lg hover:bg-[var(--surface-hover)] transition font-medium text-left flex items-center gap-2"
 >
 <Icon name="bell" size="md" className="text-[var(--foreground-secondary)]" />
 Alert Rules
 <span className="ml-auto text-[var(--foreground-tertiary)]">
 <Icon name="chevronRight" size="md" />
 </span>
 </Link>
 </div>
 </div>

 {/* Billing Settings */}
 <div className="eh-dash-card bg-[var(--surface)] rounded-lg shadow-md p-6">
 <h3 className="eh-dash-subtitle text-lg font-semibold text-[var(--foreground)] mb-4">Billing</h3>
 <div className="space-y-3">
 <Link
 href="/dashboard/settings/billing"
 className="w-full px-4 py-3 text-sm bg-[var(--background)] text-[var(--foreground-secondary)] rounded-lg hover:bg-[var(--surface-hover)] transition font-medium text-left flex items-center gap-2"
 >
 <Icon name="analytics" size="md" className="text-[var(--foreground-secondary)]" />
 Subscription & Billing
 <span className="ml-auto text-[var(--foreground-tertiary)]">
 <Icon name="chevronRight" size="md" />
 </span>
 </Link>
 </div>
 </div>

 {/* Feature Flags */}
 <div className="eh-dash-card bg-[var(--surface)] rounded-lg shadow-md p-6">
 <h3 className="eh-dash-subtitle text-lg font-semibold text-[var(--foreground)] mb-4">Features</h3>
 <div className="space-y-3">
 <Link
 href="/dashboard/settings/feature-flags"
 className="w-full px-4 py-3 text-sm bg-[var(--background)] text-[var(--foreground-secondary)] rounded-lg hover:bg-[var(--surface-hover)] transition font-medium text-left flex items-center gap-2"
 >
 <Icon name="settings" size="md" className="text-[var(--foreground-secondary)]" />
 Feature Flags
 <span className="ml-auto text-[var(--foreground-tertiary)]">
 <Icon name="chevronRight" size="md" />
 </span>
 </Link>
 </div>
 </div>

 {/* Developer Settings */}
 <div className="eh-dash-card bg-[var(--surface)] rounded-lg shadow-md p-6">
 <h3 className="eh-dash-subtitle text-lg font-semibold text-[var(--foreground)] mb-4">Developer</h3>
 <div className="space-y-3">
 <Link
 href="/dashboard/settings/api-keys"
 className="w-full px-4 py-3 text-sm bg-[var(--background)] text-[var(--foreground-secondary)] rounded-lg hover:bg-[var(--surface-hover)] transition font-medium text-left flex items-center gap-2"
 >
 <Icon name="key" size="md" className="text-[var(--foreground-secondary)]" />
 API Keys
 <span className="ml-auto text-[var(--foreground-tertiary)]">
 <Icon name="chevronRight" size="md" />
 </span>
 </Link>
 </div>
 </div>

 {/* Security */}
 <div className="eh-dash-card bg-[var(--surface)] rounded-lg shadow-md p-6">
 <h3 className="eh-dash-subtitle text-lg font-semibold text-[var(--foreground)] mb-4">Security</h3>
 <div className="space-y-3">
 <Link
 href="/dashboard/settings/security"
 className="w-full px-4 py-3 text-sm bg-[var(--background)] text-[var(--foreground-secondary)] rounded-lg hover:bg-[var(--surface-hover)] transition font-medium text-left flex items-center gap-2"
 >
 <Icon name="key" size="md" className="text-[var(--foreground-secondary)]" />
 Two-Factor Authentication
 <span className="ml-auto text-[var(--foreground-tertiary)]">
 <Icon name="chevronRight" size="md" />
 </span>
 </Link>
 </div>
 </div>

 {/* Account Actions */}
 <div className="eh-dash-card bg-[var(--surface)] rounded-lg shadow-md p-6">
 <h3 className="eh-dash-subtitle text-lg font-semibold text-[var(--foreground)] mb-4">Account</h3>
 <div className="space-y-3">
 <button
   onClick={() => setShowChangePasswordModal(true)}
   className="w-full px-4 py-3 text-sm bg-brand/5 text-[var(--primary-ink)] rounded-lg hover:bg-brand/10 transition font-medium text-left flex items-center gap-2"
 >
 <Icon name="settings" size="md" className="text-[var(--primary-ink)]" />
 Change Password
 </button>
 <button
   onClick={handleExportData}
   disabled={exporting}
   className="w-full px-4 py-3 text-sm bg-[var(--background)] text-[var(--foreground-secondary)] rounded-lg hover:bg-[var(--surface-hover)] transition font-medium text-left flex items-center gap-2 disabled:opacity-50"
 >
 <Icon name="download" size="md" className="text-[var(--foreground-secondary)]" />
 {exporting ? 'Exporting...' : 'Export My Data'}
 </button>
 <button
   onClick={() => setShowDeleteAccountModal(true)}
   className="w-full px-4 py-3 text-sm bg-error/10 text-[var(--error-ink)] rounded-lg hover:bg-error/20 transition font-medium text-left flex items-center gap-2"
 >
 <Icon name="warning" size="md" className="text-[var(--error-ink)]" />
 Delete Account
 </button>
 </div>
 </div>

 {/* Save Button */}
 <div className="flex items-center justify-end gap-4">
 {orgSettingsStatus === 'error' && (
   <p role="alert" id="settings-org-load-error" className="text-sm text-[var(--error-ink)]">
     Couldn&apos;t load your organization settings — reload to try again.
   </p>
 )}
 <button
   onClick={async () => {
     if (orgSettingsStatus !== 'loaded' || !settings.organizationId) {
       return;
     }
     const durationError = validateDefaultDuration(settings.defaultDuration);
     if (durationError) {
       setDefaultDurationError(durationError);
       toast.error(durationError);
       return;
     }
     setSaving(true);
     try {
       await apiClient.updateOrganization(settings.organizationId, {
         name: settings.organizationName,
         country: settings.country,
         settings: {
           defaultDuration: settings.defaultDuration,
           timezone: settings.timezone,
           notifications: settings.notifications,
         },
       });
       toast.success('Settings saved successfully');
     } catch (error: any) {
       toast.error(error.message || 'Failed to save settings');
     } finally {
       setSaving(false);
     }
   }}
   disabled={saving || orgSettingsStatus !== 'loaded'}
   aria-describedby={orgSettingsStatus === 'error' ? 'settings-org-load-error' : undefined}
   className="eh-btn-neon rounded-xl px-6 py-3 text-sm font-medium transition shadow-md disabled:opacity-50"
 >
   {saving ? 'Saving...' : 'Save Changes'}
 </button>
 </div>

 {/* Change Password Modal */}
 <Modal
   isOpen={showChangePasswordModal}
   onClose={() => {
     setShowChangePasswordModal(false);
     setPasswordForm({ currentPassword: '', newPassword: '', confirmPassword: '' });
   }}
   title="Change Password"
 >
   <form
     noValidate
     className="space-y-4"
     onSubmit={(event) => {
       event.preventDefault();
       if (!passwordSubmitDisabled) void handleChangePassword();
     }}
   >
     <div>
       <label className="block text-sm font-semibold text-[var(--foreground-secondary)] mb-1">Current Password</label>
       <input
         type="password"
         value={passwordForm.currentPassword}
         onChange={(e) => setPasswordForm({ ...passwordForm, currentPassword: e.target.value })}
         className="eh-input w-full px-4 py-2 border border-[var(--border)] bg-[var(--surface)] text-[var(--foreground)] rounded-lg focus:ring-2 focus:ring-[var(--primary-ink)] focus:border-transparent"
       />
     </div>
     <div>
       <label className="block text-sm font-semibold text-[var(--foreground-secondary)] mb-1">New Password</label>
       <input
         type="password"
         value={passwordForm.newPassword}
         onChange={(e) => setPasswordForm({ ...passwordForm, newPassword: e.target.value })}
         className="eh-input w-full px-4 py-2 border border-[var(--border)] bg-[var(--surface)] text-[var(--foreground)] rounded-lg focus:ring-2 focus:ring-[var(--primary-ink)] focus:border-transparent"
       />
     </div>
     <div>
       <label className="block text-sm font-semibold text-[var(--foreground-secondary)] mb-1">Confirm New Password</label>
       <input
         type="password"
         value={passwordForm.confirmPassword}
         onChange={(e) => setPasswordForm({ ...passwordForm, confirmPassword: e.target.value })}
         className="eh-input w-full px-4 py-2 border border-[var(--border)] bg-[var(--surface)] text-[var(--foreground)] rounded-lg focus:ring-2 focus:ring-[var(--primary-ink)] focus:border-transparent"
       />
     </div>
     <div className="flex justify-end gap-3 pt-4">
       <button
         type="button"
         onClick={() => {
           setShowChangePasswordModal(false);
           setPasswordForm({ currentPassword: '', newPassword: '', confirmPassword: '' });
         }}
         className="px-4 py-2 text-sm font-medium text-[var(--foreground-secondary)] bg-[var(--surface)] border border-[var(--border)] rounded-lg hover:bg-[var(--surface-hover)] transition"
       >
         Cancel
       </button>
       <button
         type="submit"
         disabled={passwordSubmitDisabled}
         className="eh-btn-neon rounded-xl px-4 py-2 text-sm font-medium transition disabled:opacity-50"
       >
         {passwordLoading ? 'Changing...' : 'Change Password'}
       </button>
     </div>
   </form>
 </Modal>
 {/* Delete Account Modal */}
 <Modal
   isOpen={showDeleteAccountModal}
   onClose={() => {
     setShowDeleteAccountModal(false);
     setDeleteForm({ password: '', confirmation: '' });
     setDeleteError('');
   }}
   title="Delete Account"
 >
   <form
     noValidate
     className="space-y-4"
     onSubmit={(event) => {
       event.preventDefault();
       if (!deleteSubmitDisabled) void handleDeleteAccount();
     }}
   >
     <div className="p-4 bg-error/10 border border-error-ink/30 rounded-lg">
       <p className="text-sm text-[var(--error-ink)] font-medium mb-2">
         This action is permanent and cannot be undone.
       </p>
       <ul className="text-sm text-[var(--error-ink)] list-disc list-inside space-y-1">
         <li>All your content, playlists, and schedules will be deleted</li>
         <li>All paired devices will be unpaired and removed</li>
         <li>Your organization will be permanently deleted if you are the sole admin</li>
         <li>Your account will be anonymized for audit purposes</li>
       </ul>
     </div>
     {deleteError && (
       <div className="p-3 bg-error/10 border border-error-ink/30 rounded-lg">
         <p className="text-sm text-[var(--error-ink)]">{deleteError}</p>
       </div>
     )}
     <div>
       <label className="block text-sm font-semibold text-[var(--foreground-secondary)] mb-1">
         Type <span className="font-mono font-bold text-[var(--error-ink)]">DELETE MY ACCOUNT</span> to confirm
       </label>
       <input
         type="text"
         value={deleteForm.confirmation}
         onChange={(e) => setDeleteForm({ ...deleteForm, confirmation: e.target.value })}
         placeholder="DELETE MY ACCOUNT"
         className="w-full px-4 py-2 border border-[var(--border)] bg-[var(--surface)] text-[var(--foreground)] rounded-lg focus:ring-2 focus:ring-[var(--error-ink)] focus:border-transparent"
       />
     </div>
     <div>
       <label className="block text-sm font-semibold text-[var(--foreground-secondary)] mb-1">Password</label>
       <input
         type="password"
         value={deleteForm.password}
         onChange={(e) => setDeleteForm({ ...deleteForm, password: e.target.value })}
         placeholder="Enter your password"
         className="w-full px-4 py-2 border border-[var(--border)] bg-[var(--surface)] text-[var(--foreground)] rounded-lg focus:ring-2 focus:ring-[var(--error-ink)] focus:border-transparent"
       />
     </div>
     <div className="flex justify-end gap-3 pt-4">
       <button
         type="button"
         onClick={() => {
           setShowDeleteAccountModal(false);
           setDeleteForm({ password: '', confirmation: '' });
           setDeleteError('');
         }}
         className="px-4 py-2 text-sm font-medium text-[var(--foreground-secondary)] bg-[var(--surface)] border border-[var(--border)] rounded-lg hover:bg-[var(--surface-hover)] transition"
       >
         Cancel
       </button>
       <button
         type="submit"
         disabled={deleteSubmitDisabled}
         className="px-4 py-2 text-sm font-medium bg-[var(--danger-solid)] text-white rounded-lg hover:bg-[var(--danger-solid-hover)] transition disabled:opacity-50 disabled:cursor-not-allowed"
       >
         {deleteLoading ? 'Deleting...' : 'Permanently Delete Account'}
       </button>
     </div>
   </form>
 </Modal>
 <toast.ToastContainer />
 </div>
 );
}
