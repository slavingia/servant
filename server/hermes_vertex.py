"""Claude on Google Vertex AI for a stock Hermes, turned on from the profile's config.yaml.

Hermes can reach Gemini on Vertex but not Claude. This adds two model providers to the
bridge's Hermes process, without changing Hermes' source:

- ``vertex-anthropic``: the person signed in on this computer (Google Application Default
  Credentials, ``gcloud auth application-default login``). Settings under ``vertex:``.
- ``vertex-anthropic-sa``: a service-account key file, which doesn't lapse like a sign-in.
  Settings under ``vertex_sa:``. Meant as the fallback when the sign-in runs out.

It is off unless the profile names one of them, as its model provider or in
``fallback_providers``. Then nothing goes to OpenRouter or Anthropic's own API: the
requests go to Vertex in your Google Cloud project, signed with Google credentials. There is
no API key. See docs/vertex-claude.md.

Hermes looks these functions up on their modules each time it uses them, so replacing the
module attribute reaches every caller. A Hermes that already has the provider is left alone.
"""
from __future__ import annotations

import os
import re
from pathlib import Path
from urllib.parse import urlparse

PROVIDERS = ("vertex-anthropic", "vertex-anthropic-sa")
SA_PROVIDER = "vertex-anthropic-sa"
# Stand-ins where Hermes expects an API key. They say which Google credentials to use and are never sent.
ADC_KEY, SA_KEY = "vertex-adc", "vertex-sa"
SCOPES = ["https://www.googleapis.com/auth/cloud-platform"]
_installed = False


def wanted(config) -> bool:
    """Whether the profile asks for Claude on Vertex, as its model or a fallback."""
    model = (config or {}).get("model")
    provider = model.get("provider") if isinstance(model, dict) else None
    fallbacks = (config or {}).get("fallback_providers") or []
    names = [provider] + [f.get("provider") for f in fallbacks if isinstance(f, dict)]
    return any(str(n or "").strip().lower() in PROVIDERS for n in names)


def _host(region):
    return (f"aiplatform.{region}.rep.googleapis.com" if region in ("us", "eu")
            else "aiplatform.googleapis.com" if region == "global"
            else f"{region}-aiplatform.googleapis.com")


def resolve_runtime(provider="vertex-anthropic", config=None):
    if config is None:
        from hermes_cli.config import load_config
        config = load_config()
    sa = provider == SA_PROVIDER
    section = "vertex_sa" if sa else "vertex"
    settings = config.get(section) or {}
    project, region = str(settings.get("project_id") or ""), str(settings.get("region") or "")
    if not re.fullmatch(r"[a-z][a-z0-9-]+", project) or not re.fullmatch(r"[a-z0-9-]+", region):
        raise ValueError(f"Claude on Vertex needs {section}.project_id and {section}.region in config.yaml")
    if sa and not os.path.isfile(os.path.expanduser(str(settings.get("credentials_file") or ""))):
        raise ValueError("vertex_sa.credentials_file in config.yaml must point at a service-account key file")
    # Ending in /anthropic is how Hermes' fallback code knows to speak Anthropic's messages API.
    base_url = f"https://{_host(region)}/v1/projects/{project}/locations/{region}/publishers/anthropic"
    key = SA_KEY if sa else ADC_KEY
    return {"provider": provider, "requested_provider": provider, "api_mode": "anthropic_messages",
            "base_url": base_url, "api_key": key, "source": key}


def build_client(base_url, timeout=None, api_key=ADC_KEY, credentials_file=None):
    import anthropic
    import httpx

    url = urlparse(base_url)
    match = re.fullmatch(r"/v1/projects/([a-z][a-z0-9-]+)/locations/([a-z0-9-]+)(?:/publishers/anthropic)?/?", url.path)
    if url.scheme != "https" or not match or url.query or url.username or url.password:
        raise ValueError("Not a Claude on Vertex endpoint")
    project, region = match.groups()
    # Google credentials only ever go to Google's own Vertex host for that region.
    if url.netloc != _host(region):
        raise ValueError("Not a Google Vertex host for that region")
    if api_key == SA_KEY:
        from google.oauth2 import service_account
        if credentials_file is None:
            from hermes_cli.config import load_config
            credentials_file = (load_config().get("vertex_sa") or {}).get("credentials_file")
        credentials = service_account.Credentials.from_service_account_file(
            os.path.expanduser(str(credentials_file or "")), scopes=SCOPES)
    else:
        import google.auth
        credentials, _ = google.auth.default(scopes=SCOPES)
    # The SDK refreshes the credentials itself, so a long session doesn't fail when a token expires.
    return anthropic.AnthropicVertex(
        project_id=project, region=region, credentials=credentials,
        base_url=f"https://{_host(region)}/v1", max_retries=0,
        timeout=httpx.Timeout(timeout or 900.0, connect=10.0))


def _native() -> bool:
    # Hermes (or a local patch) already has it. Looked for beside the agent package that is actually
    # loaded, so an editable install of another checkout can't make a stock one look patched.
    import agent
    return (Path(agent.__file__).parent / "vertex_anthropic.py").is_file()


def install(config) -> bool:
    """Add the providers to this Hermes process when the profile asks for them. True when added."""
    global _installed
    if _installed or not wanted(config) or _native():
        return False
    from hermes_cli import runtime_provider
    from agent import anthropic_adapter, auxiliary_client

    resolve_runtime_provider = runtime_provider.resolve_runtime_provider
    build_anthropic_client = anthropic_adapter.build_anthropic_client
    resolve_provider_client = auxiliary_client.resolve_provider_client

    def resolve_runtime_provider_vertex(*args, **kwargs):
        requested = kwargs.get("requested", args[0] if args else None)
        name = runtime_provider.resolve_requested_provider(requested)
        if name in PROVIDERS:
            return resolve_runtime(name)
        return resolve_runtime_provider(*args, **kwargs)

    def build_anthropic_client_vertex(api_key, base_url=None, *args, **kwargs):
        if api_key in (ADC_KEY, SA_KEY) and base_url:
            return build_client(base_url, timeout=kwargs.get("timeout"), api_key=api_key)
        return build_anthropic_client(api_key, base_url, *args, **kwargs)

    def resolve_provider_client_vertex(provider, model=None, *args, **kwargs):
        name = str(provider or "").strip().lower()
        if name in PROVIDERS:
            runtime = resolve_runtime(name)
            model = model or auxiliary_client._read_main_model()
            client = build_client(runtime["base_url"], api_key=runtime["api_key"])
            return auxiliary_client.AnthropicAuxiliaryClient(
                client, model, runtime["api_key"], runtime["base_url"], is_oauth=False), model
        return resolve_provider_client(provider, model, *args, **kwargs)

    runtime_provider.resolve_runtime_provider = resolve_runtime_provider_vertex
    anthropic_adapter.build_anthropic_client = build_anthropic_client_vertex
    auxiliary_client.resolve_provider_client = resolve_provider_client_vertex
    _installed = True
    return True
