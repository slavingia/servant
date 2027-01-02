# Sign in with Login.gov

People can join a Servant server by signing in with Login.gov. Anyone whose Login.gov account has an email address you allow gets in, with no invite. Off by default: until you turn it on, joining works as it always has.

## What it does

- **Who gets in.** You list email domains (`example.gov`, which covers `mail.example.gov`) and, for contractors, whole addresses. A look-alike such as `example.gov.evil.example` is refused. An empty list lets nobody in.
- **What they get.** An ordinary member account, with the agent access new people get on your server (`defaultAgentTier`). Projects are still shared one by one.
- **Invites still work,** and still decide the role. The person signs in with Login.gov as well.
- **New devices.** Signing in again on another device opens the same account.
- **A PIV or CAC card** can be required, with `"requirePiv": true`.
- **People you remove stay removed.** They need a new invite made for them by name; neither the open link nor the team link lets them back. This can only recognize someone who had signed in with Login.gov or confirmed an email address.

These don't ask for Login.gov:

- **An invite made on the server's own computer** for an owner, or for someone already on the team: `servant invite --owner`. This is the way back in if Login.gov is down or the settings are wrong.
- **Approving a new computer from a device that is already signed in** (the QR code on the Mac app and in the MCP server).
- **Devices that are already signed in.** Turning this on signs nobody out.

## Set it up in the sandbox

1. Sign in at `https://portal.int.identitysandbox.gov` with a `.gov` email address, make a team, then an app configuration. Choose OpenID Connect with **`private_key_jwt`**, and the lowest identity level (authentication only).
2. Make a key and a certificate on the server. The key never leaves it:

   ```sh
   cd "$SERVANT_DATA_DIR"     # server/data unless you moved it
   openssl req -x509 -newkey rsa:2048 -nodes -days 365 -subj "/CN=servant" -keyout sign-in.pem -out sign-in.crt
   chmod 600 sign-in.pem
   ```

   Upload `sign-in.crt` to the configuration. Login.gov uses the key in it and doesn't check the date it ends, so sign-in doesn't stop after a year. To change the key, upload the new certificate first: the portal accepts two while you change over.
