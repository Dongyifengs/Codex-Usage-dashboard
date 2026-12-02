"use strict";

const { windowLabel } = require("./quota");

const weekdays = ["周日", "周一", "周二", "周三", "周四", "周五", "周六"];
const pad = n => String(n).padStart(2, "0");
const dayLabel = d => `${pad(d.getMonth() + 1)}/${pad(d.getDate())}`;
const timeLabel = d => `${pad(d.getHours())}:${pad(d.getMinutes())}`;
const weekend = d => d.getDay() === 0 || d.getDay() === 6;

function windowDates(w) {
  if (!Number.isFinite(w.resetsAt) || w.resetsAt <= 0) return;
  const end = new Date(w.resetsAt * 1000);
  if (!Number.isFinite(end.getTime())) return;
  if (!Number.isFinite(w.windowDurationMins) || w.windowDurationMins <= 0) return { end, days: [end] };
  const start = new Date(end.getTime() - w.windowDurationMins * 60000);
  if (!Number.isFinite(start.getTime())) return { end, days: [end] };
  const days = [start];
  // 按本地日历翻页，夏令时切换日也只出现一次。
  const cursor = new Date(start);
  cursor.setHours(12, 0, 0, 0);
  while (cursor.toDateString() !== end.toDateString() && days.length < 8) {
    cursor.setDate(cursor.getDate() + 1);
    days.push(new Date(cursor));
  }
  return { start, end, days: cursor.toDateString() === end.toDateString() ? days : [start, end] };
}

function renderTimeline(w, index, dark, weeklyVisibleDays) {
  const dates = windowDates(w);
  const weekly = w.windowDurationMins === 10080;
  const days = (dates?.days || []).filter(d => !weekly || weeklyVisibleDays?.[weekdays[d.getDay()]] !== false);
  const label = windowLabel(w.windowDurationMins, index);
  const ink = dark ? "#e6edf3" : "#253046";
  const muted = dark ? "#aab6c4" : "#4b596c";
  const red = dark ? "#ff8d92" : "#ae2430";
  const track = dark ? "#424b56" : "#dce3ec";
  const fill = dark ? "#71b7ff" : "#1865b0";
  const percent = Math.min(100, Math.max(0, w.usedPercent));
  const width = 352;
  const barY = days.length ? 67 : 32;
  const height = dates ? barY + 30 : 52;
  const barX = 2;
  const barWidth = width - 2 * barX;
  const nodes = [];
  function text(x, y, content, color, size = 12, anchor = "start", weight = 400) {
    nodes.push(`<text x="${x}" y="${y}" fill="${color}" font-size="${size}" text-anchor="${anchor}" font-weight="${weight}">${content}</text>`);
  }
  text(2, 17, label, ink, 14, "start", 600);
  text(350, 17, `已用 ${percent}%`, ink, 14, "end", 600);
  let alt = `${label}已用 ${percent}%`;
  if (dates) {
    const { start, end } = dates;
    days.forEach((d, i) => {
      const x = weekly ? barX + (i + 0.5) * barWidth / days.length
        : days.length === 1 ? width / 2 : 21 + (width - 42) * i / (days.length - 1);
      const color = weekend(d) ? red : muted;
      text(x, 41, dayLabel(d), color, 11.5, "middle");
      text(x, 57, weekdays[d.getDay()], color, 12, "middle");
    });
    // 筛掉边界日期时写明真实起止月日，避免时间被误读为最外侧刻度的时间。
    const boundaryTime = d => weekly && weeklyVisibleDays?.[weekdays[d.getDay()]] === false
      ? `${dayLabel(d)} ${timeLabel(d)}` : timeLabel(d);
    if (start) text(2, barY + 25, `开始 ${boundaryTime(start)}`, weekend(start) ? red : muted, 11.5);
    text(350, barY + 25, `${boundaryTime(end)} 重置`, weekend(end) ? red : muted, 11.5, "end");
    const describe = d => `${dayLabel(d)} ${weekdays[d.getDay()]} ${timeLabel(d)}`;
    alt += (start ? `，开始于 ${describe(start)}` : "") + `，重置于 ${describe(end)}`;
    if (weekly && days.length) alt += "，显示日期：" + days.map(d => dayLabel(d) + " " + weekdays[d.getDay()]).join("、");
  }
  nodes.push(`<rect x="${barX}" y="${barY}" width="${barWidth}" height="6" rx="3" fill="${track}"/>`);
  if (percent > 0) nodes.push(`<rect x="${barX}" y="${barY}" width="${barWidth * percent / 100}" height="6" rx="3" fill="${fill}"/>`);
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}" font-family="Segoe UI,Microsoft YaHei UI,sans-serif">${nodes.join("")}</svg>`;
  return { alt, uri: "data:image/svg+xml;base64," + Buffer.from(svg).toString("base64") };
}

module.exports = { windowDates, renderTimeline };
