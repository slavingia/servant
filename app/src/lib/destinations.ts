// Every place a person can go, once. Search reads all of this list and Settings the places that are settings (the sidebar
// has only projects, chats and people), so a place has one name, one icon and one position everywhere, and a new place is added in one line.

export type Destination = {
  id: string;
  /** The one name for this place. */
  label: string;
  /** An AppIcon name; no two places share one. */
  icon: string;
  path: string;
  /** Only for the owner. */
  owner?: true;
  /** Under its name in Settings, for the places that are settings. Search finds the rest. */
  settings?: string;
  /** How search describes and finds it. */
  detail: string;
  keywords: string;
};

export const DESTINATIONS: Destination[] = [
  { id: "agent", label: "New chat", icon: "compose", path: "/agent", detail: "Start a chat with the agent", keywords: "assistant ai help ask chat new" },
  { id: "chats", label: "All chats", icon: "chat", path: "/chats", detail: "Yours and the team's, with the archived ones", keywords: "chats list archive archived team shared" },
  { id: "members", label: "People", icon: "people", path: "/members", detail: "Everyone on your server", keywords: "people members directory" },
  { id: "entitlements", label: "Entitlements", icon: "key", path: "/entitlements", settings: "What your agent can reach", detail: "What your agent may reach, and the requests waiting on you", keywords: "entitlements access permissions approve approval request grant manager network hosts gate sandbox" },
  { id: "connections", label: "Connections", icon: "plug", path: "/connections", settings: "Tools your agent signs in to as you", detail: "Your own logins for the tools your agent works with", keywords: "connections connect credentials token tokens github jira api key personal access login secrets tools" },
  { id: "tokens", label: "Access tokens", icon: "code", path: "/access-tokens", settings: "Use Servant from a script or a shell", detail: "Use Servant from a script or a shell, without the app", keywords: "access token tokens personal pat api key script shell powershell curl terminal command line automation windows" },
  { id: "invite", label: "Invite people", icon: "addPerson", path: "/invite", owner: true, detail: "Share an invite to your server", keywords: "people invite join link teammates" },
  { id: "usage", label: "Agent usage", icon: "clock", path: "/usage", settings: "How much each person uses the agent", detail: "How much each person uses the agent", keywords: "agent usage tokens cost" },
];

export type Viewer = { owner: boolean };

/** Whether this person has this place. */
export const reachable = (place: Destination, viewer: Viewer) => !place.owner || viewer.owner;

/** The places Settings lists, in order. */
export const settingsPlaces = (viewer: Viewer) => DESTINATIONS.filter(place => place.settings && reachable(place, viewer));
