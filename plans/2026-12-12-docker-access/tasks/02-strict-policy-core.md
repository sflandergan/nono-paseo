# 02 — Strict Docker request policy core

**Objective:** A pure, default-deny policy with strict duplicate-rejecting JSON parsing, pinned-version handling, always-allowed routes, image-pull rules, and legacy-build query rules exists and is tested.

**Branch:** `feature/14-docker-access`.

**Files:**
- Create: `src/runtime-security/container-access/policy.ts` (core in this task; tasks 03–04 extend its `decideDockerRequest` switch and classifiers)
- Create: `test/runtime-security/container-access/policy.test.ts` (tasks 03–04 append cases to this file)

**Interfaces:**
- Produces:
  - `PINNED_API_VERSION = "1.56"` and `MAX_CHECKED_BODY_BYTES = 1_048_576`.
  - `type RouteKind` — every route the policy knows: `"ping" | "version" | "info" | "auth" | "image-pull" | "image-list" | "image-inspect" | "image-history" | "image-tag" | "image-remove" | "image-load" | "image-save" | "distribution" | "build" | "container-create" | "exec-create" | "owned-container" | "owned-exec" | "network-create" | "owned-network" | "volume-create" | "owned-volume" | "container-list" | "network-list" | "volume-list" | "events"`.
  - `interface DockerRequestInput { method: string; path: string; query: URLSearchParams; body: string | null; contentType: string | null }` — `path` carries no query string and may carry a `/vX.Y` prefix; `body` is the raw text for checked-JSON routes and `null` otherwise.
  - `interface PolicyOwnershipView { agentId: string; ownsContainerRef(ref: string): boolean; ownsNetworkRef(ref: string): boolean; ownsVolumeName(name: string): boolean; execContainerId(execId: string): string | null; anonymousVolumeName(): string }` — `OwnershipRecord` from task 01 satisfies this structurally.
  - `type PolicyDecision = { outcome: "allow"; route: RouteKind; forwardPath: string; forwardQuery: URLSearchParams; forwardBody: string | null; anonymousVolumes: string[] } | { outcome: "deny"; reason: string } | { outcome: "bad-request"; reason: string }`.
  - `decideDockerRequest(input: DockerRequestInput, ownership: PolicyOwnershipView): PolicyDecision` — pure, no I/O. Deny reasons never include body content.
  - `parseCheckedJson(raw: string): unknown` — strict parser (throws `Error`); rejects duplicate keys at every object level, trailing data, and malformed numbers/strings.
  - `type DockerBodyHandling = "checked-json" | "stream-through" | "no-body"` and `dockerBodyHandling(method: string, path: string): DockerBodyHandling` — tells the proxy (task 05) how to read the request body before calling `decideDockerRequest`.
- Consumes: `OwnershipRecord` shape from task 01 (structural only).

- [ ] **Step 1: Write the failing tests**

Create `test/runtime-security/container-access/policy.test.ts`:

