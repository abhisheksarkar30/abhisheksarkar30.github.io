/**
 * The Map tab's renderer — the only MapLibre import in the app, and one of the two modules allowed
 * a remote specifier.
 *
 * Every failure path rejects, so the pane can render its third state (a banner plus the day's fixes
 * as a coordinate list). It must never resolve "successfully" with nothing on screen.
 */

/** OpenFreeMap — the web map's keyless provider and style; Android uses its bundled offline basemap (ADR 006/009). */
export const MAP_STYLE_URL = "https://tiles.openfreemap.org/styles/liberty";

const STYLE_LOAD_TIMEOUT_MS = 8000;

/**
 * @returns {Promise<object>} the map instance once the style has loaded and the data is drawn
 */
export async function createMap({ container, points, styleUrl = MAP_STYLE_URL }) {
  if (!Array.isArray(points) || points.length === 0) {
    throw new Error("createMap requires at least one point");
  }

  const module = await import("https://cdn.jsdelivr.net/npm/maplibre-gl@6.22.0/dist/maplibre-gl.mjs");

  const MapCtor = module.Map ?? (module.default === undefined ? undefined : module.default.Map);
  const MarkerCtor = module.Marker ?? (module.default === undefined ? undefined : module.default.Marker);
  const LngLatBoundsCtor =
    module.LngLatBounds ?? (module.default === undefined ? undefined : module.default.LngLatBounds);

  if (typeof MapCtor !== "function" || typeof MarkerCtor !== "function") {
    throw new Error("MapLibre did not load");
  }

  return await new Promise((resolve, reject) => {
    let settled = false;
    let map = null;

    const fail = (error) => {
      if (settled) return;
      settled = true;
      if (map !== null) {
        try {
          map.remove();
        } catch {
          // Removing a half-built map is best effort; the caller is already getting the rejection.
        }
      }
      reject(error instanceof Error ? error : new Error(String(error)));
    };

    try {
      map = new MapCtor({
        container,
        style: styleUrl,
        center: [points[0].lng, points[0].lat],
        zoom: points.length === 1 ? 15 : 10,
        attributionControl: true,
      });
    } catch (error) {
      fail(error);
      return;
    }

    const timer = setTimeout(() => fail(new Error("the map style did not load")), STYLE_LOAD_TIMEOUT_MS);

    map.on("error", (event) => {
      if (!settled) fail(event !== null && event.error !== undefined ? event.error : new Error("map error"));
    });

    map.on("load", () => {
      if (settled) return;
      clearTimeout(timer);

      try {
        drawContents({ map, MapCtor, MarkerCtor, LngLatBoundsCtor, points });
      } catch (error) {
        fail(error);
        return;
      }

      settled = true;
      resolve(map);
    });
  });
}

function drawContents({ map, MarkerCtor, LngLatBoundsCtor, points }) {
  const coordinates = points.map((point) => [point.lng, point.lat]);

  // A line needs two distinct vertices; one point is a marker only.
  if (points.length >= 2) {
    map.addSource("trail", {
      type: "geojson",
      data: {
        type: "Feature",
        properties: {},
        geometry: { type: "LineString", coordinates },
      },
    });
    map.addLayer({
      id: "trail-line",
      type: "line",
      source: "trail",
      paint: { "line-color": "#1b5fd9", "line-width": 3 },
    });
  }

  for (const point of points) {
    new MarkerCtor({ color: "#1b5fd9" }).setLngLat([point.lng, point.lat]).addTo(map);
  }

  if (points.length >= 2 && typeof LngLatBoundsCtor === "function") {
    const bounds = new LngLatBoundsCtor(coordinates[0], coordinates[0]);
    for (const coordinate of coordinates) bounds.extend(coordinate);
    map.fitBounds(bounds, { padding: 48, maxZoom: 16 });
  }
}
