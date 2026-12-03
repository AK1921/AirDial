import type { CapacitorConfig } from '@capacitor/cli';

const config: CapacitorConfig = {
  appId: 'org.vmn.mesh',
  appName: 'AirDial',
  webDir: 'dist',
  android: {
    path: '../android',
    allowMixedContent: false,
  },
  server: {
    androidScheme: 'https',
  },
};

export default config;

