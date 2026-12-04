import { anyTalk, type FeatureName, type Features } from "./features.ts";

// Every place a person can go, once. The sidebar (wide windows), You (a phone has no sidebar) and search all read
// this list, so a place has one name, one icon and one position everywhere, and a new place is added in one line.
// Before it, each of the three kept its own list: "Saved" in the sidebar was "Saved messages" on You and in search,
// search did not know To-dos, Notetaker (then Recordings) or Text shortcuts (now the wiki's Abbreviations page), and each new place was added at a different position.
//
// Three groups, in the order a day uses them: where people talk, your own work, and the team's.
export type DestinationGroup = "talk" | "work" | "team";
export const GROUP_TITLE: Record<DestinationGroup, string> = { talk: "Conversations", work: "Your work", team: "Team" };

export type Destination = {
  id: string;
  /** The one name for this place. */
  label: string;
  /** An AppIcon name; no two places share one. */
  icon: string;
  path: string;
  group: DestinationGroup;
  /** A server feature without which the place would be a dead link; "talk" means channels or direct messages. */
  needs?: FeatureName | "talk" | "social";
  /** Only for the owner. */
  owner?: true;
  /** Only where the server has a file drop folder and says so to this person (server/file-drop.mjs). */
  fileDrop?: true;
  /** In the sidebar of a wide window. Places reached from You's page there (usage, invites, the archive) are not. */
  sidebar: boolean;
  /** On You. The tabs are not: on a phone they are already on screen. */
  you: boolean;
  /** How search describes and finds it. */
  detail: string;
  keywords: string;
};

export const DESTINATIONS: Destination[] = [
  { id: "home", label: "Home", icon: "home", path: "/channels", group: "talk", needs: "home", sidebar: true, you: false, detail: "Projects, channels and recent conversations", keywords: "channels home" },
  { id: "agent", label: "Agent", icon: "sparkles", path: "/agent", group: "talk", sidebar: true, you: false, detail: "Your private agent chats", keywords: "assistant ai help ask" },
  { id: "messages", label: "Chats", icon: "chat", path: "/messages", group: "talk", needs: "directMessages", sidebar: true, you: false, detail: "Direct and group conversations", keywords: "chats dm dms direct messages" },
  { id: "inbox", label: "Cases", icon: "lock", path: "/inbox", group: "talk", needs: "secureInbox", sidebar: true, you: true, detail: "Conversations with the public, team notes and follow-ups", keywords: "cases casework follow-up task notes inbox support visitor guest live chat external contact customer public" },
  { id: "social", label: "Social", icon: "megaphone", path: "/social", group: "talk", needs: "social", sidebar: true, you: true, detail: "Posts about you on X, the replies waiting for approval and what is scheduled", keywords: "social media x twitter tweet tweets mentions reply replies post posts schedule scheduled calendar approve comms communications" },
  { id: "todos", label: "Log", icon: "check", path: "/todos", group: "work", sidebar: true, you: true, detail: "What is planned, in progress and done, for you and your projects", keywords: "log todo todos to-do to-dos task tasks checklist tracker board work standup blockers" },
  { id: "saved", label: "Saved", icon: "bookmark", path: "/saved", group: "work", sidebar: true, you: true, detail: "Messages you saved to follow up, and your work log", keywords: "save saved later bookmark todo to-do checklist follow up completed work log" },
  { id: "recordings", label: "Notetaker", icon: "mic", path: "/recordings", group: "work", sidebar: true, you: true, detail: "Meeting and voice notes", keywords: "notetaker note taker meeting meetings record recording recordings voice memo memos audio transcript notes granola" },
  { id: "fileDrop", label: "File drop", icon: "folder", path: "/file-drop", group: "work", owner: true, fileDrop: true, sidebar: true, you: true, detail: "Send files to the server's computer", keywords: "file files drop drag send transfer airdrop desktop computer mac upload" },
  { id: "archive", label: "Archived", icon: "archive", path: "/archived-channels", group: "work", needs: "talk", sidebar: false, you: true, detail: "Channels and messages you archived", keywords: "archive archived restore channels messages" },
  { id: "members", label: "People", icon: "people", path: "/members", group: "team", needs: "people", sidebar: true, you: true, detail: "Everyone on your server", keywords: "people members directory" },
  { id: "entitlements", label: "Entitlements", icon: "key", path: "/entitlements", group: "team", sidebar: false, you: true, detail: "What your agent may reach, and the requests waiting on you", keywords: "entitlements access permissions approve approval request grant manager network hosts gate sandbox" },
  { id: "connections", label: "Connections", icon: "plug", path: "/connections", group: "team", sidebar: false, you: true, detail: "Your own logins for the tools your agent works with", keywords: "connections connect credentials token tokens github jira api key personal access login secrets tools" },
  { id: "tokens", label: "Access tokens", icon: "code", path: "/access-tokens", group: "team", sidebar: false, you: true, detail: "Use Servant from a script or a shell, without the app", keywords: "access token tokens personal pat api key script shell powershell curl terminal command line automation windows" },
  { id: "invite", label: "Invite people", icon: "addPerson", path: "/invite", group: "team", needs: "people", owner: true, sidebar: false, you: true, detail: "Share an invite to your server", keywords: "people invite join link teammates" },
  { id: "documents", label: "Documents", icon: "book", path: "/documents", group: "team", sidebar: true, you: true, detail: "Architecture, security and other documents for each project, the team's pages, and the abbreviations that expand as you type", keywords: "documents docs wiki pages specs architecture security design decisions notes knowledge handbook guide text shortcuts abbreviations lexicon glossary expand" },
  { id: "usage", label: "Agent usage", icon: "clock", path: "/leaderboard", group: "team", sidebar: false, you: true, detail: "How much each person uses the agent", keywords: "agent usage tokens leaderboard" },
];

export type Viewer = { features: Features; owner: boolean; fileDrop?: boolean };

/** Whether this person, on this server, has this place. */
export const reachable = (place: Destination, viewer: Viewer) =>
  (!place.owner || viewer.owner)
  && (!place.fileDrop || viewer.fileDrop === true)
  && (!place.needs || (place.needs === "talk" ? anyTalk(viewer.features) : viewer.features[place.needs] === true));

/** The places for the sidebar or for You, grouped and in order; a group with nothing in it is left out. */
export function destinationGroups(where: "sidebar" | "you", viewer: Viewer): { group: DestinationGroup; title: string; places: Destination[] }[] {
  return (["talk", "work", "team"] as const)
    .map(group => ({ group, title: GROUP_TITLE[group], places: DESTINATIONS.filter(place => place.group === group && place[where] && reachable(place, viewer)) }))
    .filter(entry => entry.places.length > 0);
}

/** Whether the sidebar should show a place as the one that is open. */
export function placeIsOpen(place: Destination, pathname: string, kind: string | undefined, features: Features): boolean {
  switch (place.id) {
    case "home": return pathname === "/channels" || pathname === "/";
    case "agent": return pathname === "/agent" || (!features.home && pathname === "/") || pathname.startsWith("/chat/") || (pathname === "/files" && kind === "chat");
    case "members": return pathname === "/members" || pathname === "/invite";
    case "recordings": return pathname === "/recordings" || pathname.startsWith("/recordings/");
    case "inbox": return pathname === "/inbox" || pathname.startsWith("/inbox/");
    case "documents": return pathname === "/documents" || pathname === "/wiki" || pathname === "/lexicon";
    default: return pathname === place.path;
  }
}
