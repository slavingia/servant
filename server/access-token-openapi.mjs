// GET /api/v1/openapi.json (issue #102): the token API (docs/access-tokens.md) as an OpenAPI 3.1 document, so a
// client can generate types and check its requests. It describes the routes only; it names nobody on the server.
// api-v1-agent.test.mjs checks it against the routes the server answers and the guide's table.

const ref = name => ({ $ref: `#/components/schemas/${name}` });
const json = schema => ({ content: { "application/json": { schema } } });
const ok = (description, schema) => ({ description, ...json(schema) });
const errors = { 400: { $ref: "#/components/responses/Error" }, 401: { $ref: "#/components/responses/Error" }, 404: { $ref: "#/components/responses/Error" }, 429: { $ref: "#/components/responses/Error" } };
const q = { name: "q", in: "query", required: false, schema: { type: "string" }, description: "Words to search for" };
const id = (name, description) => ({ name, in: "path", required: true, schema: { type: "string" }, description });
const shareBody = { type: "object", properties: {
  emails: { type: "array", items: { type: "string", format: "email" }, minItems: 1, maxItems: 10 },
  people: { type: "array", items: { type: "object", required: ["email"], properties: { name: { type: "string" }, email: { type: "string", format: "email" } } }, minItems: 1, maxItems: 10 },
} };
const shareAnswer = { type: "object", properties: { results: { type: "array", items: { type: "object", required: ["email", "sent"], properties: {
  email: { type: "string" }, name: { type: "string" }, sent: { type: "boolean" }, link: { type: "string" }, message: { type: "string" }, error: { type: "string" }, invited: { type: "boolean" }, alreadyMember: { type: "boolean" },
} } } }, additionalProperties: true };

