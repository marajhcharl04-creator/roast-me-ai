import { useEffect, useState, useRef, useCallback } from 'react';
import {
  View,
  Text,
  StyleSheet,
  ScrollView,
  TouchableOpacity,
  ActivityIndicator,
  Share,
  Platform,
  Modal,
  TextInput,
  Alert,
  Image,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useLocalSearchParams, useRouter } from 'expo-router';
import * as Sharing from 'expo-sharing';
import { captureRef } from 'react-native-view-shot';
import { supabase } from '@/lib/supabase';
import { useAuth } from '@/hooks/useAuth';
import { getPersonality } from '@/hooks/useRoast';
import type { Roast } from '@/lib/types';

export default function RoastCardScreen() {
  const { roastId } = useLocalSearchParams<{ roastId: string }>();
  const router = useRouter();
  const { user, profile } = useAuth();
  const [roast, setRoast] = useState<Roast | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [showReport, setShowReport] = useState(false);
  const [reportReason, setReportReason] = useState('');
  const [reporting, setReporting] = useState(false);
  const cardRef = useRef<View>(null);

  useEffect(() => {
    loadRoast();
  }, [roastId]);

  const loadRoast = async () => {
    if (!roastId) {
      setError('No roast ID provided.');
      setLoading(false);
      return;
    }
    try {
      const { data, error: err } = await supabase
        .from('roasts')
        .select('*')
        .eq('id', roastId)
        .single();
      if (err) throw err;
      setRoast(data as Roast);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load roast.');
    } finally {
      setLoading(false);
    }
  };

  const displayName =
    profile?.display_name ?? profile?.username ?? user?.email?.split('@')[0] ?? 'Anonymous';

  const handleShare = async () => {
    if (!roast) return;
    try {
      const uri = await captureRef(cardRef, { format: 'png', quality: 1 });
      const shareText =
        `${getPersonality(roast.personality_id).name} roasted me:\n\n"${roast.selected_roast ?? roast.roasts[0]}"\n\n— via Roast Me AI 🔥`;
      if (uri && (await Sharing.isAvailableAsync())) {
        await Sharing.shareAsync(
          Platform.OS === 'android' ? `file://${uri.replace('file://', '')}` : uri,
          { mimeType: 'image/png', dialogTitle: 'Share your roast card' }
        );
      } else {
        await Share.share({ message: shareText });
      }
    } catch {
      if (roast) {
        const shareText = `"${roast.selected_roast ?? roast.roasts[0]}"\n\n— Roasted by Roast Me AI 🔥`;
        await Share.share({ message: shareText }).catch(() => undefined);
      }
    }
  };

  const handleDownload = async () => {
    if (!roast) return;
    setSaving(true);
    try {
      const uri = await captureRef(cardRef, { format: 'png', quality: 1 });
      if (uri && Platform.OS !== 'web' && (await Sharing.isAvailableAsync())) {
        await Sharing.shareAsync(uri, {
          mimeType: 'image/png',
          dialogTitle: 'Save roast card',
          UTI: 'public.png',
        });
      } else if (uri && Platform.OS === 'web') {
        const a = document.createElement('a');
        a.href = uri;
        a.download = 'roast-card.png';
        a.click();
      }
    } catch {
      // Silently ignore — user cancelled dialog or capability unavailable
    } finally {
      setSaving(false);
    }
  };

  const handleReport = async () => {
    if (reportReason.trim().length < 10) {
      Alert.alert('Too Short', 'Please describe the issue in at least 10 characters.');
      return;
    }
    setReporting(true);
    try {
      const { data: sessionData } = await supabase.auth.getSession();
      const userId = sessionData.session?.user?.id;
      if (!userId) throw new Error('Not authenticated');
      const { error: insertErr } = await supabase.from('reports').insert({
        reporter_id: userId,
        roast_id: roast?.id ?? null,
        reported_user_id: roast?.user_id ?? null,
        reason: reportReason.trim(),
        status: 'pending',
      });
      if (insertErr) throw insertErr;
      setShowReport(false);
      setReportReason('');
      Alert.alert('Report Submitted', 'Thank you. Our team will review this content within 24 hours.');
    } catch (err) {
      Alert.alert('Error', 'Failed to submit report. Please try again.');
    } finally {
      setReporting(false);
    }
  };

  if (loading) {
    return (
      <SafeAreaView style={styles.safe}>
        <View style={styles.centerWrap}>
          <ActivityIndicator color="#FF6B2B" size="large" />
        </View>
      </SafeAreaView>
    );
  }

  if (error || !roast) {
    return (
      <SafeAreaView style={styles.safe}>
        <View style={styles.centerWrap}>
          <Text style={styles.errorEmoji}>😢</Text>
          <Text style={styles.errorText}>{error ?? 'Roast not found.'}</Text>
          <TouchableOpacity style={styles.backBtn} onPress={() => router.back()}>
            <Text style={styles.backBtnText}>Go Back</Text>
          </TouchableOpacity>
        </View>
      </SafeAreaView>
    );
  }

  const personality = getPersonality(roast.personality_id);
  const roastText = roast.selected_roast ?? roast.roasts[0];

  return (
    <SafeAreaView style={styles.safe}>
      <ScrollView contentContainerStyle={styles.content}>
        {/* Card */}
        <View ref={cardRef} collapsable={false} style={styles.cardWrap}>
          <View style={styles.card}>
            {/* Flame decorations */}
            <Text style={styles.flameTopLeft}>🔥</Text>
            <Text style={styles.flameTopRight}>🔥</Text>

            <Text style={styles.cardBrand}>ROAST ME AI</Text>
            <View style={styles.cardDivider} />

            <View style={styles.personalityRow}>
              <Image source={personality.image} style={styles.personalityPortrait} resizeMode="cover" />
              <View>
                <Text style={styles.personalityLabel}>Roasted by</Text>
                <Text style={styles.personalityName}>{personality.name}</Text>
              </View>
            </View>

            <View style={styles.roastTextWrap}>
              <Text style={styles.quoteMark}>❝</Text>
              <Text style={styles.roastText}>{roastText}</Text>
              <Text style={styles.quoteMarkEnd}>❞</Text>
            </View>

            <View style={styles.cardDivider} />
            <Text style={styles.victimName}>{displayName}</Text>
            <Text style={styles.cardDate}>
              {new Date(roast.created_at).toLocaleDateString('en-ZA', {
                year: 'numeric',
                month: 'long',
                day: 'numeric',
              })}
            </Text>
            <Text style={styles.cardFooter}>
              {roast.intensity >= 4 ? '🔥🔥🔥 Savage' : roast.intensity >= 3 ? '🔥🔥 Spicy' : '🔥 Mild'} ·{' '}
              {roast.roast_type === 'photo' ? 'Photo Roast' : 'Text Roast'}
            </Text>

            <Text style={styles.flameBottomLeft}>🔥</Text>
            <Text style={styles.flameBottomRight}>🔥</Text>
          </View>
        </View>

        {/* Actions */}
        <View style={styles.actionRow}>
          <TouchableOpacity style={styles.actionBtn} onPress={handleShare}>
            <Text style={styles.actionBtnEmoji}>📤</Text>
            <Text style={styles.actionBtnLabel}>Share</Text>
          </TouchableOpacity>
          <TouchableOpacity style={styles.actionBtn} onPress={handleDownload} disabled={saving}>
            <Text style={styles.actionBtnEmoji}>💾</Text>
            <Text style={styles.actionBtnLabel}>{saving ? 'Saving…' : 'Save'}</Text>
          </TouchableOpacity>
          {user && (
            <TouchableOpacity
              style={styles.actionBtn}
              onPress={() => setShowReport(true)}
              accessibilityLabel="Report content"
            >
              <Text style={styles.actionBtnEmoji}>🚩</Text>
              <Text style={styles.actionBtnLabel}>Report</Text>
            </TouchableOpacity>
          )}
        </View>

        {/* Other roast options */}
        {roast.roasts.length > 1 && (
          <View style={styles.alternates}>
            <Text style={styles.alternatesTitle}>Other Roasts</Text>
            {roast.roasts
              .filter((r) => r !== roastText)
              .map((r, i) => (
                <Text key={i} style={styles.alternateText}>• {r}</Text>
              ))}
          </View>
        )}
      </ScrollView>

      {/* Report modal */}
      <Modal
        visible={showReport}
        animationType="slide"
        transparent
        onRequestClose={() => setShowReport(false)}
      >
        <View style={styles.modalOverlay}>
          <View style={styles.modalSheet}>
            <Text style={styles.modalTitle}>🚩 Report Content</Text>
            <Text style={styles.modalSubtitle}>
              Describe why this content is inappropriate. We review all reports within 24 hours.
            </Text>
            <TextInput
              style={styles.reportInput}
              placeholder="e.g. This content targets a protected characteristic..."
              placeholderTextColor="#6B7280"
              value={reportReason}
              onChangeText={setReportReason}
              multiline
              maxLength={500}
              textAlignVertical="top"
              autoFocus
            />
            <Text style={styles.charCount}>{reportReason.length}/500</Text>
            <View style={styles.modalBtns}>
              <TouchableOpacity
                style={styles.cancelBtn}
                onPress={() => { setShowReport(false); setReportReason(''); }}
              >
                <Text style={styles.cancelBtnText}>Cancel</Text>
              </TouchableOpacity>
              <TouchableOpacity
                style={[styles.reportBtn, reporting && styles.btnDisabled]}
                onPress={handleReport}
                disabled={reporting}
              >
                {reporting ? (
                  <ActivityIndicator color="#FFFFFF" size="small" />
                ) : (
                  <Text style={styles.reportBtnText}>Submit</Text>
                )}
              </TouchableOpacity>
            </View>
          </View>
        </View>
      </Modal>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  safe: { flex: 1, backgroundColor: '#0F0F0F' },
  content: { padding: 20, paddingBottom: 60 },
  cardWrap: { backgroundColor: '#0F0F0F' },
  centerWrap: { flex: 1, alignItems: 'center', justifyContent: 'center', padding: 40 },
  errorEmoji: { fontSize: 48, marginBottom: 12 },
  errorText: { color: '#9CA3AF', fontSize: 14, textAlign: 'center', marginBottom: 20 },
  backBtn: { backgroundColor: '#FF6B2B', borderRadius: 10, paddingVertical: 12, paddingHorizontal: 28 },
  backBtnText: { color: '#FFFFFF', fontWeight: '700' },
  card: {
    backgroundColor: '#1A1A1A',
    borderRadius: 22,
    padding: 28,
    borderWidth: 2,
    borderColor: '#FF6B2B',
    position: 'relative',
    // Orange-to-purple glow effect described via layered borders/shadows
    shadowColor: '#FF6B2B',
    shadowOffset: { width: 0, height: 0 },
    shadowOpacity: 0.4,
    shadowRadius: 24,
    elevation: 12,
    overflow: 'hidden',
  },
  flameTopLeft: { position: 'absolute', top: 12, left: 14, fontSize: 20, opacity: 0.7 },
  flameTopRight: { position: 'absolute', top: 12, right: 14, fontSize: 20, opacity: 0.7 },
  flameBottomLeft: { position: 'absolute', bottom: 12, left: 14, fontSize: 20, opacity: 0.7 },
  flameBottomRight: { position: 'absolute', bottom: 12, right: 14, fontSize: 20, opacity: 0.7 },
  cardBrand: {
    color: '#FF6B2B',
    fontSize: 12,
    fontWeight: '900',
    letterSpacing: 4,
    textAlign: 'center',
  },
  cardDivider: {
    height: 1,
    backgroundColor: 'rgba(139, 92, 246, 0.4)',
    marginVertical: 14,
  },
  personalityRow: { flexDirection: 'row', alignItems: 'center', gap: 12, justifyContent: 'center' },
  personalityPortrait: { width: 52, height: 52, borderRadius: 26 },
  personalityLabel: { color: '#9CA3AF', fontSize: 11, textAlign: 'center' },
  personalityName: { color: '#FFFFFF', fontSize: 16, fontWeight: '700', textAlign: 'center' },
  roastTextWrap: { marginVertical: 20 },
  quoteMark: { color: '#8B5CF6', fontSize: 32, textAlign: 'left', opacity: 0.6 },
  quoteMarkEnd: { color: '#8B5CF6', fontSize: 32, textAlign: 'right', opacity: 0.6 },
  roastText: {
    color: '#FFFFFF',
    fontSize: 19,
    lineHeight: 30,
    textAlign: 'center',
    fontWeight: '600',
    paddingHorizontal: 8,
  },
  victimName: { color: '#FF6B2B', fontSize: 15, fontWeight: '700', textAlign: 'center' },
  cardDate: { color: '#9CA3AF', fontSize: 12, textAlign: 'center', marginTop: 2 },
  cardFooter: { color: '#6B7280', fontSize: 11, textAlign: 'center', marginTop: 8 },
  actionRow: { flexDirection: 'row', gap: 12, marginTop: 24 },
  actionBtn: {
    flex: 1,
    backgroundColor: '#1A1A1A',
    borderRadius: 12,
    paddingVertical: 14,
    alignItems: 'center',
    borderWidth: 1,
    borderColor: '#2D2D2D',
  },
  actionBtnEmoji: { fontSize: 22 },
  actionBtnLabel: { color: '#FFFFFF', fontSize: 13, fontWeight: '600', marginTop: 4 },
  alternates: {
    marginTop: 28,
    backgroundColor: '#1A1A1A',
    borderRadius: 14,
    padding: 16,
    borderWidth: 1,
    borderColor: '#2D2D2D',
  },
  alternatesTitle: { color: '#9CA3AF', fontSize: 13, fontWeight: '700', marginBottom: 10 },
  alternateText: { color: '#D1D5DB', fontSize: 14, lineHeight: 22, marginBottom: 8 },
  // Report modal
  modalOverlay: {
    flex: 1,
    justifyContent: 'flex-end',
    backgroundColor: 'rgba(0,0,0,0.65)',
  },
  modalSheet: {
    backgroundColor: '#1A1A1A',
    borderTopLeftRadius: 20,
    borderTopRightRadius: 20,
    padding: 24,
    paddingBottom: 48,
  },
  modalTitle: { color: '#FFFFFF', fontSize: 18, fontWeight: '800', marginBottom: 6 },
  modalSubtitle: { color: '#9CA3AF', fontSize: 13, lineHeight: 18, marginBottom: 14 },
  reportInput: {
    backgroundColor: '#0F0F0F',
    borderRadius: 10,
    padding: 12,
    color: '#FFFFFF',
    fontSize: 14,
    borderWidth: 1,
    borderColor: '#2D2D2D',
    minHeight: 100,
  },
  charCount: { color: '#6B7280', fontSize: 11, textAlign: 'right', marginTop: 4, marginBottom: 16 },
  modalBtns: { flexDirection: 'row', gap: 10 },
  cancelBtn: {
    flex: 1,
    backgroundColor: '#2D2D2D',
    borderRadius: 10,
    paddingVertical: 12,
    alignItems: 'center',
  },
  cancelBtnText: { color: '#9CA3AF', fontWeight: '700', fontSize: 14 },
  reportBtn: {
    flex: 2,
    backgroundColor: '#FF4444',
    borderRadius: 10,
    paddingVertical: 12,
    alignItems: 'center',
  },
  reportBtnText: { color: '#FFFFFF', fontWeight: '700', fontSize: 14 },
  btnDisabled: { opacity: 0.6 },
});
