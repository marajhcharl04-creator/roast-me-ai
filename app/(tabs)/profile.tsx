import { useState, useEffect } from 'react';
import {
  View,
  Text,
  StyleSheet,
  ScrollView,
  TouchableOpacity,
  Alert,
  ActivityIndicator,
  TextInput,
  Modal,
  KeyboardAvoidingView,
  Platform,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useRouter } from 'expo-router';
import { useAuth } from '@/hooks/useAuth';
import { useSubscription } from '@/hooks/useSubscription';
import { useRoast } from '@/hooks/useRoast';
import { supabase } from '@/lib/supabase';
export default function ProfileScreen() {
  const { user, profile, signOut, loading: authLoading, loadProfile } = useAuth();
  const { isPro, credits, subscription, downgradeToFree } = useSubscription();
  const { roasts, loadHistory } = useRoast();
  const [loggingOut, setLoggingOut] = useState(false);
  const [battlesWon, setBattlesWon] = useState(0);
  // Edit profile modal state
  const [editModalVisible, setEditModalVisible] = useState(false);
  const [editDisplayName, setEditDisplayName] = useState('');
  const [savingProfile, setSavingProfile] = useState(false);
  const router = useRouter();

  // Load history so roasts.length is accurate even when navigating
  // directly to Profile without visiting Home or History first (C4).
  useEffect(() => {
    if (user) loadHistory(user.id);
  }, [user?.id]);

  // Real battles-won count from completed battles where this user is the winner
  useEffect(() => {
    if (!user) return;
    (async () => {
      try {
        const { count, error } = await supabase
          .from('roast_battles')
          .select('id', { count: 'exact', head: true })
          .eq('status', 'completed')
          .eq('winner_id', user.id);
        if (error) throw error;
        setBattlesWon(count ?? 0);
      } catch (err) {
        console.warn('[Profile] battles-won query failed:', err);
        setBattlesWon(0);
      }
    })();
  }, [user?.id]);

  const handleEditProfile = () => {
    setEditDisplayName(profile?.display_name ?? profile?.username ?? '');
    setEditModalVisible(true);
  };

  const handleSaveProfile = async () => {
    const trimmed = editDisplayName.trim();
    if (!trimmed || trimmed.length < 1) {
      Alert.alert('Invalid Name', 'Display name cannot be empty.');
      return;
    }
    if (trimmed.length > 50) {
      Alert.alert('Too Long', 'Display name must be 50 characters or fewer.');
      return;
    }
    setSavingProfile(true);
    try {
      const { error } = await supabase
        .from('profiles')
        .update({ display_name: trimmed })
        .eq('id', user!.id);
      if (error) throw error;
      setEditModalVisible(false);
      await loadProfile(user!.id);
      Alert.alert('Saved', 'Your display name has been updated.');
    } catch (err) {
      Alert.alert('Error', err instanceof Error ? err.message : 'Could not save profile.');
    } finally {
      setSavingProfile(false);
    }
  };

  if (!user) {    return (
      <SafeAreaView style={styles.safe} edges={['top']}>
        <View style={styles.guestWrap}>
          <Text style={styles.guestEmoji}>👤</Text>
          <Text style={styles.guestTitle}>Not signed in</Text>
          <TouchableOpacity style={styles.signInBtn} onPress={() => router.push('/(auth)/login')}>
            <Text style={styles.signInBtnText}>Sign In</Text>
          </TouchableOpacity>
        </View>
      </SafeAreaView>
    );
  }

  const initials = (profile?.display_name ?? profile?.username ?? user.email ?? '?')
    .slice(0, 2)
    .toUpperCase();

  const handleSignOut = () => {
    Alert.alert('Sign Out', 'Are you sure you want to sign out?', [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Sign Out',
        style: 'destructive',
        onPress: async () => {
          setLoggingOut(true);
          await signOut();
          setLoggingOut(false);
          router.replace('/(auth)/login');
        },
      },
    ]);
  };

  const handleDeleteAccount = () => {
    Alert.alert(
      '⚠️ Delete Account',
      'This permanently deletes your account, all roasts, and subscription data. This cannot be undone.',
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Delete Forever',
          style: 'destructive',
          onPress: async () => {
            try {
              const { data: sessionData } = await supabase.auth.getSession();
              const token = sessionData.session?.access_token;
              if (!token) throw new Error('Not authenticated');

              const supabaseUrl = process.env.EXPO_PUBLIC_SUPABASE_URL as string;
              const res = await fetch(`${supabaseUrl}/functions/v1/delete-account`, {
                method: 'POST',
                headers: {
                  Authorization: `Bearer ${token}`,
                  'Content-Type': 'application/json',
                },
              });

              if (!res.ok) {
                const body: { error?: string } = await res.json().catch(() => ({}));
                throw new Error(body.error ?? `Deletion failed (${res.status})`);
              }

              await supabase.auth.signOut();
              Alert.alert('Account Deleted', 'Your account and all data have been removed.');
              router.replace('/(auth)/login');
            } catch (err) {
              Alert.alert(
                'Error',
                err instanceof Error
                  ? err.message
                  : 'Could not fully delete your account. Please contact support@roastmeai.app',
              );
            }
          },
        },
      ],
    );
  };

  return (
    <SafeAreaView style={styles.safe} edges={['top']}>
      <ScrollView contentContainerStyle={styles.content}>
        {/* Avatar + name */}
        <View style={styles.avatarSection}>
          <View style={styles.avatarCircle}>
            <Text style={styles.avatarInitials}>{initials}</Text>
          </View>
          <Text style={styles.username}>@{profile?.username ?? 'user'}</Text>
          <Text style={styles.email}>{user.email}</Text>
          <View style={[styles.subBadge, isPro ? styles.subBadgePro : styles.subBadgeFree]}>
            <Text style={[styles.subBadgeText, isPro ? styles.subBadgeTextPro : styles.subBadgeTextFree]}>
              {isPro ? '✨ Pro' : '🆓 Free'}
            </Text>
          </View>
        </View>

        {/* Stats */}
        <View style={styles.statsRow}>
          <View style={styles.statItem}>
            <Text style={styles.statValue}>{roasts.length}</Text>
            <Text style={styles.statLabel}>Roasts</Text>
          </View>
          <View style={styles.statDivider} />
          <View style={styles.statItem}>
            <Text style={styles.statValue}>{battlesWon}</Text>
            <Text style={styles.statLabel}>Battles Won</Text>
          </View>
          <View style={styles.statDivider} />
          <View style={styles.statItem}>
            <Text style={styles.statValue}>{credits}</Text>
            <Text style={styles.statLabel}>Credits</Text>
          </View>
        </View>

        {/* Credit reset */}
        {subscription?.credits_reset_at && (
          <View style={styles.resetInfo}>
            <Text style={styles.resetText}>
              🔄 Credits reset on{' '}
              {new Date(subscription.credits_reset_at).toLocaleDateString('en-ZA', {
                month: 'long',
                day: 'numeric',
              })}
            </Text>
          </View>
        )}

        {/* Admin shortcut */}
        {profile?.is_admin && (
          <TouchableOpacity
            style={styles.adminBtn}
            onPress={() => router.push('/admin')}
          >
            <Text style={styles.adminBtnText}>🛡️ Admin Dashboard</Text>
          </TouchableOpacity>
        )}

        {/* Menu */}
        <View style={styles.menuSection}>
          <Text style={styles.menuSectionTitle}>Account</Text>
          <MenuButton
            emoji="✏️"
            label="Edit Profile"
            onPress={handleEditProfile}
          />
          <MenuButton
            emoji="💎"
            label={isPro ? 'Manage Subscription' : 'Upgrade to Pro'}
            onPress={() => {
              if (isPro) {
                Alert.alert(
                  'Manage Subscription',
                  'Your Pro subscription renews monthly. Cancel anytime via Google Play / web payment settings.\n\nFor testing: tap "Cancel Test Subscription" to revert to Free.',
                  [
                    { text: 'Keep Pro', style: 'cancel' },
                    {
                      text: 'Cancel Test Subscription',
                      style: 'destructive',
                      onPress: async () => {
                        const { error } = await downgradeToFree(user.id);
                        if (error) Alert.alert('Error', error);
                        else Alert.alert('Subscription Cancelled', 'You have been moved to the Free plan.');
                      },
                    },
                  ],
                );
              } else {
                router.push('/paywall');
              }
            }}
            accent
          />
          <MenuButton
            emoji="📜"
            label="Roast History"
            onPress={() => router.push('/(tabs)/history')}
          />
          <MenuButton
            emoji="⚙️"
            label="Account Settings"
            onPress={() =>
              Alert.alert('Coming Soon', 'Settings will be available in the next update.')
            }
          />
        </View>

        {/* Sign out */}
        <TouchableOpacity
          style={[styles.signOutBtn, loggingOut && styles.btnDisabled]}
          onPress={handleSignOut}
          disabled={loggingOut}
        >
          {loggingOut ? (
            <ActivityIndicator color="#FFFFFF" size="small" />
          ) : (
            <Text style={styles.signOutText}>Sign Out</Text>
          )}
        </TouchableOpacity>

        {/* Danger zone */}
        <View style={styles.dangerZone}>
          <Text style={styles.dangerTitle}>Danger Zone</Text>
          <TouchableOpacity style={styles.deleteBtn} onPress={handleDeleteAccount}>
            <Text style={styles.deleteBtnText}>Delete Account</Text>
          </TouchableOpacity>
        </View>
      </ScrollView>

      {/* ─── Edit Profile Modal ─────────────────────────────────────────────── */}
      <Modal
        visible={editModalVisible}
        animationType="slide"
        transparent
        onRequestClose={() => setEditModalVisible(false)}
      >
        <KeyboardAvoidingView
          behavior={Platform.OS === 'ios' ? 'padding' : 'height'}
          style={styles.modalOverlay}
        >
          <View style={styles.modalSheet}>
            <Text style={styles.modalTitle}>Edit Profile</Text>
            <Text style={styles.modalLabel}>Display Name</Text>
            <TextInput
              style={styles.modalInput}
              value={editDisplayName}
              onChangeText={setEditDisplayName}
              placeholder="Your display name"
              placeholderTextColor="#9CA3AF"
              maxLength={50}
              autoFocus
            />
            <View style={styles.modalActions}>
              <TouchableOpacity
                style={styles.modalCancelBtn}
                onPress={() => setEditModalVisible(false)}
                disabled={savingProfile}
              >
                <Text style={styles.modalCancelText}>Cancel</Text>
              </TouchableOpacity>
              <TouchableOpacity
                style={[styles.modalSaveBtn, savingProfile && styles.btnDisabled]}
                onPress={handleSaveProfile}
                disabled={savingProfile}
              >
                {savingProfile
                  ? <ActivityIndicator color="#fff" size="small" />
                  : <Text style={styles.modalSaveText}>Save</Text>}
              </TouchableOpacity>
            </View>
          </View>
        </KeyboardAvoidingView>
      </Modal>
    </SafeAreaView>
  );
}

