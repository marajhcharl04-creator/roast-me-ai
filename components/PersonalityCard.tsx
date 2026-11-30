import { useRef } from 'react';
import { View, Text, StyleSheet, TouchableOpacity, Animated } from 'react-native';
import type { RoastPersonality } from '@/lib/types';

interface PersonalityCardProps {
  personality: RoastPersonality;
  selected: boolean;
  onSelect: (personality: RoastPersonality) => void;
}

export default function PersonalityCard({
  personality,
  selected,
  onSelect,
}: PersonalityCardProps) {
  const scale = useRef(new Animated.Value(1)).current;

  const handlePressIn = () => {
    Animated.spring(scale, {
      toValue: 0.95,
      useNativeDriver: true,
      speed: 50,
      bounciness: 4,
    }).start();
  };

  const handlePressOut = () => {
    Animated.spring(scale, {
      toValue: 1,
      useNativeDriver: true,
      speed: 30,
      bounciness: 6,
    }).start();
  };

  return (
    <Animated.View style={[styles.wrapper, { transform: [{ scale }] }]}>
      <TouchableOpacity
        style={[styles.card, selected && styles.cardSelected]}
        onPress={() => onSelect(personality)}
        onPressIn={handlePressIn}
        onPressOut={handlePressOut}
        accessibilityRole="button"
        accessibilityState={{ selected }}
        accessibilityLabel={`${personality.name}: ${personality.description}`}
      >
        <Text style={styles.emoji}>{personality.emoji}</Text>
        <Text style={[styles.name, selected && styles.nameSelected]}>
          {personality.name}
        </Text>
        <Text style={styles.description} numberOfLines={2}>
          {personality.description}
        </Text>
        {selected && (
          <View style={styles.selectedBadge}>
            <Text style={styles.selectedBadgeText}>✓</Text>
          </View>
        )}
      </TouchableOpacity>
    </Animated.View>
  );
}

const styles = StyleSheet.create({
  wrapper: {
    // Takes ~48% width in a 2-column grid
    width: '48%',
  },
  card: {
    backgroundColor: '#1A1A1A',
    borderRadius: 14,
    padding: 14,
    borderWidth: 1.5,
    borderColor: '#2D2D2D',
    minHeight: 100,
    position: 'relative',
  },
  cardSelected: {
    borderColor: '#FF6B2B',
    backgroundColor: '#2A1A0E',
  },
  emoji: { fontSize: 26, marginBottom: 6 },
  name: { color: '#FFFFFF', fontSize: 14, fontWeight: '700', marginBottom: 3 },
  nameSelected: { color: '#FF6B2B' },
  description: { color: '#9CA3AF', fontSize: 11, lineHeight: 15 },
  selectedBadge: {
    position: 'absolute',
    top: 8,
    right: 8,
    width: 20,
    height: 20,
    borderRadius: 10,
    backgroundColor: '#FF6B2B',
    alignItems: 'center',
    justifyContent: 'center',
  },
  selectedBadgeText: { color: '#FFFFFF', fontSize: 11, fontWeight: '900' },
});
