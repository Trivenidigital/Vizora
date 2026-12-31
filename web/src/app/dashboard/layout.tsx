'use client';

import VizoraMark from '@/components/VizoraMark';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { useState, useEffect } from 'react';
import { useAuth } from '@/lib/hooks/useAuth';
import { SocketProvider } from '@/lib/hooks/useSocket';
import Breadcrumbs from '@/components/Breadcrumbs';
import NotificationBell from '@/components/NotificationBell';
import { DeviceStatusProvider } from '@/lib/context/DeviceStatusContext';
import QueryProvider from '@/lib/providers/QueryProvider';
import LoadingSpinner from '@/components/LoadingSpinner';
import { NewLookNotice } from '@/components/NewLookNotice';
import { Icon } from '@/theme/icons';
import type { IconName } from '@/theme/icons';
import TrialBanner from '@/components/TrialBanner';
import EntitlementBanner from '@/components/EntitlementBanner';
import { SupportChatProvider } from '@/components/support/SupportChatProvider';
import { SupportChat } from '@/components/support/SupportChat';
import { useCustomization } from '@/components/providers/CustomizationProvider';
import CommandPaletteWrapper from '@/components/CommandPaletteWrapper';
import { SCHEDULES_ENABLED } from '@/lib/feature-flags';

const allNavigation: Array<{ name: string; href: string; icon: IconName; exactMatch?: boolean }> = [
  { name: 'Overview', href: '/dashboard', icon: 'overview', exactMatch: true },
  { name: 'Devices', href: '/dashboard/devices', icon: 'devices' },
  { name: 'Content', href: '/dashboard/content', icon: 'content' },
  { name: 'Templates', href: '/dashboard/templates', icon: 'grid' },
  { name: 'Widgets', href: '/dashboard/widgets', icon: 'widget' },
  { name: 'Layouts', href: '/dashboard/layouts', icon: 'layout' },
  { name: 'Playlists', href: '/dashboard/playlists', icon: 'playlists' },
  // Schedules hidden from nav while SCHEDULES_ENABLED is off (interim C-7 mitigation).
  { name: 'Schedules', href: '/dashboard/schedules', icon: 'schedules' },
  { name: 'Analytics', href: '/dashboard/analytics', icon: 'analytics' },
  { name: 'Settings', href: '/dashboard/settings', icon: 'settings' },
  { name: 'Help', href: '/dashboard/help', icon: 'help' },
];

// Schedules hidden from nav while SCHEDULES_ENABLED is off (interim C-7 mitigation).
const navigation = allNavigation.filter(
  (item) => SCHEDULES_ENABLED || item.href !== '/dashboard/schedules',
);

