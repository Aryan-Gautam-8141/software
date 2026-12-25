'use client';

import { useState } from 'react';
import { Lock, Mail, ShieldCheck, WifiOff } from 'lucide-react';
import { apiFetch, getApiUrl, setAuthSession, type AuthUser } from '@/lib/api';

interface LoginViewProps {
  onSuccess: (user: AuthUser) => void;
  onOfflineDemo: () => void;
}

export default function LoginView({ onSuccess, onOfflineDemo }: LoginViewProps) {
  const isDev = process.env.NODE_ENV !== 'production';
  const [email, setEmail] = useState(isDev ? 'admin@vandetrack.com' : '');
  const [password, setPassword] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setLoading(true);
    try {
      const res = await apiFetch<{ token: string; user: AuthUser }>('/api/auth/login', {
        method: 'POST',
        body: JSON.stringify({ email, password }),
      });
      setAuthSession(res.token, res.user);
      onSuccess(res.user);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to reach VandeTrack server');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="min-h-screen flex items-center justify-center bg-vt-bg px-4 py-8">
      <div className="w-full max-w-md bg-white dark:bg-[#131d18] rounded-3xl border border-vt-line shadow-xl overflow-hidden">
        <div className="bg-[#0e7a3d] text-white px-6 py-6 text-center">
          <div className="inline-flex items-center justify-center w-16 h-16 rounded-2xl bg-white p-1.5 shadow mb-3">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src="/images/vandetrack-logo.png" alt="VandeTrack" className="w-full h-full object-contain" />
          </div>
          <h1 className="font-display text-2xl font-extrabold tracking-tight">VandeTrack</h1>
          <p className="text-xs text-white/85 mt-1">AIS-140 · NavIC · GT06 Live GPS &amp; Fleet Platform</p>
        </div>

        <form onSubmit={handleSubmit} className="p-6 space-y-4">
          <div>
            <label htmlFor="vt-login-email" className="block text-xs font-bold text-vt-muted mb-1">
              Email Address
            </label>
            <div className="relative">
              <Mail className="w-4 h-4 text-vt-muted absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                id="vt-login-email"
                name="email"
                type="email"
                required
                autoComplete="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                className="w-full pl-9 pr-3 py-2.5 rounded-xl border border-vt-line bg-vt-surface text-sm outline-none focus:border-[#0e7a3d]"
                placeholder="admin@vandetrack.com"
              />
            </div>
          </div>

          <div>
            <label htmlFor="vt-login-password" className="block text-xs font-bold text-vt-muted mb-1">
              Password
            </label>
            <div className="relative">
              <Lock className="w-4 h-4 text-vt-muted absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                id="vt-login-password"
                name="password"
                type="password"
                required
                autoComplete="current-password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                className="w-full pl-9 pr-3 py-2.5 rounded-xl border border-vt-line bg-vt-surface text-sm outline-none focus:border-[#0e7a3d]"
                placeholder="Enter password"
              />
            </div>
          </div>

          {error && (
            <div className="text-xs text-red-700 dark:text-red-300 bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900 rounded-xl px-3 py-2">
              {error}
            </div>
          )}

          <button
            type="submit"
            disabled={loading}
            className="w-full py-2.5 rounded-xl bg-[#0e7a3d] hover:bg-[#0a5c2e] text-white font-bold text-sm transition disabled:opacity-60"
          >
            {loading ? 'Signing in...' : 'Sign In to VandeTrack'}
          </button>

          <div className="flex items-center justify-between gap-2 pt-2 border-t border-vt-line">
            {isDev ? (
              <button
                type="button"
                onClick={() => {
                  setEmail('admin@vandetrack.com');
                  setPassword('admin123');
                }}
                className="inline-flex items-center gap-1.5 text-[11px] font-semibold text-[#0e7a3d] hover:underline"
              >
                <ShieldCheck className="w-3.5 h-3.5" />
                Fill Local Dev Admin
              </button>
            ) : (
              <span className="text-[11px] text-vt-muted">Secure TLS Sign-In</span>
            )}

            <button
              type="button"
              onClick={onOfflineDemo}
              className="inline-flex items-center gap-1.5 text-[11px] font-semibold text-[#f2790d] hover:underline"
            >
              <WifiOff className="w-3.5 h-3.5" />
              Offline Demo Mode
            </button>
          </div>

          <p className="text-[11px] text-center text-vt-muted">
            API Endpoint: <code className="text-[10px]">{getApiUrl()}</code>
          </p>
        </form>
      </div>
    </div>
  );
}
