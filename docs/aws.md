# Servant on one EC2 instance

For a team whose people describe changes to their app and try them as live previews, on a server in your own AWS account. One command makes everything and one command removes it. Only people you name can sign in, with Cognito or [with Login.gov](#logingov-instead-of-cognito).

This was written and tested without an AWS account: [what was tested](#what-was-tested-and-what-was-not) says what that leaves. Nothing here is an authorization to operate; ask whoever grants those before real work goes on it.

## What you get

```text
a named person's browser
   |  HTTPS
load balancer ---- Cognito: password, and a code from their phone
   |  says, signed, who they are
instance, in a private network, with no address of its own
   gate      checks the signature and your list of people
   Servant   messages and chats, on the encrypted data disk
   broker    the only service that uses the instance's role: Bedrock, and GitHub for one repository
   one more user of the computer: the team's agent, its copies of the code, the previews
```

- **No way in but the load balancer.** There is no SSH and no open port. You run the server through AWS Systems Manager.
- **No model key.** The broker signs each request with the instance's role, which may use the one model you name.
- **A GitHub token** for the one repository is in Secrets Manager. Only the broker reads it.

## What you need

1. **An AWS account** where you may make networks, roles, a load balancer, a Cognito pool and an instance, and the [`aws` command](https://docs.aws.amazon.com/cli/latest/userguide/getting-started-install.html), signed in (`aws login`).
2. **An address**, such as `servant.example.gov`. Easiest is a domain whose DNS is in Route 53 in the same account: give its zone's id. Otherwise ask for a certificate in AWS Certificate Manager, in the same region, and give its ARN; the command tells you which DNS record to make.
3. **Claude on Amazon Bedrock**, turned on for the account. Read the model's page in the [Bedrock guide](https://docs.aws.amazon.com/bedrock/latest/userguide/model-cards.html) first: some models keep what they are sent. As of 1/1/2027 the page for Claude Opus 5.6 says Amazon keeps requests and answers for up to 30 days unless the account is approved for zero retention, and that people may review what is flagged. The pages for Opus 5.5 and Sonnet 5.6 have no such section.
4. **A GitHub token**: fine-grained, for the one repository, with **Contents** and **Pull requests** set to read and write. The organization may have to approve it. Protect the main branch in GitHub too.
5. **The email address of each person.**

## Set it up

```sh
cp deploy/aws/team.example.json team.json       # fill it in; keep it out of git
deploy/aws/deploy.sh team.json check            # what the account has and lacks. Changes nothing
deploy/aws/deploy.sh team.json                  # shows what it would make, asks, then makes it: about 20 minutes
deploy/aws/deploy.sh team.json token            # paste the GitHub token; it is not shown
deploy/aws/deploy.sh team.json ask-model        # the model should answer "ready"
deploy/aws/deploy.sh team.json invite --name 'Pat Tester' --role owner      # your own sign-in, once
```

In `team.json`:

| Field | What it is |
| --- | --- |
| `stack` | A short name. Everything in the account is named after it |
| `domain`, and `hostedZoneId` or `certificateArn` | The address, as above |
| `people` | Everyone who may sign in |
| `model` | An inference profile that starts with `us.` (or `us-gov.`), so requests stay in the United States |
| `instanceType` | `m7i.xlarge` unless you say otherwise. See [size](#size-and-cost) |
| `project.live` | How the app is started: [live-prototyping.md](live-prototyping.md). `{port}` is filled in. Without it, people can ask about the code but not prototype |
| `deploySubject`, `deployProvider` | Only to [deploy from GitHub](#deploy-from-github) |
| `projects` | A list of more projects, each like `project`. There is one GitHub token, and a fine-grained token changes one owner's repositories only: public ones of another owner can be read and not changed |

### An app that needs Ruby and a database

Add `"ruby": "3.4.10"`, with the version the app needs, to `team.json`. The server then has that Ruby, PostgreSQL and Redis, and building Ruby makes the next update some minutes longer. In the project's `live` block, put `with-services` in front of what sets the app up and what starts it:

```json
"live": {
  "install": ["with-services", "bin/setup"],
  "command": ["with-services", "bundle", "exec", "rackup", "--port", "{port}", "--host", "127.0.0.1"],
  "cookies": true,
  "frame": "desktop"
}
```

Each preview has a PostgreSQL and a Redis of its own. They run as the person whose preview it is, listen on sockets only that person can open and on no port, and end with the preview; the data stays for the next start. The app finds them by `PGHOST`, `PGUSER` and `REDIS_SOCKET`. `"cookies": true` lets people sign in to the app in its preview ([live-prototyping.md](live-prototyping.md#isolation)).

If the account requires a permissions boundary on roles, or approved images: `BOUNDARY=arn:... AMI=ami-... deploy/aws/deploy.sh team.json`. The image must be Ubuntu 24.04. `CIDR=...` lets in only one range of addresses, such as your VPN's.

## Invite people

1. Cognito emails each person in `people` a temporary password when you deploy. It comes from `no-reply@verificationemail.com` and may land in junk. They choose a password and set up a code app on their phone.
2. Get one link for the team and send it to them: `deploy/aws/deploy.sh team.json invite`. They open it after signing in and give their name. The link lasts 7 days, and is no use to anyone who is not on the list.

Use the browser. The phone and Mac apps can't pass the load balancer's sign-in.

After 12 hours the sign-in ends. The app then says so, and loading the page again signs in.

**To add or remove someone**, change `people` and run `deploy.sh team.json` again. Someone removed is turned away as soon as it finishes. Also remove them in Servant, under People.

## Run it

| To | Do |
| --- | --- |
| Update Servant | `git pull`, then `deploy/aws/deploy.sh team.json`. People are cut off for a few seconds to a few minutes, and replies in progress end |
| See what it is doing | `deploy/aws/deploy.sh team.json logs` |
| Open a shell on it | `aws ssm start-session --target <instance id>` |
| Limit what the agents spend | Daily limits for each person in Servant, and an AWS budget with an alert |
| **Take it all down** | `deploy/aws/deploy.sh team.json delete`. Asks for the name first. The data disk stays as a snapshot until you delete that |

Ubuntu's security fixes install themselves; if one needs a restart, it happens at 08:00 UTC. Node, mote and Servant change only when you update.

### Deploy from GitHub

GitHub Actions can put each change to `main` on the server once its checks pass ([aws-deploy.yml](../.github/workflows/aws-deploy.yml)). No AWS key is kept in GitHub: it signs in for each deploy with a role that can run one document on this one instance, and change one tag.

1. Find what GitHub calls your repository when it signs in, and add the result and `:environment:aws` to `team.json` as `deploySubject`:

   ```sh
   gh api repos/example-org/servant/actions/oidc/customization/sub --jq .sub_claim_prefix     # repo:example-org@12/servant@34
   ```

   ```json
   "deploySubject": "repo:example-org@12/servant@34:environment:aws"
   ```

   If that prints nothing, it is `repo:example-org/servant`. An account can have one provider for GitHub: if yours has it already (`aws iam list-open-id-connect-providers`), give its ARN as `deployProvider`.
2. `deploy/aws/deploy.sh team.json` makes the role.
3. `deploy/aws/deploy.sh team.json github` makes the environment in GitHub, which only `main` may use, and turns deploys on.

What to expect:

- **Each deploy cuts people off** for a few seconds to a few minutes and ends replies in progress, as a deploy by hand does. When several changes land together, only the newest deploys.
- **To go back**, run the **EC2 deploy** workflow with an earlier commit on `main`. The next change to `main` moves the server forward again.
- **To stop**, delete the repository variable `SERVANT_AWS_REGION`.
- **Changes to `template.yaml` or `team.json` still need you** to run `deploy.sh`. GitHub can't change the stack.
- **Whoever can merge to `main` can now change what the server runs**, as root. Protect the branch.
- The workflow's log is public where the repository is, so it says only how a deploy went. `deploy.sh team.json logs` says why.

**What is lost when something breaks.** Messages are on a disk of their own, so a restart or a crash loses only replies in progress. If the disk itself is lost, you go back to the last nightly snapshot: up to a day. Two weeks of snapshots are kept. To go back to one:

```sh
aws ec2 describe-snapshots --owner-ids self --filters Name=tag:Name,Values=<stack>-data
SNAPSHOT=snap-... deploy/aws/deploy.sh team.json
```

Stop the instance and detach its data disk first (`aws ec2 stop-instances`, `aws ec2 detach-volume`): the stack can't attach the new disk while the old one is there. The same goes for a new `AMI`, which makes a new instance. Try this once before you depend on it.

## One agent for the team

Everyone shares one agent. It has one user of the computer, made the first time anyone uses it ([as-person](../deploy/aws/bin/as-person)), and one folder, `/srv/servant/people/team`:

- **One memory** (`mote/BODY.md`): what one person has it remember, it knows for everyone.
- **A file for each person** (`<account id>.md` in the `users` folder of `mote`): how they like to work. Servant says who is writing, and mote reads that person's file and no other.
- **One conversation for a chat**, however many people write in it.

What that means for the people on the list:

- **Private chats are private from people, and not from the agent.** Teammates can't open them in Servant. The agent keeps its copy of every chat in its folder, and it is told not to read or repeat another chat. That is an instruction and not a wall. Put on one server only people who may see each other's work.
- **The agent doesn't use anyone's own logins.** [Connections](connections.md) are off here, because one person's reply could read what another's was given.
- **Everyone's agent can read every project on the server**, whatever their access to it in Servant.

A server set up before 2027-01-01 gave each person an agent of their own. Their chats are still there, and the shared agent is given the last of what was said in each. What the old agents remembered is not carried over: it was each person's. A prototype already open stays in its person's folder, with their user, until it is merged or discarded.

## What the agent is kept from

Agents run code from the repository, and code its packages bring, so what they may reach is set by the system and not by asking nicely.

| | How |
| --- | --- |
| Agents from Servant's data | The messages, keys and settings belong to another user. An agent can't gain rights: `sudo` does nothing for it. A file it names is sent only if it is really in the agent's folder |
| Files meant for the agent | Attached documents, messages too long to send and a project's reference files are kept with the messages. Before a reply starts, Servant puts copies in the agent's folder, under `files/<chat>/`, and the agent is told that path. Deleting the chat deletes the copies |
| Agents from the instance's role | The firewall lets only root and the broker ask for the role's credentials. IMDSv2 is required and answers go no further than the instance |
| Agents from skipping a check | Where [built-in entitlements](entitlements.md#built-in-entitlements) are checked, the agent's shell reads Servant's guard from `/srv/servant/guard`, which its user can read and not change. If the guard can't be read, nothing starts |
| Agents from the keys | They ask the broker on localhost. It allows one model, one repository, and pushes only to `live/...` branches. Nobody can push to main from here |
| Agents from your network | The instance has a network to itself, and agents can't reach private addresses at all |

What this does **not** do:

- **An agent can reach the public internet** over HTTP and HTTPS, because installing packages needs it. A prompt hidden in a web page or a package could have it send the code it can see somewhere. Use sample data only. [Servant's network gate](agent-egress.md) was not tried with this setup.
- **The agent and the server share one kernel**, so a flaw in Linux could cross between them.
- **The repository is the team's.** Everyone on the list can read all of it and open pull requests under the one token.
- **The agents can use the model**, as much as your limits allow.
- **`/l/` addresses pass the load balancer without a name.** A preview's page runs in a sandbox that sends no cookies. The address holds a random token that Servant gives to someone signed in; it ends after 30 minutes without use, 12 hours at most, or when they lose the chat. Anyone they give it to in that time sees the preview.
- **Whoever manages the AWS account** can read everything here.

## Size and cost

US East (N. Virginia), from AWS's public prices on 1/1/2027, for 730 hours:

| | A month |
| --- | --- |
| `m7i.xlarge` instance, 4 vCPUs and 16 GB ($0.2016 an hour) | $147 |
| NAT gateway ($0.045 an hour, and $0.045 a GB) | $33 |
| Load balancer ($0.0225 an hour, and a little for use) | $17 |
| Three public IPv4 addresses ($0.005 an hour each) | $11 |
| 130 GB of gp3 disk ($0.08 a GB) | $10 |
| Nightly snapshots ($0.05 a GB that changed) and one secret | about $5 |
| Cognito, for fewer than 10,000 people | $0 |
| **Together** | **about $223** |

The model is extra, by use, and is likely to be the larger part.

A development server for a large app was measured at 2.8 GB, so 16 GB runs about 3 previews at once; one more waits, or takes the place of one nobody is using. `m7i.2xlarge` (32 GB, $294) runs about 9 and makes it about $370 in all. Changing `instanceType` and running `deploy.sh` restarts the instance.

## Login.gov instead of Cognito

With `signIn` in the team file, Servant asks people to sign in with [Login.gov](login-gov.md) by itself and Cognito is not asked. People sign in once, not twice, and the phone and Mac apps work too, because nothing stands in front of them.

1. Get the server's certificate: `deploy/aws/deploy.sh team.json sign-in-certificate`. Its key never leaves the server.
2. Make the app configuration at Login.gov as in [login-gov.md](login-gov.md#set-it-up-in-the-sandbox), with that certificate, the redirect address `https://<your domain>/auth/callback` and the push notification URL `https://<your domain>/auth/push_notification`. Skip the steps there about `config.json`.
3. Add this to the team file, then run `deploy/aws/deploy.sh team.json`. GitHub can't do this step: it only updates the server.

   ```json
   "signIn": {
     "issuer": "https://idp.int.identitysandbox.gov/",
     "clientId": "urn:gov:gsa:openidconnect.profiles:sp:sso:example:servant",
     "allow": ["pat.tester@example.gov", "jo.park@example.gov"]
   }
   ```

4. Anyone who already uses this server, you included, is still signed in. Have them attach Login.gov to their account now, from that browser: [login-gov.md](login-gov.md#set-it-up-in-the-sandbox) says how.
5. Share the link from `deploy/aws/deploy.sh team.json sign-in-link`.

**Who gets in.** Without `allow`, it is the addresses in `people`. A whole domain (`"allow": ["example.gov"]`) lets in everyone there. On this setup each of them may use the agent, which you pay for, and work in every project that doesn't name its own `access`. Set `"defaultAgentTier": 0` to let people in without the agent until an owner gives it to them.

**What is different afterwards:**

- **The address is open to the internet.** Anyone can load the sign-in page and the public pages. Everything else needs a device that has signed in. `CIDR=...` still limits who can reach it at all.
- **Nobody is asked again every 12 hours.** A device stays signed in until it is removed, or Login.gov says the person's password was reset or their account was closed ([login-gov.md](login-gov.md#when-something-happens-to-their-account)).
- **Taking someone off the list doesn't remove them.** It only stops them joining again. Remove them in Servant, under **People**, which signs them out everywhere at once.

**Going back:** take `signIn` out and run `deploy.sh` again. The Cognito pool is kept for this, and costs nothing. If anything in `signIn` is wrong, `deploy.sh` refuses it and Cognito stays on. `signIn` in the server's own `config.json` is always set from the team file.

**Changing the key.** The certificate says it lasts a year, but Login.gov doesn't check that, so nothing stops when it ends. To change the key anyway, remove `sign-in.pem` and `sign-in.crt` from `/srv/servant/data`, run `deploy.sh`, and give Login.gov the new certificate. Nobody new can join in between; people already signed in aren't affected.

## If sign-in should be your agency's

Cognito holds the list so that nobody outside your team has to do anything. To use an agency's sign-in instead, add it to the Cognito pool as an OpenID Connect or SAML provider, or change the load balancer's two `authenticate-cognito` actions in [template.yaml](../deploy/aws/template.yaml) to `authenticate-oidc`. The gate still checks each email against `people`, so the provider must send a confirmed email address. Both need a client secret. A provider without one, such as Login.gov, goes in `signIn` as above. In GovCloud use `signIn` or the second: AWS doesn't list Cognito sign-in for load balancers there.

## What was tested, and what was not

On every change, [CI](../.github/workflows/aws.yml) installs all of this on a fresh Ubuntu 24.04 computer with the real agent, and stand-ins for Bedrock, the role, GitHub and the load balancer ([e2e.mjs](../deploy/aws/e2e.mjs)). Two people sign in, share the agent and its memory, prototype and open a pull request, and the agent tries to reach what it shouldn't. The template is linted.

Not tested, because it needs an account: making the stack, the real sign-in pages, a real answer from Bedrock, Systems Manager, the nightly snapshot, and going back to one. Deploying from GitHub has not been tried with a real account either. IAM Access Analyzer has checked that role's two policies, and not the others. `deploy.sh check` and `ask-model` are there for the first two minutes with a real one.
