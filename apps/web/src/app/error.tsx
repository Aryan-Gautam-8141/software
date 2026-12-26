'use client';

import { useEffect } from 'react';
import { AlertTriangle, RotateCcw } from 'lucide-react';

export default function AppError({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  useEffect(() => {
    console.error('[VandeTrack UI Error]', error);
  }, [error]);

  return (
    <div className="flex min-h-screen items-center justify-center bg-vt-bg px-4">
      <div className="vt-card w-full max-w-md space-y-4 p-6 text-center shadow-lg">
        <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-2xl bg-red-100 text-red-600 dark:bg-red-950/50 dark:text-red-300">
          <AlertTriangle className="h-6 w-6" />
        </div>
        <div>
          <h1 className="font-display text-lg font-bold text-vt-ink">Something went wrong</h1>
          <p className="mt-1 text-xs text-vt-muted">
            VandeTrack caught an unexpected interface error. Your live fleet data and GPS tracking remain safe on the server.
          </p>
        </div>
        <div className="flex items-center justify-center gap-2">
          <button
            type="button"
            onClick={reset}
            className="inline-flex items-center gap-1.5 rounded-full bg-vt-green px-5 py-2 text-xs font-bold text-white hover:bg-[#0a5c2e]"
          >
            <RotateCcw className="h-3.5 w-3.5" /> Try Again
          </button>
          <button
            type="button"
            onClick={() => window.location.reload()}
            className="rounded-full border border-vt-line bg-vt-card px-4 py-2 text-xs font-bold text-vt-ink"
          >
            Reload App
          </button>
        </div>
      </div>
    </div>
  );
}
