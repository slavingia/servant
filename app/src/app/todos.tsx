import { useLocalSearchParams } from "expo-router";
import { LogView } from "../components/LogView";
import { accountId } from "../lib/server";
import { useSession } from "../lib/session";

// The Log (components/LogView.tsx): a timeline of what happened, newest day first, for every entry you can see.
// ?project= and ?release= open a filtered log (a project page links here) and ?id= opens one entry's details. The
// route is still /todos, so links and notifications from before the rename keep working.
export default function Todos() {
  const { account } = useSession();
  const params = useLocalSearchParams<{ id?: string; project?: string; release?: string }>();
  return account ? <LogView key={`${accountId(account)}:${account.token}:${params.id ?? ""}:${params.project ?? ""}:${params.release ?? ""}`} account={account} params={params} /> : null;
}
