/**
 * GoogleSignInButton
 *
 * Renders a "Continue with Google" button in Roast Me AI branding.
 * Shows a loading spinner while auth is in progress.
 * Calls onPress which should invoke useAuth().signInWithGoogle().
 *
 * Does NOT trigger sign-in itself — the parent screen owns the loading state
 * so it can coordinate with other sign-in methods and prevent double-taps.
 */

import { TouchableOpacity, Text, View, ActivityIndicator, StyleSheet } from 'react-native';

interface GoogleSignInButtonProps {
  onPress: () => void;
  loading?: boolean;
  disabled?: boolean;
}

export default function GoogleSignInButton({
  onPress,
  loading = false,
  disabled = false,
}: GoogleSignInButtonProps) {
  return (
    <TouchableOpacity
      style={[styles.btn, (disabled || loading) && styles.btnDisabled]}
      onPress={onPress}
      disabled={disabled || loading}
      accessibilityRole="button"
      accessibilityLabel="Continue with Google"
      accessibilityState={{ disabled: disabled || loading }}
    >
      {loading ? (
        <ActivityIndicator color="#1F1F1F" size="small" />
      ) : (
        <View style={styles.inner}>
          {/* Google "G" logo using coloured text — no image dependency */}
          <Text style={styles.gLogo}>G</Text>
          <Text style={styles.label}>Continue with Google</Text>
        </View>
      )}
    </TouchableOpacity>
  );
}

const styles = StyleSheet.create({
  btn: {
    backgroundColor: '#FFFFFF',
    borderRadius: 10,
    paddingVertical: 13,
    paddingHorizontal: 16,
    alignItems: 'center',
    justifyContent: 'center',
    minHeight: 48,
    borderWidth: 1,
    borderColor: '#E0E0E0',
  },
  btnDisabled: { opacity: 0.55 },
  inner: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  // Approximate Google "G" with the standard Google blue
  gLogo: {
    fontSize: 18,
    fontWeight: '700',
    color: '#4285F4',
    width: 20,
    textAlign: 'center',
  },
  label: {
    color: '#1F1F1F',
    fontSize: 15,
    fontWeight: '600',
  },
});
