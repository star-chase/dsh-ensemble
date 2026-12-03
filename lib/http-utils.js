import { randomUUID } from "node:crypto";
import { ToolCallId } from "@deepseek-ai/dsh-llm/brand";
const DEFAULT_HOLD_TIMEOUT_MS = 10 * 60 * 1e3;
const MAX_JSON_BODY_BYTES = 1024 * 1024;
async function executeRegisteredTool(ctx, {
  callId,
  name,
  arguments: args,
  agent,
  signal
}) {
  const id = ToolCallId(callId || `dispatch-tool-${randomUUID()}`);
  const batch = await ctx.tools.execute({
    calls: [
      {
        type: "tool-call",
        id,
        name,
        arguments: typeof args === "string" ? args : JSON.stringify(args ?? {})
      }
    ],
    agent,
    signal
  });
  return batch?.results?.[0]?.result;
}
function actorOf(req, body) {
  try {
    const url = new URL(req.url ?? "/", "http://127.0.0.1");
    return url.searchParams.get("actor") || req.headers["x-dispatch-actor"] || body?.actor || "";
  } catch {
    return body?.actor || "";
  }
}
function statusOf(body) {
  if (!body || body.ok !== false) return 200;
  if (body.code === "not-owner") return 403;
  if (body.code === "dispatcher-online") return 409;
  if (body.code === "needs-confirm") return 400;
  if (body.code === "needs-user-confirm") return 409;
  if (["merge-conflict", "main-dirty", "worktree-not-active", "dep-failed"].includes(body.code)) return 409;
  if (body.code === "policy-loosen") return 400;
  if (body.code === "user-only") return 403;
  if ([
    "workspace-not-allowed",
    "cwd-not-allowed",
    "name-required",
    "members-required",
    "role-required",
    "duplicate-role",
    "bad-team-id",
    "no-worktree",
    "bad-depends-on",
    "unknown-dep",
    "dep-cycle",
    "bad-workflow"
  ].includes(body.code)) {
    return 400;
  }
  return 200;
}
function json(res, body, status = 200) {
  res.writeHead(status, { "content-type": "application/json", "cache-control": "no-store" });
  res.end(JSON.stringify(body));
}
function reqToSignal(req) {
  const c = new AbortController();
  req.on("close", () => c.abort());
  return c.signal;
}
function pathnameOf(req) {
  return new URL(req.url ?? "/", "http://127.0.0.1").pathname;
}
async function readJson(req, { maxBytes = MAX_JSON_BODY_BYTES } = {}) {
  const chunks = [];
  let total = 0;
  for await (const chunk of req) {
    total += chunk.length;
    if (total > maxBytes) {
      const err = new Error(`request body exceeds ${maxBytes} bytes`);
      err.status = 413;
      throw err;
    }
    chunks.push(chunk);
  }
  const raw = Buffer.concat(chunks).toString("utf8").trim();
  if (!raw) return {};
  return JSON.parse(raw);
}
function bodyErrorStatus(err) {
  return err && Number(err.status) === 413 ? 413 : 400;
}
async function readJsonSafe(req) {
  return readJson(req).catch((e) => ({ __error: String(e), __status: bodyErrorStatus(e) }));
}
function commandOf(exec) {
  const args = exec?.arguments;
  if (args && typeof args === "object" && typeof args.command === "string") return args.command;
  return "";
}
function matchesRisk(exec, config) {
  if (!config.holdRiskTools) return false;
  if (Array.isArray(config.riskTools) && config.riskTools.length > 0 && !config.riskTools.includes(exec.name)) {
    return false;
  }
  const patterns = config.riskPatterns ?? [];
  if (patterns.length === 0) return true;
  const cmd = commandOf(exec);
  return patterns.some((p) => {
    try {
      return new RegExp(p, "i").test(cmd);
    } catch {
      return cmd.toLowerCase().includes(String(p).toLowerCase());
    }
  });
}
function sessionIdOf(agentOrSession) {
  if (!agentOrSession) return void 0;
  if (typeof agentOrSession === "string") return agentOrSession;
  if (agentOrSession.id && agentOrSession.session) return String(agentOrSession.id);
  if (agentOrSession.id) return String(agentOrSession.id);
  return void 0;
}
function nextTurnNumber(session) {
  let turn = 0;
  const end = Number(session.seq ?? 0);
  for (let seq = 0; seq < end; seq += 1) {
    const ev = session.eventAt(seq);
    if (ev?.type === "turn/start") {
      const n = Number(ev.data?.turn);
      if (Number.isFinite(n) && n > turn) turn = n;
    }
  }
  return turn + 1;
}
function hasOpenTurn(session) {
  for (let seq = Number(session.seq) - 1; seq >= 0; seq -= 1) {
    const type = session.eventAt(seq)?.type;
    if (type === "turn/start") return true;
    if (type === "turn/end") return false;
  }
  return false;
}
function ensureOpenTurn(session) {
  if (hasOpenTurn(session)) return { opened: false };
  const turn = nextTurnNumber(session);
  session.append("turn/start", { turn });
  return { opened: true, turn };
}
function closeOpenedTurn(session, opened) {
  if (!opened?.opened) return;
  try {
    session.append("turn/end", { turn: opened.turn, reason: { kind: "completed" } });
  } catch {
  }
}
export {
  DEFAULT_HOLD_TIMEOUT_MS,
  MAX_JSON_BODY_BYTES,
  actorOf,
  bodyErrorStatus,
  closeOpenedTurn,
  commandOf,
  ensureOpenTurn,
  executeRegisteredTool,
  hasOpenTurn,
  json,
  matchesRisk,
  nextTurnNumber,
  pathnameOf,
  readJson,
  readJsonSafe,
  reqToSignal,
  sessionIdOf,
  statusOf
};
