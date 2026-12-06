export default {
  name: 'Roast Me AI',
  slug: 'roastme-ai',
  owner: 'kyle0404s-team',
  version: '1.0.0',
  orientation: 'portrait',
  icon: './assets/icon.png',
  scheme: 'roastmeai',
  userInterfaceStyle: 'dark',
  splash: {
    image: './assets/splash.png',
    resizeMode: 'contain',
    backgroundColor: '#0F0F0F',
  },
  android: {
    package: 'com.roastmeai.app',
    versionCode: 1,
    adaptiveIcon: {
      foregroundImage: './assets/adaptive-icon.png',
      backgroundColor: '#0F0F0F',
    },
    permissions: [
      'CAMERA',
      'READ_EXTERNAL_STORAGE',
      'WRITE_EXTERNAL_STORAGE',
      'INTERNET',
    ],
  },
  web: {
    bundler: 'metro',
    favicon: './assets/favicon.png',
    // Allow Expo Router to handle all routes as a SPA
    output: 'static',
  },
  plugins: [
    'expo-router',
    'expo-secure-store',
    [
      'expo-camera',
      { cameraPermission: 'Allow Roast Me AI to access your camera to take roast photos.' },
    ],
    [
      'expo-image-picker',
      {
        photosPermission: 'Allow Roast Me AI to access your photo library to upload roast photos.',
        cameraPermission: 'Allow Roast Me AI to use your camera to take roast photos.',
      },
    ],
  ],
  experiments: {
    typedRoutes: true,
  },
  extra: {
    supabaseUrl: process.env.EXPO_PUBLIC_SUPABASE_URL,
    supabaseAnonKey: process.env.EXPO_PUBLIC_SUPABASE_ANON_KEY,
    eas: {
      projectId: '19c157f1-1a2f-44ac-b526-e85d87279fef',
    },
  },
};
