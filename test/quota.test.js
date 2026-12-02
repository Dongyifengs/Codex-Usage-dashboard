"use strict";

const { test } = require("node:test");
const assert = require("node:assert/strict");
const { readWindows, formatQuota } = require("../quota");
const { visibleQuotaData, quotaGroups, resetCreditRows } = require("../quota");
const { windowDates, renderTimeline } = require("../timeline");

const now = new Date(2026, 11, 2, 8, 0);
const weekly = {
  windowDurationMins: 10080, usedPercent: 2,
  resetsAt: new Date(2026, 11, 9, 1, 54).getTime() / 1000
};
const short = {
  windowDurationMins: 300, usedPercent: 0,
  resetsAt: new Date(2026, 11, 2, 13, 15).getTime() / 1000
};

test("只返回周额度时，保留已用比例并显示跨天重置时间", () => {
  const windows = readWindows({ rateLimits: { primary: weekly, secondary: null } });
  assert.equal(formatQuota(windows, now), "Codex 周额度已用 2% · 12/09 01:54 重置");
});

test("多个额度组按 codex 取值，同时显示短窗口和周窗口", () => {
  const windows = readWindows({
    rateLimits: { primary: { ...short, usedPercent: 83 } },
    rateLimitsByLimitId: { codex: { primary: weekly, secondary: short } }
  });
  assert.equal(formatQuota(windows, now), "Codex 5h已用 0% · 13:15 重置  |  周额度已用 2% · 12/09 01:54 重置");
});

test("空的 codex 额度组可回退，缺失、过期和无效数据各自处理", () => {
  assert.deepEqual(readWindows({ rateLimitsByLimitId: { codex: {} }, rateLimits: { secondary: weekly } }), [weekly]);
  assert.deepEqual(readWindows({ rateLimits: { primary: { usedPercent: null } } }), []);
  assert.match(formatQuota([{ ...weekly, resetsAt: null }], now), /重置时间未知/);
  assert.match(formatQuota([{ ...weekly, resetsAt: now.getTime() / 1000 }], now), /等待额度更新/);
  assert.match(formatQuota([{ ...weekly, usedPercent: 100 }], now), /已用 100%/);
});

test("余额从所有视图剔除，零值、空值、嵌套记录及未来字段保留", () => {
  const group = { credits: { balance: "123", hasCredits: false }, secondary: null };
  const payload = { rateLimits: group, rateLimitsByLimitId: { codex: group }, extra: [{ count: 0, unknown: true }] };
  const data = visibleQuotaData(payload);
  assert.equal(JSON.stringify(data).includes('"balance"'), false);
  assert.equal(data.rateLimits.credits.hasCredits, false);
  assert.equal(quotaGroups(data).length, 1);
  assert.deepEqual(data.extra, payload.extra);
  assert.equal(data.rateLimits.secondary, null);
  assert.equal(payload.rateLimits.credits.balance, "123");
});

test("可用重置券按到期时间排序，只显示数量和到期日期", () => {
  const date = new Date(2026, 11, 12, 8, 30);
  const first = date.getTime() / 1000;
  const next = new Date(2026, 11, 19, 18, 45).getTime() / 1000;
  const rows = resetCreditRows({ availableCount: 2, credits: [
    { status: "available", expiresAt: next, id: "hidden" },
    { status: "consumed", expiresAt: first - 86400 },
    { status: "available", expiresAt: first }
  ] });
  assert.equal(rows.length, 3);
  assert.equal(rows[0], "可用重置券　2 张");
  assert.match(rows[1], /^第 1 张　2026\D12\D12\D.*08:30 到期$/);
  assert.match(rows[2], /^第 2 张　2026\D12\D19\D.*18:45 到期$/);
});

test("正确区分零张、未知数量和缺少到期明细", () => {
  assert.deepEqual(resetCreditRows(null), ["重置券数量未提供"]);
  assert.deepEqual(resetCreditRows({ availableCount: 0, credits: null }), ["可用重置券　0 张"]);
  assert.deepEqual(resetCreditRows({ availableCount: 3, credits: [{ status: "available", expiresAt: null }] }),
    ["可用重置券　3 张", "3 张到期时间未提供"]);
});

test("周窗口逐日显示首尾与两个红色周末，填充宽度为额度已用比例", () => {
  const { start, end, days } = windowDates(weekly);
  assert.equal((end - start) / 60000, 10080);
  assert.deepEqual(days.map(d => d.getDay()), [3, 4, 5, 6, 0, 1, 2, 3]);
  const diagram = renderTimeline(weekly, 0, false);
  const svg = Buffer.from(diagram.uri.split(",")[1], "base64").toString();
  for (const day of ["周六", "周日"]) assert.match(svg, new RegExp('fill="#ae2430"[^>]*>' + day + '<'));
  assert.match(svg, /width="6.96"/);
  assert.match(diagram.alt, /12\/02 周三 01:54.*12\/09 周三 01:54/);
});

test("当天短窗口用同一日期，缺失时长只给结束日期，缺失重置时间只画额度", () => {
  assert.equal(windowDates(short).days.length, 1);
  assert.equal(windowDates({ ...weekly, windowDurationMins: null }).start, undefined);
  assert.match(renderTimeline({ ...weekly, resetsAt: null }, 0, true).alt, /^周额度已用 2%$/);
});

test("只勾工作日时周五直接接周一，每个可见日期居中占用等宽的一格", () => {
  const chart = renderTimeline(weekly, 0, false, { 周六: false, 周日: false });
  const svg = Buffer.from(chart.uri.split(",")[1], "base64").toString();
  const ticks = [...svg.matchAll(/<text x="([^"]+)" y="57"[^>]*>(周.)<\/text>/g)];
  assert.deepEqual(ticks.map(m => m[2]), ["周三", "周四", "周五", "周一", "周二", "周三"]);
  assert.deepEqual(ticks.map(m => Number(m[1])), [31, 89, 147, 205, 263, 321]);
  assert.match(svg, /width="6.96"/);
  assert.doesNotMatch(chart.alt, /周六|周日/);
});

test("可单选周日、清空日期行，短窗口独立绘制", () => {
  const none = Object.fromEntries(["周一", "周二", "周三", "周四", "周五", "周六", "周日"].map(d => [d, false]));
  const svg = (w, selection) => Buffer.from(renderTimeline(w, 0, true, selection).uri.split(",")[1], "base64").toString();
  const sunday = svg(weekly, { ...none, 周日: true });
  assert.match(sunday, /x="176" y="57" fill="#ff8d92"[^>]*>周日</);
  const empty = svg(weekly, none);
  assert.doesNotMatch(empty, />周[一二三四五六日]<|NaN|Infinity/);
  assert.match(empty, /width="6.96"/);
  assert.equal(svg(short, none), svg(short, undefined));
});
