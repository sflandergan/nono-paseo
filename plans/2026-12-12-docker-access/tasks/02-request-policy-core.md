# 02 — Request parsing, routes, API versions, and general Docker routes

**Objective:** A pure, default-deny request policy exists: strict body parsing, safe path decoding, a declarative route table, API version negotiation against the reviewed version, reference collection for later resolution, a reviewed-field checker, and the rules for routes that need no agent resource (daemon checks, registry login, images, legacy build).

**Branch:** `feature/14-docker-access`.

**Files:**
- Create: `src/runtime-security/container-access/checked-json.ts`
- Create: `src/runtime-security/container-access/docker-api-version.ts`
- Create: `src/runtime-security/container-access/routes.ts`
- Create: `src/runtime-security/container-access/decisions.ts`
- Create: `src/runtime-security/container-access/field-rules.ts`
- Create: `src/runtime-security/container-access/general-rules.ts`
- Create: `src/runtime-security/container-access/policy.ts`
- Create: `test/runtime-security/container-access/policy-test-support.ts` (shared test helpers; not a test file)
- Create: `test/runtime-security/container-access/checked-json.test.ts`
- Create: `test/runtime-security/container-access/policy.test.ts`

**Interfaces:**
- Produces `[checked-json.ts]`: `parseCheckedJson(text): unknown` (throws `Error` without echoing content) and `isJsonObject(value): value is Record<string, unknown>`.
- Produces `[docker-api-version.ts]`: `REVIEWED_DOCKER_API_VERSION = "1.56"`, `compareApiVersions(a, b)`, `lowerApiVersion(a, b)`, `isApiVersion(value)`.
- Produces `[routes.ts]`: `type RouteKind`, `type BodyHandling = "checked-json" | "stream" | "none"`, `interface RouteReference { type: "container" | "network" | "volume" | "exec"; index; value }`, `interface RouteMatch { kind; segments; reference; bodyHandling }`, `splitApiPath(path)`, `matchRoute(method, segments)`.
- Produces `[decisions.ts]`: `AgentResourceView`, `NetworkIdentity`, `ResolvedReferences`, `ReferenceSet`, `NO_REFERENCES`, `PreparedDockerRequest`, `DockerDecision`, `AllowedDecision`, `RuleContext`, `RouteRule`, `allow`, `deny`, `badRequest`, `notFound`, `unreviewedParameter`.
- Produces `[field-rules.ts]`: `FieldRule`, `FieldRules`, `checkFields`, `anyValue`, `mustBeEmpty`, `stringValue`, `oneOf`, `objectWith`, `listOf`, `isEmptyValue`.
- Produces `[policy.ts]`: `MAX_CHECKED_BODY_BYTES`, `interface DockerRequest { method; path; query; body; daemonApiVersion }`, `prepareDockerRequest(request): PreparedDockerRequest | DockerDecision`, `decideDockerRequest(prepared, resources, resolved): DockerDecision`, `isDecision(value)`. Tasks 03–04 add entries to its `ROUTE_RULES` table and cases to its `bodyReferences` switch.
- Consumes: `AgentDockerResources` from task 01 satisfies `AgentResourceView` structurally.

How the pieces fit: the proxy (task 05) calls `prepareDockerRequest`, which parses the path and
body and lists every container and network the request names (`references`). The proxy asks the
daemon for each name's full ID, then calls `decideDockerRequest` with those answers
(`ResolvedReferences`). Rules compare full IDs with the agent's resources, and the allowed decision
carries the forward path with full IDs.

- [ ] **Step 1: Write the failing strict JSON tests**

Create `test/runtime-security/container-access/checked-json.test.ts`:

```ts
import assert from "node:assert/strict";
import test from "node:test";
import { parseCheckedJson } from "../../../src/runtime-security/container-access/checked-json.ts";

test("a repeated field at any depth is rejected", () => {
  assert.throws(() => parseCheckedJson('{"a":1,"a":2}'));
  assert.throws(() => parseCheckedJson('{"outer":{"Privileged":false,"Privileged":true}}'));
});

test("text after the JSON document is rejected", () => {
  assert.throws(() => parseCheckedJson('{"a":1} {"a":2}'));
});

test("a field named __proto__ stays an ordinary field", () => {
  const value = parseCheckedJson('{"__proto__":{"Privileged":true}}') as Record<string, unknown>;
  assert.equal(Object.hasOwn(value, "__proto__"), true);
  assert.equal((value as { Privileged?: unknown }).Privileged, undefined);
});

test("input nested deeper than 100 levels is rejected", () => {
  assert.throws(() => parseCheckedJson(`${"[".repeat(102)}${"]".repeat(102)}`));
});

test("escaped characters and numbers are read like the standard parser", () => {
  const text = '{"s":"a\\"b\\\\c\\u00e9\\n","n":[0,-1.5,2e3],"t":true,"f":false,"z":null}';
  assert.equal(JSON.stringify(parseCheckedJson(text)), JSON.stringify(JSON.parse(text)));
});

test("a malformed document is rejected without echoing its content", () => {
  assert.throws(() => parseCheckedJson('{"secret":'), (error: unknown) => {
    return error instanceof Error && !error.message.includes("secret");
  });
});
```

- [ ] **Step 2: Run the strict JSON tests to verify they fail**

Run: `node --test test/runtime-security/container-access/checked-json.test.ts`
Expected: FAIL with `Cannot find module .../checked-json.ts`.

- [ ] **Step 3: Write the strict JSON parser**

Create `src/runtime-security/container-access/checked-json.ts`:

