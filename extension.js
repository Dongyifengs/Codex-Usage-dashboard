"use strict";

const vscode = require("vscode");
const { findCodex, queryQuota } = require("./app-server");
const { readWindows, formatQuota, visibleQuotaData, quotaGroups, resetCreditRows } = require("./quota");
const { renderTimeline } = require("./timeline");
const { contributes } = require("./package.json");

const section = "codexQuotaBar";
const refreshId = section + ".refresh";
const settingsId = section + ".settings";
const weekdaysId = section + ".selectWeekdays";
const detailsId = section + ".details";
const weekdayKey = "weeklyVisibleDays";
const pendingWeekdays = "pendingWeeklyVisibleDays";

function readWeekdays(storage) {
  return storage.get(pendingWeekdays) ?? vscode.workspace.getConfiguration(section).get(weekdayKey);
}

async function saveWeekdays(storage, value) {
  try {
    const config = vscode.workspace.getConfiguration(section);
    await config.update(weekdayKey, value, vscode.ConfigurationTarget.Global);
  } catch {
    // 热升级后旧窗口可能没有注册新设置，先保存到扩展状态，下次启动再同步。
    await storage.update(pendingWeekdays, value);
    return;
  }
  if (storage.get(pendingWeekdays) !== undefined) await storage.update(pendingWeekdays, undefined);
}

async function selectWeekdays(storage) {
  const days = Object.keys(contributes.configuration.properties[section + "." + weekdayKey].default);
  const current = readWeekdays(storage);
  const items = days.map(label => ({ label, picked: current?.[label] !== false }));
  const selected = await vscode.window.showQuickPick(items, {
    title: "选择周额度条显示的星期",
    placeHolder: "勾选要显示的星期，按 Enter 确认",
    canPickMany: true
  });
  if (selected === undefined) return;
  const enabled = new Set(selected.map(item => item.label));
  const value = Object.fromEntries(days.map(day => [day, enabled.has(day)]));
  await saveWeekdays(storage, value);
}

function seconds(key) {
  const spec = contributes.configuration.properties[section + "." + key];
  const value = vscode.workspace.getConfiguration(section).get(key);
  return Number.isInteger(value) ? Math.min(spec.maximum, Math.max(spec.minimum, value)) : spec.default;
}

