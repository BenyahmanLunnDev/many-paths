// The map on wide screens: MapLibre drawing OpenFreeMap's vector maps (OpenStreetMap data), so
// streets and labels stay sharp on any screen, in light or dark (the page's, or the map's own
// sun/moon button). Free, with no account
// or key, and no tracking. Loaded only when a computer-sized window needs it. Meetings at the
// same place share one pin.

const LIB = "https://cdnjs.cloudflare.com/ajax/libs/maplibre-gl/5.6.0/";
const SRI_JS = "sha512-UYgyVPlwHX0hwNIQk1W9mgdRepPxiOBEYqCcrIk85RKL6lh3YHujSSG2hf4RnCbRpPXfmJN5TtyauQWTV/wFEA==";
const SRI_CSS = "sha512-ThCFU5nYVz8ubpOnjGHNGrTjZimTQ63X6t4een1DAWfKP8t39iSw2x3WlUr8EkePjBj48HeNkrAg9t9GRu+s2w==";
const STYLE = {
  light: "https://tiles.openfreemap.org/styles/liberty",
  dark: "https://tiles.openfreemap.org/styles/dark",
};

let lib = null;
function loadLib() {
  lib ??= new Promise((resolve, reject) => {
    const css = document.createElement("link");
    Object.assign(css, { rel: "stylesheet", href: LIB + "maplibre-gl.min.css", integrity: SRI_CSS, crossOrigin: "anonymous", referrerPolicy: "no-referrer" });
    const js = document.createElement("script");
    Object.assign(js, { src: LIB + "maplibre-gl.min.js", integrity: SRI_JS, crossOrigin: "anonymous", referrerPolicy: "no-referrer" });
    js.onload = () => resolve(window.maplibregl);
    js.onerror = () => { lib = null; reject(new Error("map unavailable")); };
    document.head.append(css, js);
  });
  return lib;
}

const dark = () => matchMedia("(prefers-color-scheme: dark)").matches;

// The map can be light or dark on its own (the sun/moon button), whatever the page uses. The
// choice is remembered in this browser only; with none, the map follows the computer's setting.
const PREF = "mp.mapTheme";
const savedTheme = () => {
  try {
    const v = localStorage.getItem(PREF);
    return v === "light" || v === "dark" ? v : null;
  } catch {
    return null;
  }
};
const wantedTheme = () => savedTheme() ?? (dark() ? "dark" : "light");

const SUN = "M12 7c-2.76 0-5 2.24-5 5s2.24 5 5 5 5-2.24 5-5-2.24-5-5-5zM2 13h2c.55 0 1-.45 1-1s-.45-1-1-1H2c-.55 0-1 .45-1 1s.45 1 1 1zm18 0h2c.55 0 1-.45 1-1s-.45-1-1-1h-2c-.55 0-1 .45-1 1s.45 1 1 1zM11 2v2c0 .55.45 1 1 1s1-.45 1-1V2c0-.55-.45-1-1-1s-1 .45-1 1zm0 18v2c0 .55.45 1 1 1s1-.45 1-1v-2c0-.55-.45-1-1-1s-1 .45-1 1zM5.99 4.58a.996.996 0 0 0-1.41 0 .996.996 0 0 0 0 1.41l1.06 1.06c.39.39 1.03.39 1.41 0s.39-1.03 0-1.41L5.99 4.58zm12.37 12.37a.996.996 0 0 0-1.41 0 .996.996 0 0 0 0 1.41l1.06 1.06c.39.39 1.03.39 1.41 0a.996.996 0 0 0 0-1.41l-1.06-1.06zm1.06-10.96a.996.996 0 0 0 0-1.41.996.996 0 0 0-1.41 0l-1.06 1.06c-.39.39-.39 1.03 0 1.41s1.03.39 1.41 0l1.06-1.06zM7.05 18.36a.996.996 0 0 0 0-1.41.996.996 0 0 0-1.41 0l-1.06 1.06c-.39.39-.39 1.03 0 1.41s1.03.39 1.41 0l1.06-1.06z";
const MOON = "M12 3a9 9 0 1 0 9 9c0-.46-.04-.92-.1-1.36a5.389 5.389 0 0 1-4.4 2.26 5.403 5.403 0 0 1-3.14-9.8c-.44-.06-.9-.1-1.36-.1z";