```ts
/**
 * Strict JSON parsing for request bodies the Docker proxy checks.
 *
 * Unlike `JSON.parse`, a repeated field name at any depth is rejected: the standard parser keeps
 * the last value silently, so a checker and the daemon could read different values. Objects are
 * created without a prototype, so a field named `__proto__` stays an ordinary field that the
 * reviewed-field check refuses. Errors never echo body content.
 */

const MAX_DEPTH = 100;
const NUMBER_PATTERN = /-?(?:0|[1-9]\d*)(?:\.\d+)?(?:[eE][+-]?\d+)?/y;
const LITERALS: ReadonlyArray<readonly [string, unknown]> = [
  ["true", true],
  ["false", false],
  ["null", null],
];
const ESCAPES: Readonly<Record<string, string>> = {
  '"': '"',
  "\\": "\\",
  "/": "/",
  b: "\b",
  f: "\f",
  n: "\n",
  r: "\r",
  t: "\t",
};

interface Cursor {
  readonly text: string;
  index: number;
}

/** Parses one JSON document strictly; throws an `Error` for any malformed or repeated input. */
export function parseCheckedJson(text: string): unknown {
  const cursor: Cursor = { text, index: 0 };
  const value = parseValue(cursor, 0);
  skipWhitespace(cursor);
  if (cursor.index !== text.length) throw malformed();
  return value;
}

/** True for a JSON object (not an array or null). */
export function isJsonObject(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function parseValue(cursor: Cursor, depth: number): unknown {
  if (depth > MAX_DEPTH) throw malformed();
  skipWhitespace(cursor);
  const char = cursor.text[cursor.index];
  if (char === "{") return parseObject(cursor, depth);
  if (char === "[") return parseArray(cursor, depth);
  if (char === '"') return parseString(cursor);
  for (const [literal, value] of LITERALS) {
    if (cursor.text.startsWith(literal, cursor.index)) {
      cursor.index += literal.length;
      return value;
    }
  }
  return parseNumber(cursor);
}

function parseObject(cursor: Cursor, depth: number): Record<string, unknown> {
  const result = Object.create(null) as Record<string, unknown>;
  cursor.index += 1;
  if (consume(cursor, "}")) return result;
  do {
    skipWhitespace(cursor);
    if (cursor.text[cursor.index] !== '"') throw malformed();
    const key = parseString(cursor);
    if (Object.hasOwn(result, key)) throw new Error("repeated field in JSON body");
    expect(cursor, ":");
    result[key] = parseValue(cursor, depth + 1);
  } while (consume(cursor, ","));
  expect(cursor, "}");
  return result;
}

function parseArray(cursor: Cursor, depth: number): unknown[] {
  const result: unknown[] = [];
  cursor.index += 1;
  if (consume(cursor, "]")) return result;
  do {
    result.push(parseValue(cursor, depth + 1));
  } while (consume(cursor, ","));
  expect(cursor, "]");
  return result;
}

function parseString(cursor: Cursor): string {
  let result = "";
  cursor.index += 1;
  for (;;) {
    const char = cursor.text[cursor.index];
    if (char === undefined || char < " ") throw malformed();
    cursor.index += 1;
    if (char === '"') return result;
    result += char === "\\" ? parseEscape(cursor) : char;
  }
}

function parseEscape(cursor: Cursor): string {
  const code = cursor.text[cursor.index];
  cursor.index += 1;
  if (code !== undefined && Object.hasOwn(ESCAPES, code)) return ESCAPES[code] ?? "";
  if (code !== "u") throw malformed();
  const hex = cursor.text.slice(cursor.index, cursor.index + 4);
  if (!/^[0-9a-fA-F]{4}$/.test(hex)) throw malformed();
  cursor.index += 4;
  return String.fromCharCode(Number.parseInt(hex, 16));
}

function parseNumber(cursor: Cursor): number {
  NUMBER_PATTERN.lastIndex = cursor.index;
  const match = NUMBER_PATTERN.exec(cursor.text);
  if (match === null) throw malformed();
  cursor.index += match[0].length;
  return Number(match[0]);
}

function consume(cursor: Cursor, char: string): boolean {
  skipWhitespace(cursor);
  if (cursor.text[cursor.index] !== char) return false;
  cursor.index += 1;
  return true;
}

function expect(cursor: Cursor, char: string): void {
  if (!consume(cursor, char)) throw malformed();
}

function skipWhitespace(cursor: Cursor): void {
  while (/[ \t\n\r]/.test(cursor.text[cursor.index] ?? "")) cursor.index += 1;
}

function malformed(): Error {
  return new Error("malformed JSON body");
}
```

- [ ] **Step 4: Run the strict JSON tests to verify they pass**

Run: `node --test test/runtime-security/container-access/checked-json.test.ts`
Expected: PASS (6 tests).

- [ ] **Step 5: Write the shared policy test helpers**

Create `test/runtime-security/container-access/policy-test-support.ts`:

