import { Tabs } from 'expo-router';
import { Platform } from 'react-native';

export default function TabsLayout() {
  return (
    <Tabs
      screenOptions={{
        headerShown: false,
        tabBarActiveTintColor: '#FF6B2B',
        tabBarInactiveTintColor: '#9CA3AF',
        tabBarStyle: {
          backgroundColor: '#1A1A1A',
          borderTopColor: '#2D2D2D',
          borderTopWidth: 1,
          height: Platform.OS === 'ios' ? 88 : 64,
          paddingTop: 6,
        },
        tabBarLabelStyle: { fontSize: 11, fontWeight: '600' },
        sceneStyle: { backgroundColor: '#0F0F0F' },
      }}
    >
      <Tabs.Screen
        name="index"
        options={{ title: 'Home', tabBarIcon: ({ color }) => <TabEmoji emoji="🏠" color={color} /> }}
      />
      <Tabs.Screen
        name="studio"
        options={{ title: 'Roast Studio', tabBarIcon: ({ color }) => <TabEmoji emoji="🔥" color={color} /> }}
      />
      <Tabs.Screen
        name="history"
        options={{ title: 'History', tabBarIcon: ({ color }) => <TabEmoji emoji="📜" color={color} /> }}
      />
      <Tabs.Screen
        name="battle"
        options={{ title: 'Battle', tabBarIcon: ({ color }) => <TabEmoji emoji="⚔️" color={color} /> }}
      />
      <Tabs.Screen
        name="profile"
        options={{ title: 'Profile', tabBarIcon: ({ color }) => <TabEmoji emoji="👤" color={color} /> }}
      />
    </Tabs>
  );
}

import { Text, type ColorValue } from 'react-native';

function TabEmoji({ emoji, color }: { emoji: string; color: ColorValue }) {
  // Emoji glyphs cannot be tinted; apply opacity for inactive state
  return (
    <Text style={{ fontSize: 22, opacity: color === '#9CA3AF' ? 0.5 : 1 }}>{emoji}</Text>
  );
}
