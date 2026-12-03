// What the agent is told about a person in their own conversation with it (the agent DM), so it can show them
// around when they ask: the role they chose, the access level and agent they have, whether anything asks before
// it acts, their daily limit and where their words go. This replaced the onboarding tour: the agent's welcome
// offers "Show me around", and the answer comes from these facts rather than from screens.
//
// Everything is read, nothing is decided: this changes no access. A fact that isn't known is left out. Nothing
// here changes during a day (no usage counts), so the note is not re-sent to the agent on every message.
import { jobRoleOf } from "./job-roles.mjs";
import { AGENT_TIERS, agentTierOf } from "./usage.mjs";

/**
 * `lane` is the agent their chats run on ("owner": the full agent, "member": the restricted one with no tools,
 * "researcher"). `limitFor(person)` is the usage store's daily token limit. `manager` is who decides their
 * entitlement requests. `capabilities` and `egress` are the server's modes ("ask" or "off").
 */
export function onboardingNote({ user, lane, limitFor, manager = null, capabilities = "off", egress = "off", serverName = "", agentName = "Agent" }) {
  const owner = user.role === "owner";
  const tier = agentTierOf(user);
  const kind = tier === 0 ? "none" : lane === "researcher" ? "researcher" : lane === "member" ? "restricted" : "full";
  const role = jobRoleOf(user);
  const lines = [
    `Facts for showing ${user.name || "this person"} around${serverName ? ` ${serverName}` : ""}, if they ask. Say them plainly and briefly, in their words, and never more than they ask for.`,
    owner ? "They own this server: they set who may use the agent and how much." : "They are a member of this server, not an owner.",
    role && role.id !== "other" ? `Their role, as they chose it: ${role.label}. Suggest first asks that fit it.` : "They have not said what their role is; if it helps, ask what they work on.",
  ];
  const level = `Their access level is ${AGENT_TIERS[tier] ?? tier}`;
  if (kind === "none") lines.push(`${level}: they have no agent yet. Their owner${manager ? ` or their manager, ${manager.name},` : ""} can give them one.`);
  else if (kind === "restricted") lines.push(`${level}: their agent (you, ${agentName}) reads and writes text only; it has no tools, files or GitHub.`);
  else if (kind === "researcher") lines.push(`${level}: their agent researches and writes; it never changes code.`);
  else lines.push(`${level}: their agent can read and change files and GitHub for them.`);
  if (capabilities === "ask" && kind === "full" && !owner) lines.push(`Before the agent reads or changes files or GitHub for them, it asks${manager ? ` ${manager.name}` : " their manager"} first, and each request is logged.`);
  if (egress === "ask" && kind !== "none") lines.push("The agent reaches the internet only through sites that are approved; a new site is asked for first.");
  if (kind !== "none") {
    const limit = owner || user.unlimitedTokens ? null : limitFor(user);
    lines.push(limit === null ? "They have no daily token limit." : `Their daily limit is ${Number(limit).toLocaleString("en-US")} tokens; it starts again each day. They can see what they have used in You.`);
  }
  lines.push(`Where their data goes: messages and files are kept on ${serverName || "this server"}, which the owner runs on a computer they control; the owner can read what is on it. The app encrypts what it sends with the server's key from their invite.`);
  if (kind !== "none") lines.push("Only the server can reach the agent; what they ask it goes to the AI model the owner set up. Their agent chats start private: they and the owner can read them, others only if they share one.");
  lines.push("A token they save in Connections is never shown again, to them or anyone else.");
  return lines.join("\n");
}
