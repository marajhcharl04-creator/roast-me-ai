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
    // versionCode is managed remotely by EAS (eas.json: appVersionSource = "remote").
    // The local value here is ignored by EAS builds and can cause confusion;
    // it only appears in the manifest via expo-constants for local dev runs.
    // Current remote versionCode: 3 (set via EAS — matches the next Play upload).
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
    'expo-media-library',
    // expo-build-properties injects the Google Play Billing library into the
    // Android native build so react-native-purchases can link against it.
    // react-native-purchases v9.x uses purchases-hybrid-common 17.x →
    // purchases-android 9.x → Google Play Billing Library 8.0.0.
    [
      'expo-build-properties',
      {
        android: {
          // Sonatype snapshots repo previously required for v8.x pre-releases.
          // Retained for safety; no longer strictly needed for v9.x stable releases.
          extraMavenRepos: ['https://oss.sonatype.org/content/repositories/snapshots'],
        },
      },
    ],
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
    // ─── Google Sign-In (Firebase-free path) ────────────────────────────────
    // The plugin's "without Firebase" path is triggered by passing any options.
    // It makes ZERO Android modifications — Android config is handled entirely
    // at runtime via GoogleSignin.configure({ webClientId }) in useAuth.ts.
    //
    // iosUrlScheme is required by the plugin's validateOptions() even when
    // building Android only. Its value is written only to iOS Info.plist and
    // has no effect on Android builds.
    //
    // Format: com.googleusercontent.apps.<REVERSED_WEB_CLIENT_ID>
    // The value below derives from the Web OAuth client ID in the original
    // GCP project (project number 124856067103):
    // 124856067103-kulknglva4nqmoqvv4h1aslnq23ni703.apps.googleusercontent.com
    //
    // ⚠️  BEFORE ANY iOS BUILD: replace this with the reversed iOS OAuth client
    //     ID from your Google Cloud Console iOS credentials — it will differ from
    //     the web client's reversed form.
    [
      '@react-native-google-signin/google-signin',
      {
        iosUrlScheme: 'com.googleusercontent.apps.124856067103-kulknglva4nqmoqvv4h1aslnq23ni703',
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
