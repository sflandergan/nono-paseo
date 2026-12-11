/**
 * Deterministic OpenAI-compatible model endpoint for the integration suite.
 *
 * Inputs: `POST /v1/chat/completions` requests from the sandboxed OpenCode server. The suite
 * scripts each turn with a user message containing `PROFILE_APPLICATION_TURN:` and a
 * base64url-encoded `PROFILE_APPLICATION_PLAN_B64:` JSON plan of shell commands.
 * Outputs: streaming or non-streaming assistant responses that replay the plan as `shell` tool
 * calls and finish with `PROFILE_APPLICATION_DONE:<token>`. Every completion request appends one
 * JSON line to `/work/model-logs/requests.jsonl` with the decoded turn token and offered tool
 * names, so the suite can scope Paseo OpenCode plugin assertions to the current turn.
 * Invocation: `node /fixtures/model-server.mjs` inside the disposable container; listens on
 * 127.0.0.1:45123.
 */
import { appendFileSync, mkdirSync } from "node:fs";
import { createServer } from "node:http";

const HOST = "127.0.0.1";
const PORT = 45123;
const MODEL = "scripted";
const LOG_DIR = "/work/model-logs";
const TURN_PREFIX = "PROFILE_APPLICATION_TURN:";
const PLAN_PREFIX = "PROFILE_APPLICATION_PLAN_B64:";

mkdirSync(LOG_DIR, { recursive: true });
const requestsFile = `${LOG_DIR}/requests.jsonl`;

function textFromContent(content) {
  if (typeof content === "string") {
    return content;
  }
  if (Array.isArray(content)) {
    return content
      .map((part) => {
        if (typeof part === "string") return part;
        if (part && typeof part === "object" && typeof part.text === "string") return part.text;
        return "";
      })
      .join("");
  }
  return "";
}

/**
 * Finds the most recent user message that carries a scripted turn plan.
 *
 * Scans the conversation backwards for `PROFILE_APPLICATION_TURN:` followed by a base64url
 * `PROFILE_APPLICATION_PLAN_B64:` payload. Returns `{ messageIndex, plan }` for a well-formed
 * `{ token, commands }` plan, or `null` when no plan is present. The message index tells the
 * completion how many assistant tool calls already belong to this turn.
 */
function decodeScriptedTurnPlan(messages) {
  for (let index = messages.length - 1; index >= 0; index -= 1) {
    const message = messages[index];
    if (!message || message.role !== "user") continue;
    const text = textFromContent(message.content).trim();
    if (!text.startsWith(TURN_PREFIX)) continue;
    const markerIndex = text.indexOf(PLAN_PREFIX);
    if (markerIndex === -1) continue;
    const encoded = text.slice(markerIndex + PLAN_PREFIX.length).split(/\s+/)[0];
    try {
      const plan = JSON.parse(Buffer.from(encoded, "base64url").toString("utf8"));
      if (
        plan &&
        typeof plan.token === "string" &&
        Array.isArray(plan.commands) &&
        plan.commands.every((command) => typeof command === "string")
      ) {
        return { messageIndex: index, plan };
      }
    } catch {
      return null;
    }
  }
  return null;
}

function toolCallsAfter(messages, messageIndex) {
  let calls = 0;
  for (let index = messageIndex + 1; index < messages.length; index += 1) {
    const message = messages[index];
    if (message && message.role === "assistant" && Array.isArray(message.tool_calls)) {
      calls += message.tool_calls.length;
    }
  }
  return calls;
}

/**
 * Produces the assistant response that advances a scripted turn.
 *
 * Replays `plan.commands` in order: each completion after the plan requests the next command as a
 * `shell` tool call, advancing by the number of tool calls already present after the plan message.
 * After the last command it returns `PROFILE_APPLICATION_DONE:<token>`. A request without a plan
 * gets a static non-plan message.
 */
function scriptedCompletion(messages) {
  const decoded = decodeScriptedTurnPlan(messages);
  if (!decoded) {
    return { text: "fixture model: no profile application turn", toolCall: null };
  }
  const completedCalls = toolCallsAfter(messages, decoded.messageIndex);
  const command = decoded.plan.commands[completedCalls];
  if (typeof command === "string") {
    return {
      text: null,
      toolCall: {
        id: `call_${decoded.plan.token}_${completedCalls}`,
        name: "shell",
        arguments: JSON.stringify({ command }),
      },
    };
  }
  return { text: `PROFILE_APPLICATION_DONE:${decoded.plan.token}`, toolCall: null };
}

const created = Math.floor(Date.now() / 1000);

function usageBody() {
  return {
    prompt_tokens: 1,
    completion_tokens: 1,
    total_tokens: 2,
  };
}