function activate(context) {
  const item = vscode.window.createStatusBarItem("codexQuota", vscode.StatusBarAlignment.Right, 100);
  const [major, minor] = vscode.version.split(".").map(Number);
  const statusIcon = major > 1 || (major === 1 && minor >= 109) ? "$(openai)" : "$(terminal)";
  item.name = "Codex 额度状态栏";
  item.command = refreshId;
  const detailsUri = vscode.Uri.parse("codex-quota:/Codex额度.json");
  const detailsChanged = new vscode.EventEmitter();
  let refreshTimer, expiryTimer, activeRequest;
  let latest;
  let status = { text: "Codex · 正在读取额度", detail: "正在查询当前 Codex 账户。" };
  let failureSince;
  let completedAt = 0;
  let disposed = false;

  function updateData(value) {
    latest = value;
    detailsChanged.fire(detailsUri);
  }

  function render() {
    clearTimeout(expiryTimer);
    const now = new Date();
    const grace = seconds("failureGraceSeconds");
    if (latest && failureSince !== undefined) {
      const left = failureSince + grace * 1000 - now.getTime();
      if (left <= 0) updateData(undefined);
      else expiryTimer = setTimeout(render, left);
    }
    const cached = Boolean(latest && failureSince !== undefined);
    let text = latest?.windows.length ? formatQuota(latest.windows, now) : status.text;
    if (cached) text += "（缓存）";
    item.text = statusIcon + " " + text;
    item.accessibilityInformation = { label: text };

    const hover = new vscode.MarkdownString("", true);
    hover.isTrusted = { enabledCommands: [weekdaysId, settingsId, refreshId, detailsId] };
    hover.appendMarkdown("[$(calendar) 显示星期](command:" + weekdaysId + ")　[$(gear) 设置](command:" + settingsId + ")　[$(refresh) 刷新](command:" + refreshId + ")");
    if (latest) hover.appendMarkdown("　[$(json) 完整数据](command:" + detailsId + ")");
    const rows = [`自动刷新 ${seconds("refreshIntervalSeconds")} 秒 · 容错 ${grace} 秒`];
    if (latest) rows.push("上次成功更新　" + new Date(latest.at).toLocaleTimeString());
    if (status.detail) rows.push(status.detail);
    for (const row of rows) {
      hover.appendMarkdown("  \n");
      hover.appendText(row);
    }
    if (latest) {
      const { result } = latest;
      const groups = quotaGroups(result);
      const weeklyVisibleDays = readWeekdays(context.globalState);
      const kind = vscode.window.activeColorTheme.kind;
      const dark = kind === vscode.ColorThemeKind.Dark || kind === vscode.ColorThemeKind.HighContrast;
      for (const [id, group] of groups) {
        if (groups.length > 1) { hover.appendMarkdown("\n\n"); hover.appendText(id); }
        readWindows({ rateLimits: group }).forEach((w, index) => {
          const chart = renderTimeline(w, index, dark, weeklyVisibleDays);
          hover.appendMarkdown(`\n\n![${chart.alt}](${chart.uri})`);
        });
      }
      hover.appendMarkdown("\n\n---\n\n**额度详情**");
      for (const row of resetCreditRows(result.rateLimitResetCredits)) {
        hover.appendMarkdown("  \n");
        hover.appendText(row);
      }
    }
    item.tooltip = hover;
    item.show();
  }

  function schedule() {
    clearTimeout(refreshTimer);
    if (disposed || activeRequest) return;
    let due = completedAt + seconds("refreshIntervalSeconds") * 1000;
    for (const w of latest?.windows || []) {
      const reset = w.resetsAt * 1000;
      if (reset > completedAt) due = Math.min(due, reset + 1000);
    }
    refreshTimer = setTimeout(refresh, Math.max(0, due - Date.now()));
  }

  async function refresh() {
    if (activeRequest || disposed) return;
    clearTimeout(refreshTimer);
    activeRequest = new AbortController();
    try {
      const official = vscode.extensions.getExtension("openai.chatgpt");
      const executable = findCodex(official?.extensionPath);
      if (!executable) {
        failureSince = undefined;
        updateData(undefined);
        status = { text: "Codex · 未找到客户端", detail: "请安装 OpenAI 的 Codex 扩展，或将 Codex 可执行文件加入 PATH。" };
        return;
      }
      const result = await queryQuota(executable, activeRequest.signal);
      if (disposed) return;
      if (!result || typeof result !== "object") throw new Error("额度接口返回了无效数据，将自动重试。");
      const windows = readWindows(result);
      failureSince = undefined;
      updateData({ at: Date.now(), windows, result: visibleQuotaData(result) });
      status = { text: "Codex · 暂无额度数据", detail: windows.length ? "" : "当前账户未返回额度窗口。" };
    } catch (error) {
      if (disposed) return;
      const login = error?.code === "AUTH_REQUIRED";
      if (login) {
        failureSince = undefined;
        updateData(undefined);
      } else {
        failureSince ??= Date.now();
      }
      status = { text: login ? "Codex · 请登录" : "Codex · 额度暂不可用", detail: error?.message || "查询失败" };
    } finally {
      activeRequest = undefined;
      if (!disposed) {
        completedAt = Date.now();
        render();
        schedule();
      }
    }
  }

  context.subscriptions.push(item, detailsChanged,
    vscode.workspace.registerTextDocumentContentProvider(detailsUri.scheme, {
      onDidChange: detailsChanged.event,
      provideTextDocumentContent: () => JSON.stringify(latest?.result ?? null, null, 2)
    }),
    vscode.commands.registerCommand(detailsId, async () => {
      if (!latest) {
        void vscode.window.showInformationMessage("当前没有可查看的额度数据。");
        return;
      }
      await vscode.window.showTextDocument(await vscode.workspace.openTextDocument(detailsUri), { preview: true });
    }),
    vscode.commands.registerCommand(settingsId, () =>
      vscode.commands.executeCommand("workbench.action.openSettings", "@ext:" + context.extension.id)
    ),
    vscode.commands.registerCommand(weekdaysId, async () => {
      try { await selectWeekdays(context.globalState); }
      catch (error) { void vscode.window.showErrorMessage("保存显示星期失败：" + error.message); }
      if (!disposed) render();
    }),
    vscode.commands.registerCommand(refreshId, refresh),
    vscode.window.onDidChangeActiveColorTheme(render),
    vscode.workspace.onDidChangeConfiguration(event => {
      if (event.affectsConfiguration(section)) { render(); schedule(); }
    }),
    vscode.window.onDidChangeWindowState(state => {
      if (state.focused && Date.now() - completedAt >= seconds("refreshIntervalSeconds") * 1000) void refresh();
    }),
    { dispose() {
      disposed = true;
      clearTimeout(refreshTimer);
      clearTimeout(expiryTimer);
      activeRequest?.abort();
    } }
  );
  render();
  void refresh();
  const pending = context.globalState.get(pendingWeekdays);
  if (pending !== undefined) {
    void saveWeekdays(context.globalState, pending).catch(error =>
      vscode.window.showErrorMessage("同步显示星期失败：" + error.message)
    );
  }
}

module.exports = { activate };
