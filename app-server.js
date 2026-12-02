"use strict";

const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const { spawn } = require("node:child_process");
const { createInterface } = require("node:readline");

function findCodex(extensionPath) {
  const windows = process.platform === "win32";
  const file = windows ? "codex.exe" : "codex";
  const platform = windows ? "windows" : process.platform;
  const arch = { x64: "x86_64", arm64: "aarch64" }[process.arch];
  const candidates = [];
  if (extensionPath && arch) candidates.push(path.join(extensionPath, "bin", `${platform}-${arch}`, file));
  for (const dir of (process.env.PATH || "").split(path.delimiter)) {
    if (path.isAbsolute(dir)) candidates.push(path.join(dir, file));
  }
  return candidates.find(candidate => {
    try {
      fs.accessSync(candidate, fs.constants.X_OK);
      return fs.statSync(candidate).isFile();
    } catch {
      return false;
    }
  });
}

function queryQuota(executable, signal) {
  return new Promise((resolve, reject) => {
    if (signal.aborted) return reject(new Error("查询已取消"));
    const child = spawn(executable, ["app-server"], {
      cwd: os.homedir(), stdio: ["pipe", "pipe", "ignore"], windowsHide: true
    });
    const lines = createInterface({ input: child.stdout, crlfDelay: Infinity });
    const abort = () => finish(new Error("查询已取消"));
    const timeout = setTimeout(() => finish(new Error("查询超时，将自动重试")), 25000);
    let done = false;
    function finish(error, result) {
      if (done) return;
      done = true;
      clearTimeout(timeout);
      signal.removeEventListener("abort", abort);
      lines.close();
      child.stdin.end();
      child.kill();
      if (error) reject(error);
      else resolve(result);
    }
    const send = message => child.stdin.write(JSON.stringify(message) + "\n");
    child.once("error", () => finish(new Error("无法启动 Codex")));
    child.once("close", () => finish(new Error("Codex 已关闭连接")));
    child.stdin.on("error", () => finish(new Error("Codex 连接已断开")));
    signal.addEventListener("abort", abort, { once: true });
    lines.on("line", line => {
      if (done) return;
      let message;
      try { message = JSON.parse(line); } catch { return; }
      if (message?.id !== 1 && message?.id !== 2) return;
      if (message.error) {
        const reason = String(message.error.message || "");
        const requiresLogin = /sign.?in|log.?in|unauthenticated|not authenticated|unauthorized|\b401\b|API[ _-]?key|requires.*chatgpt/i.test(reason);
        const error = new Error(requiresLogin ? "请使用 ChatGPT 账户登录 Codex" : "暂时无法读取额度，将自动重试");
        if (requiresLogin) error.code = "AUTH_REQUIRED";
        return finish(error);
      }
      if (message.id === 1) {
        send({ method: "initialized" });
        send({ id: 2, method: "account/rateLimits/read" });
      } else {
        finish(null, message.result);
      }
    });
    send({ id: 1, method: "initialize", params: {
      clientInfo: { name: "codex_quota_bar", title: "Codex 额度状态栏", version: require("./package.json").version },
      capabilities: {}
    } });
  });
}

module.exports = { findCodex, queryQuota };