function sendJson(response, status, body) {
  const payload = JSON.stringify(body);
  response.writeHead(status, {
    "content-type": "application/json",
    "content-length": Buffer.byteLength(payload),
  });
  response.end(payload);
}

function streamCompletion(response, completion) {
  response.writeHead(200, {
    "content-type": "text/event-stream",
    "cache-control": "no-cache",
    connection: "keep-alive",
  });
  const write = (chunk) => response.write(`data: ${JSON.stringify(chunk)}\n\n`);
  const base = {
    id: `chatcmpl-fixture-${created}`,
    object: "chat.completion.chunk",
    created,
    model: MODEL,
  };
  write({
    ...base,
    choices: [{ index: 0, delta: { role: "assistant", content: "" }, finish_reason: null }],
  });
  if (completion.toolCall) {
    write({
      ...base,
      choices: [
        {
          index: 0,
          delta: {
            tool_calls: [
              {
                index: 0,
                id: completion.toolCall.id,
                type: "function",
                function: {
                  name: completion.toolCall.name,
                  arguments: completion.toolCall.arguments,
                },
              },
            ],
          },
          finish_reason: null,
        },
      ],
    });
    write({
      ...base,
      choices: [{ index: 0, delta: {}, finish_reason: "tool_calls" }],
    });
  } else {
    write({
      ...base,
      choices: [{ index: 0, delta: { content: completion.text }, finish_reason: null }],
    });
    write({
      ...base,
      choices: [{ index: 0, delta: {}, finish_reason: "stop" }],
    });
  }
  write({
    ...base,
    choices: [],
    usage: usageBody(),
  });
  response.write("data: [DONE]\n\n");
  response.end();
}

function completeNonStreaming(completion) {
  if (completion.toolCall) {
    return {
      id: `chatcmpl-fixture-${created}`,
      object: "chat.completion",
      created,
      model: MODEL,
      choices: [
        {
          index: 0,
          message: {
            role: "assistant",
            content: null,
            tool_calls: [
              {
                id: completion.toolCall.id,
                type: "function",
                function: {
                  name: completion.toolCall.name,
                  arguments: completion.toolCall.arguments,
                },
              },
            ],
          },
          finish_reason: "tool_calls",
        },
      ],
      usage: usageBody(),
    };
  }
  return {
    id: `chatcmpl-fixture-${created}`,
    object: "chat.completion",
    created,
    model: MODEL,
    choices: [
      {
        index: 0,
        message: { role: "assistant", content: completion.text },
        finish_reason: "stop",
      },
    ],
    usage: usageBody(),
  };
}

function readBody(request) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    request.on("data", (chunk) => chunks.push(chunk));
    request.on("end", () => resolve(Buffer.concat(chunks).toString("utf8")));
    request.on("error", reject);
  });
}

function logRequestTools(decoded, tools) {
  appendFileSync(
    requestsFile,
    `${JSON.stringify({
      token: decoded ? decoded.plan.token : null,
      tools: Array.isArray(tools)
        ? tools.map((tool) => tool?.function?.name ?? null)
        : [],
    })}\n`,
    "utf8",
  );
}

const server = createServer(async (request, response) => {
  try {
    if (request.method === "GET" && (request.url === "/health" || request.url === "/v1/health")) {
      sendJson(response, 200, { status: "ok" });
      return;
    }
    if (request.method === "GET" && (request.url === "/v1/models" || request.url === "/models")) {
      sendJson(response, 200, {
        object: "list",
        data: [
          {
            id: MODEL,
            object: "model",
            created,
            owned_by: "profile-application-fixture",
          },
        ],
      });
      return;
    }
    if (
      request.method === "POST" &&
      (request.url === "/v1/chat/completions" || request.url === "/chat/completions")
    ) {
      const body = JSON.parse(await readBody(request));
      if (!body || !Array.isArray(body.messages)) {
        sendJson(response, 400, { error: { message: "messages array is required" } });
        return;
      }
      logRequestTools(decodeScriptedTurnPlan(body.messages), body.tools);
      const completion = scriptedCompletion(body.messages);
      if (body.stream === true) {
        streamCompletion(response, completion);
      } else {
        sendJson(response, 200, completeNonStreaming(completion));
      }
      return;
    }
    sendJson(response, 404, { error: { message: `unhandled fixture route ${request.method} ${request.url}` } });
  } catch (error) {
    sendJson(response, 500, { error: { message: error instanceof Error ? error.message : String(error) } });
  }
});

server.listen(PORT, HOST, () => {
  console.log(`fixture model endpoint listening on http://${HOST}:${PORT}/v1`);
});