```ts
import assert from "node:assert/strict";
import type {
  AgentResourceView,
  AllowedDecision,
  DockerDecision,
  NetworkIdentity,
  ResolvedReferences,
} from "../../../src/runtime-security/container-access/decisions.ts";
import {
  decideDockerRequest,
  isDecision,
  prepareDockerRequest,
  type DockerRequest,
} from "../../../src/runtime-security/container-access/policy.ts";

export const AGENT_CONTAINER_ID = "c".repeat(64);
export const OTHER_CONTAINER_ID = "d".repeat(64);
export const AGENT_NETWORK_ID = "a".repeat(64);
export const OTHER_NETWORK_ID = "e".repeat(64);
export const BRIDGE_NETWORK_ID = "1".repeat(64);
export const HOST_NETWORK_ID = "3".repeat(64);
export const AGENT_EXEC_ID = "f".repeat(64);

/** Names the fake daemon knows; "reused-name" once named an agent container but now names another. */
const CONTAINER_IDS: Readonly<Record<string, string>> = {
  [AGENT_CONTAINER_ID]: AGENT_CONTAINER_ID,
  cccccccccccc: AGENT_CONTAINER_ID,
  "agent-db": AGENT_CONTAINER_ID,
  plain: AGENT_CONTAINER_ID,
  [OTHER_CONTAINER_ID]: OTHER_CONTAINER_ID,
  dddddddddddd: OTHER_CONTAINER_ID,
  "other-db": OTHER_CONTAINER_ID,
  "reused-name": OTHER_CONTAINER_ID,
};

const NETWORKS: Readonly<Record<string, NetworkIdentity>> = {
  "agent-net": { id: AGENT_NETWORK_ID, name: "agent-net" },
  [AGENT_NETWORK_ID]: { id: AGENT_NETWORK_ID, name: "agent-net" },
  "other-net": { id: OTHER_NETWORK_ID, name: "other-net" },
  bridge: { id: BRIDGE_NETWORK_ID, name: "bridge" },
  [BRIDGE_NETWORK_ID]: { id: BRIDGE_NETWORK_ID, name: "bridge" },
  host: { id: HOST_NETWORK_ID, name: "host" },
  [HOST_NETWORK_ID]: { id: HOST_NETWORK_ID, name: "host" },
};

/** What the fake daemon answers when the proxy looks up a container or network name. */
export function daemonLookups(): ResolvedReferences {
  return {
    containerId: (reference) => (Object.hasOwn(CONTAINER_IDS, reference) ? (CONTAINER_IDS[reference] ?? null) : null),
    network: (reference) => (Object.hasOwn(NETWORKS, reference) ? (NETWORKS[reference] ?? null) : null),
  };
}

/** The agent's resources: one container, the "agent-net" network, the "agent-data" volume, one exec. */
export function agentResources(): AgentResourceView {
  let anonymousCount = 0;
  return {
    agentId: "agent-1",
    hasContainer: (id) => id === AGENT_CONTAINER_ID,
    hasNetwork: (id) => id === AGENT_NETWORK_ID,
    hasVolume: (name) => name === "agent-data",
    containerOfExec: (execId) => (execId === AGENT_EXEC_ID ? AGENT_CONTAINER_ID : null),
    nextAnonymousVolumeName: () => `nono-paseo-agenthash-anon-${(anonymousCount += 1)}`,
  };
}

/** Runs a request through both policy stages with the fake daemon's answers. */
export function decide(
  request: Partial<DockerRequest>,
  resources: AgentResourceView = agentResources(),
  lookups: ResolvedReferences = daemonLookups(),
): DockerDecision {
  const prepared = prepareDockerRequest({
    method: "GET",
    path: "/_ping",
    query: new URLSearchParams(),
    body: null,
    daemonApiVersion: "1.56",
    ...request,
  });
  return isDecision(prepared) ? prepared : decideDockerRequest(prepared, resources, lookups);
}

export function assertAllowed(decision: DockerDecision): AllowedDecision {
  assert.equal(decision.outcome, "allow", JSON.stringify(decision));
  return decision as AllowedDecision;
}

export function assertRefused(decision: DockerDecision, pattern: RegExp): void {
  assert.equal(decision.outcome, "deny", JSON.stringify(decision));
  assert.match(decision.outcome === "deny" ? decision.reason : "", pattern);
}

export function assertOutcome(decision: DockerDecision, outcome: DockerDecision["outcome"]): void {
  assert.equal(decision.outcome, outcome, JSON.stringify(decision));
}

/** Reads a value from the forwarded JSON body by field path, e.g. `forwardedField(d, "HostConfig", "Binds")`. */
export function forwardedField(decision: DockerDecision, ...path: string[]): unknown {
  const allowed = assertAllowed(decision);
  assert.ok(allowed.forwardBody !== null, "the allowed request forwards a JSON body");
  let value: unknown = JSON.parse(allowed.forwardBody);
  for (const key of path) {
    value = typeof value === "object" && value !== null ? (value as Record<string, unknown>)[key] : undefined;
  }
  return value;
}
```

- [ ] **Step 6: Write the failing policy tests**

Create `test/runtime-security/container-access/policy.test.ts`:

```ts
import assert from "node:assert/strict";
import test from "node:test";
import { MAX_CHECKED_BODY_BYTES } from "../../../src/runtime-security/container-access/policy.ts";
import {
  AGENT_NETWORK_ID,
  assertAllowed,
  assertOutcome,
  assertRefused,
  decide,
} from "./policy-test-support.ts";

const JSON_POST = { method: "POST", path: "/auth" } as const;

test("a request without an API version is forwarded at the reviewed version", () => {
  assert.equal(assertAllowed(decide({ path: "/_ping" })).forwardPath, "/v1.56/_ping");
});

test("a request without an API version is forwarded at an older daemon's version", () => {
  const decision = assertAllowed(decide({ path: "/info", daemonApiVersion: "1.47" }));
  assert.equal(decision.forwardPath, "/v1.47/info");
});

test("a request at an older API version keeps its version", () => {
  assert.equal(assertAllowed(decide({ path: "/v1.44/info" })).forwardPath, "/v1.44/info");
});

test("a request at a newer API version than reviewed is refused", () => {
  assertRefused(decide({ path: "/v1.57/info" }), /newer than the reviewed version 1\.56/);
});

test("the daemon connection check is allowed with HEAD and GET", () => {
  assertAllowed(decide({ method: "HEAD", path: "/_ping" }));
  assertAllowed(decide({ method: "GET", path: "/_ping" }));
});

test("daemon version and info reads are allowed", () => {
  assertAllowed(decide({ path: "/version" }));
  assertAllowed(decide({ path: "/info" }));
});

test("a registry login with reviewed fields is forwarded as rewritten JSON", () => {
  const decision = assertAllowed(
    decide({ ...JSON_POST, body: '{ "username" : "robot", "password" : "secret" }' }),
  );
  assert.equal(decision.forwardBody, '{"username":"robot","password":"secret"}');
});

test("a registry login with a case-variant field name is refused", () => {
  assertRefused(decide({ ...JSON_POST, body: '{"Username":"a"}' }), /wrong case.*"username"/);
});

test("a registry login with an unreviewed field is refused", () => {
  assertRefused(
    decide({ ...JSON_POST, body: '{"username":"a","tokenfile":"/etc/passwd"}' }),
    /unreviewed field "tokenfile"/,
  );
});

test("a checked request body with a repeated field is malformed", () => {
  assertOutcome(decide({ ...JSON_POST, body: '{"username":"a","username":"b"}' }), "bad-request");
});

test("a checked request body over 1 MiB is malformed", () => {
  const body = `{"username":"${"x".repeat(MAX_CHECKED_BODY_BYTES)}"}`;
  assertOutcome(decide({ ...JSON_POST, body }), "bad-request");
});

test("a checked request body that is not JSON is malformed", () => {
  assertOutcome(decide({ ...JSON_POST, body: '{"username":' }), "bad-request");
});

test("a request that needs a JSON body but has none is malformed", () => {
  assertOutcome(decide({ ...JSON_POST, body: null }), "bad-request");
});

test("pulling an image by name and tag is allowed", () => {
  const decision = assertAllowed(
    decide({ method: "POST", path: "/images/create", query: new URLSearchParams("fromImage=alpine&tag=3.20") }),
  );
  assert.equal(decision.route, "image-pull");
  assert.equal(decision.forwardBody, null);
});

test("pulling an image with an unreviewed parameter is refused", () => {
  assertRefused(
    decide({ method: "POST", path: "/images/create", query: new URLSearchParams("fromImage=alpine&fromSrc=-") }),
    /parameter "fromSrc"/,
  );
});

test("pulling without an image name is refused", () => {
  assertRefused(
    decide({ method: "POST", path: "/images/create", query: new URLSearchParams("tag=latest") }),
    /fromImage/,
  );
});

test("image listing inspection history tagging removal loading and saving are allowed", () => {
  for (const request of [
    { method: "GET", path: "/images/json" },
    { method: "GET", path: "/images/alpine:3.20/json" },
    { method: "GET", path: "/images/ghcr.io/acme/tool:1/json" },
    { method: "GET", path: "/images/alpine:3.20/history" },
    { method: "POST", path: "/images/alpine:3.20/tag", query: new URLSearchParams("repo=mine&tag=stable") },
    { method: "DELETE", path: "/images/library/alpine" },
    { method: "POST", path: "/images/load", query: new URLSearchParams("quiet=1") },
    { method: "GET", path: "/images/get", query: new URLSearchParams("names=alpine") },
    { method: "GET", path: "/distribution/library/alpine/json" },
  ]) {
    assertAllowed(decide(request));
  }
});

test("pushing an image is refused", () => {
  assertRefused(decide({ method: "POST", path: "/images/alpine/push" }), /not allowed/);
});

test("a build with a client-sent context is allowed", () => {
  const decision = assertAllowed(
    decide({ method: "POST", path: "/build", query: new URLSearchParams("dockerfile=Dockerfile&t=app&pull=1") }),
  );
  assert.equal(decision.route, "build");
});

test("a build that fetches a remote context is refused", () => {
  assertRefused(
    decide({ method: "POST", path: "/build", query: new URLSearchParams("remote=https://example.invalid/c.tar") }),
    /remote context/,
  );
});

test("a build on the host network is refused", () => {
  assertRefused(
    decide({ method: "POST", path: "/build", query: new URLSearchParams("networkmode=host") }),
    /networkmode=host/,
  );
});

test("a build sharing another container's network is refused", () => {
  assertRefused(
    decide({ method: "POST", path: "/build", query: new URLSearchParams("networkmode=container:other-db") }),
    /networkmode=container:other-db/,
  );
});

test("a build on the agent's network is forwarded with the network's full ID", () => {
  const decision = assertAllowed(
    decide({ method: "POST", path: "/build", query: new URLSearchParams("networkmode=agent-net") }),
  );
  assert.equal(decision.forwardQuery.get("networkmode"), AGENT_NETWORK_ID);
});

test("a build on another agent's network is refused", () => {
  assertRefused(
    decide({ method: "POST", path: "/build", query: new URLSearchParams("networkmode=other-net") }),
    /does not belong to this agent/,
  );
});

test("a build on an unknown network is reported as not found", () => {
  assertOutcome(
    decide({ method: "POST", path: "/build", query: new URLSearchParams("networkmode=missing-net") }),
    "not-found",
  );
});

test("a path segment hiding a slash is refused", () => {
  assertRefused(decide({ method: "POST", path: "/images/x%2F..%2Fcontainers/tag" }), /path segment/);
});

test("a dot-dot path segment is refused", () => {
  assertRefused(decide({ path: "/containers/%2E%2E/json" }), /path segment/);
});

test("swarm and disk usage routes are refused", () => {
  assertRefused(decide({ method: "POST", path: "/swarm/init" }), /not allowed/);
  assertRefused(decide({ path: "/system/df" }), /not allowed/);
});
```

