# The agent's network gate

Off by default. When it is on, the agent runs in a sandbox whose only way out to the network is a small proxy inside the Servant server, and that proxy refuses everything it has not been told to allow. A person's agent reaches a host only when that person holds an [entitlement](entitlements.md) that covers it.

## What happens to a connection

1. A host on the server's `always` list goes through for anyone. This is for what the agent itself needs to run, such as the model provider.
2. Otherwise the connection is judged for a person:
   - if it carries a person's token (each reply's own process does: Servant starts it with the token in its proxy variables), for that person;
   - if it carries none, for everyone whose agent is working at that moment, and it goes through only when every one of them may reach the host. With nobody working, it is refused.
3. A person may reach a host when they hold an entitlement that covers it.
4. A refused connection gets `403` with a line the agent can read ("it needs the entitlement "Tax data API", which the person you are working for does not hold"), is written down, and the person (or the owners, when no entitlement covers the host) is told once.
5. The proxy never connects to this machine, the local network or other private address ranges, whatever an entitlement says, so a public name cannot be pointed inward.

6. A connection that is let through is written down first: who it was for (or the agent itself, for an `always` host with nobody working), the host, the day, and how many that day. If it can't be written down it isn't made. Owners see the latest under **Recently reached** in Entitlements (`egress.reached` in `GET /v1/entitlements`).

HTTPS stays encrypted from the agent to the site: the proxy sees the host name and port and nothing inside. It stores no request or reply text.

## Turn it on

1. In the server's `config.json`:

   ```json
   "agentEgress": { "mode": "ask", "port": 8790, "always": ["models.example.gov"], "holdSeconds": 0 }
   ```

   - `mode`: `"ask"` turns the gate on. Anything else is off.
   - `port`: where the proxy listens on localhost (default 8790).
   - `always`: hosts every agent may reach without an entitlement. Put the model provider here, and as little else as you can.
   - `holdSeconds`: how long a refused connection waits for the person's manager before it fails (0 to 120). 0 fails at once and the agent tries again later.

2. Restart the server. It logs `agent network gate on 127.0.0.1:8790`. `always` and `holdSeconds` are read again for every connection; turning the gate on or off, or changing the port, needs a restart.

