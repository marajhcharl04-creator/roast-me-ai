import { useState, useRef } from 'react';
import {
  View,
  Text,
  StyleSheet,
  TouchableOpacity,
  Share,
  Alert,
  Image,
  Modal,
  TextInput,
  ActivityIndicator,
} from 'react-native';
import { useRoastStore, getPersonality } from '@/hooks/useRoast';
import { supabase } from '@/lib/supabase';
import ShareSheet, { type CardFormat } from '@/components/ShareSheet';

interface RoastCardProps {
  roastText: string;
  personalityId: string;
  timestamp: string;
  showActions?: boolean;
  roastId?: string;
  reportedUserId?: string;
  photoUrl?: string | null;
  onOpen?: () => void;
  onDeleted?: () => void;
}

export default function RoastCard({
  roastText,
  personalityId,
  timestamp,
  showActions = false,
  roastId,
  reportedUserId,
  photoUrl,
  onOpen,
  onDeleted,
}: RoastCardProps) {
  const { deleteRoast } = useRoastStore();
  const [expanded, setExpanded] = useState(false);
  const [showReport, setShowReport] = useState(false);
  const [showShare, setShowShare] = useState(false);
  const [shareFormat, setShareFormat] = useState<CardFormat>('square');
  const [reportReason, setReportReason] = useState('');
  const [reporting, setReporting] = useState(false);
  const cardRef = useRef<View>(null);
  const personality = getPersonality(personalityId);

  const TRUNCATE_LIMIT = 120;
  const isTruncatable = roastText.length > TRUNCATE_LIMIT;
  const displayText =
    expanded || !isTruncatable ? roastText : roastText.slice(0, TRUNCATE_LIMIT) + '…';

  const handleShare = () => {
    setShowShare(true);
  };

  const handleDelete = () => {
    if (!roastId) return;
    Alert.alert('Delete Roast', 'Remove this roast from your history?', [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Delete',
        style: 'destructive',
        onPress: async () => {
          await deleteRoast(roastId);
          onDeleted?.();
        },
      },
    ]);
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
      if (!userId) {
        Alert.alert('Sign in required', 'You need to be signed in to report content.');
        setShowReport(false);
        return;
      }
      const { error } = await supabase.from('reports').insert({
        reporter_id: userId,
        roast_id: roastId ?? null,
        reported_user_id: reportedUserId ?? null,
        reason: reportReason.trim(),
        status: 'pending',
      });
      if (error) throw error;
      setShowReport(false);
      setReportReason('');
      Alert.alert('Report Submitted', 'Thank you. Our team will review this content.');
    } catch (err) {
      Alert.alert('Error', 'Failed to submit report. Please try again.');
    } finally {
      setReporting(false);
    }
  };

  return (
    <>
      {/* Hidden off-screen card used as the capture target for sharing */}
      <View
        ref={cardRef}
        collapsable={false}
        style={styles.hiddenCard}
        pointerEvents="none"
      >
        <View style={styles.hiddenCardInner}>
          <Text style={styles.hiddenBrand}>ROAST ME AI</Text>
          <View style={styles.hiddenDivider} />
          <View style={styles.hiddenPersonalityRow}>
            <Image source={personality.image} style={styles.hiddenPortrait} resizeMode="cover" />
            <View>
              <Text style={styles.hiddenPersonalityLabel}>Roasted by</Text>
              <Text style={styles.hiddenPersonalityName}>{personality.name}</Text>
            </View>
          </View>
          <Text style={styles.hiddenQuote}>❝</Text>
          <Text style={[styles.hiddenRoastText, roastText.length > 180 && styles.hiddenRoastTextSmall]}>
            {roastText}
          </Text>
          <Text style={[styles.hiddenQuote, { textAlign: 'right' }]}>❞</Text>
          <View style={styles.hiddenDivider} />
          <Text style={styles.hiddenPromo}>Think you can take a roast? Try Roast Me AI.</Text>
        </View>
      </View>

      <TouchableOpacity
        style={styles.card}
        onPress={onOpen}
        activeOpacity={onOpen ? 0.75 : 1}
        accessibilityRole={onOpen ? 'button' : 'none'}
        accessibilityLabel={`Roast by ${personality.name}`}
      >
        {photoUrl && <Image source={{ uri: photoUrl }} style={styles.thumbnail} />}

        <View style={styles.header}>
          <View style={styles.personalityRow}>
            <Image
              source={personality.image}
              style={styles.personalityThumb}
              resizeMode="cover"
            />
            <Text style={styles.personality}>{personality.name}</Text>
          </View>
          <Text style={styles.timestamp}>
            {new Date(timestamp).toLocaleDateString('en-ZA', {
              month: 'short',
              day: 'numeric',
            })}
          </Text>
        </View>

        <Text style={styles.roastText}>{displayText}</Text>

        {isTruncatable && (
          <TouchableOpacity
            onPress={() => setExpanded(!expanded)}
            hitSlop={{ top: 8, bottom: 8, left: 8, right: 8 }}
          >
            <Text style={styles.expandToggle}>
              {expanded ? 'Show less' : 'Read more'}
            </Text>
          </TouchableOpacity>
        )}

        {showActions && (
          <View style={styles.actions}>
            <TouchableOpacity
              style={styles.actionBtn}
              onPress={handleShare}
              accessibilityRole="button"
              accessibilityLabel="Share roast"
            >
              <Text style={styles.actionEmoji}>📤</Text>
              <Text style={styles.actionLabel}>Share</Text>
            </TouchableOpacity>

            {onOpen && (
              <TouchableOpacity
                style={styles.actionBtn}
                onPress={onOpen}
                accessibilityRole="button"
                accessibilityLabel="View roast card"
              >
                <Text style={styles.actionEmoji}>🎴</Text>
                <Text style={styles.actionLabel}>Card</Text>
              </TouchableOpacity>
            )}

            {(roastId || reportedUserId) && (
              <TouchableOpacity
                style={styles.actionBtn}
                onPress={() => setShowReport(true)}
                accessibilityRole="button"
                accessibilityLabel="Report content"
              >
                <Text style={styles.actionEmoji}>🚩</Text>
                <Text style={styles.actionLabel}>Report</Text>
              </TouchableOpacity>
            )}

            {roastId && (
              <TouchableOpacity
                style={[styles.actionBtn, styles.actionDelete]}
                onPress={handleDelete}
                accessibilityRole="button"
                accessibilityLabel="Delete roast"
              >
                <Text style={styles.actionEmoji}>🗑️</Text>
                <Text style={[styles.actionLabel, styles.deleteLabel]}>Delete</Text>
              </TouchableOpacity>
            )}
          </View>
        )}
      </TouchableOpacity>

      {/* Share sheet */}
      <ShareSheet
        visible={showShare}
        onClose={() => setShowShare(false)}
        cardRef={cardRef}
        roastText={roastText}
        personalityName={personality.name}
        format={shareFormat}
        onFormatChange={setShareFormat}
      />

      {/* Report modal */}
      <Modal        visible={showReport}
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
              placeholder="e.g. This targets a protected characteristic..."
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
                  <Text style={styles.reportBtnText}>Submit Report</Text>
                )}
              </TouchableOpacity>
            </View>
          </View>
        </View>
      </Modal>
    </>
  );
}