```ts
import assert from "node:assert/strict";
import test from "node:test";
import {
  decideDockerRequest,
  MAX_CHECKED_BODY_BYTES,
  PINNED_API_VERSION,
  type DockerRequestInput,
  type PolicyDecision,
  type PolicyOwnershipView,
} from "../../../src/runtime-security/container-access/policy.ts";

function fakeOwnership(overrides: Partial<PolicyOwnershipView> = {}): PolicyOwnershipView {
  return {
    agentId: "agent-1",
    ownsContainerRef: () => false,
    ownsNetworkRef: () => false,
    ownsVolumeName: () => false,
    execContainerId: () => null,
    anonymousVolumeName: () => "nono-paseo-testhash000-anon-1",
    ...overrides,
  };
}

function decide(
  overrides: Partial<DockerRequestInput> = {},
  ownership: PolicyOwnershipView = fakeOwnership(),
): PolicyDecision {
  return decideDockerRequest(
    {
      method: "GET",
      path: "/_ping",
      query: new URLSearchParams(),
      body: null,
      contentType: null,
      ...overrides,
    },
    ownership,
  );
}

function assertAllowed(decision: PolicyDecision): Extract<PolicyDecision, { outcome: "allow" }> {
  assert.equal(decision.outcome, "allow", JSON.stringify(decision));
  return decision as Extract<PolicyDecision, { outcome: "allow" }>;
}

function assertDenied(decision: PolicyDecision, pattern: RegExp): void {
  assert.equal(decision.outcome, "deny", JSON.stringify(decision));
  assert.match((decision as Extract<PolicyDecision, { outcome: "deny" }>).reason, pattern);
}

test("a ping without a version is forwarded at the pinned API version", () => {
  const decision = assertAllowed(decide({ path: "/_ping" }));
  assert.equal(decision.forwardPath, `/v${PINNED_API_VERSION}/_ping`);
});

test("a ping at an older reviewed API version is forwarded at the pinned API version", () => {
  const decision = assertAllowed(decide({ path: "/v1.40/_ping" }));
  assert.equal(decision.forwardPath, `/v${PINNED_API_VERSION}/_ping`);
});

test("a ping at a newer API version than reviewed is refused", () => {
  assertDenied(decide({ path: "/v1.57/_ping" }), /newer than the reviewed version 1\.56/);
});

test("daemon version and info reads are allowed", () => {
  assertAllowed(decide({ path: "/version" }));
  assertAllowed(decide({ path: "/info" }));
});

test("a registry login with reviewed fields is allowed and re-serialised", () => {
  const decision = assertAllowed(
    decide({
      method: "POST",
      path: "/auth",
      body: '{ "username" : "robot", "password" : "secret" }',
      contentType: "application/json",
    }),
  );
  assert.equal(decision.forwardBody, '{"username":"robot","password":"secret"}');
});

test("a registry login with a duplicated field is a malformed body", () => {
  const decision = decide({
    method: "POST",
    path: "/auth",
    body: '{"username":"a","username":"b"}',
    contentType: "application/json",
  });
  assert.equal(decision.outcome, "bad-request");
});

test("a registry login with a case-variant field name is refused", () => {
  assertDenied(
    decide({
      method: "POST",
      path: "/auth",
      body: '{"Username":"a"}',
      contentType: "application/json",
    }),
    /wrong case/,
  );
});

test("a registry login with an unreviewed field is refused", () => {
  assertDenied(
    decide({
      method: "POST",
      path: "/auth",
      body: '{"username":"a","tokenfile":"/etc/passwd"}',
      contentType: "application/json",
    }),
    /unreviewed field "tokenfile"/,
  );
});

test("a malformed registry login body is a malformed body", () => {
  const decision = decide({
    method: "POST",
    path: "/auth",
    body: '{"username":',
    contentType: "application/json",
  });
  assert.equal(decision.outcome, "bad-request");
});

test("a registry login without a body is a malformed body", () => {
  const decision = decide({ method: "POST", path: "/auth", body: null });
  assert.equal(decision.outcome, "bad-request");
});

test("an oversized registry login body is a malformed body", () => {
  const body = `{"username":"${"x".repeat(MAX_CHECKED_BODY_BYTES)}"}`;
  const decision = decide({ method: "POST", path: "/auth", body, contentType: "application/json" });
  assert.equal(decision.outcome, "bad-request");
});

test("pulling an image with an explicit tag is allowed", () => {
  const decision = assertAllowed(
    decide({
      method: "POST",
      path: "/images/create",
      query: new URLSearchParams("fromImage=alpine&tag=3.20"),
    }),
  );
  assert.equal(decision.route, "image-pull");
  assert.equal(decision.forwardBody, null);
});

test("pulling an image without a tag is allowed", () => {
  assertAllowed(
    decide({
      method: "POST",
      path: "/images/create",
      query: new URLSearchParams("fromImage=alpine"),
    }),
  );
});

test("pulling an image with an unrelated parameter is refused", () => {
  assertDenied(
    decide({
      method: "POST",
      path: "/images/create",
      query: new URLSearchParams("fromImage=alpine&fromSrc=/etc/passwd"),
    }),
    /parameter "fromSrc"/,
  );
});

test("pulling without an image name is refused", () => {
  assertDenied(
    decide({ method: "POST", path: "/images/create", query: new URLSearchParams("tag=latest") }),
    /fromImage/,
  );
});

test("pulling with a request body is refused", () => {
  assertDenied(
    decide({
      method: "POST",
      path: "/images/create",
      query: new URLSearchParams("fromImage=alpine"),
      body: "{}",
      contentType: "application/json",
    }),
    /no request body/,
  );
});

test("image listing inspection history tagging removal loading and saving are allowed", () => {
  const allowed: Partial<DockerRequestInput>[] = [
    { method: "GET", path: "/images/json" },
    { method: "GET", path: "/images/alpine:3.20/json" },
    { method: "GET", path: "/images/alpine:3.20/history" },
    {
      method: "POST",
      path: "/images/alpine:3.20/tag",
      query: new URLSearchParams("repo=myalpine&tag=stable"),
    },
    { method: "DELETE", path: "/images/alpine:3.20" },
    { method: "POST", path: "/images/load" },
    { method: "GET", path: "/images/get", query: new URLSearchParams("image=alpine") },
    { method: "GET", path: "/distribution/library/alpine/json" },
  ];
  for (const input of allowed) {
    assertAllowed(decide(input));
  }
});

test("pushing an image is refused", () => {
  assertDenied(decide({ method: "POST", path: "/images/alpine/push" }), /not allowed/);
});

test("a legacy build with a client-sent context is allowed", () => {
  const decision = assertAllowed(
    decide({
      method: "POST",
      path: "/build",
      query: new URLSearchParams("dockerfile=Dockerfile&pull=true"),
    }),
  );
  assert.equal(decision.route, "build");
});

test("a legacy build with a remote context is refused", () => {
  assertDenied(
    decide({
      method: "POST",
      path: "/build",
      query: new URLSearchParams("remote=https://example.invalid/repo.tar.gz"),
    }),
    /remote/,
  );
});

test("a legacy build on the host network is refused", () => {
  assertDenied(
    decide({
      method: "POST",
      path: "/build",
      query: new URLSearchParams("networkmode=host"),
    }),
    /networkmode=host/,
  );
  assertDenied(
    decide({
      method: "POST",
      path: "/build",
      query: new URLSearchParams("networkmode=Host"),
    }),
    /networkmode=host/,
  );
});

test("a legacy build with ssh forwarding is refused", () => {
  assertDenied(
    decide({ method: "POST", path: "/build", query: new URLSearchParams("ssh=default") }),
    /ssh/,
  );
});

test("unlisted swarm routes are refused", () => {
  assertDenied(decide({ method: "POST", path: "/swarm/init" }), /not allowed/);
  assertDenied(decide({ method: "GET", path: "/system/df" }), /not allowed/);
});
```

