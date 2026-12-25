// Colour ramps and legends for the quake dots.

export const RAMPS = {
  depth: {
    domain: [0, 700],
    stops: [
      [0, '#ff5a36'],
      [25, '#ff8a3d'],
      [60, '#ffc857'],
      [150, '#5ee0ff'],
      [300, '#5a8dff'],
      [600, '#b07bff'],
      [700, '#d7a8ff'],
    ],
    labels: ['0', '100', '300', '500', '700+ km'],
    legendLabel: 'Depth of the quake, in km',
  },
  magnitude: {
    domain: [0, 8],
    stops: [
      [0, '#ffd27a'],
      [2.5, '#ffbf4d'],
      [4, '#ff8a3d'],
      [5, '#ff5a4d'],
      [6, '#ff3d8b'],
      [7, '#b76bff'],
      [8, '#f2f5ff'],
    ],
    labels: ['M0', 'M2', 'M4', 'M6', 'M8+'],
    legendLabel: 'Magnitude of the quake',
  },
};

function hexToRgb(hex) {
  const n = parseInt(hex.slice(1), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

// Build a 256-step lookup table (RGB bytes) for one ramp.
function buildLut(ramp) {
  const [lo, hi] = ramp.domain;
  const stops = ramp.stops.map(([v, hex]) => [v, hexToRgb(hex)]);
  const lut = new Uint8Array(256 * 3);
  for (let i = 0; i < 256; i++) {
    const v = lo + ((hi - lo) * i) / 255;
    let a = stops[0];
    let b = stops[stops.length - 1];
    for (let s = 0; s < stops.length - 1; s++) {
      if (v >= stops[s][0] && v <= stops[s + 1][0]) {
        a = stops[s];
        b = stops[s + 1];
        break;
      }
    }
    const span = b[0] - a[0] || 1;
    const k = Math.min(1, Math.max(0, (v - a[0]) / span));
    lut[i * 3] = Math.round(a[1][0] + (b[1][0] - a[1][0]) * k);
    lut[i * 3 + 1] = Math.round(a[1][1] + (b[1][1] - a[1][1]) * k);
    lut[i * 3 + 2] = Math.round(a[1][2] + (b[1][2] - a[1][2]) * k);
  }
  return lut;
}

const LUTS = {
  depth: buildLut(RAMPS.depth),
  magnitude: buildLut(RAMPS.magnitude),
};

/** RGB (0..1 floats) for a value on the given ramp. */
export function rampColor(mode, value, out, offset) {
  const ramp = RAMPS[mode];
  const [lo, hi] = ramp.domain;
  const k = Math.min(1, Math.max(0, (value - lo) / (hi - lo)));
  const i = Math.round(k * 255) * 3;
  const lut = LUTS[mode];
  out[offset] = lut[i] / 255;
  out[offset + 1] = lut[i + 1] / 255;
  out[offset + 2] = lut[i + 2] / 255;
}

/** CSS gradient + tick labels for the legend under the colour switch. */
export function legendFor(mode) {
  const ramp = RAMPS[mode];
  const lut = LUTS[mode];
  const parts = [];
  for (let i = 0; i <= 16; i++) {
    const idx = Math.round((i / 16) * 255) * 3;
    parts.push(`rgb(${lut[idx]},${lut[idx + 1]},${lut[idx + 2]}) ${(i / 16) * 100}%`);
  }
  return { gradient: `linear-gradient(90deg, ${parts.join(', ')})`, labels: ramp.labels, title: ramp.legendLabel };
}
