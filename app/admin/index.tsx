import { useEffect, useState, useCallback } from 'react';
import {
  View,
  Text,
  StyleSheet,
  ScrollView,
  TouchableOpacity,
  TextInput,
  Alert,
  ActivityIndicator,
  FlatList,
  Switch,
  RefreshControl,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useRouter } from 'expo-router';
import { supabase } from '@/lib/supabase';
import { useAuth } from '@/hooks/useAuth';
import { PRO_PRICE_ZAR, PRO_MONTHLY_CREDITS } from '@/lib/constants';
import type { AdminStats, AdminUser, Report } from '@/lib/types';

export default function AdminDashboard() {
  const { profile } = useAuth();
  const router = useRouter();

  const [stats, setStats] = useState<AdminStats | null>(null);
  const [users, setUsers] = useState<AdminUser[]>([]);
  const [reports, setReports] = useState<Report[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [searchQuery, setSearchQuery] = useState('');
  const [error, setError] = useState<string | null>(null);

  // Guard: only admins
  useEffect(() => {
    if (!profile?.is_admin) {
      Alert.alert('Access Denied', 'Admin area is restricted.', [
        { text: 'OK', onPress: () => router.back() },
      ]);
    }
  }, [profile]);

  const loadData = useCallback(async () => {
    if (!profile?.is_admin) return;
    setError(null);
    try {
      const [
        { data: profilesData, error: profErr },
        { data: subsData, error: subsErr },
        { data: roastsData, error: roastsErr },
        { data: reportsData, error: reportsErr },
      ] = await Promise.all([
        supabase.from('profiles').select('*').order('created_at', { ascending: false }),
        supabase.from('subscriptions').select('*'),
        supabase.from('roasts').select('id, user_id').limit(1000),
        supabase
          .from('reports')
          .select('*')
          .eq('status', 'pending')
          .order('created_at', { ascending: false }),
      ]);

      if (profErr) throw profErr;
      if (subsErr) throw subsErr;
      if (reportsErr) throw reportsErr;

      const proSubs = (subsData ?? []).filter(
        (s: { status: string }) => s.status === 'pro'
      );

      setStats({
        total_users: profilesData?.length ?? 0,
        active_subscriptions: proSubs.length,
        total_roasts: roastsData?.length ?? 0,
        revenue_estimate_zar: proSubs.length * PRO_PRICE_ZAR,
      });

      // Map users
      const mappedUsers: AdminUser[] = (profilesData ?? []).map((p: Record<string, unknown>) => {
        const sub = (subsData ?? []).find(
          (s: { user_id: string }) => s.user_id === p.id
        ) as { status: string; credits_remaining: number } | undefined;
        const roastCount = (roastsData ?? []).filter(
          (r: { user_id: string }) => r.user_id === p.id
        ).length;
        return {
          id: p.id as string,
          email: (p.email as string) ?? '',
          username: (p.username as string) ?? '',
          subscription_status: (sub?.status as 'free' | 'pro' | 'cancelled') ?? 'free',
          credits_remaining: sub?.credits_remaining ?? 0,
          roast_count: roastCount,
          is_banned: (p.is_banned as boolean) ?? false,
          created_at: p.created_at as string,
        };
      });
      setUsers(mappedUsers);
      setReports((reportsData ?? []) as Report[]);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load admin data.');
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, [profile?.is_admin]);

  useEffect(() => {
    loadData();
  }, [loadData]);

  const onRefresh = () => {
    setRefreshing(true);
    loadData();
  };

  const handleBanToggle = async (adminUser: AdminUser) => {
    Alert.alert(
      `${adminUser.is_banned ? 'Unban' : 'Ban'} @${adminUser.username}`,
      adminUser.is_banned
        ? 'This will re-enable the account.'
        : 'This will ban the account. The user will no longer be able to sign in.',
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: adminUser.is_banned ? 'Unban' : 'Ban',
          style: adminUser.is_banned ? 'default' : 'destructive',
          onPress: async () => {
            try {
              const { error } = await supabase
                .from('profiles')
                .update({ is_banned: !adminUser.is_banned })
                .eq('id', adminUser.id);
              if (error) throw error;
              setUsers((prev) =>
                prev.map((u) =>
                  u.id === adminUser.id ? { ...u, is_banned: !adminUser.is_banned } : u
                )
              );
            } catch (err) {
              Alert.alert('Error', 'Failed to update ban status.');
            }
          },
        },
      ]
    );
  };

  const handleDismissReport = async (reportId: string, newStatus: 'reviewed' | 'dismissed' = 'dismissed') => {
    try {
      const { error } = await supabase
        .from('reports')
        .update({ status: newStatus })
        .eq('id', reportId);
      if (error) throw error;
      setReports((prev) => prev.filter((r) => r.id !== reportId));
    } catch (err) {
      Alert.alert('Error', 'Failed to update report.');
    }
  };

  const filteredUsers = users.filter(
    (u) =>
      u.username.toLowerCase().includes(searchQuery.toLowerCase()) ||
      u.email.toLowerCase().includes(searchQuery.toLowerCase())
  );

  if (!profile?.is_admin) {
    return (
      <SafeAreaView style={styles.safe}>
        <View style={styles.centerWrap}>
          <Text style={styles.deniedText}>🛡️ Admin access only</Text>
        </View>
      </SafeAreaView>
    );
  }

  if (loading) {
    return (
      <SafeAreaView style={styles.safe}>
        <View style={styles.centerWrap}>
          <ActivityIndicator color="#FF6B2B" size="large" />
          <Text style={styles.loadingText}>Loading admin data…</Text>
        </View>
      </SafeAreaView>
    );
  }

  return (
    <SafeAreaView style={styles.safe} edges={['top']}>
      <ScrollView
        contentContainerStyle={styles.content}
        refreshControl={
          <RefreshControl refreshing={refreshing} onRefresh={onRefresh} tintColor="#FF6B2B" />
        }
      >
        <Text style={styles.title}>🛡️ Admin Dashboard</Text>

        {error && (
          <View style={styles.errorBox}>
            <Text style={styles.errorText}>{error}</Text>
          </View>
        )}

        {/* Stats */}
        {stats && (
          <View style={styles.statsGrid}>
            <StatCard label="Total Users" value={stats.total_users} emoji="👤" />
            <StatCard label="Pro Subs" value={stats.active_subscriptions} emoji="✨" />
            <StatCard label="Total Roasts" value={stats.total_roasts} emoji="🔥" />
            <StatCard
              label="Revenue Est."
              value={`R${stats.revenue_estimate_zar.toLocaleString()}`}
              emoji="💰"
            />
          </View>
        )}

        {/* AI Usage note */}
        <View style={styles.usageCard}>
          <Text style={styles.usageTitle}>📊 AI Usage</Text>
          <Text style={styles.usageNote}>
            Detailed AI token usage and cost breakdown is logged in the{' '}
            <Text style={styles.usageCode}>usage_records</Text> table.
            {'\n'}Query Supabase directly or add a chart component in the next iteration.
          </Text>
        </View>

        {/* Reports */}
        <Text style={styles.sectionTitle}>
          🚨 Pending Reports ({reports.length})
        </Text>
        {reports.length === 0 ? (
          <View style={styles.emptyCard}>
            <Text style={styles.emptyText}>No pending reports</Text>
          </View>
        ) : (
          reports.map((r) => (
            <View key={r.id} style={styles.reportCard}>
              <Text style={styles.reportReason}>{r.reason}</Text>
              <Text style={styles.reportDate}>
                {new Date(r.created_at).toLocaleDateString()}
              </Text>
              <View style={styles.reportActions}>
                <TouchableOpacity
                  style={styles.dismissBtn}
                  onPress={() => handleDismissReport(r.id, 'reviewed')}
                >
                  <Text style={styles.dismissBtnText}>✓ Reviewed</Text>
                </TouchableOpacity>
                <TouchableOpacity
                  style={[styles.dismissBtn, styles.dismissBtnAlt]}
                  onPress={() => handleDismissReport(r.id, 'dismissed')}
                >
                  <Text style={styles.dismissBtnText}>✕ Dismiss</Text>
                </TouchableOpacity>
              </View>
            </View>
          ))
        )}

        {/* User search */}
        <Text style={styles.sectionTitle}>👥 Users ({users.length})</Text>
        <TextInput
          style={styles.searchInput}
          placeholder="Search by email or username…"
          placeholderTextColor="#9CA3AF"
          value={searchQuery}
          onChangeText={setSearchQuery}
          autoCapitalize="none"
          autoCorrect={false}
        />

        {filteredUsers.map((u) => (
          <View key={u.id} style={styles.userCard}>
            <View style={styles.userInfo}>
              <View style={styles.userNameRow}>
                <Text style={styles.userUsername}>@{u.username}</Text>
                {u.is_banned && (
                  <View style={styles.bannedBadge}>
                    <Text style={styles.bannedBadgeText}>BANNED</Text>
                  </View>
                )}
              </View>
              <Text style={styles.userEmail}>{u.email || '—'}</Text>
              <View style={styles.userMeta}>
                <Text
                  style={[
                    styles.userSubBadge,
                    u.subscription_status === 'pro' && styles.userSubBadgePro,
                  ]}
                >
                  {u.subscription_status.toUpperCase()}
                </Text>
                <Text style={styles.userStats}>
                  🔥 {u.credits_remaining} · 💬 {u.roast_count}
                </Text>
              </View>
            </View>
            <Switch
              value={u.is_banned}
              onValueChange={() => handleBanToggle(u)}
              thumbColor={u.is_banned ? '#FF4444' : '#9CA3AF'}
              trackColor={{ false: '#3D3D3D', true: '#7A1A1A' }}
            />
          </View>
        ))}
        {filteredUsers.length === 0 && searchQuery.length > 0 && (
          <View style={styles.emptyCard}>
            <Text style={styles.emptyText}>No users match "{searchQuery}"</Text>
          </View>
        )}
      </ScrollView>
    </SafeAreaView>
  );
}

function StatCard({
  label,
  value,
  emoji,
}: {
  label: string;
  value: number | string;
  emoji: string;
}) {
  return (
    <View style={styles.statCard}>
      <Text style={styles.statEmoji}>{emoji}</Text>
      <Text style={styles.statValue}>{value}</Text>
      <Text style={styles.statLabel}>{label}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: '#0F0F0F' },
  content: { padding: 20, paddingBottom: 60 },
  centerWrap: { flex: 1, alignItems: 'center', justifyContent: 'center', padding: 32 },
  loadingText: { color: '#9CA3AF', marginTop: 12 },
  deniedText: { color: '#FF4444', fontSize: 18, fontWeight: '700' },
  title: { fontSize: 24, fontWeight: '800', color: '#FFFFFF', marginBottom: 20 },
  errorBox: {
    backgroundColor: '#3A1515',
    borderRadius: 10,
    padding: 12,
    marginBottom: 16,
    borderLeftWidth: 3,
    borderLeftColor: '#FF4444',
  },
  errorText: { color: '#FF8888', fontSize: 13 },
  statsGrid: { flexDirection: 'row', flexWrap: 'wrap', gap: 10, marginBottom: 20 },
  statCard: {
    flex: 1,
    minWidth: '45%',
    backgroundColor: '#1A1A1A',
    borderRadius: 14,
    padding: 18,
    alignItems: 'center',
    borderWidth: 1,
    borderColor: '#2D2D2D',
  },
  statEmoji: { fontSize: 24, marginBottom: 8 },
  statValue: { fontSize: 24, fontWeight: '800', color: '#FFFFFF' },
  statLabel: { color: '#9CA3AF', fontSize: 12, marginTop: 4 },
  usageCard: {
    backgroundColor: '#1A1A1A',
    borderRadius: 14,
    padding: 16,
    marginBottom: 20,
    borderWidth: 1,
    borderColor: '#2D2D2D',
  },
  usageTitle: { color: '#FFFFFF', fontSize: 15, fontWeight: '700', marginBottom: 8 },
  usageNote: { color: '#9CA3AF', fontSize: 13, lineHeight: 20 },
  usageCode: { color: '#8B5CF6', fontFamily: 'monospace' },
  sectionTitle: { color: '#FFFFFF', fontSize: 18, fontWeight: '700', marginBottom: 12, marginTop: 8 },
  emptyCard: {
    backgroundColor: '#1A1A1A',
    borderRadius: 10,
    padding: 16,
    alignItems: 'center',
    marginBottom: 12,
  },
  emptyText: { color: '#9CA3AF', fontSize: 13 },
  reportCard: {
    backgroundColor: '#1A1A1A',
    borderRadius: 10,
    padding: 14,
    marginBottom: 10,
    borderLeftWidth: 3,
    borderLeftColor: '#FF4444',
    gap: 6,
  },
  reportReason: { color: '#FFFFFF', fontSize: 14 },
  reportDate: { color: '#9CA3AF', fontSize: 11 },
  reportActions: { flexDirection: 'row', gap: 8, marginTop: 4 },
  dismissBtn: {
    flex: 1,
    backgroundColor: '#2D2D2D',
    borderRadius: 6,
    paddingVertical: 7,
    alignItems: 'center',
  },
  dismissBtnAlt: { backgroundColor: '#1A1A2A' },
  dismissBtnText: { color: '#9CA3AF', fontSize: 12, fontWeight: '600' },
  searchInput: {
    backgroundColor: '#1A1A1A',
    borderRadius: 10,
    paddingHorizontal: 12,
    paddingVertical: 11,
    color: '#FFFFFF',
    fontSize: 14,
    borderWidth: 1,
    borderColor: '#2D2D2D',
    marginBottom: 12,
  },
  userCard: {
    backgroundColor: '#1A1A1A',
    borderRadius: 12,
    padding: 14,
    marginBottom: 8,
    borderWidth: 1,
    borderColor: '#2D2D2D',
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
  },
  userInfo: { flex: 1, gap: 2 },
  userNameRow: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  bannedBadge: {
    backgroundColor: '#7A1A1A',
    paddingHorizontal: 6,
    paddingVertical: 1,
    borderRadius: 4,
  },
  bannedBadgeText: { color: '#FF6666', fontSize: 9, fontWeight: '800' },
  userUsername: { color: '#FFFFFF', fontSize: 14, fontWeight: '700' },
  userEmail: { color: '#9CA3AF', fontSize: 12 },
  userMeta: { flexDirection: 'row', alignItems: 'center', gap: 8, marginTop: 4 },
  userSubBadge: {
    backgroundColor: '#2D2D2D',
    color: '#9CA3AF',
    fontSize: 10,
    fontWeight: '800',
    paddingHorizontal: 6,
    paddingVertical: 2,
    borderRadius: 4,
  },
  userSubBadgePro: { backgroundColor: '#3B1F8C', color: '#C4B5FD' },
  userStats: { color: '#6B7280', fontSize: 11 },
});