- [ ] **Step 7: Run the policy tests to verify they fail**

Run: `node --test test/runtime-security/container-access/policy.test.ts`
Expected: FAIL with `Cannot find module .../policy.ts` (or `.../decisions.ts`).

- [ ] **Step 8: Write the API version helpers**

Create `src/runtime-security/container-access/docker-api-version.ts`:

```ts
/**
 * The highest Docker API version the request policy has been reviewed against. Field names and
 * route rules match this version's API reference; newer versions may add fields or routes the
 * policy has never seen, so requests that ask for them are refused.
 */
export const REVIEWED_DOCKER_API_VERSION = "1.56";

/** True for a `major.minor` version such as a daemon's `Api-Version` header. */
export function isApiVersion(value: string): boolean {
  return /^\d+\.\d+$/.test(value);
}

/** Compares two `major.minor` Docker API versions numerically (negative when `left` is older). */
export function compareApiVersions(left: string, right: string): number {
  const [leftMajor = 0, leftMinor = 0] = left.split(".").map(Number);
  const [rightMajor = 0, rightMinor = 0] = right.split(".").map(Number);
  return leftMajor === rightMajor ? leftMinor - rightMinor : leftMajor - rightMajor;
}

/** Returns the older of two Docker API versions. */
export function lowerApiVersion(left: string, right: string): string {
  return compareApiVersions(left, right) <= 0 ? left : right;
}
```

Before committing, run `docker version --format '{{.Server.APIVersion}}'` on the development
host. If it reports a version other than `1.56`, review the Docker Engine API changelog between
the two versions for new container, exec, network, or volume fields, keep the constant at the
version actually reviewed, and record the observed host version in the commit message body.

- [ ] **Step 9: Write the route table**

Create `src/runtime-security/container-access/routes.ts`:

```ts
/** How the proxy reads a request body before deciding. */
export type BodyHandling = "checked-json" | "stream" | "none";

/** Every Docker route the policy knows; anything else is refused. */
export type RouteKind =
  | "ping" | "version" | "info" | "auth"
  | "image-pull" | "image-list" | "image-inspect" | "image-history" | "image-tag"
  | "image-remove" | "image-load" | "image-save" | "distribution" | "build"
  | "container-create" | "container-list" | "container-operation" | "container-archive-upload"
  | "container-update" | "container-remove"
  | "exec-create" | "exec-start" | "exec-operation"
  | "network-list" | "network-create" | "network-inspect" | "network-remove"
  | "network-connect" | "network-disconnect"
  | "volume-list" | "volume-create" | "volume-inspect" | "volume-remove"
  | "events";

/** The one container, network, volume, or exec a route path names, and its segment position. */
export interface RouteReference {
  readonly type: "container" | "network" | "volume" | "exec";
  readonly index: number;
  readonly value: string;
}

/** A request path matched to a known route. `segments` are decoded and exclude the version. */
export interface RouteMatch {
  readonly kind: RouteKind;
  readonly segments: readonly string[];
  readonly reference: RouteReference | null;
  readonly bodyHandling: BodyHandling;
}

/** A request path split into its optional API version and decoded segments, or why it is refused. */
export type ApiPath =
  | { readonly version: string | null; readonly segments: readonly string[] }
  | { readonly problem: string };

interface RouteSpec {
  readonly kind: RouteKind;
  readonly methods: readonly string[];
  readonly pattern: readonly string[];
  readonly bodyHandling: BodyHandling;
}

const CONTAINER_READS = ["json", "logs", "top", "stats", "changes", "archive"] as const;
const CONTAINER_ACTIONS = [
  "start", "stop", "kill", "restart", "pause", "unpause", "wait", "attach", "resize", "rename",
] as const;

/**
 * The reviewed routes. Pattern tokens: `:container`, `:network`, `:volume`, and `:exec` match one
 * segment and become the route's reference; `:image` matches one or more segments (image names may
 * contain `/`). The first spec whose method and pattern match wins.
 */
const ROUTES: readonly RouteSpec[] = [
  route("ping", ["GET", "HEAD"], "_ping"),
  route("version", ["GET"], "version"),
  route("info", ["GET"], "info"),
  route("auth", ["POST"], "auth", "checked-json"),
  route("image-pull", ["POST"], "images/create"),
  route("image-list", ["GET"], "images/json"),
  route("image-load", ["POST"], "images/load", "stream"),
  route("image-save", ["GET"], "images/get"),
  route("image-inspect", ["GET"], "images/:image/json"),
  route("image-history", ["GET"], "images/:image/history"),
  route("image-tag", ["POST"], "images/:image/tag"),
  route("image-remove", ["DELETE"], "images/:image"),
  route("distribution", ["GET"], "distribution/:image/json"),
  route("build", ["POST"], "build", "stream"),
  route("container-create", ["POST"], "containers/create", "checked-json"),
  route("container-list", ["GET"], "containers/json"),
  ...CONTAINER_READS.map((action) => route("container-operation", ["GET"], `containers/:container/${action}`)),
  route("container-operation", ["HEAD"], "containers/:container/archive"),
  route("container-archive-upload", ["PUT"], "containers/:container/archive", "stream"),
  ...CONTAINER_ACTIONS.map((action) => route("container-operation", ["POST"], `containers/:container/${action}`)),
  route("container-update", ["POST"], "containers/:container/update", "checked-json"),
  route("container-remove", ["DELETE"], "containers/:container"),
  route("exec-create", ["POST"], "containers/:container/exec", "checked-json"),
  route("exec-start", ["POST"], "exec/:exec/start", "checked-json"),
  route("exec-operation", ["POST"], "exec/:exec/resize"),
  route("exec-operation", ["GET"], "exec/:exec/json"),
  route("network-list", ["GET"], "networks"),
  route("network-create", ["POST"], "networks/create", "checked-json"),
  route("network-inspect", ["GET"], "networks/:network"),
  route("network-remove", ["DELETE"], "networks/:network"),
  route("network-connect", ["POST"], "networks/:network/connect", "checked-json"),
  route("network-disconnect", ["POST"], "networks/:network/disconnect", "checked-json"),
  route("volume-list", ["GET"], "volumes"),
  route("volume-create", ["POST"], "volumes/create", "checked-json"),
  route("volume-inspect", ["GET"], "volumes/:volume"),
  route("volume-remove", ["DELETE"], "volumes/:volume"),
  route("events", ["GET"], "events"),
];

/**
 * Splits a request path into its optional `/vX.Y` version and percent-decoded segments. A segment
 * that decodes to `/`, `\`, NUL, `.`, or `..` is refused, so an encoded separator can never make the
 * daemon see a different route than the policy checked.
 */
export function splitApiPath(rawPath: string): ApiPath {
  const versionMatch = /^\/v(\d+\.\d+)(?=\/|$)/.exec(rawPath);
  const rest = versionMatch === null ? rawPath : rawPath.slice(versionMatch[0].length);
  const segments: string[] = [];
  for (const raw of rest.split("/")) {
    if (raw === "") continue;
    const decoded = decodeSegment(raw);
    if (decoded === null) return { problem: `path segment "${raw}" is not allowed` };
    segments.push(decoded);
  }
  return { version: versionMatch?.[1] ?? null, segments };
}

/** Matches a method and decoded segments to a reviewed route, or `null` when none matches. */
export function matchRoute(method: string, segments: readonly string[]): RouteMatch | null {
  for (const spec of ROUTES) {
    if (!spec.methods.includes(method)) continue;
    const matched = matchPattern(spec.pattern, segments);
    if (matched !== NO_MATCH) {
      return { kind: spec.kind, segments, reference: matched, bodyHandling: spec.bodyHandling };
    }
  }
  return null;
}

const NO_MATCH = Symbol("no match");

function matchPattern(pattern: readonly string[], segments: readonly string[]): RouteReference | null | typeof NO_MATCH {
  const imageIndex = pattern.indexOf(":image");
  if (imageIndex !== -1) return matchImagePattern(pattern, segments, imageIndex);
  if (pattern.length !== segments.length) return NO_MATCH;
  let reference: RouteReference | null = null;
  for (const [index, token] of pattern.entries()) {
    const segment = segments[index] ?? "";
    if (token.startsWith(":")) {
      reference = { type: token.slice(1) as RouteReference["type"], index, value: segment };
    } else if (token !== segment) {
      return NO_MATCH;
    }
  }
  return reference;
}

function matchImagePattern(pattern: readonly string[], segments: readonly string[], imageIndex: number): null | typeof NO_MATCH {
  const prefix = pattern.slice(0, imageIndex);
  const suffix = pattern.slice(imageIndex + 1);
  if (segments.length < prefix.length + suffix.length + 1) return NO_MATCH;
  const head = segments.slice(0, prefix.length);
  const tail = segments.slice(segments.length - suffix.length);
  return sameSegments(head, prefix) && sameSegments(tail, suffix) ? null : NO_MATCH;
}

function sameSegments(left: readonly string[], right: readonly string[]): boolean {
  return left.length === right.length && left.every((segment, index) => segment === right[index]);
}

function decodeSegment(raw: string): string | null {
  let decoded: string;
  try {
    decoded = decodeURIComponent(raw);
  } catch {
    return null;
  }
  return decoded === "." || decoded === ".." || /[/\\\0]/.test(decoded) ? null : decoded;
}

function route(kind: RouteKind, methods: readonly string[], pattern: string, bodyHandling: BodyHandling = "none"): RouteSpec {
  return { kind, methods, pattern: pattern.split("/"), bodyHandling };
}
```