- [ ] **Step 2: Run the tests to verify they fail**

Run: `node --test test/runtime-security/container-access/policy.test.ts`
Expected: FAIL with `Cannot find module .../policy.ts`.

- [ ] **Step 3: Write the policy core**

Create `src/runtime-security/container-access/policy.ts` with exactly this content (tasks 03–04
extend the marked switch branches and classifiers; keep everything else stable):

```ts
/**
 * Pure Docker access policy: a request plus an ownership lookup becomes an allow (with a
 * rewritten forward path/query/body), a denial, or a malformed-body result. No I/O happens here;
 * the proxy resolves names to full IDs before calling, supplies re-checkable raw JSON text for
 * checked routes, and performs the forwarding and recording.
 *
 * The policy reviewed the Docker API up to `PINNED_API_VERSION`. Versioned paths newer than the
 * pin are denied; unversioned and older versioned paths are forwarded at the pin. Checked bodies
 * are parsed strictly (duplicate keys rejected) and re-serialised by the proxy from the validated
 * value, never forwarded as received.
 */

/** The highest Docker API version this policy has been reviewed against. */
export const PINNED_API_VERSION = "1.56";

/** Maximum byte size of a checked JSON request body. */
export const MAX_CHECKED_BODY_BYTES = 1_048_576;

const PINNED_MAJOR = 1;
const PINNED_MINOR = 56;
const MAX_JSON_DEPTH = 100;

/** Every Docker route kind the proxy distinguishes. */
export type RouteKind =
  | "ping"
  | "version"
  | "info"
  | "auth"
  | "image-pull"
  | "image-list"
  | "image-inspect"
  | "image-history"
  | "image-tag"
  | "image-remove"
  | "image-load"
  | "image-save"
  | "distribution"
  | "build"
  | "container-create"
  | "exec-create"
  | "owned-container"
  | "owned-exec"
  | "network-create"
  | "owned-network"
  | "volume-create"
  | "owned-volume"
  | "container-list"
  | "network-list"
  | "volume-list"
  | "events";

/** One Docker HTTP request as the proxy read it, before any rewriting. */
export interface DockerRequestInput {
  /** HTTP method as sent by the client (upper case). */
  readonly method: string;
  /** Pathname only (no query string); may carry a `/vX.Y` API version prefix. */
  readonly path: string;
  /** Parsed query parameters. */
  readonly query: URLSearchParams;
  /** Raw body text for checked-JSON routes; `null` for streamed or bodyless routes. */
  readonly body: string | null;
  /** The request `Content-Type` header, when present. */
  readonly contentType: string | null;
}

/** Host-side ownership facts the policy may consult. `OwnershipRecord` satisfies this shape. */
export interface PolicyOwnershipView {
  /** The agent whose proxy received the request; used for the ownership label. */
  readonly agentId: string;
  /** Reports whether a container full ID or recorded name belongs to the agent. */
  ownsContainerRef(ref: string): boolean;
  /** Reports whether a network ID or recorded name belongs to the agent. */
  ownsNetworkRef(ref: string): boolean;
  /** Reports whether a volume name belongs to the agent. */
  ownsVolumeName(name: string): boolean;
  /** Returns the owning container for a recorded exec ID, or `null`. */
  execContainerId(execId: string): string | null;
  /** Returns the next generated anonymous volume name (prefixed, recorded on success). */
  anonymousVolumeName(): string;
}

/** The policy outcome for one request. */
export type PolicyDecision =
  | {
      readonly outcome: "allow";
      readonly route: RouteKind;
      readonly forwardPath: string;
      readonly forwardQuery: URLSearchParams;
      readonly forwardBody: string | null;
      readonly anonymousVolumes: readonly string[];
    }
  | { readonly outcome: "deny"; readonly reason: string }
  | { readonly outcome: "bad-request"; readonly reason: string };

/** How the proxy must read a request body before deciding. */
export type DockerBodyHandling = "checked-json" | "stream-through" | "no-body";

/**
 * Decides one Docker request. Checks, in order: checked-body size, API version against the pin,
 * route classification (default deny), then the route's field and ownership rules. An allowed
 * decision carries the pinned-version forward path, the (possibly rewritten) query, and the
 * re-serialised validated body for checked routes.
 */
export function decideDockerRequest(
  input: DockerRequestInput,
  ownership: PolicyOwnershipView,
): PolicyDecision {
  if (input.body !== null && Buffer.byteLength(input.body, "utf8") > MAX_CHECKED_BODY_BYTES) {
    return badRequest("request body exceeds the 1 MiB checked-body limit");
  }
  const normalized = normalizeApiPath(input.path);
  if ("deniedReason" in normalized) {
    return deny(normalized.deniedReason);
  }
  const route = classifyRoute(input.method, normalized.segments);
  if (route === null) {
    return deny(`route ${input.method} ${normalized.path} is not allowed for sandboxed agents`);
  }
  switch (route) {
    case "ping":
    case "version":
    case "info":
      return allow(route, normalized.path, input.query, null);
    case "auth":
      return decideAuth(input, normalized.path);
    case "image-pull":
      return decideImagePull(input, normalized.path);
    case "image-list":
      return allow(route, normalized.path, input.query, null);
    case "image-inspect":
    case "image-history":
    case "distribution":
      return allow(route, normalized.path, input.query, null);
    case "image-tag": {
      const parameterProblem = querySubsetProblem(input.query, ["repo", "tag", "force"]);
      if (parameterProblem !== null) return deny(parameterProblem);
      if (input.query.get("repo") === null || input.query.get("repo") === "") {
        return deny("image tag requires a repo parameter");
      }
      return allow(route, normalized.path, input.query, null);
    }
    case "image-remove": {
      const parameterProblem = querySubsetProblem(input.query, ["force", "noprune"]);
      if (parameterProblem !== null) return deny(parameterProblem);
      return allow(route, normalized.path, input.query, null);
    }
    case "image-load": {
      const parameterProblem = querySubsetProblem(input.query, []);
      if (parameterProblem !== null) return deny(parameterProblem);
      return allow(route, normalized.path, input.query, null);
    }
    case "image-save": {
      const parameterProblem = querySubsetProblem(input.query, ["image", "names"]);
      if (parameterProblem !== null) return deny(parameterProblem);
      return allow(route, normalized.path, input.query, null);
    }
    case "build":
      return decideBuild(input, normalized.path);
    default:
      // Create and owned-object routes are decided in tasks 03-04 extensions below.
      return deny(`route ${input.method} ${normalized.path} is not allowed for sandboxed agents`);
  }
}

/**
 * Reports how the proxy must read the body of one request before deciding.
 *
 * Bodyless methods and GET-classified routes never carry a checked body; legacy build, image
 * load, and archive uploads stream through after a query-only decision; everything else is read
 * as checked JSON up to the size limit.
 */
export function dockerBodyHandling(method: string, path: string): DockerBodyHandling {
  if (method === "GET" || method === "HEAD" || method === "DELETE") {
    return "no-body";
  }
  const segments = rawSegments(path);
  const joined = segments.join("/");
  if (
    (method === "POST" && (joined === "build" || joined === "images/load")) ||
    (method === "PUT" && segments[0] === "containers" && segments.at(-1) === "archive")
  ) {
    return "stream-through";
  }
  return "checked-json";
}

/**
 * Parses JSON strictly for checked bodies.
 *
 * Unlike `JSON.parse`, duplicate object keys at any depth are rejected (the standard parser
 * silently keeps the last value, which would let a smuggled first value reach a different
 * reader), as are trailing characters and malformed numbers or strings. Throws `Error` with a
 * generic message that never echoes body content.
 */
export function parseCheckedJson(raw: string): unknown {
  const parser = new CheckedJsonParser(raw);
  return parser.parseDocument();
}

const AUTH_FIELDS = ["username", "password", "email", "serveraddress", "identitytoken", "registrytoken"] as const;

function decideAuth(input: DockerRequestInput, path: string): PolicyDecision {
  const body = checkedJsonObject(input);
  if (!body.ok) return body.decision;
  const keyProblem = reviewedKeysProblem(body.value, AUTH_FIELDS, "auth body");
  if (keyProblem !== null) return deny(keyProblem);
  for (const key of Object.keys(body.value)) {
    if (typeof body.value[key] !== "string") {
      return deny(`auth field "${key}" must be a string`);
    }
  }
  return allow("auth", path, input.query, JSON.stringify(body.value));
}

function decideImagePull(input: DockerRequestInput, path: string): PolicyDecision {
  if (input.body !== null && input.body.trim() !== "") {
    return deny("image pull accepts no request body");
  }
  const parameterProblem = querySubsetProblem(input.query, ["fromImage", "tag", "platform"]);
  if (parameterProblem !== null) return deny(parameterProblem);
  const fromImage = input.query.get("fromImage");
  if (fromImage === null || fromImage === "") {
    return deny("image pull requires a fromImage parameter");
  }
  return allow("image-pull", path, input.query, null);
}

function decideBuild(input: DockerRequestInput, path: string): PolicyDecision {
  for (const [name, value] of input.query) {
    const lowerName = name.toLowerCase();
    if (lowerName === "remote" && value !== "") {
      return deny("builds with a remote context are not allowed");
    }
    if (lowerName === "networkmode" && value.toLowerCase() === "host") {
      return deny("builds with networkmode=host are not allowed");
    }
    if (lowerName === "ssh") {
      return deny("builds with ssh forwarding are not allowed");
    }
    if (lowerName === "secrets" || lowerName === "secret") {
      return deny("builds with build secrets are not allowed");
    }
  }
  return allow("build", path, input.query, null);
}

type NormalizedPath =
  | { readonly segments: string[]; readonly path: string }
  | { readonly deniedReason: string };

function normalizeApiPath(rawPath: string): NormalizedPath {
  const versionMatch = /^\/v(\d+)\.(\d+)(\/.*)?$/.exec(rawPath);
  let rest = rawPath;
  if (versionMatch !== null) {
    const major = Number(versionMatch[1]);
    const minor = Number(versionMatch[2]);
    if (major > PINNED_MAJOR || (major === PINNED_MAJOR && minor > PINNED_MINOR)) {
      return {
        deniedReason:
          `Docker API version ${major}.${minor} is newer than the reviewed version ${PINNED_API_VERSION}`,
      };
    }
    if (major < PINNED_MAJOR) {
      return { deniedReason: `Docker API version ${major}.${minor} is not supported` };
    }
    rest = versionMatch[3] ?? "/";
  }
  const segments = rest.split("/").filter((segment) => segment !== "");
  if (segments.some((segment) => segment === "." || segment === "..")) {
    return { deniedReason: "path traversal is not allowed" };
  }
  return { segments, path: `/${segments.join("/")}` };
}

function rawSegments(path: string): string[] {
  const withoutVersion = path.replace(/^\/v\d+\.\d+/, "");
  return withoutVersion.split("/").filter((segment) => segment !== "");
}

function classifyRoute(method: string, segments: readonly string[]): RouteKind | null {
  const [first, second, third] = segments;
  if (segments.length === 1) {
    if (method === "GET" && first === "_ping") return "ping";
    if (method === "GET" && first === "version") return "version";
    if (method === "GET" && first === "info") return "info";
    if (method === "POST" && first === "auth") return "auth";
    if (method === "POST" && first === "build") return "build";
    return null;
  }
  if (first === "images" && segments.length === 2) {
    if (method === "POST" && second === "create") return "image-pull";
    if (method === "POST" && second === "load") return "image-load";
    if (method === "GET" && second === "get") return "image-save";
    if (method === "GET" && second === "json") return "image-list";
    if (method === "DELETE") return "image-remove";
    return null;
  }
  if (first === "images" && segments.length >= 3) {
    const action = segments.at(-1);
    if (method === "GET" && action === "json") return "image-inspect";
    if (method === "GET" && action === "history") return "image-history";
    if (method === "POST" && action === "tag") return "image-tag";
    return null;
  }
  if (first === "distribution" && segments.length >= 3 && segments.at(-1) === "json" && method === "GET") {
    return "distribution";
  }
  void third;
  return null;
}

function allow(
  route: RouteKind,
  normalizedPath: string,
  forwardQuery: URLSearchParams,
  forwardBody: string | null,
  anonymousVolumes: readonly string[] = [],
): PolicyDecision {
  return {
    outcome: "allow",
    route,
    forwardPath: `/v${PINNED_API_VERSION}${normalizedPath}`,
    forwardQuery,
    forwardBody,
    anonymousVolumes,
  };
}

function deny(reason: string): PolicyDecision {
  return { outcome: "deny", reason };
}

function badRequest(reason: string): PolicyDecision {
  return { outcome: "bad-request", reason };
}

function querySubsetProblem(query: URLSearchParams, allowed: readonly string[]): string | null {
  const allowedSet = new Set(allowed);
  for (const name of query.keys()) {
    if (!allowedSet.has(name)) {
      return `unreviewed parameter "${name}" is not allowed`;
    }
  }
  return null;
}

type CheckedObject =
  | { readonly ok: true; readonly value: Record<string, unknown> }
  | { readonly ok: false; readonly decision: PolicyDecision };

function checkedJsonObject(input: DockerRequestInput): CheckedObject {
  if (input.body === null || input.body === "") {
    return { ok: false, decision: badRequest("a JSON request body is required") };
  }
  let value: unknown;
  try {
    value = parseCheckedJson(input.body);
  } catch {
    return { ok: false, decision: badRequest("malformed JSON request body") };
  }
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    return { ok: false, decision: badRequest("request body must be a JSON object") };
  }
  return { ok: true, value: value as Record<string, unknown> };
}

/**
 * Denies any key outside the reviewed set for one checked object.
 *
 * A key that differs only by case from a reviewed field is reported as a wrong-case key (the
 * daemon would ignore it while a poisoned duplicate could be read elsewhere); any other
 * unreviewed key is denied by name. Field names in reasons come from the client but are echoed
 * only as the single offending key.
 */
function reviewedKeysProblem(
  value: Record<string, unknown>,
  allowedFields: readonly string[],
  label: string,
): string | null {
  const allowed = new Set(allowedFields);
  const allowedLowercase = new Map(allowedFields.map((field) => [field.toLowerCase(), field]));
  for (const key of Object.keys(value)) {
    if (allowed.has(key)) {
      continue;
    }
    const reviewed = allowedLowercase.get(key.toLowerCase());
    if (reviewed !== undefined) {
      return `${label} field "${key}" has the wrong case; reviewed field is "${reviewed}"`;
    }
    return `unreviewed field "${key}" in ${label} is not allowed`;
  }
  return null;
}

class CheckedJsonParser {
  readonly #raw: string;
  #index = 0;

  constructor(raw: string) {
    this.#raw = raw;
  }

  parseDocument(): unknown {
    const value = this.#parseValue(0);
    this.#skipWhitespace();
    if (this.#index !== this.#raw.length) {
      throw new Error("malformed JSON");
    }
    return value;
  }

  #parseValue(depth: number): unknown {
    if (depth > MAX_JSON_DEPTH) {
      throw new Error("malformed JSON");
    }
    this.#skipWhitespace();
    const char = this.#raw[this.#index];
    if (char === "{") return this.#parseObject(depth);
    if (char === "[") return this.#parseArray(depth);
    if (char === '"') return this.#parseString();
    if (this.#raw.startsWith("true", this.#index)) return this.#parseLiteral("true", true);
    if (this.#raw.startsWith("false", this.#index)) return this.#parseLiteral("false", false);
    if (this.#raw.startsWith("null", this.#index)) return this.#parseLiteral("null", null);
    return this.#parseNumber();
  }

  #parseObject(depth: number): Record<string, unknown> {
    const result: Record<string, unknown> = {};
    const seen = new Set<string>();
    this.#index += 1;
    this.#skipWhitespace();
    if (this.#raw[this.#index] === "}") {
      this.#index += 1;
      return result;
    }
    for (;;) {
      this.#skipWhitespace();
      const key = this.#parseStringKey();
      if (seen.has(key)) {
        throw new Error("duplicate JSON key");
      }
      seen.add(key);
      this.#skipWhitespace();
      if (this.#raw[this.#index] !== ":") {
        throw new Error("malformed JSON");
      }
      this.#index += 1;
      result[key] = this.#parseValue(depth + 1);
      this.#skipWhitespace();
      const next = this.#raw[this.#index];
      if (next === "}") {
        this.#index += 1;
        return result;
      }
      if (next !== ",") {
        throw new Error("malformed JSON");
      }
      this.#index += 1;
    }
  }

  #parseArray(depth: number): unknown[] {
    const result: unknown[] = [];
    this.#index += 1;
    this.#skipWhitespace();
    if (this.#raw[this.#index] === "]") {
      this.#index += 1;
      return result;
    }
    for (;;) {
      result.push(this.#parseValue(depth + 1));
      this.#skipWhitespace();
      const next = this.#raw[this.#index];
      if (next === "]") {
        this.#index += 1;
        return result;
      }
      if (next !== ",") {
        throw new Error("malformed JSON");
      }
      this.#index += 1;
    }
  }

  #parseStringKey(): string {
    if (this.#raw[this.#index] !== '"') {
      throw new Error("malformed JSON");
    }
    return this.#parseString();
  }

  #parseString(): string {
    this.#index += 1;
    let result = "";
    for (;;) {
      const char = this.#raw[this.#index];
      if (char === undefined) {
        throw new Error("malformed JSON");
      }
      if (char === '"') {
        this.#index += 1;
        return result;
      }
      if (char === "\\") {
        result += this.#parseEscape();
        continue;
      }
      if (char < " ") {
        throw new Error("malformed JSON");
      }
      result += char;
      this.#index += 1;
    }
  }

  #parseEscape(): string {
    const escape = this.#raw[this.#index + 1];
    this.#index += 2;
    switch (escape) {
      case '"': return '"';
      case "\\": return "\\";
      case "/": return "/";
      case "b": return "\b";
      case "f": return "\f";
      case "n": return "\n";
      case "r": return "\r";
      case "t": return "\t";
      case "u": {
        const hex = this.#raw.slice(this.#index, this.#index + 4);
        if (!/^[0-9a-fA-F]{4}$/.test(hex)) {
          throw new Error("malformed JSON");
        }
        this.#index += 4;
        return String.fromCharCode(Number.parseInt(hex, 16));
      }
      default:
        throw new Error("malformed JSON");
    }
  }

  #parseLiteral(text: string, value: unknown): unknown {
    if (!this.#raw.startsWith(text, this.#index)) {
      throw new Error("malformed JSON");
    }
    this.#index += text.length;
    return value;
  }

  #parseNumber(): number {
    const pattern = /-?(?:0|[1-9][0-9]*)(?:\.[0-9]+)?(?:[eE][+-]?[0-9]+)?/y;
    pattern.lastIndex = this.#index;
    const match = pattern.exec(this.#raw);
    if (match === null) {
      throw new Error("malformed JSON");
    }
    this.#index += match[0].length;
    return Number(match[0]);
  }

  #skipWhitespace(): void {
    for (;;) {
      const char = this.#raw[this.#index];
      if (char === " " || char === "\t" || char === "\n" || char === "\r") {
        this.#index += 1;
      } else {
        return;
      }
    }
  }
}
```

- [ ] **Step 4: Run the tests and typecheck**

Run: `node --test test/runtime-security/container-access/policy.test.ts`
Expected: PASS (all tests in the file).

Run: `pnpm run typecheck`
Expected: PASS.

Note: `ownership` parameter of `decideDockerRequest` is currently unused for the routes above;
TypeScript allows the unused parameter. Tasks 03–04 use it.

- [ ] **Step 5: Commit**

```bash
git add src/runtime-security/container-access/policy.ts test/runtime-security/container-access/policy.test.ts
git commit -m "feat: add strict Docker request policy core"
```