3. Start the agent through the sandbox wrapper instead of directly. Servant starts mote itself, one process for each reply ([agent.md](agent.md)), so the wrapper goes where Servant looks for the command. Write a two-line script and name it in `config.json` as `"agent": { "command": "/Users/you/servant-agent.sh" }`:

   ```sh
   #!/bin/sh
   exec /Users/you/servant/scripts/run-agent-sandboxed.sh /Users/you/.local/bin/mote "$@"
   ```

   Servant starts each reply with the gate's address and that person's token already in the proxy variables. The wrapper keeps them; it sets the plain address only when there is no token. Settings for the wrapper (`SERVANT_EGRESS_PORT` when the port isn't 8790, and the path settings in step 4) go in that script, before the `exec` line: Servant passes none of its own variables on to the agent.

   On a Mac the wrapper uses `sandbox-exec`: the command and everything it starts can open outbound connections only to the gate's port (and local sockets between its own processes). It can still listen, read and write files and run commands. `SERVANT_SANDBOX_LOCAL_PORTS="9222 5432"` opens other localhost ports it needs. On Linux the wrapper uses `systemd-run` with `IPAddressDeny=any` and `IPAddressAllow=localhost`. If no sandbox is available the wrapper refuses to start the agent rather than start it open.

4. Close the server's own files to the agent (Mac). The agent runs as the same user as the server, so without this it can read the server's keys and databases whenever it may read files at all, including the secret that signs the tokens saying whose traffic is whose. Close the data folder and open only the folders the agent is handed files in, and `agent`, where its homes, its sessions and the shell guard are:

   ```sh
   export SERVANT_SANDBOX_DENY_PATHS="/Users/you/servant/server/data:/Users/you/.config/servant"
   export SERVANT_SANDBOX_ALLOW_PATHS="/Users/you/servant/server/data/agent:/Users/you/servant/server/data/chat-files:/Users/you/servant/server/data/project-files:/Users/you/servant/server/data/prototypes:/Users/you/servant/server/data/long-messages"
   ```

   A closed path can't be read, written, listed, moved, copied or linked to by the agent or anything it starts, and a file that doesn't exist yet is closed for when it does. Paths must be absolute; the wrapper refuses to start if one can't be resolved. On Linux the wrapper refuses these two settings rather than ignore them. The agent is a process the worker starts, not a unit of its own, so there is no unit to put `InaccessiblePaths=` in: closing the server's files to the agent is Mac only for now. `agent/sessions.db`, inside the opened folder, holds which session belongs to which chat and nothing that was said.

5. Make entitlements for the systems the team's agents should reach ([entitlements.md](entitlements.md)).

The gate without the sandbox does nothing: a command can ignore the proxy variables. The sandbox without the gate leaves the agent with no network at all, which is the safe way for it to fail.

## What the sandbox isolates

The sandbox is the operating system's, not Servant's code. On a Mac the wrapper starts the agent with `sandbox-exec` and a profile it builds from the settings above; on Linux it is a systemd scope (`IPAddressDeny`/`IPAddressAllow`; files are not closed there). The kernel applies the rules to the command and to every process it starts, so a child or grandchild can't shed them. `server/sandbox.test.mjs` tries each of these from inside the real Mac sandbox (`cd server && node --test sandbox.test.mjs`).

| | Enforced by the OS | What the test shows |
| --- | --- | --- |
| **Network** | Yes | Only the gate's port answers. Another local service is refused, for the command and for a process two shells down. A port named in `SERVANT_SANDBOX_LOCAL_PORTS` opens, and only that one. |
| **Files** | Yes, for the folders the operator closes | A closed folder can't be read, listed, written, deleted from, copied out of or hard-linked out of: by its path, through a link from outside, by a `..` detour through an open folder, or from a child of a child. A folder opened again inside it still works. A database's `-wal`, `-shm` and `-journal` files are closed with it. |
| **Processes** | Yes, in that every process the agent starts is inside the same sandbox | The same refusals apply two processes down. |
| **Credentials** | Only as files | Keys and databases in a closed folder are out of reach. See what is not isolated, below. |

The agent can run terminal commands inside the sandbox when the person's entitlements allow it; those commands are what the rules above hold.

What it does **not** isolate, so nobody assumes it does (the same test file states these as facts):

- **The environment.** The wrapper passes the agent's environment variables through. Anything secret in them can be read by a command the agent runs. Keep secrets out of the agent's environment; a person's own tool tokens are handed to their own commands on purpose ([connections.md](connections.md)).
- **The rest of the disk.** Only the folders named in `SERVANT_SANDBOX_DENY_PATHS` are closed. Everything else the Mac user can read, the agent's commands can read.
- **An older hard link.** The rules go by path. A second name for a closed file, made outside the sandbox before it started and kept outside the closed folder, still reads. A sandboxed command can't make one.
- **Other processes of the same user.** Signals and inspection of the user's other processes are not restricted by this profile.
- **Linux files.** The wrapper refuses to start with the path settings on Linux, and nothing else closes folders to the agent there.

## Limits

Say these out loud before relying on it.

- **Hosts, not content.** Allowing a host allows everything on it that the agent's credentials can do, including sending data to it.
- **Web and browser tools that go through a gateway** are seen as the gateway's host. If the gateway is on the `always` list, the agent can read any public page through it and the gate does not see which. Leave it off the list unless that is acceptable.
- **Whose traffic it is.** Each reply is its own process, started with that person's token in its proxy variables, so the agent and the commands it runs present that token to the gate and are judged for that person alone. In a thread several people share, each reply is still one person's. Traffic that carries no token (a program that reads the proxy's address but drops the name in it) is judged for everyone whose agent is working at that moment: agent chats, replies to `@agent`, and wiki pages the agent is writing. Two people working at once can then only reach what both may reach; that is strict, never loose.
- **The token is not a wall between people.** It keeps a command honest about whose it is. Commands still run as one user on one computer, and one that goes looking can read another's environment. For a real wall, run each person's agent under its own account or container.
- **Tools that don't use a proxy** (some websocket and browser paths) have no network inside the sandbox.
- **The Linux wrapper has not been run on a server yet**; the Mac one has.
- Apart from the network and the paths you close (step 4), files and commands on the server's computer are as open to the agent as they were; see [member-security.md](member-security.md). The agent's own home (its settings, memory and skills) has to stay readable to it.
