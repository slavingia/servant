import { Documents } from "../components/Documents";
import { useSession } from "../lib/session";

// Documents (called Wiki until December 2026): the workspace's pages and every project's, in one tree.
export default function DocumentsScreen() {
  const { account } = useSession();
  return account ? <Documents key={`${account.serverUrl}:${account.serverKey}:${account.user.id}:${account.token}`} account={account} /> : null;
}
