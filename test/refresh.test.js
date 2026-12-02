"use strict";

const { test } = require("node:test");
const assert = require("node:assert/strict");
const { readFileSync } = require("node:fs");
const { createRequire } = require("node:module");
const vm = require("node:vm");

function loadExtension(vscode, server) {
  const extensionPath = require.resolve("../extension");
  const localRequire = createRequire(extensionPath);
  const sandbox = { module: { exports: {} }, Date, setTimeout, clearTimeout, AbortController,
    require(id) {
      if (id === "vscode") return vscode;
      if (id === "./app-server") return server;
      return localRequire(id);
    }
  };
  vm.runInNewContext(readFileSync(extensionPath, "utf8"), sandbox);
  return sandbox.module.exports;
}

test("刷新失败后的缓存只持续到首次失败的截止时间，恢复、改设置和退出登录即时生效", async t => {
  t.mock.timers.enable({ apis: ["Date", "setTimeout"], now: new Date(2026, 11, 2).getTime() });
  const subscriptions = [];
  const statusBar = { show() {}, dispose() {} };
  const commands = new Map();
  const config = { refreshIntervalSeconds: 10, failureGraceSeconds: 15 };
  const payload = { rateLimits: { primary: { usedPercent: 20, windowDurationMins: 300 } } };
  let response = payload;
  let attempts = 0;
  let changeConfig, provider;
  const disposable = { dispose() {} };
  const vscode = {
    version: "1.148.0",
    StatusBarAlignment: { Right: 1 }, ColorThemeKind: { Dark: 2, HighContrast: 3 },
    Uri: { parse: () => ({ scheme: "codex-quota" }) },
    EventEmitter: class { fire() {} dispose() {} },
    MarkdownString: class { appendMarkdown() {} appendText() {} },
    commands: { registerCommand(id, action) { commands.set(id, action); return disposable; } },
    extensions: { getExtension() {} },
    workspace: {
      getConfiguration: () => ({ get: key => config[key] }),
      registerTextDocumentContentProvider(scheme, value) { provider = value; return disposable; },
      onDidChangeConfiguration(callback) { changeConfig = callback; return disposable; }
    },
    window: {
      createStatusBarItem: () => statusBar, activeColorTheme: { kind: 2 },
      onDidChangeWindowState: () => disposable, onDidChangeActiveColorTheme: () => disposable
    }
  };
  loadExtension(vscode, {
    findCodex: () => "codex",
    async queryQuota() { attempts++; if (response instanceof Error) throw response; return response; }
  }).activate({ subscriptions, globalState: { get() {} } });
  t.after(() => subscriptions.forEach(s => s.dispose()));
  const settled = () => new Promise(resolve => setImmediate(resolve));
  await settled();
  assert.match(statusBar.text, /已用 20%/);
  response = new Error("模拟临时故障");
  t.mock.timers.tick(10000);
  await settled();
  assert.equal(attempts, 2);
  assert.match(statusBar.text, /缓存/);
  assert.equal(JSON.parse(provider.provideTextDocumentContent()).rateLimits.primary.usedPercent, 20);
  t.mock.timers.tick(10000);
  await settled();
  assert.equal(attempts, 3);
  assert.match(statusBar.text, /缓存/);
  t.mock.timers.tick(5000);
  assert.match(statusBar.text, /额度暂不可用/);
  assert.equal(provider.provideTextDocumentContent(), "null");
  const refresh = commands.get("codexQuotaBar.refresh");
  response = payload;
  await refresh();
  assert.doesNotMatch(statusBar.text, /缓存/);
  response = new Error("模拟临时故障");
  await refresh();
  config.failureGraceSeconds = 0;
  changeConfig({ affectsConfiguration: () => true });
  assert.match(statusBar.text, /额度暂不可用/);
  response = payload;
  await refresh();
  config.failureGraceSeconds = 300;
  response = Object.assign(new Error("请登录"), { code: "AUTH_REQUIRED" });
  await refresh();
  assert.match(statusBar.text, /请登录/);
  assert.equal(provider.provideTextDocumentContent(), "null");
});

test("旧窗口未注册配置时星期仍能保存，重新打开与冷启动同步后都保持原选择", async t => {
  const commands = new Map(), stored = new Map(), config = new Map();
  const context = { subscriptions: [], globalState: {
    get: key => stored.get(key), update: async (key, value) => value === undefined ? stored.delete(key) : stored.set(key, value)
  } };
  let registered = false, confirm = true, checked;
  const noOp = () => ({ dispose() {} });
  const vscode = {
    version: "1.85.0",
    StatusBarAlignment: { Right: 1 }, ConfigurationTarget: { Global: 1 },
    Uri: { parse: () => ({ scheme: "codex-quota" }) },
    EventEmitter: class { fire() {} dispose() {} },
    MarkdownString: class { appendMarkdown() {} appendText() {} },
    commands: { registerCommand(id, handler) { commands.set(id, handler); return noOp(); } },
    workspace: {
      getConfiguration: () => ({ get: k => config.get(k), async update(k, v) {
        if (!registered) throw new Error("没有注册配置");
        config.set(k, v);
      } }),
      registerTextDocumentContentProvider: noOp, onDidChangeConfiguration: noOp
    },
    window: {
      createStatusBarItem: () => ({ show() {}, dispose() {} }),
      onDidChangeWindowState: noOp, onDidChangeActiveColorTheme: noOp,
      async showQuickPick(items) {
        checked = Array.from(items.filter(item => item.picked), item => item.label);
        return confirm ? items.filter(item => item.label !== "周六" && item.label !== "周日") : undefined;
      }
    },
    extensions: { getExtension() {} }
  };
  const host = loadExtension(vscode, { findCodex: () => undefined });
  function close() { context.subscriptions.splice(0).forEach(s => s.dispose()); }
  t.after(close);
  const weekdays = ["周一", "周二", "周三", "周四", "周五"];
  const open = () => commands.get("codexQuotaBar.selectWeekdays")();
  host.activate(context);
  await open();
  confirm = false;
  await open();
  assert.deepEqual(checked, weekdays);
  assert.equal(config.has("weeklyVisibleDays"), false);
  close();
  registered = true;
  host.activate(context);
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(stored.size, 0);
  assert.equal(config.get("weeklyVisibleDays").周六, false);
  await open();
  assert.deepEqual(checked, weekdays);
});
