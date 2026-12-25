// Formatting helpers and the statistics behind the side panel.

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const DAY_MS = 86_400_000;

export const DAYS_IN_WINDOW = 365;

export function fmtInt(n) {
  return Math.round(n).toLocaleString('en-US');
}

function pad(n) {
  return String(n).padStart(2, '0');
}

/** "12 Aug 2026" (UTC). */
export function fmtDate(ms) {
  const d = new Date(ms);
  return `${d.getUTCDate()} ${MONTHS[d.getUTCMonth()]} ${d.getUTCFullYear()}`;
}

/** "14:32 UTC" */
export function fmtClockUTC(ms) {
  const d = new Date(ms);
  return `${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())} UTC`;
}

/** "12 Aug 2026 · 14:32 UTC" */
export function fmtDateTimeUTC(ms) {
  return `${fmtDate(ms)} · ${fmtClockUTC(ms)}`;
}

/** "short" date for the panel header: "25 Dec 2025 – 25 Dec 2026". */
export function fmtRange(startMs, endMs) {
  const a = new Date(startMs);
  const b = new Date(endMs);
  const sameYear = a.getUTCFullYear() === b.getUTCFullYear();
  const first = `${a.getUTCDate()} ${MONTHS[a.getUTCMonth()]}${sameYear ? '' : ' ' + a.getUTCFullYear()}`;
  return `${first} – ${fmtDate(endMs)}`;
}

export function fmtDepth(km) {
  if (km < 1) return `${Math.round(km * 1000)} m`;
  if (km >= 100) return `${Math.round(km)} km`;
  return `${km.toFixed(1)} km`;
}

export function fmtMag(m) {
  return m.toFixed(1);
}

/**
 * USGS places look like "63 km ESE of Knik River, Alaska",
 * "South of the Fiji Islands" or "Mid-Indian Ridge". This turns them into a
 * short region name for the top-regions list.
 */
export function regionOf(place) {
  if (!place) return 'Unknown';
  let s = place.trim();
  const comma = s.lastIndexOf(',');
  if (comma !== -1) {
    s = s.slice(comma + 1).trim();
  } else {
    s = s.replace(/^\d+\s*km\s+[NSEW]{1,3}\s+of\s+/i, '');
    s = s.replace(/^(north|south|east|west|northeast|northwest|southeast|southwest)\s+of\s+(the\s+)?/i, '');
  }
  return s || 'Unknown';
}

/** Statistics for the side panel over the current magnitude filter. */
export function computeStats(events, minMag, nowMs) {
  const since = nowMs - DAY_MS;
  let total = 0;
  let last24h = 0;
  let biggest = null;
  const regions = new Map();

  for (let i = 0; i < events.length; i++) {
    const e = events[i];
    if (e.mag < minMag) continue;
    total++;
    if (e.t >= since) last24h++;
    if (!biggest || e.mag > biggest.mag) biggest = e;
    const r = e.region;
    regions.set(r, (regions.get(r) || 0) + 1);
  }

  const top = [...regions.entries()]
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .slice(0, 5)
    .map(([name, count]) => ({ name, count }));

  return { total, last24h, biggest, regions: top, topCount: top.length ? top[0].count : 0 };
}