const styles = StyleSheet.create({
  card: {
    backgroundColor: '#1A1A1A',
    borderRadius: 14,
    padding: 16,
    marginBottom: 10,
    borderLeftWidth: 3,
    borderLeftColor: '#FF6B2B',
    borderWidth: 1,
    borderColor: '#2D2D2D',
  },
  thumbnail: {
    width: '100%',
    height: 160,
    borderRadius: 10,
    marginBottom: 12,
    resizeMode: 'cover',
  },
  header: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: 10,
  },
  personalityRow: { flexDirection: 'row', alignItems: 'center', gap: 8, flex: 1 },
  personalityThumb: { width: 32, height: 32, borderRadius: 16 },
  personality: { color: '#FFFFFF', fontSize: 14, fontWeight: '700' },
  timestamp: { color: '#6B7280', fontSize: 12 },
  roastText: { color: '#D1D5DB', fontSize: 15, lineHeight: 22 },
  expandToggle: { color: '#FF6B2B', fontSize: 13, marginTop: 6, fontWeight: '600' },
  actions: {
    flexDirection: 'row',
    gap: 8,
    marginTop: 14,
    borderTopWidth: 1,
    borderTopColor: '#2D2D2D',
    paddingTop: 10,
    flexWrap: 'wrap',
  },
  actionBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: 10,
    paddingVertical: 6,
    backgroundColor: '#252525',
    borderRadius: 8,
  },
  actionDelete: { marginLeft: 'auto' },
  actionEmoji: { fontSize: 14 },
  actionLabel: { color: '#9CA3AF', fontSize: 12, fontWeight: '600' },
  deleteLabel: { color: '#FF6666' },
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
  modalSubtitle: {
    color: '#9CA3AF',
    fontSize: 13,
    lineHeight: 18,
    marginBottom: 14,
  },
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
  charCount: {
    color: '#6B7280',
    fontSize: 11,
    textAlign: 'right',
    marginTop: 4,
    marginBottom: 16,
  },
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
  // Hidden capturable card for sharing
  hiddenCard: {
    position: 'absolute',
    left: -9999,
    top: 0,
    width: 400,
    height: 400,
    backgroundColor: '#0F0F0F',
  },
  hiddenCardInner: {
    flex: 1,
    backgroundColor: '#1A1A1A',
    borderRadius: 20,
    padding: 24,
    borderWidth: 2,
    borderColor: '#FF6B2B',
    justifyContent: 'center',
    overflow: 'hidden',
  },
  hiddenBrand: { color: '#FF6B2B', fontSize: 10, fontWeight: '900', letterSpacing: 4, textAlign: 'center' },
  hiddenDivider: { height: 1, backgroundColor: 'rgba(139,92,246,0.4)', marginVertical: 10 },
  hiddenPersonalityRow: { flexDirection: 'row', alignItems: 'center', gap: 8, justifyContent: 'center', marginBottom: 8 },
  hiddenPortrait: { width: 40, height: 40, borderRadius: 20 },
  hiddenPersonalityLabel: { color: '#9CA3AF', fontSize: 9 },
  hiddenPersonalityName: { color: '#FFFFFF', fontSize: 13, fontWeight: '700' },
  hiddenQuote: { color: '#8B5CF6', fontSize: 24, opacity: 0.6 },
  hiddenRoastText: { color: '#FFFFFF', fontSize: 15, lineHeight: 22, textAlign: 'center', fontWeight: '600', paddingHorizontal: 4 },
  hiddenRoastTextSmall: { fontSize: 12, lineHeight: 18 },
  hiddenPromo: { color: '#6B7280', fontSize: 8, textAlign: 'center', fontStyle: 'italic', marginTop: 8 },
});
