"use strict";

function readWindows(result) {
  const codex = result?.rateLimitsByLimitId?.codex;
  const bucket = codex?.primary || codex?.secondary ? codex : result?.rateLimits;
  return [bucket?.primary, bucket?.secondary]
    .filter(w => w && Number.isFinite(w.usedPercent) && w.usedPercent >= 0 && w.usedPercent <= 100)
    .sort((a, b) => (a.windowDurationMins ?? Infinity) - (b.windowDurationMins ?? Infinity));
}

function windowLabel(minutes, index) {
  if (minutes === 10080) return "周额度";
  if (minutes === 1440) return "日额度";
  if (!Number.isFinite(minutes) || minutes <= 0) return index === 0 ? "额度" : "第二额度";
  if (minutes % 1440 === 0) return `${minutes / 1440}天`;
  if (minutes % 60 === 0) return `${minutes / 60}h`;
  return `${minutes}分钟`;
}

function resetLabel(seconds, now) {
  if (!Number.isFinite(seconds) || seconds <= 0) return "重置时间未知";
  const date = new Date(seconds * 1000);
  if (!Number.isFinite(date.getTime())) return "重置时间未知";
  if (date <= now) return "等待额度更新";
  const pad = n => String(n).padStart(2, "0");
  const time = `${pad(date.getHours())}:${pad(date.getMinutes())}`;
  if (date.toDateString() === now.toDateString()) return `${time} 重置`;
  const day = `${pad(date.getMonth() + 1)}/${pad(date.getDate())}`;
  return `${day} ${time} 重置`;
}

function formatQuota(windows, now = new Date()) {
  return "Codex " + windows.map((w, index) =>
    `${windowLabel(w.windowDurationMins, index)}已用 ${Math.floor(w.usedPercent)}% · ${resetLabel(w.resetsAt, now)}`
  ).join("  |  ");
}

function visibleQuotaData(value) {
  if (Array.isArray(value)) return value.map(visibleQuotaData);
  if (!value || typeof value !== "object") return value;
  return Object.fromEntries(Object.entries(value).filter(([key]) => key !== "balance")
    .map(([key, child]) => [key, visibleQuotaData(child)]));
}

function quotaGroups(result) {
  const groups = Object.entries(result.rateLimitsByLimitId || {}).filter(([, group]) => group);
  const fallback = result.rateLimits;
  if (fallback && !groups.some(([, group]) => require("node:util").isDeepStrictEqual(group, fallback))) {
    groups.unshift([fallback.limitId || "默认额度", fallback]);
  }
  return groups;
}

const expiryFormat = new Intl.DateTimeFormat("zh-CN", {
  year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hour12: false
});

function resetCreditRows(resetCredits) {
  const credits = resetCredits?.credits;
  const available = Array.isArray(credits) ? credits.filter(credit => credit?.status === "available") : [];
  const count = resetCredits?.availableCount;
  const total = Number.isSafeInteger(count) && count >= 0 ? count : Array.isArray(credits) ? available.length : null;
  if (total === null) return ["重置券数量未提供"];
  const rows = [`可用重置券　${total} 张`];
  const dates = available.map(credit => credit.expiresAt)
    .filter(seconds => Number.isFinite(seconds) && seconds > 0 && Number.isFinite(new Date(seconds * 1000).getTime()))
    .sort((a, b) => a - b).slice(0, total);
  dates.forEach((seconds, i) => {
    rows.push(`第 ${i + 1} 张　${expiryFormat.format(seconds * 1000)} 到期`);
  });
  if (total > dates.length) rows.push(`${total - dates.length} 张到期时间未提供`);
  return rows;
}

module.exports = { readWindows, formatQuota, windowLabel, visibleQuotaData, quotaGroups, resetCreditRows };