export default function DashboardLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  const pathname = usePathname();
  const router = useRouter();
  const { user, loading: authLoading, logout: handleLogoutAuth } = useAuth();
  const { brandConfig } = useCustomization();
  const brandName = brandConfig?.name || 'Vizora';
  const brandLogo = brandConfig?.logo;

  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [searchTarget, setSearchTarget] = useState<HTMLDivElement | null>(null);
  const [userMenuOpen, setUserMenuOpen] = useState(false);

  useEffect(() => {
    const desktop = window.matchMedia('(min-width: 1024px)');
    const close = () => setSidebarOpen(false);
    const escape = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        if (sidebarOpen) document.querySelector<HTMLButtonElement>('[aria-controls="dashboard-sidebar"]')?.focus();
        close();
        setUserMenuOpen(false);
      }
    };
    desktop.addEventListener('change', close);
    document.addEventListener('keydown', escape);
    return () => {
      desktop.removeEventListener('change', close);
      document.removeEventListener('keydown', escape);
    };
  }, [sidebarOpen]);

  const isActive = (item: typeof navigation[0]) => {
    if (item.exactMatch) {
      return pathname === item.href;
    }
    return pathname.startsWith(item.href);
  };

  const handleLogout = () => {
    handleLogoutAuth();
  };

  // Get user initials for avatar
  const getUserInitials = () => {
    if (user?.firstName && user?.lastName) {
      return (user.firstName[0] + user.lastName[0]).toUpperCase();
    }
    if (!user?.email) return 'U';
    const parts = user.email.split('@')[0].split('.');
    if (parts.length >= 2) {
      return (parts[0][0] + parts[1][0]).toUpperCase();
    }
    return user.email.substring(0, 2).toUpperCase();
  };

  const getUserDisplayName = () => {
    if (user?.firstName) {
      return user.lastName ? `${user.firstName} ${user.lastName}` : user.firstName;
    }
    return user?.email?.split('@')[0] || '';
  };

  // Editor route gets full viewport — no header/sidebar
  const isEditorRoute = pathname?.match(/\/dashboard\/templates\/[^/]+\/edit$/);
  if (isEditorRoute) {
    return (
      <SupportChatProvider>
        <SocketProvider user={user}>
          <QueryProvider>
            <DeviceStatusProvider user={user}>
              {authLoading ? (
                <div className="flex h-screen items-center justify-center">
                  <LoadingSpinner size="lg" />
                </div>
              ) : (
                children
              )}
              {/* Mounted in BOTH branches. The editor drops the header and
                  sidebar, but it was reachable by ⌘K before this component
                  moved off the root layout, and losing the shortcut there
                  would be a behaviour change this move did not intend. */}
              <CommandPaletteWrapper />
            </DeviceStatusProvider>
          </QueryProvider>
        </SocketProvider>
      </SupportChatProvider>
    );
  }

  return (
    <SupportChatProvider>
    <SocketProvider user={user}>
    <div className="vz-app min-h-screen">
      <header className="vz-topbar">
        <div>
          <div className="flex justify-between items-center h-16">
            <div className="flex items-center gap-4">
              <button
                type="button"
                onClick={() => setSidebarOpen(!sidebarOpen)}
                // A fixed name; aria-expanded carries the open/closed state.
                aria-label="Navigation menu"
                aria-expanded={sidebarOpen}
                aria-controls="dashboard-sidebar"
                className="p-2 rounded-md text-[var(--foreground-secondary)] hover:text-[var(--foreground)] hover:bg-[var(--surface-hover)] transition lg:hidden"
              >
                <svg
                  aria-hidden="true"
                  className="w-6 h-6"
                  fill="none"
                  stroke="currentColor"
                  viewBox="0 0 24 24"
                >
                  <path
                    strokeLinecap="round"
                    strokeLinejoin="round"
                    strokeWidth={2}
                    d="M4 6h16M4 12h16M4 18h16"
                  />
                </svg>
              </button>
              <Link href="/dashboard" className="vz-logo">
                {brandLogo ? <img src={brandLogo} alt="" className="w-8 h-8 object-contain" /> : <span data-brand-mark><VizoraMark /></span>}
                <h1 className="truncate">{brandName}</h1>
              </Link>
              <div ref={setSearchTarget} className="hidden md:block" />
            </div>
            <div className="flex items-center gap-4">
              <NotificationBell />
              {!authLoading && user && (
                <div className="relative">
                  <button
                    onClick={() => setUserMenuOpen(!userMenuOpen)}
                    aria-label="Account menu"
                    aria-expanded={userMenuOpen}
                    className="flex items-center gap-2 sm:px-2 py-2 rounded-lg hover:bg-[var(--surface-hover)] transition"
                  >
                    {user.avatarUrl ? (
                      <img
                        src={user.avatarUrl}
                        alt={`${user.email} avatar`}
                        className="w-8 h-8 rounded-full object-cover"
                      />
                    ) : (
                      <div
                        className="w-8 h-8 bg-[var(--primary)] rounded-full flex items-center justify-center"
                        aria-label={`${user.email} avatar`}
                      >
                        <span className="text-[var(--primary-contrast)] text-sm font-semibold">{getUserInitials()}</span>
                      </div>
                    )}
                    <div className="hidden md:block text-left">
                      <div className="text-sm font-medium text-[var(--foreground)]">{getUserDisplayName()}</div>
                      <div className="text-xs text-[var(--foreground-tertiary)]">{user.email}</div>
                    </div>
                    <svg className="w-4 h-4 text-[var(--foreground-tertiary)]" fill="currentColor" viewBox="0 0 20 20">
                      <path fillRule="evenodd" d="M5.293 7.293a1 1 0 011.414 0L10 10.586l3.293-3.293a1 1 0 111.414 1.414l-4 4a1 1 0 01-1.414 0l-4-4a1 1 0 010-1.414z" clipRule="evenodd" />
                    </svg>
                  </button>

                  {/* Dropdown Menu */}
                  {userMenuOpen && (
                    <>
                      <div
                        className="fixed inset-0 z-10"
                        onClick={() => setUserMenuOpen(false)}
                      />
                      <div className="absolute right-0 mt-2 w-56 eh-dash-card shadow-xl z-20 animate-[fadeIn_0.15s_ease-out]">
                        <div className="p-4 border-b border-[var(--border)]">
                          <div className="text-sm font-medium text-[var(--foreground)]">{getUserDisplayName()}</div>
                          <div className="text-xs text-[var(--foreground-tertiary)]">{user.email}</div>
                        </div>
                        <div className="py-2">
                          <button
                            onClick={() => {
                              setUserMenuOpen(false);
                              router.push('/dashboard/settings');
                            }}
                            className="w-full text-left px-4 py-2 text-sm text-[var(--foreground-secondary)] hover:bg-[var(--surface-hover)] transition flex items-center gap-2"
                          >
                            <Icon name="settings" size="md" className="text-[var(--foreground-tertiary)]" />
                            <span>Settings</span>
                          </button>
                          <button
                            onClick={() => {
                              setUserMenuOpen(false);
                              handleLogout();
                            }}
                            className="w-full text-left px-4 py-2 text-sm text-[var(--error-ink)] hover:bg-[var(--status-offline-bg)] transition flex items-center gap-2"
                          >
                            <Icon name="logout" size="md" className="text-[var(--error-ink)]" />
                            <span>Logout</span>
                          </button>
                        </div>
                      </div>
                    </>
                  )}
                </div>
              )}
            </div>
          </div>
        </div>
      </header>

      <div className="flex pt-16">
        <aside id="dashboard-sidebar" className={sidebarOpen ? 'vz-rail is-open' : 'vz-rail'}>
          <nav aria-label="Dashboard navigation">
            {navigation.map((item) => {
              const active = isActive(item);
              const group = item.name === 'Overview' ? 'Workspace' : item.name === 'Templates' ? 'Create' : item.name === 'Playlists' ? 'Publish' : item.name === 'Settings' ? 'Account' : null;
              return (
                <div key={item.name}>
                  {group && <p>{group}</p>}
                  <Link href={item.href} onClick={() => setSidebarOpen(false)} aria-current={active ? 'page' : undefined}>
                    <Icon name={item.icon} size="md" />
                    <span>{item.name}</span>
                  </Link>
                </div>
              );
            })}
          </nav>
          <Link className="vz-rail-link" href="/dashboard/devices/pair" onClick={()=>setSidebarOpen(false)}>
            <Icon name="add" size="md" /> Pair device
          </Link>
        </aside>
        {/* Overlay for mobile */}
        {sidebarOpen && (
          <div
            className="fixed inset-0 top-16 bg-black/50 backdrop-blur-sm z-30 lg:hidden"
            onClick={() => setSidebarOpen(false)}
          />
        )}

        {/* Main content */}
        {authLoading ? (
          <div className="flex-1 flex items-center justify-center">
            <LoadingSpinner size="lg" />
          </div>
        ) : (
          <QueryProvider>
            <DeviceStatusProvider user={user}>
              <main id="main-content" className="vz-main">
                <EntitlementBanner />
                <TrialBanner />
                <div className="vz-body">
                  <NewLookNotice />
                  <Breadcrumbs />
                  <div className="animate-[fadeIn_0.2s_ease-out] space-y-0">
                    {children}
                  </div>
                </div>
              </main>
            </DeviceStatusProvider>
          </QueryProvider>
        )}
      </div>

      {/* Command palette + its ⌘K hint. Mounted on the authenticated shell
          rather than the root layout — every command it offers is a
          `/dashboard/*` navigation, so it has nothing to do on a public page.
          See the note in app/layout.tsx. */}
      <CommandPaletteWrapper searchTarget={searchTarget} />

      {/* Support Chat Widget */}
      <SupportChat />

    </div>
    </SocketProvider>
    </SupportChatProvider>
  );
}
