# Earthquake Globe

**Every earthquake on Earth, one year, one spin.**

An interactive 3D globe that replays the last 365 days of earthquakes, day by day. Quakes glow on the globe as circles sized by magnitude and coloured by depth or magnitude. The page is a pure static site: no backend, no API keys, no build step.

![Earthquake Globe screenshot](screenshot.png)

*Screenshot from the live app: 140,793 quakes of the past year (live data at the time of the screenshot), the replay at day 365 of 365, with the M 7.8 Philippines quake (7 Jun 2026) hovered.*

## What it does

- **Rotating 3D Earth** built with Three.js. Dark, night-style globe with a soft atmosphere, stars and a slow spin around the tilted axis. Drag to turn it, scroll to zoom.
- **Playback over the year.** Press play (or `Space`) and the quakes pop up day by day: each quake flashes when it appears. A time slider lets you scrub to any day. Speeds: 1×, 2×, 4×.
- **Glowing quakes, sized by magnitude.** Circle size grows exponentially with magnitude, so M 7 quakes stand out from M 1 microquakes.
- **Colour by depth or magnitude.** Switch between a depth ramp (shallow red, then orange, yellow, cyan, violet for deep quakes down to 700 km) and a magnitude ramp. The legend follows the switch.
- **Magnitude filter.** Hide everything below a minimum magnitude (slider from "all" to M 7+). Statistics and the globe update together.
- **Hover tooltip.** Hover a quake to see its place, magnitude, depth and time (UTC), plus a link to the USGS event page. A hovered quake stops the spin so it is easy to read.
- **Side statistics panel.** Total quakes for the current filter, quakes on the globe at the current day, the biggest quake, the count in the last 24 hours and the top 5 regions.
- **Live data, with an offline snapshot.** Online, the page loads the bundled snapshot at once and then refreshes the newest 31 days from the USGS API. Offline (or if USGS is down), the bundled snapshot is used and a status chip says so. The **Reload year from USGS** button downloads a complete fresh 365-day window.

## Data

