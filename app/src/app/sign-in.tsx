import { Redirect, useLocalSearchParams } from "expo-router";
import { useSession } from "../lib/session";

/** Signing in with a link had a page of its own until January 2027. The joining page takes either kind now. */
export default function SignIn() {
  const { account } = useSession();
  const { link } = useLocalSearchParams<{ link?: string }>();
  const params = { new: "1", ...(link ? { link } : {}) };
  return <Redirect href={account ? { pathname: "/join-server", params } : { pathname: "/welcome", params }} />;
}
