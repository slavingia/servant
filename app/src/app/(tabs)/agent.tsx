import { ChatList } from "../../components/ChatList";
import { NewChat } from "../../components/NewChat";
import { useWideLayout } from "../../lib/layout";

// Where the app opens. Beside the sidebar, which lists your projects and chats, this is a new chat; a phone has no
// sidebar, so it is the list.
export default function Agent() {
  return useWideLayout() ? <NewChat /> : <ChatList title="Agent" />;
}
