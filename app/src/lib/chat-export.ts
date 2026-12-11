import { Platform } from "react-native";
import { File, Paths } from "expo-file-system";
import * as Sharing from "expo-sharing";
import type { Account } from "./accounts-store";
import { api } from "./server";
import { chatDocx, exportFileName, messageStamps, type ExportMessage } from "./chat-docx";
import { withoutContextSummaries } from "./context-summary";
import { messagePerson } from "./message-poster";

const DOCX = "application/vnd.openxmlformats-officedocument.wordprocessingml.document";
const stamp = (d: Date) => d.toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" });


/** The whole chat from the server, as a Word document: downloaded in a browser, the share sheet on a phone. */
export async function exportChat(account: Account, id: string, fallbackTitle: string) {
  const [info, history] = await Promise.all([api.chat(account, id), api.messages(account, id)]);
  const author = { id: info.author?.id ?? account.user.id, name: info.author?.name ?? account.user.name };
  const title = info.title || fallbackTitle || "Chat";
  const kept = withoutContextSummaries(history).filter(m => !m.pending);
  const stamps = messageStamps(kept.map(m => m.at));
  const messages: ExportMessage[] = kept.map((m, i) => ({
    who: m.role === "assistant" ? "Agent" : messagePerson(m, author).name,
    agent: m.role === "assistant",
    when: stamps[i],
    text: m.interrupted ? `${m.text}\n\n_Cut off before it finished_` : m.text,
    files: m.attachments?.map(a => a.name),
  }));
  const server = account.serverName || "Servant";
  const zone = new Intl.DateTimeFormat(undefined, { timeZoneName: "short" }).formatToParts(new Date()).find(p => p.type === "timeZoneName")?.value;
  const bytes = chatDocx({ title, creator: server, subtitle: `A chat with Agent on ${server}. Exported ${stamp(new Date())}${zone ? ` ${zone}` : ""}.`, messages });
  const name = exportFileName(title);
  if (Platform.OS === "web") {
    const url = URL.createObjectURL(new Blob([bytes as BlobPart], { type: DOCX }));
    const link = document.createElement("a");
    link.href = url; link.download = name; link.click();
    setTimeout(() => URL.revokeObjectURL(url), 60000);
    return;
  }
  if (!await Sharing.isAvailableAsync()) throw new Error("Sharing isn't available on this device");
  const file = new File(Paths.cache, name);
  try {
    if (file.exists) file.delete();
    await file.write(bytes);
    await Sharing.shareAsync(file.uri, { mimeType: DOCX, UTI: "org.openxmlformats.wordprocessingml.document", dialogTitle: name });
  } finally { if (file.exists) file.delete(); }
}