/** The sun/moon button under the zoom buttons. */
class ThemeControl {
  onAdd() {
    this.box = document.createElement("div");
    this.box.className = "maplibregl-ctrl maplibregl-ctrl-group";
    this.button = document.createElement("button");
    this.button.type = "button";
    this.button.className = "map-theme";
    this.button.addEventListener("click", () => {
      const next = theme === "dark" ? "light" : "dark";
      try {
        localStorage.setItem(PREF, next);
      } catch {
        // still switches for now
      }
      restyle(next);
    });
    this.box.append(this.button);
    this.update();
    return this.box;
  }

  update() {
    const toLight = theme === "dark";
    const label = toLight ? "Light map" : "Dark map";
    this.button.title = label;
    this.button.setAttribute("aria-label", label);
    this.button.innerHTML = `<svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d="${toLight ? SUN : MOON}"/></svg>`;
  }

  onRemove() {
    this.box.remove();
  }
}
let themeControl = null;

function restyle(next) {
  theme = next;
  // A full reload, not a diff: a diffed switch drops the pins and never fires "style.load".
  map.setStyle(STYLE[next], { diff: false });
  map.once("style.load", () => { addLayers(); flush(); });
  themeControl?.update();
}

let gl = null;
let map = null;
let host = null;
let theme = null;
let pending = null;
let onPick = null;
let onSearchHere = null;
let searchButton = null;
let located = false;
let lastFit = "";
let popup = null;
let startMarker = null;

const empty = { type: "FeatureCollection", features: [] };

/** One feature per place: a church with five meetings is one pin that says so. */
function features(points, selected) {
  const places = new Map();
  for (const p of points) {
    if (p.lat == null || p.lng == null) continue;
    const id = `${p.lat.toFixed(4)},${p.lng.toFixed(4)}`;
    if (!places.has(id)) places.set(id, []);
    places.get(id).push(p);
  }
  return {
    type: "FeatureCollection",
    features: [...places.values()].map((group) => {
      const pick = group.find((p) => p.key === selected) ?? group[0];
      return {
        type: "Feature",
        geometry: { type: "Point", coordinates: [pick.lng, pick.lat] },
        properties: {
          key: pick.key,
          color: pick.color,
          count: group.length,
          on: group.some((p) => p.key === selected) ? 1 : 0,
          label: group.length > 1 ? `${pick.place} · ${group.length} meetings` : `${pick.time} · ${pick.title}`,
        },
      };
    }),
  };
}

const miles = (a, b) => {
  const r = Math.PI / 180;
  const h = Math.sin(((b.lat - a.lat) * r) / 2) ** 2 +
    Math.cos(a.lat * r) * Math.cos(b.lat * r) * Math.sin(((b.lng - a.lng) * r) / 2) ** 2;
  return 7918 * Math.asin(Math.sqrt(h));
};

/** The search distance as a ring on the map ("within 15 miles" made visible). */
function areaShape(center, radiusMiles) {
  const dLat = radiusMiles / 69;
  const dLng = radiusMiles / (69 * Math.cos((center.lat * Math.PI) / 180));
  const ring = Array.from({ length: 73 }, (_, i) => {
    const a = (i / 72) * 2 * Math.PI;
    return [center.lng + dLng * Math.cos(a), center.lat + dLat * Math.sin(a)];
  });
  return { type: "Feature", geometry: { type: "Polygon", coordinates: [ring] }, properties: {} };
}

