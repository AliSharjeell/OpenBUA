// Adapted from AliSharjeell/bring-your-own-subscription 2aa2377 (MIT).
import spawn from "cross-spawn";
const DISCOVERY_ARGS = {
  codex: [["app-server", "--listen", "stdio://"], ["app-server"]],
  opencode: [["acp"]],
  cursor: [["acp"]],
  grok: [["--no-auto-update", "agent", "stdio"]]
};
function openRpc(command, args, options) {
  const child = spawn(command, args, { cwd: options.cwd, env: options.env, stdio: ["pipe", "pipe", "pipe"] });
  const pending = /* @__PURE__ */ new Map();
  let buffer = "";
  let nextId = 1;
  child.stdout.on("data", (chunk) => {
    buffer += chunk.toString();
    let newline;
    while ((newline = buffer.indexOf("\n")) >= 0) {
      const line = buffer.slice(0, newline).trim();
      buffer = buffer.slice(newline + 1);
      if (!line) continue;
      let message;
      try {
        message = JSON.parse(line);
      } catch {
        continue;
      }
      const waiter = pending.get(message?.id);
      if (!waiter) continue;
      pending.delete(message.id);
      if (message.error) waiter.reject(new Error(String(message.error?.message ?? "The vendor CLI refused the request.")));
      else waiter.resolve(message.result);
    }
  });
  child.on("error", (error) => {
    for (const waiter of pending.values()) waiter.reject(error);
    pending.clear();
  });
  return {
    request(method, params) {
      const id = nextId++;
      const payload = options.jsonrpc ? { jsonrpc: "2.0", id, method, params } : { id, method, params };
      return new Promise((resolve, reject) => {
        pending.set(id, { resolve, reject });
        try {
          child.stdin.write(JSON.stringify(payload) + "\n");
        } catch (error) {
          pending.delete(id);
          reject(error);
        }
      });
    },
    close() {
      try {
        child.stdin.end();
      } catch {
      }
      try {
        child.kill();
      } catch {
      }
    },
    exited() {
      return child.exitCode !== null;
    }
  };
}
function withTimeout(work, timeoutMs) {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error("The vendor CLI did not answer in time.")), timeoutMs);
    work.then(
      (value) => {
        clearTimeout(timer);
        resolve(value);
      },
      (error) => {
        clearTimeout(timer);
        reject(error);
      }
    );
  });
}
function modelsFromAcpSession(session) {
  const offered = session?.models?.availableModels;
  if (!Array.isArray(offered)) return [];
  const seen = /* @__PURE__ */ new Set();
  const models = [];
  for (const entry of offered) {
    const id = String(entry?.modelId ?? "").trim();
    if (!id || seen.has(id)) continue;
    seen.add(id);
    models.push({
      id,
      name: String(entry?.name ?? id).trim() || id,
      description: String(entry?.description ?? "").trim()
    });
  }
  return models;
}
function modelsFromCodexList(result) {
  const data = result?.data;
  if (!Array.isArray(data)) return [];
  const seen = /* @__PURE__ */ new Set();
  const models = [];
  for (const entry of data) {
    const id = String(entry?.model ?? "").trim();
    if (!id || seen.has(id)) continue;
    seen.add(id);
    models.push({
      id,
      name: String(entry?.displayName ?? id).trim() || id,
      description: String(entry?.description ?? "").trim()
    });
  }
  return models;
}
async function discoverModels(provider, options) {
  const timeoutMs = options.timeoutMs ?? 1e4;
  const spelling = options.args ? [options.args] : DISCOVERY_ARGS[provider];
  if (!spelling) return null;
  const jsonrpc = provider !== "codex";
  for (const args of spelling) {
    const rpc = openRpc(options.command, args, { cwd: options.cwd, env: options.env, jsonrpc });
    try {
      if (provider === "codex") {
        await withTimeout(rpc.request("initialize", { clientInfo: { name: "openbua", version: "1.0" } }), timeoutMs);
        const models2 = modelsFromCodexList(await withTimeout(rpc.request("model/list", { limit: 100, includeHidden: false }), timeoutMs));
        if (models2.length) return models2;
        continue;
      }
      await withTimeout(
        rpc.request("initialize", {
          protocolVersion: 1,
          clientCapabilities: { fs: { readTextFile: false, writeTextFile: false } },
          clientInfo: { name: "Bring Your Own Subscription", title: "Bring Your Own Subscription", version: "1" }
        }),
        timeoutMs
      );
      const session = await withTimeout(rpc.request("session/new", { cwd: options.cwd, mcpServers: [] }), timeoutMs);
      const models = modelsFromAcpSession(session);
      if (models.length) return models;
    } catch {
    } finally {
      rpc.close();
    }
  }
  return null;
}
export {
  DISCOVERY_ARGS,
  discoverModels
};
