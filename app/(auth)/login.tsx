import { useState } from 'react';
import {
  View,
  Text,
  TextInput,
  TouchableOpacity,
  StyleSheet,
  ScrollView,
  ActivityIndicator,
  KeyboardAvoidingView,
  Platform,
} from 'react-native';
import { Link, useRouter } from 'expo-router';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useAuth } from '@/hooks/useAuth';
import GoogleSignInButton from '@/components/GoogleSignInButton';

export default function LoginScreen() {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [localError, setLocalError] = useState<string | null>(null);
  const [googleLoading, setGoogleLoading] = useState(false);
  const { signIn, signInWithGoogle, continueAsGuest, loading } = useAuth();
  const router = useRouter();

  const handleSignIn = async () => {
    setLocalError(null);
    if (!email.trim() || !password) {
      setLocalError('Please enter your email and password.');
      return;
    }
    const { error } = await signIn(email.trim().toLowerCase(), password);
    if (error) {
      setLocalError(error);
    } else {
      router.replace('/(tabs)');
    }
  };

  const handleGoogleSignIn = async () => {
    setLocalError(null);
    setGoogleLoading(true);
    try {
      const { error } = await signInWithGoogle();
      if (error) {
        setLocalError(error);
      }
      // On success: web redirects away; native triggers onAuthStateChange →
      // _layout.tsx routes to (tabs) automatically.
    } finally {
      setGoogleLoading(false);
    }
  };

  const handleGuest = () => {
    continueAsGuest();
    router.replace('/(tabs)');
  };

  const isAnyLoading = loading || googleLoading;

  return (
    <SafeAreaView style={styles.safe}>
      <KeyboardAvoidingView
        style={styles.flex}
        behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
      >
        <ScrollView
          contentContainerStyle={styles.container}
          keyboardShouldPersistTaps="handled"
        >
          {/* Brand */}
          <View style={styles.brand}>
            <Text style={styles.brandEmoji}>🔥</Text>
            <Text style={styles.brandTitle}>Roast Me AI</Text>
            <Text style={styles.brandSubtitle}>Comedy that hurts so good</Text>
          </View>

          {/* Form */}
          <View style={styles.form}>
            <Text style={styles.label}>Email</Text>
            <TextInput
              style={styles.input}
              placeholder="you@example.com"
              placeholderTextColor="#9CA3AF"
              value={email}
              onChangeText={setEmail}
              keyboardType="email-address"
              autoCapitalize="none"
              autoCorrect={false}
              autoComplete="email"
            />

            <Text style={styles.label}>Password</Text>
            <TextInput
              style={styles.input}
              placeholder="••••••••"
              placeholderTextColor="#9CA3AF"
              value={password}
              onChangeText={setPassword}
              secureTextEntry
              autoCapitalize="none"
              autoComplete="password"
            />

            {localError && (
              <View style={styles.errorBox}>
                <Text style={styles.errorText}>{localError}</Text>
              </View>
            )}

            <TouchableOpacity
              style={[styles.btn, styles.btnPrimary, isAnyLoading && styles.btnDisabled]}
              onPress={handleSignIn}
              disabled={isAnyLoading}
              accessibilityRole="button"
              accessibilityLabel="Sign in"
            >
              {loading && !googleLoading ? (
                <ActivityIndicator color="#FFFFFF" />
              ) : (
                <Text style={styles.btnPrimaryText}>Sign In</Text>
              )}
            </TouchableOpacity>

            <TouchableOpacity
              style={styles.forgotBtn}
              onPress={() => router.push('/(auth)/forgot-password')}
              accessibilityRole="link"
              accessibilityLabel="Forgot password"
            >
              <Text style={styles.forgotText}>Forgot password?</Text>
            </TouchableOpacity>

            {/* Divider */}
            <View style={styles.dividerRow}>
              <View style={styles.dividerLine} />
              <Text style={styles.dividerText}>or</Text>
              <View style={styles.dividerLine} />
            </View>

            {/* Google Sign-In */}
            <GoogleSignInButton
              onPress={handleGoogleSignIn}
              loading={googleLoading}
              disabled={isAnyLoading && !googleLoading}
            />

            <TouchableOpacity
              style={[styles.btn, styles.btnGuest, isAnyLoading && styles.btnDisabled]}
              onPress={handleGuest}
              disabled={isAnyLoading}
              accessibilityRole="button"
              accessibilityLabel="Continue as guest"
            >
              <Text style={styles.btnGuestText}>Continue as Guest</Text>
            </TouchableOpacity>
          </View>

          {/* Footer */}
          <View style={styles.footer}>
            <Text style={styles.footerText}>Don't have an account? </Text>
            <Link href="/(auth)/register" asChild>
              <TouchableOpacity>
                <Text style={styles.footerLink}>Sign Up</Text>
              </TouchableOpacity>
            </Link>
          </View>
        </ScrollView>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: '#0F0F0F' },
  flex: { flex: 1 },
  container: {
    flexGrow: 1,
    paddingHorizontal: 24,
    paddingTop: 48,
    paddingBottom: 32,
    justifyContent: 'center',
  },
  brand: { alignItems: 'center', marginBottom: 48 },
  brandEmoji: { fontSize: 64 },
  brandTitle: { fontSize: 32, fontWeight: '800', color: '#FFFFFF', marginTop: 8 },
  brandSubtitle: { fontSize: 14, color: '#9CA3AF', marginTop: 4 },
  form: { width: '100%' },
  label: { fontSize: 13, fontWeight: '600', color: '#9CA3AF', marginBottom: 6, marginTop: 16 },
  input: {
    backgroundColor: '#1A1A1A',
    color: '#FFFFFF',
    borderRadius: 10,
    paddingHorizontal: 14,
    paddingVertical: 13,
    fontSize: 15,
    borderWidth: 1,
    borderColor: '#2D2D2D',
  },
  errorBox: {
    marginTop: 12,
    backgroundColor: '#3A1515',
    borderRadius: 8,
    padding: 12,
    borderLeftWidth: 3,
    borderLeftColor: '#FF4444',
  },
  errorText: { color: '#FF8888', fontSize: 14 },
  btn: {
    borderRadius: 10,
    paddingVertical: 14,
    alignItems: 'center',
    marginTop: 16,
  },
  btnPrimary: { backgroundColor: '#FF6B2B' },
  btnPrimaryText: { color: '#FFFFFF', fontWeight: '700', fontSize: 16 },
  btnDisabled: { opacity: 0.6 },
  btnGuest: { backgroundColor: 'transparent', borderWidth: 1, borderColor: '#3D3D3D' },
  btnGuestText: { color: '#9CA3AF', fontWeight: '600', fontSize: 15 },
  forgotBtn: { alignItems: 'center', marginTop: 12, paddingVertical: 4 },
  forgotText: { color: '#FF6B2B', fontSize: 14, fontWeight: '600' },
  dividerRow: { flexDirection: 'row', alignItems: 'center', marginVertical: 20, gap: 10 },
  dividerLine: { flex: 1, height: 1, backgroundColor: '#2D2D2D' },
  dividerText: { color: '#6B7280', fontSize: 13 },
  footer: { flexDirection: 'row', justifyContent: 'center', marginTop: 32 },
  footerText: { color: '#9CA3AF', fontSize: 14 },
  footerLink: { color: '#FF6B2B', fontWeight: '700', fontSize: 14 },
});