function MenuButton({
  emoji,
  label,
  onPress,
  accent = false,
}: {
  emoji: string;
  label: string;
  onPress: () => void;
  accent?: boolean;
}) {
  return (
    <TouchableOpacity style={styles.menuBtn} onPress={onPress}>
      <Text style={styles.menuBtnEmoji}>{emoji}</Text>
      <Text style={[styles.menuBtnLabel, accent && styles.menuBtnLabelAccent]}>{label}</Text>
      <Text style={styles.menuBtnArrow}>›</Text>
    </TouchableOpacity>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: '#0F0F0F' },
  content: { padding: 24, paddingBottom: 60 },
  guestWrap: { flex: 1, alignItems: 'center', justifyContent: 'center', padding: 32 },
  guestEmoji: { fontSize: 56, marginBottom: 12 },
  guestTitle: { color: '#FFFFFF', fontSize: 20, fontWeight: '700', marginBottom: 20 },
  signInBtn: { backgroundColor: '#FF6B2B', borderRadius: 12, paddingVertical: 13, paddingHorizontal: 36 },
  signInBtnText: { color: '#FFFFFF', fontWeight: '700', fontSize: 16 },
  avatarSection: { alignItems: 'center', marginBottom: 24 },
  avatarCircle: {
    width: 88,
    height: 88,
    borderRadius: 44,
    backgroundColor: '#FF6B2B',
    alignItems: 'center',
    justifyContent: 'center',
    marginBottom: 12,
  },
  avatarInitials: { color: '#FFFFFF', fontSize: 32, fontWeight: '800' },
  username: { color: '#FFFFFF', fontSize: 20, fontWeight: '700' },
  email: { color: '#9CA3AF', fontSize: 13, marginTop: 2 },
  subBadge: { borderRadius: 20, paddingHorizontal: 16, paddingVertical: 5, marginTop: 10 },
  subBadgePro: { backgroundColor: '#3B1F8C' },
  subBadgeFree: { backgroundColor: '#1A1A1A', borderWidth: 1, borderColor: '#3D3D3D' },
  subBadgeText: { fontWeight: '700', fontSize: 13 },
  subBadgeTextPro: { color: '#C4B5FD' },
  subBadgeTextFree: { color: '#9CA3AF' },
  statsRow: {
    flexDirection: 'row',
    backgroundColor: '#1A1A1A',
    borderRadius: 14,
    padding: 20,
    marginBottom: 16,
    borderWidth: 1,
    borderColor: '#2D2D2D',
  },
  statItem: { flex: 1, alignItems: 'center' },
  statValue: { color: '#FFFFFF', fontSize: 24, fontWeight: '800' },
  statLabel: { color: '#9CA3AF', fontSize: 12, marginTop: 4 },
  statDivider: { width: 1, backgroundColor: '#2D2D2D' },
  resetInfo: {
    backgroundColor: '#1A1A1A',
    borderRadius: 10,
    padding: 12,
    marginBottom: 16,
    borderWidth: 1,
    borderColor: '#2D2D2D',
  },
  resetText: { color: '#9CA3AF', fontSize: 13, textAlign: 'center' },
  adminBtn: {
    backgroundColor: '#8B5CF6',
    borderRadius: 12,
    padding: 14,
    alignItems: 'center',
    marginBottom: 16,
  },
  adminBtnText: { color: '#FFFFFF', fontWeight: '700', fontSize: 15 },
  menuSection: { marginBottom: 20 },
  menuSectionTitle: { color: '#6B7280', fontSize: 12, fontWeight: '700', textTransform: 'uppercase', letterSpacing: 0.8, marginBottom: 8 },
  menuBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    backgroundColor: '#1A1A1A',
    borderRadius: 12,
    paddingVertical: 14,
    paddingHorizontal: 16,
    marginBottom: 2,
    gap: 12,
  },
  menuBtnEmoji: { fontSize: 20, width: 28 },
  menuBtnLabel: { flex: 1, color: '#FFFFFF', fontSize: 15, fontWeight: '500' },
  menuBtnLabelAccent: { color: '#FF6B2B', fontWeight: '700' },
  menuBtnArrow: { color: '#6B7280', fontSize: 20 },
  signOutBtn: {
    backgroundColor: '#1A1A1A',
    borderRadius: 12,
    paddingVertical: 14,
    alignItems: 'center',
    marginBottom: 32,
    borderWidth: 1,
    borderColor: '#3D3D3D',
  },
  signOutText: { color: '#9CA3AF', fontWeight: '600', fontSize: 15 },
  btnDisabled: { opacity: 0.6 },
  dangerZone: {
    borderTopWidth: 1,
    borderTopColor: '#3D1515',
    paddingTop: 20,
  },
  dangerTitle: { color: '#FF4444', fontSize: 12, fontWeight: '700', textTransform: 'uppercase', marginBottom: 10 },
  deleteBtn: {
    backgroundColor: '#1A0A0A',
    borderRadius: 10,
    paddingVertical: 13,
    alignItems: 'center',
    borderWidth: 1,
    borderColor: '#FF4444',
  },
  deleteBtnText: { color: '#FF4444', fontWeight: '700', fontSize: 14 },
  // Edit profile modal
  modalOverlay: {
    flex: 1,
    justifyContent: 'flex-end',
    backgroundColor: 'rgba(0,0,0,0.6)',
  },
  modalSheet: {
    backgroundColor: '#1A1A1A',
    borderTopLeftRadius: 20,
    borderTopRightRadius: 20,
    padding: 24,
    paddingBottom: 40,
    gap: 12,
  },
  modalTitle: { color: '#FFFFFF', fontSize: 18, fontWeight: '800', marginBottom: 4 },
  modalLabel: { color: '#9CA3AF', fontSize: 13, fontWeight: '600' },
  modalInput: {
    backgroundColor: '#0F0F0F',
    borderRadius: 10,
    paddingHorizontal: 14,
    paddingVertical: 13,
    color: '#FFFFFF',
    fontSize: 15,
    borderWidth: 1,
    borderColor: '#3D3D3D',
  },
  modalActions: { flexDirection: 'row', gap: 10, marginTop: 8 },
  modalCancelBtn: {
    flex: 1,
    backgroundColor: '#2D2D2D',
    borderRadius: 10,
    paddingVertical: 13,
    alignItems: 'center',
  },
  modalCancelText: { color: '#9CA3AF', fontWeight: '600', fontSize: 15 },
  modalSaveBtn: {
    flex: 1,
    backgroundColor: '#FF6B2B',
    borderRadius: 10,
    paddingVertical: 13,
    alignItems: 'center',
  },
  modalSaveText: { color: '#FFFFFF', fontWeight: '700', fontSize: 15 },
});
