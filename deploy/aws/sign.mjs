// Signature Version 4, and the few AWS calls this server makes, with the instance's own role and no dependencies.
// The role's credentials come from the instance metadata service, which the firewall closes to everyone but root and the
// broker (firewall.nft), so this runs as one of those.
import crypto from "node:crypto";

const sha = value => crypto.createHash("sha256").update(value).digest("hex");
const hmac = (key, value) => crypto.createHmac("sha256", key).update(value).digest();
const encode = value => encodeURIComponent(value).replace(/[!'()*]/g, c => `%${c.charCodeAt(0).toString(16).toUpperCase()}`);

/** The headers that sign one request. Every service but S3 wants the path encoded once more than it is sent. */
export function sign({ method, url, headers = {}, body = "", service, region, credentials, now = new Date() }) {
  const stamp = now.toISOString().replace(/[-:]|\.\d{3}/g, ""), day = stamp.slice(0, 8), scope = `${day}/${region}/${service}/aws4_request`;
  const all = { ...Object.fromEntries(Object.entries(headers).map(([k, v]) => [k.toLowerCase(), String(v).trim()])), host: url.host, "x-amz-date": stamp, ...(credentials.token ? { "x-amz-security-token": credentials.token } : {}) };
  const names = Object.keys(all).sort();
  const query = [...url.searchParams].map(([k, v]) => `${encode(k)}=${encode(v)}`).sort().join("&");
  const canonical = [method, url.pathname.split("/").map(encode).join("/"), query, ...names.map(name => `${name}:${all[name]}`), "", names.join(";"), sha(body)].join("\n");
  const key = [day, region, service, "aws4_request"].reduce((k, part) => hmac(k, part), `AWS4${credentials.secret}`);
  const signature = crypto.createHmac("sha256", key).update(["AWS4-HMAC-SHA256", stamp, scope, sha(canonical)].join("\n")).digest("hex");
  const { host, ...sent } = all;
  return { ...sent, authorization: `AWS4-HMAC-SHA256 Credential=${credentials.id}/${scope}, SignedHeaders=${names.join(";")}, Signature=${signature}` };
}

/** The role's credentials, asked for again five minutes before they end. IMDSv2 only. */
export function roleCredentials({ base = "http://169.254.169.254", fetchImpl = fetch } = {}) {
  let held = null, asking = null;
  const ask = async () => {
    const get = async (path, options) => { const r = await fetchImpl(`${base}/latest/${path}`, { ...options, signal: AbortSignal.timeout(5000) }); if (!r.ok) throw new Error(`the instance's role could not be read (${r.status})`); return r.text(); };
    const headers = { "X-aws-ec2-metadata-token": await get("api/token", { method: "PUT", headers: { "X-aws-ec2-metadata-token-ttl-seconds": "300" } }) };
    const role = (await get("meta-data/iam/security-credentials/", { headers })).trim().split("\n")[0];
    const c = JSON.parse(await get(`meta-data/iam/security-credentials/${role}`, { headers }));
    return { id: c.AccessKeyId, secret: c.SecretAccessKey, token: c.Token, until: Date.parse(c.Expiration) };
  };
  return async () => {
    if (held && held.until - Date.now() > 300_000) return held;
    asking ??= ask().then(c => { held = c; }).finally(() => { asking = null; });
    try { await asking; } catch (error) { if (!held || held.until < Date.now()) throw error; }
    return held;
  };
}

/** One call to an AWS service that speaks JSON (Systems Manager, Secrets Manager). */
export async function call({ service, target, input, region, suffix = "amazonaws.com", credentials, fetchImpl = fetch }) {
  const url = new URL(`https://${service}.${region}.${suffix}/`), body = JSON.stringify(input);
  const headers = { "content-type": "application/x-amz-json-1.1", "x-amz-target": target };
  const r = await fetchImpl(url, { method: "POST", body, headers: sign({ method: "POST", url, headers, body, service, region, credentials: await credentials() }), signal: AbortSignal.timeout(15_000) });
  const said = await r.json().catch(() => ({}));
  if (!r.ok) throw Object.assign(new Error(`${target}: ${r.status} ${String(said.__type || "").split("#").pop()}`), { code: String(said.__type || "").split("#").pop() });
  return said;
}
