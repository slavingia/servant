# Claude on Google Vertex

Servant's agent can reach Claude through your own Google Cloud project on Vertex AI, instead of through OpenRouter or Anthropic's API. Prompts then go only to Google, under your organization's cloud agreement, and there is no API key to keep: the agent signs in with Google credentials.

It is off until a profile asks for it. Stock Hermes needs no changes: the bridge adds the provider when it starts (`server/hermes_vertex.py`). A Hermes that already has a `vertex-anthropic` provider is left alone.

## Turn it on

The quick way, once Claude is enabled in your project and you've signed in with `gcloud auth application-default login`:

```sh
scripts/use-vertex-claude.sh example-project        # region us, model claude-opus-4-7
```

Then restart the bridge. Step by step instead:

1. In your Google Cloud project, enable Claude in Vertex AI Model Garden.
2. Sign in on the computer that runs the agent: `gcloud auth application-default login`.
3. Install Hermes with its Anthropic and Vertex extras, for example `pip install -e '/path/to/hermes[anthropic,vertex]'`.
4. In the profile's `config.yaml`:

   ```yaml
   model:
     default: claude-opus-4-7
     provider: vertex-anthropic
   vertex:
     project_id: example-project
     region: us          # us, eu, global, or a region such as us-east5
   ```

5. Restart the bridge (`scripts/run-hermes-servant.py`). It prints `Claude on Vertex is on for this profile`.

## Optional: a fallback that doesn't sign out

A person's Google sign-in lapses after some hours. A service account keeps the agent working until someone signs in again:

```yaml
fallback_providers:
  - provider: vertex-anthropic-sa
    model: claude-opus-4-7
vertex_sa:
  project_id: example-project
  region: global
  credentials_file: /path/to/service-account.json
```

Keep the key file outside the repository and readable only by the account that runs the agent.

## What it does and doesn't do

- Requests go only to Google's Vertex host for the configured region. Credentials are refused for any other address.
- Google credentials refresh by themselves, so a long session doesn't fail when a token expires.
- Missing settings stop the agent with the setting to add (for example `vertex.project_id`), never a quiet switch to another provider.
- Other providers work exactly as before.
- It doesn't decide whether a model or route is approved for your work. Check that with whoever approves your cloud use.

## Check it

```sh
/path/to/hermes/venv/bin/python scripts/test-hermes-vertex.py /path/to/hermes
```

It runs against a stock Hermes checkout with stand-in credentials and a fake Vertex, and checks the exact request: Vertex address, Google sign-in header, no API key, the fallback's key file, and that other providers are untouched. It needs no network.
