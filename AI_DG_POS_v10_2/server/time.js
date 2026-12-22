'use strict';
// Asia/Karachi (Pakistan Standard Time) is a fixed UTC+05:00 offset with no daylight saving,
// so a constant offset is exact for this application.
const PKT_OFFSET_MS = 5 * 60 * 60 * 1000;

const pad = n => String(n).padStart(2, '0');

function pktParts(ms) {
  const d = new Date(ms + PKT_OFFSET_MS);
  return {
    year: d.getUTCFullYear(),
    month: d.getUTCMonth() + 1,
    day: d.getUTCDate(),
    hour: d.getUTCHours(),
    minute: d.getUTCMinutes(),
    dayStr: `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`,
  };
}

function pktDay(ms) {
  return pktParts(ms).dayStr;
}

function addDays(dayStr, n) {
  const [y, m, d] = dayStr.split('-').map(Number);
  const t = Date.UTC(y, m - 1, d + n);
  return new Date(t).toISOString().slice(0, 10);
}

// The instant (epoch ms) at which the given PKT wall-clock time occurs on dayStr.
function pktInstant(dayStr, hour, minute) {
  const [y, m, d] = dayStr.split('-').map(Number);
  return Date.UTC(y, m - 1, d, hour, minute) - PKT_OFFSET_MS;
}

function pktHourFraction(ms) {
  const p = pktParts(ms);
  return p.hour + p.minute / 60;
}

module.exports = { PKT_OFFSET_MS, pktParts, pktDay, addDays, pktInstant, pktHourFraction };