3. Add the redirect address `https://<your server>/auth/callback`, exactly. As the push notification URL, give `https://<your server>/auth/push_notification`: [what it does](#when-something-happens-to-their-account).
4. Under attributes, allow `email` and `all_emails`, and `x509:presented` if you require a card.
5. In `config.json`:

   ```json
   "signIn": {
     "issuer": "https://idp.int.identitysandbox.gov/",
     "clientId": "urn:gov:gsa:openidconnect.profiles:sp:sso:example:servant",
     "keyFile": "sign-in.pem",
     "allow": ["example.gov", "pat@contractor.example"],
     "requirePiv": false
   }
   ```

   `clientId` is the issuer string of your configuration. `publicUrl` must be set.
6. Run `servant sign-in-link`. It checks the settings and prints the link to share. The link holds only the server's address and public key. It isn't a secret and doesn't expire.

A mistake in these settings closes the door instead of opening it: nobody can join until it is fixed, and the server says what is wrong when it starts.

If the team already uses Servant, have people attach Login.gov to the account they have as soon as it is on. Their devices are still signed in, so on one of them: **Settings**, **Link a computer**, **Make a link**. Then they open that link in another browser, or a private window, and sign in with Login.gov. Until they do, someone with no confirmed email address on file is a stranger to the server. It won't give them a name that is taken, but they could join a second time under another one.

## When something happens to their account

Login.gov tells the server, at `/auth/push_notification`, when something happens to the account of someone who has signed in here. Nothing needs turning on besides the address in the portal.

| At Login.gov | Here |
| --- | --- |
| They finished resetting a forgotten password, or the account was suspended or deleted | They are signed out on every device and their access tokens stop. A notice in Servant tells them why, once they are back |
| Anything else, such as a reset that was only started, or too many wrong codes | Nothing. Anyone who knows a person's address can cause some of these, so acting on them would let a stranger sign people out |

- **They come back by signing in again.** Nobody is taken off the team, and nothing they wrote changes. After deleting their Login.gov account and making a new one, they also need `servant sign-in-reset "<name>"`.
- **This includes owners.** `servant invite --owner` on the server's own computer is still the way back in.
- **Only Login.gov can say so.** Each event is signed. The server checks the signature against Login.gov's published keys, that it is an event and not a sign-in token, who it is from, that it is for this app, and its dates. Only devices and tokens from before the event stop, so the same one arriving twice, or late, doesn't undo a new sign-in.
- **It is not certain to arrive.** Login.gov doesn't keep trying while your server is down. Removing someone in Servant is what takes them off the team.

The log says which event came and how many devices it signed out, not whose.

## Going live

Production is `https://secure.login.gov/`. It needs an agreement between your agency and Login.gov that covers this app, and an authorization to operate for where the server runs. Login.gov's own guide has the current steps and timing: `https://developers.login.gov`.

On AWS, `signIn` goes in the team file and takes the place of Cognito: [aws.md](aws.md#logingov-instead-of-cognito). Anywhere else, if something in front of the server asks for a sign-in too, people meet both. Login.gov accepts only `private_key_jwt` or PKCE, never a client secret, so it can't be plugged into Cognito or a load balancer. The callback address also has to be reachable through whatever is in front.

## When someone is stuck

| What they see | What to do |
| --- | --- |
| Their account has no email address this team accepts | They add their work address to their Login.gov account, or you add it to `allow` |
| Their email belongs to someone who signs in with a different account | Their Login.gov account was replaced, or the address now belongs to someone new. Make sure which, then `servant sign-in-reset "<name>"` |
| They were taken off the team | Make them a new invite by name: `servant invite --name "<name>"` |
| Sign-in isn't working right now | Read the server's log: it says what failed. An owner can always use `servant invite --owner` |

## How it works

1. The app asks the server to start (`POST /v1/pair/sign-in {client, code?}`), inside the encrypted transport. It gets an `id`, a `secret` it keeps, and the address to open.
2. The person signs in. Login.gov sends their browser to `/auth/callback`, a plain web page because a browser opens it.
3. The server exchanges the code, signing the request with its own key. It checks the ID token's signature against Login.gov's published keys, then its issuer, audience, expiry, nonce and access-token hash. It reads the account's email addresses, and whether a card was presented, from Login.gov directly. The tokens are then dropped: they are never stored, logged or given to the app.
4. The callback gives the browser a one-time value, `done`, and sends it to the web app or to `servant://pair`.
5. The app shows who signed in (`POST /v1/pair/sign-in/finish`), asks for the agreement and, for someone new, a name. Then it joins (`POST /v1/pair`) with `id`, `secret` and `done`.

Joining needs all three. Someone who sends you their own sign-in link has the `secret` but never gets your `done`. An app that catches the address on your phone has the `done` but not the `secret`. A sign-in works once, belongs to the invite it started from, lasts an hour while the person is away and fifteen minutes once they are back, and is held only in the server's memory. A restart means signing in again.

Saved for each person: Login.gov's identifier for them on this app (`signIn` in the server's state; it is different for every app and is never shown to other people) and the confirmed email address. The account is matched by that identifier first and by a confirmed address second.

Another OpenID Connect provider works the same way if it supports `private_key_jwt` and RS256 and says `email_verified: true`. Only its `email` is used, and `requirePiv` isn't available.

## Not built yet

- Sessions that end (`sessionMaxHours`) still ask for an emailed code, not Login.gov. Without email codes set up, sessions don't end.
- Attaching Login.gov from your profile. Today that is done with a sign-in link, as above.
- Login.gov's logout. Signing out of Servant doesn't sign you out of Login.gov.