function addLayers() {
  if (map.getSource("meetings")) return;
  const css = getComputedStyle(document.documentElement);
  const ring = css.getPropertyValue("--surface").trim() || "#ffffff";
  const ringOn = css.getPropertyValue("--text").trim() || "#13262b";
  const area = theme === "dark" ? "#7fd3d6" : "#0a6970";
  map.addSource("area", { type: "geojson", data: empty });
  map.addLayer({ id: "area-fill", type: "fill", source: "area", paint: { "fill-color": area, "fill-opacity": 0.06 } });
  map.addLayer({ id: "area-line", type: "line", source: "area", paint: { "line-color": area, "line-opacity": 0.55, "line-width": 1.5, "line-dasharray": [3, 2] } });
  map.addSource("meetings", { type: "geojson", data: empty });
  map.addLayer({
    id: "meetings",
    type: "circle",
    source: "meetings",
    layout: { "circle-sort-key": ["get", "on"] },
    paint: {
      "circle-color": ["get", "color"],
      "circle-radius": ["case", ["==", ["get", "on"], 1], 11, [">", ["get", "count"], 1], 8.5, 7],
      "circle-stroke-width": ["case", ["==", ["get", "on"], 1], 3.5, 2],
      "circle-stroke-color": ["case", ["==", ["get", "on"], 1], ringOn, ring],
    },
  });
}

/**
 * Where the list or plan starts, always on the map: the Near me place, or the plan's start. So
 * the ring has a middle you can see, without the map's own "where am I" button.
 */
function placeStart(start) {
  if (!start) {
    startMarker?.remove();
    startMarker = null;
    return;
  }
  if (!startMarker) {
    const el = document.createElement("div");
    el.className = "start-pin";
    el.innerHTML = `<span class="start-dot"></span><span class="start-name"></span>`;
    // The dot's middle on the spot: the dot is 18px across, at the left of the label.
    startMarker = new gl.Marker({ element: el, anchor: "left", offset: [-9, 0] });
  }
  const el = startMarker.getElement();
  el.querySelector(".start-name").textContent = start.name;
  el.title = start.tip;
  el.setAttribute("aria-label", start.tip);
  el.setAttribute("role", "img");
  startMarker.setLngLat([start.lng, start.lat]).addTo(map);
}

function flush() {
  if (!pending || !map?.getSource("meetings")) return;
  const { center, radiusMiles, points, selected, start } = pending;
  placeStart(start);
  map.getSource("meetings").setData(features(points, selected));
  map.getSource("area")?.setData(areaShape(center, radiusMiles));
  const fitId = `${center.lat},${center.lng},${radiusMiles}`;
  if (fitId !== lastFit) {
    lastFit = fitId;
    showSearchHere(false);
    const dLat = radiusMiles / 69;
    const dLng = radiusMiles / (69 * Math.cos((center.lat * Math.PI) / 180));
    map.fitBounds([[center.lng - dLng, center.lat - dLat], [center.lng + dLng, center.lat + dLat]], { padding: 24, duration: 0 });
  }
  const pick = selected && points.find((p) => p.key === selected && p.lat != null);
  if (pick) {
    const at = map.project([pick.lng, pick.lat]);
    const { width, height } = map.getContainer().getBoundingClientRect();
    if (at.x < 40 || at.y < 40 || at.x > width - 40 || at.y > height - 40) map.easeTo({ center: [pick.lng, pick.lat], duration: 400 });
  }
}

/**
 * Draws [points] ({key, lat, lng, color, title, time, place}) in [el], fitted to [center] and
 * [radiusMiles]; [selected] gets the big pin, and clicking a pin calls [pick] with its key.
 * [start] ({lat, lng, name, tip}) marks where the list or plan starts.
 */
