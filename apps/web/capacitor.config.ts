import type { CapacitorConfig } from '@capacitor/cli';

// Production release builds default to HTTPS with cleartext disabled.
// For local LAN dev builds only, pass CAP_SERVER_SCHEME=http CAP_ALLOW_CLEARTEXT=true.
const serverScheme = process.env.CAP_SERVER_SCHEME === 'http' ? 'http' : 'https';
const allowCleartext = process.env.CAP_ALLOW_CLEARTEXT === 'true';

const config: CapacitorConfig = {
  appId: 'com.vandetrack.app',
  appName: 'VandeTrack',
  webDir: 'out',
  server: {
    androidScheme: serverScheme,
    cleartext: allowCleartext,
  },
  android: {
    allowMixedContent: allowCleartext,
  },
};

export default config;
