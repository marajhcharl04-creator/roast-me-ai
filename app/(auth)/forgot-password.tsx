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
import { useRouter } from 'expo-router';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useAuth } from '@/hooks/useAuth';

export default function ForgotPasswordScreen() {
  const [email, setEmail] = useState('');
  const [submitted, setSubmitted] = useState(false);
  const [localError, setLocalError] = useState<string | null>(null);
  const { resetPasswordForEmail, loading } = useAuth();
  const router = useRouter();

  const handleReset = async () => {
    setLocalError(null);

    // Client-side validation — do not reveal whether the email exists
    if (!email.trim()) {
      setLocalError('Please enter your email address.');
      return;
    }
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())) {
      setLocalError('Please enter a valid email address.');
      return;
    }

    // Always call Supabase even if the email is unknown — Supabase does not
    // reveal whether an account exists (the response is always success).
    // We show the same confirmation regardless of the result.
    await resetPasswordForEmail(email.trim().toLowerCase());
    // Show confirmation regardless of server result to prevent email enumeration
    setSubmitted(true);
  };

  if (submitted) {
    return (
      <SafeAreaView style={styles.safe}>
        <View style={styles.confirmContainer}>
          <Text style={styles.confirmEmoji}>📧</Text>
          <Text style={styles.confirmTitle}>Check your email</Text>
          <Text style={styles.confirmText}>
            If an account exists for{' '}
            <Text style={styles.confirmEmail}>{email}</Text>
            {', '}we sent a password reset link. Check your inbox and spam folder.
          </Text>
          <Text style={styles.confirmNote}>
            The link expires in 24 hours.
          </Text>
          <TouchableOpacity
            style={[styles.btn, styles.btnPrimary]}
            onPress={() => router.replace('/(auth)/login')}
            accessibilityRole="button"
          >
            <Text style={styles.btnPrimaryText}>Back to Sign In</Text>
          </TouchableOpacity>
          <TouchableOpacity
            style={styles.resendBtn}
            onPress={() => setSubmitted(false)}
            accessibilityRole="button"
          >
            <Text style={styles.resendText}>Send again</Text>
          </TouchableOpacity>
        </View>
      </SafeAreaView>
    );
  }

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
          <TouchableOpacity
            style={styles.backRow}
            onPress={() => router.back()}
            accessibilityRole="button"
            accessibilityLabel="Go back"
          >
            <Text style={styles.backText}>← Back to Sign In</Text>
          </TouchableOpacity>

          <View style={styles.header}>
            <Text style={styles.title}>Forgot Password?</Text>
            <Text style={styles.subtitle}>
              Enter your email and we'll send you a reset link.
            </Text>
          </View>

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
              autoFocus
            />

            {localError && (
              <View style={styles.errorBox}>
                <Text style={styles.errorText}>{localError}</Text>
              </View>
            )}

            <TouchableOpacity
              style={[styles.btn, styles.btnPrimary, loading && styles.btnDisabled]}
              onPress={handleReset}
              disabled={loading}
              accessibilityRole="button"
              accessibilityLabel="Send reset link"
            >
              {loading ? (
                <ActivityIndicator color="#FFFFFF" />
              ) : (
                <Text style={styles.btnPrimaryText}>Send Reset Link</Text>
              )}
            </TouchableOpacity>
          </View>
        </ScrollView>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: '#0F0F0F' },
  flex: { flex: 1 },
  container: { flexGrow: 1, paddingHorizontal: 24, paddingTop: 20, paddingBottom: 32 },
  backRow: { marginBottom: 24 },
  backText: { color: '#9CA3AF', fontSize: 14 },
  header: { marginBottom: 32 },
  title: { fontSize: 28, fontWeight: '800', color: '#FFFFFF' },
  subtitle: { fontSize: 14, color: '#9CA3AF', marginTop: 6, lineHeight: 20 },
  form: { width: '100%' },
  label: { fontSize: 13, fontWeight: '600', color: '#9CA3AF', marginBottom: 6 },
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
  btn: { borderRadius: 10, paddingVertical: 14, alignItems: 'center', marginTop: 20 },
  btnPrimary: { backgroundColor: '#FF6B2B' },
  btnPrimaryText: { color: '#FFFFFF', fontWeight: '700', fontSize: 16 },
  btnDisabled: { opacity: 0.6 },
  // Confirmation state
  confirmContainer: { flex: 1, alignItems: 'center', justifyContent: 'center', padding: 32 },
  confirmEmoji: { fontSize: 56, marginBottom: 16 },
  confirmTitle: { fontSize: 26, fontWeight: '800', color: '#FFFFFF', marginBottom: 12 },
  confirmText: {
    fontSize: 15,
    color: '#9CA3AF',
    textAlign: 'center',
    lineHeight: 22,
    marginBottom: 10,
  },
  confirmEmail: { color: '#FFFFFF', fontWeight: '600' },
  confirmNote: { fontSize: 13, color: '#6B7280', marginBottom: 32 },
  resendBtn: { marginTop: 16, paddingVertical: 8 },
  resendText: { color: '#FF6B2B', fontSize: 14, fontWeight: '600' },
});
