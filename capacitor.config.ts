import type { CapacitorConfig } from '@capacitor/cli';

const config: CapacitorConfig = {
  appId: 'com.survivalisland.world',
  appName: 'Survival Island',
  webDir: 'dist',
  android: {
    backgroundColor: '#020617',
    allowMixedContent: false,
    webContentsDebuggingEnabled: true,
  },
};

export default config;