export async function drawMap(el, { center, radiusMiles, points, selected, pick, searchHere, start = null }) {
  try {
    gl = await loadLib();
  } catch {
    el.innerHTML = `<p class="map-off">The map couldn't load. The list still works.</p>`;
    return;
  }
  if (!el.isConnected) return;
  onPick = pick;
  onSearchHere = searchHere;
  pending = { center, radiusMiles, points, selected, start };
  const want = wantedTheme();
  if (!map || host !== el) {
    map?.remove();
    startMarker = null;
    host = el;
    theme = want;
    lastFit = "";
    map = new gl.Map({
      container: el,
      style: STYLE[want],
      center: [center.lng, center.lat],
      zoom: 10,
      attributionControl: { compact: true },
      dragRotate: false,
      pitchWithRotate: false,
    });
    map.touchZoomRotate.disableRotation();
    map.addControl(new gl.NavigationControl({ showCompass: false }), "top-right");
    // "Where am I": a dot for the person's own spot. The browser asks first, and the position
    // stays in the browser (the map is drawn here; nothing is sent anywhere).
    const locate = new gl.GeolocateControl({
      positionOptions: { enableHighAccuracy: false, timeout: 20000, maximumAge: 10 * 60000 },
      trackUserLocation: false,
      showAccuracyCircle: false,
      fitBoundsOptions: { maxZoom: 13 },
    });
    locate.on("geolocate", () => { located = true; });
    map.addControl(locate, "top-right");
    themeControl = new ThemeControl();
    map.addControl(themeControl, "top-right");
    searchButton = document.createElement("button");
    searchButton.type = "button";
    searchButton.className = "map-search";
    searchButton.textContent = "Search this area";
    searchButton.hidden = true;
    searchButton.addEventListener("click", () => {
      const c = map.getCenter();
      showSearchHere(false);
      onSearchHere?.(c.lat, c.lng);
    });
    el.append(searchButton);
    // After the map is dragged, zoomed or sent to the person's spot, well away from the search:
    // offer to search there instead.
    map.on("moveend", (e) => {
      if (!e.originalEvent && !located) return;
      located = false;
      const c = map.getCenter();
      showSearchHere(miles({ lat: c.lat, lng: c.lng }, pending.center) > 2);
    });
    popup = new gl.Popup({ closeButton: false, closeOnClick: false, offset: 12, className: "pin-tip" });
    map.on("load", () => { addLayers(); flush(); });
    map.on("click", "meetings", (e) => onPick?.(e.features[0].properties.key));
    map.on("mouseenter", "meetings", (e) => {
      map.getCanvas().style.cursor = "pointer";
      const f = e.features[0];
      popup.setLngLat(f.geometry.coordinates).setText(f.properties.label).addTo(map);
    });
    map.on("mouseleave", "meetings", () => {
      map.getCanvas().style.cursor = "";
      popup.remove();
    });
    return;
  }
  if (theme !== want) {
    restyle(want);
    return;
  }
  map.resize();
  if (map.isStyleLoaded()) {
    addLayers();
    flush();
  }
}

/**
 * A map for choosing a spot, on any screen: the spot is wherever the fixed pin in the middle
 * points, and it stays in the browser. Returns a handle with the spot and a way to close the map.
 */
export async function spotMap(el, center, zoom) {
  const maplibre = await loadLib();
  const m = new maplibre.Map({
    container: el,
    style: STYLE[wantedTheme()],
    center: [center.lng, center.lat],
    zoom,
    attributionControl: { compact: true },
    dragRotate: false,
    pitchWithRotate: false,
  });
  m.touchZoomRotate.disableRotation();
  m.addControl(new maplibre.NavigationControl({ showCompass: false }), "top-right");
  return {
    spot: () => {
      const c = m.getCenter();
      return { lat: c.lat, lng: c.lng };
    },
    close: () => m.remove(),
  };
}

function showSearchHere(show) {
  if (searchButton) searchButton.hidden = !show || !onSearchHere;
}

/** After a panel is dragged to a new size. */
export function resizeMap() {
  map?.resize();
}

/** For when the page goes back to the phone layout. */
export function forgetMap() {
  map?.remove();
  map = null;
  startMarker = null;
  host = null;
  themeControl = null;
  searchButton = null;
  lastFit = "";
}
