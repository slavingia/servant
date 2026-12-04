import { Redirect, useLocalSearchParams } from "expo-router";

// Wiki became Documents (December 2026). Links to /wiki, and to a page in it, open the same page there.
export default function WikiRedirect() {
  const { page } = useLocalSearchParams<{ page?: string }>();
  return <Redirect href={{ pathname: "/documents", params: page ? { page } : {} }} />;
}