Note: the Engine API has no separate port endpoint; `docker port` reads the container inspect.
Container update is `POST /containers/{id}/update`.

- [ ] **Step 10: Write the decision model and helpers**

Create `src/runtime-security/container-access/decisions.ts`:

```ts
import type { RouteKind, RouteMatch, RouteReference } from "./routes.ts";

/** The agent Docker resources the policy consults. `AgentDockerResources` satisfies this shape. */
export interface AgentResourceView {
  readonly agentId: string;
  hasContainer(id: string): boolean;
  hasNetwork(id: string): boolean;
  hasVolume(name: string): boolean;
  containerOfExec(execId: string): string | null;
  nextAnonymousVolumeName(): string;
}

/** A network as the daemon identifies it. */
export interface NetworkIdentity {
  readonly id: string;
  readonly name: string;
}

/**
 * The daemon's answers for the names a request uses, looked up by the proxy before deciding.
 * `null` means the daemon knows no such container or network.
 */
export interface ResolvedReferences {
  containerId(reference: string): string | null;
  network(reference: string): NetworkIdentity | null;
}

/** The container and network names a request uses, in its path, query, or body. */
export interface ReferenceSet {
  readonly containers: readonly string[];
  readonly networks: readonly string[];
}

export const NO_REFERENCES: ReferenceSet = { containers: [], networks: [] };

/** A request whose path, version, and body passed parsing, ready for the daemon's answers. */
export interface PreparedDockerRequest {
  readonly method: string;
  readonly route: RouteMatch;
  /** The API version the request is forwarded at. */
  readonly forwardVersion: string;
  readonly query: URLSearchParams;
  /** The strictly parsed body of a checked-JSON route, or `null` when it has none. */
  readonly body: Record<string, unknown> | null;
  readonly references: ReferenceSet;
}

/** The policy outcome for one request. */
export type DockerDecision =
  | {
      readonly outcome: "allow";
      readonly route: RouteKind;
      readonly forwardPath: string;
      readonly forwardQuery: URLSearchParams;
      readonly forwardBody: string | null;
      /** Generated volume names the proxy records once the container create succeeds. */
      readonly anonymousVolumes: readonly string[];
    }
  | { readonly outcome: "deny" | "bad-request" | "not-found"; readonly reason: string };

export type AllowedDecision = Extract<DockerDecision, { outcome: "allow" }>;

export interface RuleContext {
  readonly resources: AgentResourceView;
  readonly resolved: ResolvedReferences;
}

/** Decides one prepared request of a given route kind. */
export type RouteRule = (request: PreparedDockerRequest, context: RuleContext) => DockerDecision;

export interface AllowOptions {
  readonly body?: Record<string, unknown>;
  readonly query?: URLSearchParams;
  readonly anonymousVolumes?: readonly string[];
}

/**
 * Allows a request. The forward path carries the forward version and, for a container or network
 * route, the full ID the daemon resolved; a body is forwarded as the proxy's own serialisation.
 */
export function allow(request: PreparedDockerRequest, context: RuleContext, options: AllowOptions = {}): DockerDecision {
  return {
    outcome: "allow",
    route: request.route.kind,
    forwardPath: forwardPathFor(request, context.resolved),
    forwardQuery: options.query ?? request.query,
    forwardBody: options.body === undefined ? null : JSON.stringify(options.body),
    anonymousVolumes: options.anonymousVolumes ?? [],
  };
}

export function deny(reason: string): DockerDecision {
  return { outcome: "deny", reason };
}

export function badRequest(reason: string): DockerDecision {
  return { outcome: "bad-request", reason };
}

export function notFound(reason: string): DockerDecision {
  return { outcome: "not-found", reason };
}

/** Returns a refusal reason for the first query parameter outside `allowed`, or `null`. */
export function unreviewedParameter(query: URLSearchParams, allowed: readonly string[]): string | null {
  for (const name of query.keys()) {
    if (!allowed.includes(name)) return `unreviewed parameter "${name}" is not allowed`;
  }
  return null;
}

function forwardPathFor(request: PreparedDockerRequest, resolved: ResolvedReferences): string {
  const { segments, reference } = request.route;
  const forwarded = segments.map((segment, index) =>
    reference !== null && index === reference.index ? resolvedSegment(reference, resolved) : segment,
  );
  return `/v${request.forwardVersion}/${forwarded.map(encodeURIComponent).join("/")}`;
}

function resolvedSegment(reference: RouteReference, resolved: ResolvedReferences): string {
  if (reference.type === "container") return resolved.containerId(reference.value) ?? reference.value;
  if (reference.type === "network") return resolved.network(reference.value)?.id ?? reference.value;
  return reference.value;
}
```

- [ ] **Step 11: Write the reviewed-field checker**

Create `src/runtime-security/container-access/field-rules.ts`:

```ts
import { isJsonObject } from "./checked-json.ts";
import type { AgentResourceView } from "./decisions.ts";

/** Checks one field value; returns a refusal reason, or `null` when the value is acceptable. */
export type FieldRule = (value: unknown, field: string, resources: AgentResourceView) => string | null;

/** The reviewed fields of one JSON object, keyed by the Docker API's exact field name. */
export type FieldRules = Readonly<Record<string, FieldRule>>;

/**
 * Checks every field of `object` against its reviewed rule. A field without a rule is refused;
 * when it differs from a reviewed field only by case, the reason names the reviewed spelling,
 * because the daemon would read the two spellings differently.
 */
export function checkFields(
  object: Record<string, unknown>,
  rules: FieldRules,
  label: string,
  resources: AgentResourceView,
): string | null {
  for (const field of Object.keys(object)) {
    const rule = Object.hasOwn(rules, field) ? rules[field] : undefined;
    if (rule === undefined) return unreviewedFieldReason(field, rules, label);
    const problem = rule(object[field], field, resources);
    if (problem !== null) return problem;
  }
  return null;
}

/** Accepts any value; used for fields that cannot reach host resources. */
export const anyValue: FieldRule = () => null;

/** Accepts only an absent field or the Docker client's empty default (`null`, `false`, `""`, `[]`, `{}`). */
export const mustBeEmpty: FieldRule = (value, field) =>
  isEmptyValue(value) ? null : `${field} must be empty for sandboxed agents`;

/** Accepts an absent field or a string. */
export const stringValue: FieldRule = (value, field) =>
  value === undefined || value === null || typeof value === "string" ? null : `${field} must be a string`;

/** Accepts an absent field or one of the listed strings. */
export function oneOf(allowed: readonly string[]): FieldRule {
  return (value, field) =>
    value === undefined || value === null || (typeof value === "string" && allowed.includes(value))
      ? null
      : `${field} must be one of ${allowed.map((entry) => `"${entry}"`).join(", ")}`;
}

/** Accepts an absent field or an object whose own fields pass `rules`. */
export function objectWith(rules: FieldRules): FieldRule {
  return (value, field, resources) => {
    if (value === undefined || value === null) return null;
    return isJsonObject(value) ? checkFields(value, rules, field, resources) : `${field} must be an object`;
  };
}

/** Accepts an absent field or a list whose entries each pass `rule`. */
export function listOf(rule: FieldRule): FieldRule {
  return (value, field, resources) => {
    if (value === undefined || value === null) return null;
    if (!Array.isArray(value)) return `${field} must be a list`;
    for (const entry of value) {
      const problem = rule(entry, field, resources);
      if (problem !== null) return problem;
    }
    return null;
  };
}

/** True for `undefined`, `null`, `false`, `""`, an empty list, or an object without fields. */
export function isEmptyValue(value: unknown): boolean {
  if (value === undefined || value === null || value === false || value === "") return true;
  if (Array.isArray(value)) return value.length === 0;
  return isJsonObject(value) && Object.keys(value).length === 0;
}

function unreviewedFieldReason(field: string, rules: FieldRules, label: string): string {
  const reviewed = Object.keys(rules).find((name) => name.toLowerCase() === field.toLowerCase());
  return reviewed === undefined
    ? `unreviewed field "${field}" in ${label} is not allowed`
    : `${label} field "${field}" has the wrong case; the Docker API field is "${reviewed}"`;
}
```

- [ ] **Step 12: Write the rules for routes that need no agent resource**

Create `src/runtime-security/container-access/general-rules.ts`:

```ts
import { allow, badRequest, deny, unreviewedParameter, type ReferenceSet, type RouteRule } from "./decisions.ts";
import { checkFields, stringValue, type FieldRules } from "./field-rules.ts";

const REGISTRY_LOGIN_FIELDS: FieldRules = {
  username: stringValue,
  password: stringValue,
  auth: stringValue,
  email: stringValue,
  serveraddress: stringValue,
  identitytoken: stringValue,
  registrytoken: stringValue,
};

/** Build network modes that name no network to look up. */
const BUILD_MODES_WITHOUT_LOOKUP = ["", "default", "bridge", "none"];

/** Allows the request unchanged apart from version and full IDs. */
export const allowAsRequested: RouteRule = (request, context) => allow(request, context);

export const decideRegistryLogin: RouteRule = (request, context) => {
  if (request.body === null) return badRequest("a registry login needs a JSON body");
  const problem = checkFields(request.body, REGISTRY_LOGIN_FIELDS, "registry login", context.resources);
  return problem === null ? allow(request, context, { body: request.body }) : deny(problem);
};

export const decideImagePull: RouteRule = (request, context) => {
  const problem = unreviewedParameter(request.query, ["fromImage", "tag", "platform"]);
  if (problem !== null) return deny(problem);
  if (!request.query.get("fromImage")) return deny("image pull requires a fromImage parameter");
  return allow(request, context);
};

export const decideImageTag = parametersOnly(["repo", "tag"]);
export const decideImageRemove = parametersOnly(["force", "noprune", "platforms"]);
export const decideImageLoad = parametersOnly(["quiet", "platform"]);
export const decideImageSave = parametersOnly(["names", "platform"]);

/** The network a legacy build's `networkmode` names, when it needs a lookup. */
export function buildReferences(query: URLSearchParams): ReferenceSet {
  const mode = query.get("networkmode") ?? "";
  const needsLookup = !BUILD_MODES_WITHOUT_LOOKUP.includes(mode) && mode !== "host" && !mode.startsWith("container:");
  return { containers: [], networks: needsLookup ? [mode] : [] };
}

/**
 * Decides a legacy build. The legacy builder cannot mount host paths, so only options that reach
 * past the sandbox's network are refused: a remote context (the daemon would fetch it) and the
 * host network or another container's network. A named network must be the agent's and is
 * forwarded by full ID.
 */
export const decideBuild: RouteRule = (request, context) => {
  const remote = request.query.get("remote");
  if (remote !== null && remote !== "") {
    return deny("builds with a remote context are not allowed; send the build context from the client");
  }
  const mode = request.query.get("networkmode") ?? "";
  if (BUILD_MODES_WITHOUT_LOOKUP.includes(mode)) return allow(request, context);
  if (mode === "host" || mode.startsWith("container:")) return deny(`builds with networkmode=${mode} are not allowed`);
  const network = context.resolved.network(mode);
  if (network === null || !context.resources.hasNetwork(network.id)) {
    return deny(`network "${mode}" does not belong to this agent`);
  }
  const query = new URLSearchParams(request.query);
  query.set("networkmode", network.id);
  return allow(request, context, { query });
};

function parametersOnly(allowed: readonly string[]): RouteRule {
  return (request, context) => {
    const problem = unreviewedParameter(request.query, allowed);
    return problem === null ? allow(request, context) : deny(problem);
  };
}
```

`badRequest` for a missing login body maps to HTTP 400.

- [ ] **Step 13: Write the policy entry points**

Create `src/runtime-security/container-access/policy.ts`:

