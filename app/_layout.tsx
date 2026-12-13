import { useEffect } from 'react';
import { StatusBar } from 'expo-status-bar';
import { Stack, useRouter, useSegments } from 'expo-router';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import * as SplashScreen from 'expo-splash-screen';
import { useAuth } from '@/hooks/useAuth';
import { useSubscription } from '@/hooks/useSubscription';
import { configureRevenueCat } from '@/lib/revenueCat';

// Keep splash visible while we initialise
SplashScreen.preventAutoHideAsync();

// Configure RevenueCat once at module load — before any component renders.
// This is a synchronous call that sets up the SDK; actual network calls happen
// lazily when offerings or customer info are first requested.
configureRevenueCat();

export default function RootLayout() {
  const { initialized, session, isGuest, isPasswordRecovery, initialize } = useAuth();
  const { checkStatus } = useSubscription();
  const router = useRouter();
  const segments = useSegments();

  // Run once on mount
  useEffect(() => {
    initialize();
  }, []);

  // Guard routing once auth state is known
  useEffect(() => {
    if (!initialized) return;

    const inAuthGroup = segments[0] === '(auth)';
    const onResetPassword = segments[0] === '(auth)' && (segments as string[])[1] === 'reset-password';

    // If a PASSWORD_RECOVERY event fired, the user must be on the
    // reset-password screen. Route there regardless of current location.
    if (isPasswordRecovery) {
      if (!onResetPassword) {
        router.replace('/(auth)/reset-password');
      }
      SplashScreen.hideAsync();
      return;
    }

    if (session) {
      // Load subscription data
      checkStatus(session.user.id);
      if (inAuthGroup) {
        router.replace('/(tabs)');
      }
    } else if (isGuest) {
      // Guest mode: allowed into the app (read-only browsing, gated features)
      if (inAuthGroup) {
        router.replace('/(tabs)');
      }
    } else {
      if (!inAuthGroup) {
        router.replace('/(auth)/login');
      }
    }

    SplashScreen.hideAsync();
  }, [initialized, session, isGuest, isPasswordRecovery]);

  return (
    <SafeAreaProvider>
      <StatusBar style="light" />
      <Stack
        screenOptions={{
          headerStyle: { backgroundColor: '#0F0F0F' },
          headerTintColor: '#FFFFFF',
          contentStyle: { backgroundColor: '#0F0F0F' },
          headerShown: false,
        }}
      >
        <Stack.Screen name="(auth)" options={{ headerShown: false }} />
        <Stack.Screen name="(tabs)" options={{ headerShown: false }} />
        <Stack.Screen
          name="(auth)/forgot-password"
          options={{ headerShown: true, title: 'Forgot Password', headerBackTitle: 'Sign In' }}
        />
        <Stack.Screen
          name="(auth)/reset-password"
          options={{ headerShown: false }}
        />
        <Stack.Screen
          name="roast-card"
          options={{ headerShown: true, title: 'Roast Card', headerBackTitle: 'Back' }}
        />
        <Stack.Screen
          name="paywall"
          options={{ headerShown: true, title: 'Upgrade to Pro', headerBackTitle: 'Back' }}
        />
        <Stack.Screen
          name="admin/index"
          options={{ headerShown: true, title: 'Admin Dashboard', headerBackTitle: 'Back' }}
        />
        {/* OAuth callback — web only; handles Google PKCE code exchange */}
        <Stack.Screen
          name="auth/callback"
          options={{ headerShown: false }}
        />
      </Stack>
    </SafeAreaProvider>
  );
}