export function apiSchema({ origin, name = "Servant" }) {
  const base = `${String(origin).replace(/\/+$/, "")}/api/v1`;
  return {
    openapi: "3.1.0",
    info: { title: `${name}: Servant HTTP API`, version: "1", description: `Plain HTTPS with a personal access token (Authorization: Bearer svt_…). The guide for people is GET ${base}.` },
    servers: [{ url: base }],
    security: [{ token: [] }],
    paths: {
      "/openapi.json": { get: { summary: "This document. No token needed", security: [], responses: { 200: ok("An OpenAPI 3.1 document", { type: "object" }) } } },
      "/me": { get: { summary: "Who the token acts as", responses: { 200: ok("The account", { type: "object", required: ["name", "role", "server"], properties: { name: { type: "string" }, role: { type: "string" }, server: { type: "string" } } }), ...errors } } },
      "/prototypes": { get: { summary: "Prototypes you can see", parameters: [q], responses: { 200: ok("Prototypes", { type: "object", properties: { prototypes: { type: "array", items: ref("Work") } } }), ...errors } } },
      "/prototypes/{id}/shares": { post: { summary: "Send a prototype for review", parameters: [id("id", "A prototype's id")], requestBody: { required: true, ...json(shareBody) }, responses: { 201: ok("At least one was sent", shareAnswer), ...errors } } },
      "/work": {
        get: { summary: "Everything you are working on with the agent", parameters: [q], responses: { 200: ok("Work", { type: "object", properties: { work: { type: "array", items: ref("Work") } } }), ...errors } },
        post: { summary: "Publish one folder of a project as a prototype", requestBody: { required: true, ...json({ type: "object", required: ["project", "folder"], properties: { project: { type: "string" }, folder: { type: "string" }, title: { type: "string" } } }) },
          responses: { 200: ok("Replaced the earlier copy", { type: "object", additionalProperties: true }), 201: ok("Published", { type: "object", additionalProperties: true }), ...errors } },
      },
      "/work/{id}/shares": { post: { summary: "Send work for review", parameters: [id("id", "The id from GET /work")], requestBody: { required: true, ...json(shareBody) }, responses: { 201: ok("At least one was sent", shareAnswer), ...errors } } },
      "/agent": {
        get: { summary: "Your 20 most recent agent chats", responses: { 200: ok("Chats, newest first", { type: "object", properties: { chats: { type: "array", items: { type: "object", properties: { chatId: { type: "string" }, title: { type: "string" }, updatedAt: { type: "integer" }, working: { type: "boolean" }, read: { type: "string" } } } } } }), ...errors } },
        post: {
          summary: "A message to your agent: a new chat, or a follow-up with chatId",
          parameters: [{ name: "Idempotency-Key", in: "header", required: false, schema: { type: "string", minLength: 1, maxLength: 255, pattern: "^[\\x21-\\x7e]+$" }, description: "The same key sent again answers with the first chat and message" }],
          requestBody: { required: true, ...json({ type: "object", required: ["text"], properties: {
            text: { type: "string" }, chatId: { type: "string" }, confirmPii: { type: "boolean" },
            client: { type: "string", pattern: "^[A-Za-z0-9 ._-]{1,40}$", description: "What is sending this; told to the agent as the sender's own words" },
            structured: { type: "boolean", description: "Ask for result on the finished message" },
          } }) },
          responses: {
            202: { description: "Taken; the agent works in the background", headers: { "Idempotent-Replayed": { schema: { type: "string", enum: ["true"] } } }, ...json({ type: "object", required: ["chatId", "status", "read"], properties: { chatId: { type: "string" }, turnId: { type: ["string", "null"] }, status: { type: "string" }, read: { type: "string" }, followUp: { type: "string" }, replayed: { type: "boolean" } } }) },
            409: { $ref: "#/components/responses/Error" }, 413: { $ref: "#/components/responses/Error" }, 503: { $ref: "#/components/responses/Error" }, ...errors,
          },
        },
      },
      "/agent/{chatId}": { get: {
        summary: "Where a chat of yours stands, and what was said",
        parameters: [id("chatId", "From POST /agent"), { name: "wait", in: "query", required: false, schema: { type: "integer", minimum: 0, maximum: 60 }, description: "Seconds to hold the answer until no reply is running" }],
        responses: { 200: ok("The chat", ref("AgentChat")), ...errors },
      } },
      "/feedback": {
        get: { summary: "Your own reports", responses: { 200: ok("Reports", { type: "object", properties: { reports: { type: "array", items: ref("Report") } } }), ...errors } },
        post: { summary: "Report something that got in the way", requestBody: { required: true, ...json({ type: "object", required: ["text"], properties: { kind: { type: "string" }, text: { type: "string" }, where: { type: "string" }, requestId: { type: "string" } } }) },
          responses: { 202: ok("Filed", { type: "object", properties: { report: ref("Report"), read: { type: "string" } } }), ...errors } },
      },
    },
    components: {
      securitySchemes: { token: { type: "http", scheme: "bearer", description: "A personal access token, svt_…" } },
      responses: { Error: ok("An error", { type: "object", required: ["error"], properties: { error: { type: "object", required: ["code", "message"], properties: { code: { type: "string" }, message: { type: "string" } } } } }) },
      schemas: {
        Work: { type: "object", required: ["id", "title"], properties: { kind: { type: "string", enum: ["prototype", "app", "chat"] }, id: { type: "string" }, title: { type: "string" }, by: { type: "string" }, url: { type: "string" }, canShare: { type: "boolean" }, why: { type: "string" } }, additionalProperties: true },
        Report: { type: "object", properties: { id: { type: "string" }, kind: { type: "string" }, text: { type: "string" }, status: { type: "string" }, createdAt: { type: "integer" } }, additionalProperties: true },
        AgentChat: { type: "object", required: ["chatId", "working", "turns"], properties: {
          chatId: { type: "string" }, title: { type: "string" }, working: { type: "boolean" }, now: { type: "integer" }, lastActivityAt: { type: ["integer", "null"] },
          turns: { type: "array", items: ref("Turn") },
        } },
        Turn: { type: "object", required: ["id", "status", "text"], properties: {
          id: { type: "string" }, status: { type: "string" }, via: { type: "string", enum: ["app", "access-token"] }, text: { type: "string" }, reply: { type: "string" },
          createdAt: { type: "integer" }, startedAt: { type: ["integer", "null"] }, updatedAt: { type: "integer" }, finishedAt: { type: ["integer", "null"] },
          partial: { type: "boolean" }, activity: { type: ["string", "null"] }, steps: { type: "array", items: { type: "object", properties: { label: { type: "string" }, at: { type: "integer" } } } },
          result: { oneOf: [{ type: "null" }, ref("TurnResult")] },
        } },
        TurnResult: { type: "object", description: "What the agent reported, not checked by the server", properties: {
          summary: { type: "string" },
          issues: { type: "array", maxItems: 20, items: { type: "object", properties: { number: { type: "integer" }, url: { type: "string" } } } },
          pullRequests: { type: "array", maxItems: 20, items: { type: "object", properties: { number: { type: "integer" }, url: { type: "string" } } } },
          branches: { type: "array", maxItems: 20, items: { type: "string" } },
          commits: { type: "array", maxItems: 20, items: { type: "string" } },
          tests: { type: "object", properties: { passed: { type: "integer" }, failed: { type: "integer" }, skipped: { type: "integer" }, command: { type: "string" } } },
        } },
      },
    },
  };
}
