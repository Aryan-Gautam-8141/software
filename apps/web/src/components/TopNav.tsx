'use client';

import {
  Bell,
  Building2,
  CarFront,
  FileBarChart2,
  Map as MapIcon,
  Moon,
  Plus,
  Search,
  ShieldAlert,
  Sun,
  UserCheck,
  UserCircle,
  Waypoints,
} from 'lucide-react';
import type { LangKey, TabKey, UserMode } from '@/lib/types';
import { DICT } from '@/lib/i18n';

interface TopNavProps {
  activeTab: TabKey;
  onTab: (tab: TabKey) => void;
  lang: LangKey;
  onLang: (lang: LangKey) => void;
  mode: UserMode;
  onMode: (mode: UserMode) => void;
  dark: boolean;
  onToggleDark: () => void;
  unreadAlerts: number;
  onOpenSearch: () => void;
  onOpenAddVehicle: () => void;
  brandName: string;
  primaryColor: string;
  wsConnected?: boolean;
}

const BUSINESS_TABS: { key: TabKey; icon: React.ComponentType<{ className?: string }>; labelKey: string }[] = [
  { key: 'vehicles', icon: CarFront, labelKey: 'vehicles' },
  { key: 'map', icon: MapIcon, labelKey: 'map' },
  { key: 'reports', icon: FileBarChart2, labelKey: 'reports' },
  { key: 'alerts', icon: ShieldAlert, labelKey: 'alerts' },
  { key: 'drivers', icon: UserCheck, labelKey: 'drivers' },
  { key: 'geofences', icon: Waypoints, labelKey: 'geofences' },
  { key: 'dealer', icon: Building2, labelKey: 'dealer' },
  { key: 'account', icon: UserCircle, labelKey: 'account' },
];

const PERSONAL_TABS: { key: TabKey; icon: React.ComponentType<{ className?: string }>; labelKey: string }[] = [
  { key: 'vehicles', icon: CarFront, labelKey: 'vehicles' },
  { key: 'map', icon: MapIcon, labelKey: 'map' },
  { key: 'alerts', icon: ShieldAlert, labelKey: 'alerts' },
  { key: 'geofences', icon: Waypoints, labelKey: 'geofences' },
  { key: 'account', icon: UserCircle, labelKey: 'account' },
];

const MOBILE_BOTTOM_TABS: { key: TabKey; icon: React.ComponentType<{ className?: string }>; labelKey: string }[] = [
  { key: 'vehicles', icon: CarFront, labelKey: 'vehicles' },
  { key: 'map', icon: MapIcon, labelKey: 'map' },
  { key: 'alerts', icon: ShieldAlert, labelKey: 'alerts' },
  { key: 'reports', icon: FileBarChart2, labelKey: 'reports' },
  { key: 'account', icon: UserCircle, labelKey: 'account' },
];