- **Source:** the free [USGS Earthquake Catalog](https://earthquake.usgs.gov/earthquakes/feed/v1.0/) (FDSN event web service, `earthquake.usgs.gov/fdsnws/event/1/query`). No key is needed. USGS data is in the public domain.
- **Bundled snapshot:** a **real USGS snapshot** taken on **25 December 2026 at 06:00 UTC**. It covers **25 December 2025 06:00 UTC → 25 December 2026 06:00 UTC** (365 days) and holds **140,811 earthquakes** (every event in the USGS catalog for that window, from negative-magnitude microquakes to the largest event, M 7.8). The data lives in [`data/`](data): `data/manifest.json` describes the files in `data/months/*.json`.
- **Why monthly files?** The USGS query service rejects any single request with more than 20,000 events, and a year has about 140,000 events. Each month holds 10,000–13,000 events, so the snapshot is one file per calendar month.
- **Live behaviour:**
  - On load, the page fetches the newest 31 days (2 monthly requests, ~15 MB) and keeps older months from the snapshot. The globe then shows a rolling 365-day window that ends at the current time. The page needs to be served over HTTP for these requests.
  - **Reload year from USGS** fetches all 13 monthly chunks for a complete fresh window.
  - If the network is down or USGS is slow, the page keeps the snapshot. Nothing breaks offline.
- **Snapshot freshness:** the bundled snapshot is fixed at its date above. If you open the project months later while online, the newest 31 days are live and the older months come from the snapshot, so older months do not include events that USGS added after 25 December 2026. Press **Reload year from USGS** (or rebuild the snapshot, below) for a fresh year.

## Run it

You need Node.js 18+ (or any static file server).

```bash
npm start
```

Then open **http://localhost:8080**. The server (`scripts/serve.mjs`) has no dependencies and gzips the JSON on the fly. Stop it with `Ctrl+C`.

Other ways to serve the folder:

```bash
python3 -m http.server 8080
# or
npx serve -l 8080 .
```

Open the page over HTTP, not as a `file://` URL: browsers block ES modules and `fetch` on `file://`.

The only npm dependencies are for development (Three.js source and Playwright for the screenshot). The site itself runs from the committed files in `vendor/` and never touches the network except for the USGS API.

### Vendor files

`vendor/` holds Three.js, OrbitControls, the Earth texture and the elevation map, so the site needs no CDN. To restore or update them:

```bash
npm install
npm run vendor
```

### Controls

| Action | Input |
| --- | --- |
| Play / pause the year | Play button or `Space` |
| Step one day | `←` / `→` |
| Go to a day | Time slider |
| Speed | 1× / 2× / 4× |
| Turn and zoom the globe | Drag / scroll |
| See a quake's details | Hover it |
| Reset the camera | **Reset view** |

## Rebuild the snapshot

```bash
npm run snapshot                 # last 365 days, ending now
node scripts/build_snapshot.mjs --end 2026-12-25T06:00:00Z --days 365
```

This downloads the year from USGS in monthly requests and rewrites `data/manifest.json` and `data/months/*.json`.

The repository also has a **Refresh snapshot** GitHub Actions workflow (`.github/workflows/refresh-snapshot.yml`). It runs by hand from the Actions tab, or when the builder or the month files change, and commits the refreshed snapshot, the vendor files and a new screenshot.

## Regenerate the screenshot

```bash
npm install
npx playwright install chromium  # first time only
npm start                        # in another terminal
npm run screenshot               # writes screenshot.png
```

The script opens the app at 1440×900, jumps to the end of the year, hovers the largest visible quake and saves the PNG.

## How it works

| Path | Role |
| --- | --- |
| `index.html` | Page structure, import map for Three.js, SVG icons |
| `css/styles.css` | Dark glass panels, timeline, tooltip, responsive layout |
| `js/main.js` | App state, playback loop, UI wiring, tooltip, live refresh |
| `js/globe.js` | Three.js scene: Earth, atmosphere, stars, quake points shader, picking |
| `js/data.js` | Snapshot loader and live USGS queries |
| `js/colors.js` | Depth and magnitude colour ramps and legends |
| `js/format.js` | Date and number formatting, region names, statistics |
| `data/` | Bundled USGS snapshot (`manifest.json` + monthly files) |
| `vendor/` | Three.js, OrbitControls, Earth textures |
| `scripts/` | `serve.mjs` (static server), `build_snapshot.mjs`, `vendor.mjs`, `screenshot.mjs` |

- **One GPU draw call for 140k quakes.** Events become `THREE.Points` with a custom shader. Each point stores its time (0–1 across the year), magnitude, size and colour. The shader hides points that are later than the current day or below the magnitude filter, pops new points in over about two days and flashes them for about six days. Points are placed on a sphere 1.0035× the Earth radius, and the opaque Earth depth-tests away the far side, so only quakes on the visible half show.
- **Hover picking without raycasting.** On pointer move, the app projects visible quakes through the camera to screen space and picks the closest one within its drawn radius, with a small bias toward bigger quakes. Quakes on the far side of the globe are rejected.
- **Statistics** come from a single pass over the filtered events. The "on globe now" count uses a sorted array of event times and a binary search, so it stays cheap while the replay runs.
- **Data format.** Each row in `data/months/*.json` is `[latitude, longitude, depthKm, magnitude, timeSec, usgsId, place]`. Coordinates are rounded to about 100 m, which is far finer than the dot size.

## Browser support

Needs WebGL 2 and ES modules: current Chrome, Edge, Firefox and Safari. The layout adapts to smaller screens; on very narrow screens the statistics panel is hidden.

## License

- **Code:** [MIT](LICENSE) © 2026 Pushpit Maggo.
- **Earthquake data:** public domain, U.S. Geological Survey.
- **Bundled assets:** Three.js (MIT); Earth texture and elevation map from [three-globe](https://github.com/vasturiano/three-globe) (MIT), derived from NASA imagery. See [LICENSE](LICENSE) for details.
