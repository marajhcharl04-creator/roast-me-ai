import { useState } from 'react';
import {
  View,
  Text,
  StyleSheet,
  TouchableOpacity,
  Share,
  Alert,
  Image,
} from 'react-native';
import { useRoastStore } from '@/hooks/useRoast';
import { getPersonality } from '@/hooks/useRoast';

interface RoastCardProps {
  roastText: string;
  personalityId: string;
  timestamp: string;
  showActions?: boolean;
  roastId?: string;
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
  photoUrl,
  onOpen,
  onDeleted,
}: RoastCardProps) {
  const { deleteRoast } = useRoastStore();
  const [expanded, setExpanded] = useState(false);
  const personality = getPersonality(personalityId);
  const TRUNCATE_LIMIT = 120;
  const isTruncatable = roastText.length > TRUNCATE_LIMIT;

  const displayText =
    expanded || !isTruncatable ? roastText : roastText.slice(0, TRUNCATE_LIMIT) + '…';

  const handleShare = async () => {
    try {
      await Share.share({
        message: `${personality.emoji} ${personality.name} roasted me:\n\n"${roastText}"\n\n— Roast Me AI 🔥`,
      });
    } catch {
      // User cancelled
    }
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

  return (
    <TouchableOpacity
      style={styles.card}
      onPress={onOpen}
      activeOpacity={onOpen ? 0.75 : 1}
      accessibilityRole={onOpen ? 'button' : 'none'}
      accessibilityLabel={`Roast by ${personality.name}`}
    >
      {/* Optional photo thumbnail */}
      {photoUrl && <Image source={{ uri: photoUrl }} style={styles.thumbnail} />}

      <View style={styles.header}>
        <Text style={styles.personality}>
          {personality.emoji} {personality.name}
        </Text>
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
});
