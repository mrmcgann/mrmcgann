import { Tabs } from "expo-router/js-tabs";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { useMarket, useSession } from "~/lib/session";
import { Icon } from "~/ui/art";
import { C, F } from "~/ui/theme";

// The four tabs of the reference site's app, in our design: Discover, Notifications, Watchlists and My Tyrebiter. Search, the
// listing, List an item and the rest open on top of them.
export default function TabsLayout() {
  const { me } = useSession();
  const market = useMarket();
  const insets = useSafeAreaInsets();
  const unread = me?.profile?.unread || 0;
  return (
    <Tabs screenOptions={{
      headerShown: false,
      tabBarActiveTintColor: C.ink, tabBarInactiveTintColor: C.muted,
      // Plus Jakarta Sans sits taller than the system font, so the bar is a little taller than the default or labels get clipped.
      tabBarLabelStyle: { fontFamily: F.bold, fontSize: 11, lineHeight: 15 },
      tabBarStyle: { height: 58 + insets.bottom, borderTopColor: C.line, backgroundColor: "rgba(255,255,255,0.97)" },
    }}>
      <Tabs.Screen name="index" options={{ title: "Discover", tabBarButtonTestID: "tab-discover", tabBarIcon: ({ color }) => <Icon name="compass" color={color} /> }} />
      <Tabs.Screen name="notifications" options={{
        title: "Notifications", tabBarButtonTestID: "tab-notifications", tabBarIcon: ({ color }) => <Icon name="bell" color={color} />,
        tabBarBadge: unread ? (unread > 99 ? "99+" : unread) : undefined, tabBarBadgeStyle: { backgroundColor: C.berry, fontFamily: F.heavy, fontSize: 11 },
      }} />
      <Tabs.Screen name="watchlist" options={{ title: "Watchlists", tabBarButtonTestID: "tab-watchlists", tabBarIcon: ({ color }) => <Icon name="heart" color={color} /> }} />
      <Tabs.Screen name="account" options={{ title: market ? "My Tyrebiter" : "Account", tabBarButtonTestID: "tab-account", tabBarIcon: ({ color }) => <Icon name="user" color={color} /> }} />
    </Tabs>
  );
}
