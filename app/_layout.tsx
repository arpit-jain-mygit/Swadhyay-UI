import { Stack } from "expo-router";

// Root layout: one stack with a single screen.
export default function RootLayout() {
  return <Stack screenOptions={{ headerTitle: "Swadhyay" }} />;
}
