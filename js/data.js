// Data loading: the bundled USGS snapshot (works offline) and live USGS queries.

import { regionOf } from './format.js';

export const DAY_MS = 86_400_000;
const FDSN = 'https://earthquake.usgs.gov/fdsnws/event/1/query';
const LIVE_WINDOW_DAYS = 31;
const REQUEST_TIMEOUT_MS = 45_000;

function isoNoMs(ms) {
  return new Date(ms).toISOString().replace(/\.\d{3}Z$/, 'Z');
}

// Split [fromMs, toMs) on UTC calendar month boundaries. The USGS service
// rejects any single query with more than 20,000 events, and one month holds
// about 10,000-13,000 events, so monthly chunks always fit.
export function monthChunks(fromMs, toMs) {
  const chunks = [];
  let cur = new Date(fromMs);
  while (cur.getTime() < toMs) {
    const next = Date.UTC(cur.getUTCFullYear(), cur.getUTCMonth() + 1, 1);
    const endMs = Math.min(next, toMs);
    const label = `${cur.getUTCFullYear()}-${String(cur.getUTCMonth() + 1).padStart(2, '0')}`;
    chunks.push({ label, startMs: cur.getTime(), endMs });
    cur = new Date(endMs);
  }
  return chunks;
}

function makeEvent(lat, lon, depth, mag, timeMs, id, place) {
  return {
    lat,
    lon,
    depth,
    mag,
    t: timeMs,
    id,
    place,
    region: regionOf(place),
  };
}

/** Load the bundled snapshot (data/manifest.json + data/months/*.json). */
export async function loadSnapshot() {
  const manifest = await fetchJson('data/manifest.json');
  const chunks = await Promise.all(manifest.months.map((m) => fetchJson(`data/${m.file}`)));
  const events = [];
  const seen = new Set();
  for (const chunk of chunks) {
    for (let i = 0; i < chunk.events.length; i++) {
      const r = chunk.events[i];
      const id = r[5];
      if (seen.has(id)) continue;
      seen.add(id);
      events.push(makeEvent(r[0], r[1], r[2], r[3], r[4] * 1000, id, r[6]));
    }
  }
  events.sort((a, b) => a.t - b.t);
  return {
    events,
    window: { start: Date.parse(manifest.start), end: Date.parse(manifest.end) },
    snapshotEnd: Date.parse(manifest.end),
    snapshotStart: Date.parse(manifest.start),
    manifest,
  };
}

async function fetchJson(url, timeoutMs = REQUEST_TIMEOUT_MS) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const res = await fetch(url, { signal: ctrl.signal, cache: 'no-store' });
    if (!res.ok) throw new Error(`HTTP ${res.status} for ${url}`);
    return await res.json();
  } finally {
    clearTimeout(timer);
  }
}

/** Compact a GeoJSON feature from USGS into the same row format as the snapshot. */
function featureToRow(feature) {
  const p = feature.properties || {};
  const c = feature.geometry && feature.geometry.coordinates;
  if (!c || c.length < 3) return null;
  // "ids" is a comma list that is often padded: ",us7000tuuw,".
  let id = '';
  if (p.ids) {
    const first = String(p.ids).split(',').find((s) => s.trim());
    if (first) id = first.trim();
  }
  if (!id) id = `${p.net || 'us'}${p.code || ''}`;
  return [
    Math.round(c[1] * 1000) / 1000,
    Math.round(c[0] * 1000) / 1000,
    Math.round(c[2] * 10) / 10,
    p.mag === null || p.mag === undefined ? 0 : Math.round(p.mag * 100) / 100,
    Math.floor((p.time || 0) / 1000),
    id,
    p.place || 'Unknown location',
  ];
}

async function fetchChunk(chunk) {
  const url =
    `${FDSN}?format=geojson&orderby=time&starttime=${encodeURIComponent(isoNoMs(chunk.startMs))}` +
    `&endtime=${encodeURIComponent(isoNoMs(chunk.endMs))}`;
  const json = await fetchJson(url);
  if (!Array.isArray(json.features)) throw new Error('Unexpected USGS response');
  const rows = [];
  for (const f of json.features) {
    const r = featureToRow(f);
    if (r) rows.push(r);
  }
  return rows;
}

/** Fetch every USGS event in [fromMs, toMs), two month-chunks at a time. */
async function fetchRange(fromMs, toMs, onProgress) {
  const chunks = monthChunks(fromMs, toMs);
  const rows = [];
  let done = 0;
  for (let i = 0; i < chunks.length; i += 2) {
    const batch = chunks.slice(i, i + 2);
    const results = await Promise.all(batch.map((c) => fetchChunk(c)));
    for (const r of results) rows.push(...r);
    done += batch.length;
    if (onProgress) onProgress({ done, total: chunks.length, label: batch[batch.length - 1].label });
  }
  const seen = new Set();
  const events = [];
  for (const r of rows) {
    if (seen.has(r[5])) continue;
    seen.add(r[5]);
    events.push(makeEvent(r[0], r[1], r[2], r[3], r[4] * 1000, r[5], r[6]));
  }
  events.sort((a, b) => a.t - b.t);
  return events;
}

/**
 * Live refresh of the newest days: fetch the last 31 days from USGS and keep
 * the older months from the bundled snapshot, so the globe always shows a
 * rolling 365-day window and only downloads about 15 MB.
 */
export async function fetchLiveRecent(snapshot, nowMs, onProgress) {
  const liveStart = Math.max(nowMs - LIVE_WINDOW_DAYS * DAY_MS, snapshot.window.start);
  const liveEnd = nowMs;
  const fresh = await fetchRange(liveStart, liveEnd, onProgress);
  if (!fresh.length) throw new Error('USGS returned no events');

  const windowStart = nowMs - 365 * DAY_MS;
  const seen = new Set(fresh.map((e) => e.id));
  const older = [];
  for (const e of snapshot.events) {
    if (e.t >= liveStart || e.t < windowStart) continue;
    if (seen.has(e.id)) continue;
    older.push(e);
  }
  const events = older.concat(fresh);
  events.sort((a, b) => a.t - b.t);
  return { events, window: { start: windowStart, end: liveEnd }, liveCount: fresh.length };
}

/** Fetch a complete new 365-day window from USGS (the "Reload year" button). */
export async function fetchFullYear(nowMs, onProgress) {
  const end = nowMs;
  const start = end - 365 * DAY_MS;
  const events = await fetchRange(start, end, onProgress);
  if (!events.length) throw new Error('USGS returned no events');
  return { events, window: { start, end } };
}