export default function TopNav({
  activeTab,
  onTab,
  lang,
  onLang,
  mode,
  onMode,
  dark,
  onToggleDark,
  unreadAlerts,
  onOpenSearch,
  onOpenAddVehicle,
  brandName,
  wsConnected = true,
}: TopNavProps) {
  const t = DICT[lang];
  const tabs = mode === 'BUSINESS' ? BUSINESS_TABS : PERSONAL_TABS;

  return (
    <>
      {/* Desktop & Mobile Top Bar (Fleettrack 56px clean horizontal bar) */}
      <header className="no-print sticky top-0 z-[1000] h-14 overflow-x-clip border-b border-vt-line bg-vt-card shadow-sm">
        <div className="mx-auto flex h-full max-w-[1600px] items-center justify-between gap-2 px-2.5 sm:px-4">
          {/* Brand + inline live dot (zero overlap with content!) */}
          <div className="flex shrink-0 items-center gap-1.5">
            <button
              onClick={() => onTab('vehicles')}
              className="flex shrink-0 items-center gap-1.5 focus:outline-none"
              title={brandName}
            >
              <div className={`flex items-center rounded-lg px-1.5 py-0.5 ${dark ? 'bg-white/95' : ''}`}>
                <img
                  src="/images/vandetrack-logo.png"
                  alt={brandName}
                  className="h-7 w-auto object-contain"
                />
              </div>
              {brandName !== 'VandeTrack' && (
                <span className="hidden text-xs font-bold text-vt-green xl:inline">{brandName}</span>
              )}
            </button>
            <span
              title={wsConnected ? 'Live WebSocket Telemetry Connected' : 'Reconnecting'}
              className={`hidden items-center gap-1 rounded-full px-1.5 py-0.5 text-[9px] font-extrabold sm:inline-flex ${
                wsConnected ? 'bg-vt-greenSoft text-vt-green' : 'bg-vt-orangeSoft text-vt-orange'
              }`}
            >
              <span className={`h-1.5 w-1.5 rounded-full ${wsConnected ? 'animate-pulse bg-vt-green' : 'bg-vt-orange'}`} />
              {wsConnected ? 'LIVE' : '...'}
            </span>
          </div>

          {/* Desktop 8-Tab Horizontal Nav (Zero bloated sidebar, zero overflow at 1366px!) */}
          <nav className="hidden h-full items-center gap-0 lg:flex xl:gap-0.5" aria-label="Primary Navigation">
            {tabs.map((item) => {
              const Icon = item.icon;
              const active = activeTab === item.key;
              return (
                <button
                  key={item.key}
                  onClick={() => onTab(item.key)}
                  className={`relative flex h-full shrink-0 items-center gap-1 whitespace-nowrap px-2 text-[12px] font-semibold transition-colors xl:px-2.5 xl:text-[13px] ${
                    active ? 'text-vt-green' : 'text-vt-muted hover:text-vt-ink'
                  }`}
                >
                  <Icon className="h-3.5 w-3.5 xl:h-4 xl:w-4" />
                  <span>{t[item.labelKey] || item.labelKey}</span>
                  {item.key === 'alerts' && unreadAlerts > 0 && (
                    <span className="rounded-full bg-vt-orange px-1.5 text-[10px] font-bold text-white">
                      {unreadAlerts > 99 ? '99+' : unreadAlerts}
                    </span>
                  )}
                  {active && (
                    <span className="absolute bottom-0 left-1.5 right-1.5 h-[3px] rounded-t-full bg-vt-green" />
                  )}
                </button>
              );
            })}
          </nav>

          {/* Right Controls */}
          <div className="flex shrink-0 items-center gap-1 sm:gap-1.5">
            <button
              onClick={onOpenSearch}
              className="flex h-8 w-8 shrink-0 items-center justify-center gap-1.5 rounded-full border border-vt-line bg-vt-surface2 text-xs font-medium text-vt-muted transition hover:border-vt-green hover:text-vt-ink 2xl:w-auto 2xl:px-3"
              title="Quick Search (Ctrl+K)"
              aria-label="Quick Search"
            >
              <Search className="h-3.5 w-3.5" />
              <span className="hidden 2xl:inline">Ctrl+K</span>
            </button>

            {/* Business / Personal Segmented Toggle */}
            <div className="hidden shrink-0 rounded-full border border-vt-line bg-vt-surface2 p-0.5 sm:flex">
              {(['BUSINESS', 'PERSONAL'] as UserMode[]).map((m) => (
                <button
                  key={m}
                  onClick={() => onMode(m)}
                  className={`whitespace-nowrap rounded-full px-2 py-1 text-[10px] font-bold transition xl:text-[11px] ${
                    mode === m ? 'bg-vt-green text-white shadow-sm' : 'text-vt-muted hover:text-vt-ink'
                  }`}
                >
                  {m === 'BUSINESS' ? t.business : t.personal}
                </button>
              ))}
            </div>

            {/* Language Selector */}
            <select
              id="vt-lang-select"
              name="language"
              value={lang}
              onChange={(e) => onLang(e.target.value as LangKey)}
              aria-label="Language"
              className="h-8 shrink-0 rounded-full border border-vt-line bg-vt-surface2 px-1.5 text-[11px] font-bold text-vt-ink focus:border-vt-green focus:outline-none"
            >
              <option value="en">EN</option>
              <option value="hi">हिं</option>
              <option value="ta">த</option>
            </select>

            <button
              onClick={onToggleDark}
              className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full border border-vt-line bg-vt-surface2 text-vt-ink transition hover:border-vt-green"
              aria-label="Toggle theme"
              title="Light / Dark Mode"
            >
              {dark ? <Sun className="h-4 w-4 text-vt-orange" /> : <Moon className="h-4 w-4" />}
            </button>

            <button
              onClick={() => onTab('alerts')}
              className="relative flex h-8 w-8 shrink-0 items-center justify-center rounded-full border border-vt-line bg-vt-surface2 text-vt-ink transition hover:border-vt-orange lg:hidden"
              aria-label="Alerts"
            >
              <Bell className="h-4 w-4" />
              {unreadAlerts > 0 && (
                <span className="absolute -right-0.5 -top-0.5 flex h-4 min-w-[16px] items-center justify-center rounded-full bg-vt-orange px-1 text-[9px] font-bold text-white">
                  {unreadAlerts > 99 ? '99+' : unreadAlerts}
                </span>
              )}
            </button>

            <button
              onClick={onOpenAddVehicle}
              className="hidden h-8 shrink-0 items-center gap-1 whitespace-nowrap rounded-full bg-vt-orange px-2.5 text-[11px] font-bold text-white shadow-sm transition hover:bg-vt-orange2 sm:flex"
              title={t.addVehicle}
            >
              <Plus className="h-3.5 w-3.5" />
              <span className="hidden 2xl:inline">{t.addVehicle}</span>
              <span className="hidden xl:inline 2xl:hidden">Add</span>
            </button>
          </div>
        </div>
      </header>

      {/* Tablet Compact Secondary Pill Nav (md only, between 768px and 1024px) */}
      <div className="no-print hidden border-b border-vt-line bg-vt-card px-3 py-1.5 md:flex lg:hidden">
        <div className="no-scrollbar flex gap-1 overflow-x-auto">
          {tabs.map((item) => {
            const active = activeTab === item.key;
            return (
              <button
                key={item.key}
                onClick={() => onTab(item.key)}
                className={`whitespace-nowrap rounded-full px-3 py-1 text-xs font-semibold transition ${
                  active ? 'bg-vt-green text-white' : 'bg-vt-surface2 text-vt-muted'
                }`}
              >
                {t[item.labelKey] || item.labelKey}
              </button>
            );
          })}
        </div>
      </div>

      {/* Mobile Bottom Thumb-Friendly Navigation Bar (< 768px) */}
      <nav
        className="no-print pb-safe fixed bottom-0 left-0 right-0 z-[1000] flex items-stretch justify-around border-t border-vt-line bg-vt-card pt-1.5 shadow-[0_-4px_16px_rgba(16,32,26,0.06)] md:hidden"
        aria-label="Mobile Bottom Navigation"
      >
        {MOBILE_BOTTOM_TABS.map((item) => {
          const Icon = item.icon;
          const active = activeTab === item.key || (item.key === 'account' && (activeTab === 'dealer' || activeTab === 'drivers' || activeTab === 'geofences'));
          return (
            <button
              key={item.key}
              onClick={() => onTab(item.key)}
              className={`relative flex min-w-[60px] flex-col items-center gap-0.5 py-1 text-[10px] font-bold transition ${
                active ? 'text-vt-green' : 'text-vt-muted'
              }`}
            >
              <span
                className={`flex h-7 w-11 items-center justify-center rounded-full transition ${
                  active ? 'bg-vt-greenSoft' : ''
                }`}
              >
                <Icon className="h-[18px] w-[18px]" />
              </span>
              <span>{item.key === 'account' ? 'More' : t[item.labelKey]}</span>
              {item.key === 'alerts' && unreadAlerts > 0 && (
                <span className="absolute right-2.5 top-0.5 flex h-4 min-w-[16px] items-center justify-center rounded-full bg-vt-orange px-1 text-[9px] font-bold text-white">
                  {unreadAlerts}
                </span>
              )}
            </button>
          );
        })}
      </nav>
    </>
  );
}
