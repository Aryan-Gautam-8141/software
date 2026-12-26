'use client';

/**
 * Native Capacitor 7 bridge helpers for the VandeTrack Android APK.
 * Safely degrades to standard browser APIs on desktop/mobile web.
 */
export function isCapacitorNative(): boolean {
  if (typeof window === 'undefined') return false;
  const win = window as unknown as { Capacitor?: { isNativePlatform?: () => boolean } };
  return Boolean(win.Capacitor?.isNativePlatform?.());
}

/** Register Android hardware Back button handler; returns cleanup function */
export async function registerAndroidBackButton(onBack: () => boolean): Promise<() => void> {
  if (!isCapacitorNative()) return () => {};
  try {
    const { App } = await import('@capacitor/app');
    const listener = await App.addListener('backButton', ({ canGoBack }) => {
      const handled = onBack();
      if (!handled && !canGoBack) {
        void App.minimizeApp();
      }
    });
    return () => {
      void listener.remove();
    };
  } catch {
    return () => {};
  }
}

/** Save CSV/text report and open native Share sheet on Android APK, or trigger browser download on web */
export async function exportTextFile(filename: string, content: string, mimeType = 'text/csv;charset=utf-8') {
  if (isCapacitorNative()) {
    try {
      const { Filesystem, Directory, Encoding } = await import('@capacitor/filesystem');
      const { Share } = await import('@capacitor/share');
      const saved = await Filesystem.writeFile({
        path: filename,
        data: content,
        directory: Directory.Cache,
        encoding: Encoding.UTF8,
      });
      await Share.share({
        title: filename,
        text: `VandeTrack Report: ${filename}`,
        url: saved.uri,
        dialogTitle: 'Export VandeTrack Report',
      });
      return true;
    } catch {
      // Fall through to web download
    }
  }
  const blob = new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
  return true;
}

/**
 * Safely registers native FCM push notifications when running inside a Capacitor APK
 * that has @capacitor/push-notifications + google-services.json configured.
 * Returns `{ supported, reason }` honestly without throwing in web or unsigned builds.
 */
export async function registerNativePushNotifications(
  onToken: (token: string) => void | Promise<void>
): Promise<{ supported: boolean; reason?: string }> {
  if (!isCapacitorNative()) {
    return { supported: false, reason: 'Web browser (WebSocket alerts active)' };
  }
  const win = window as unknown as {
    Capacitor?: {
      Plugins?: {
        PushNotifications?: {
          requestPermissions: () => Promise<{ receive: string }>;
          register: () => Promise<void>;
          addListener: (event: string, cb: (data: { value?: string }) => void) => Promise<void>;
        };
      };
    };
  };
  const push = win.Capacitor?.Plugins?.PushNotifications;
  if (!push) {
    return {
      supported: false,
      reason: 'Install @capacitor/push-notifications and add android/app/google-services.json to enable FCM.',
    };
  }
  try {
    const perm = await push.requestPermissions();
    if (perm.receive !== 'granted') {
      return { supported: false, reason: 'Notification permission denied by user.' };
    }
    await push.addListener('registration', (tokenData) => {
      if (tokenData?.value) void onToken(tokenData.value);
    });
    await push.register();
    return { supported: true };
  } catch (err) {
    return {
      supported: false,
      reason: err instanceof Error ? err.message : 'FCM registration failed',
    };
  }
}