```ts
import { isJsonObject, parseCheckedJson } from "./checked-json.ts";
import {
  badRequest,
  deny,
  NO_REFERENCES,
  notFound,
  type AgentResourceView,
  type DockerDecision,
  type PreparedDockerRequest,
  type ReferenceSet,
  type ResolvedReferences,
  type RouteRule,
} from "./decisions.ts";
import { compareApiVersions, lowerApiVersion, REVIEWED_DOCKER_API_VERSION } from "./docker-api-version.ts";
import {
  allowAsRequested,
  buildReferences,
  decideBuild,
  decideImageLoad,
  decideImagePull,
  decideImageRemove,
  decideImageSave,
  decideImageTag,
  decideRegistryLogin,
} from "./general-rules.ts";
import { matchRoute, splitApiPath, type RouteKind, type RouteMatch } from "./routes.ts";

/** Maximum byte size of a checked JSON request body. */
export const MAX_CHECKED_BODY_BYTES = 1_048_576;

/** One Docker HTTP request as the proxy read it. */
export interface DockerRequest {
  readonly method: string;
  /** Path without query string; may start with `/vX.Y`. */
  readonly path: string;
  readonly query: URLSearchParams;
  /** Raw body text of a checked-JSON route; `null` otherwise. */
  readonly body: string | null;
  /** The daemon's maximum API version, from its `/_ping` `Api-Version` header. */
  readonly daemonApiVersion: string;
}

/** Route rules by kind. A kind without a rule is refused (default deny). */
const ROUTE_RULES: Partial<Record<RouteKind, RouteRule>> = {
  ping: allowAsRequested,
  version: allowAsRequested,
  info: allowAsRequested,
  auth: decideRegistryLogin,
  "image-pull": decideImagePull,
  "image-list": allowAsRequested,
  "image-inspect": allowAsRequested,
  "image-history": allowAsRequested,
  distribution: allowAsRequested,
  "image-tag": decideImageTag,
  "image-remove": decideImageRemove,
  "image-load": decideImageLoad,
  "image-save": decideImageSave,
  build: decideBuild,
};

/**
 * First policy stage: decodes the path, applies the API version rules, matches a reviewed route,
 * strictly parses a checked body, and lists the container and network names the request uses.
 * Returns a decision instead when the request is refused or malformed at this stage.
 */
export function prepareDockerRequest(request: DockerRequest): PreparedDockerRequest | DockerDecision {
  const path = splitApiPath(request.path);
  if ("problem" in path) return deny(path.problem);
  if (path.version !== null && compareApiVersions(path.version, REVIEWED_DOCKER_API_VERSION) > 0) {
    return deny(`Docker API version ${path.version} is newer than the reviewed version ${REVIEWED_DOCKER_API_VERSION}`);
  }
  const route = matchRoute(request.method, path.segments);
  if (route === null) {
    return deny(`${request.method} /${path.segments.join("/")} is not allowed for sandboxed agents`);
  }
  const body = parseCheckedBody(route, request.body);
  if ("outcome" in body) return body;
  return {
    method: request.method,
    route,
    forwardVersion: path.version ?? lowerApiVersion(REVIEWED_DOCKER_API_VERSION, request.daemonApiVersion),
    query: request.query,
    body: body.value,
    references: collectReferences(route, body.value, request.query),
  };
}

/**
 * Second policy stage: with the daemon's answers for every referenced name, applies the route's
 * rule. A name the daemon does not know is reported as not found. Pure; never performs I/O.
 */
export function decideDockerRequest(
  prepared: PreparedDockerRequest,
  resources: AgentResourceView,
  resolved: ResolvedReferences,
): DockerDecision {
  const missing = firstUnknownReference(prepared.references, resolved);
  if (missing !== null) return notFound(missing);
  const rule = ROUTE_RULES[prepared.route.kind];
  if (rule === undefined) {
    return deny(`${prepared.method} /${prepared.route.segments.join("/")} is not allowed for sandboxed agents`);
  }
  return rule(prepared, { resources, resolved });
}

/** True when the first stage already produced a decision. */
export function isDecision(value: PreparedDockerRequest | DockerDecision): value is DockerDecision {
  return "outcome" in value;
}

function parseCheckedBody(
  route: RouteMatch,
  raw: string | null,
): { readonly value: Record<string, unknown> | null } | DockerDecision {
  if (route.bodyHandling !== "checked-json" || raw === null || raw === "") return { value: null };
  if (Buffer.byteLength(raw, "utf8") > MAX_CHECKED_BODY_BYTES) {
    return badRequest("request body exceeds the 1 MiB checked-body limit");
  }
  let value: unknown;
  try {
    value = parseCheckedJson(raw);
  } catch {
    return badRequest("malformed JSON request body");
  }
  return isJsonObject(value) ? { value } : badRequest("request body must be a JSON object");
}

function collectReferences(route: RouteMatch, body: Record<string, unknown> | null, query: URLSearchParams): ReferenceSet {
  const fromPath = route.reference;
  const fromRequest = bodyReferences(route.kind, body, query);
  return {
    containers: [...(fromPath?.type === "container" ? [fromPath.value] : []), ...fromRequest.containers],
    networks: [...(fromPath?.type === "network" ? [fromPath.value] : []), ...fromRequest.networks],
  };
}

/** Names used in a request's query or body, by route kind. Tasks 03–04 add cases. */
function bodyReferences(kind: RouteKind, body: Record<string, unknown> | null, query: URLSearchParams): ReferenceSet {
  switch (kind) {
    case "build":
      return buildReferences(query);
    default:
      return NO_REFERENCES;
  }
}

function firstUnknownReference(references: ReferenceSet, resolved: ResolvedReferences): string | null {
  const container = references.containers.find((reference) => resolved.containerId(reference) === null);
  if (container !== undefined) return `no such container: ${container}`;
  const network = references.networks.find((reference) => resolved.network(reference) === null);
  return network === undefined ? null : `no such network: ${network}`;
}
```

`body` is unused by `bodyReferences` until task 03 adds the create cases; TypeScript accepts the
unused parameter under the current `tsconfig.json`.

- [ ] **Step 14: Run the tests and typecheck**

Run: `node --test test/runtime-security/container-access/checked-json.test.ts test/runtime-security/container-access/policy.test.ts`
Expected: PASS (6 + 28 tests).

Run: `pnpm run typecheck`
Expected: PASS.

- [ ] **Step 15: Commit**

```bash
git add src/runtime-security/container-access/checked-json.ts src/runtime-security/container-access/docker-api-version.ts src/runtime-security/container-access/routes.ts src/runtime-security/container-access/decisions.ts src/runtime-security/container-access/field-rules.ts src/runtime-security/container-access/general-rules.ts src/runtime-security/container-access/policy.ts test/runtime-security/container-access/policy-test-support.ts test/runtime-security/container-access/checked-json.test.ts test/runtime-security/container-access/policy.test.ts
git commit -m "feat: add the strict Docker request policy core"
```
