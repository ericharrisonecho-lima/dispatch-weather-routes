import { Minus, Plus } from "lucide-react";
import {
  AJAXError,
  AttributionControl,
  LngLatBounds,
  Map as MapLibreMap,
  Marker,
  setWorkerUrl,
  type GeoJSONSource,
  type PaddingOptions,
} from "maplibre-gl";
import "maplibre-gl/dist/maplibre-gl.css";
import workerUrl from "maplibre-gl/dist/maplibre-gl-worker.mjs?worker&url";
import { useEffect, useRef, useState, type RefObject } from "react";

import { cn } from "@/lib/utils";
import {
  RISK_LABEL,
  type Checkpoint,
  type LngLat,
  type Place,
  type RiskLevel,
  type RouteOption,
} from "@/planner";

import { MAP_COLORS, RISK_HEX } from "./map-theme";
import { RISK_SWATCH } from "./risk-ui";

setWorkerUrl(workerUrl);

const BASEMAP_STYLE = "https://tiles.openfreemap.org/styles/liberty";
const CORRIDOR_BOUNDS: [LngLat, LngLat] = [
  [-90.5, 38.4],
  [-85.9, 40.6],
];
/** Side-by-side offset (px) where sample routes share a highway. */
const ROUTE_OFFSET: Record<string, number> = { A: -3, B: 3, C: -3 };
const HIDDEN_LAYERS = [
  "natural_earth",
  "poi_r20",
  "poi_r7",
  "poi_r1",
  "poi_transit",
  "airport",
  "building-3d",
];
const X_ICON =
  '<svg aria-hidden="true" viewBox="0 0 16 16" width="12" height="12" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round"><path d="M3.5 3.5l9 9M12.5 3.5l-9 9"/></svg>';

export interface MapCell {
  id: string;
  bounds: readonly [number, number, number, number];
  level: RiskLevel;
}

export interface MapCanvasProps {
  origin: Place | null;
  destination: Place | null;
  routes: RouteOption[];
  selectedRouteId: string | null;
  onSelectRoute: (routeId: string) => void;
  checkpoints: Checkpoint[];
  selectedCheckpointMile: number | null;
  onSelectCheckpoint: (mile: number) => void;
  cells: MapCell[] | null;
  riskRoute: RouteOption | null;
  sheetRef: RefObject<HTMLElement | null>;
  sheetHeight: string;
  tripKey: string | null;
}

function viewPadding(): Required<PaddingOptions> {
  return window.matchMedia("(min-width: 768px)").matches
    ? { top: 96, right: 72, bottom: 64, left: 440 }
    : { top: 84, right: 32, bottom: Math.round(window.innerHeight * 0.46), left: 32 };
}

function mutable(point: LngLat): [number, number] {
  return [point[0], point[1]];
}

function applyQuietTheme(map: MapLibreMap) {
  const paint: [string, Parameters<MapLibreMap["setPaintProperty"]>[1], string | number][] = [
    ["background", "background-color", MAP_COLORS.land],
    ["water", "fill-color", MAP_COLORS.water],
    ["waterway_river", "line-color", MAP_COLORS.river],
    ["waterway_other", "line-color", MAP_COLORS.river],
    ["park", "fill-color", MAP_COLORS.park],
    ["park", "fill-outline-color", MAP_COLORS.park],
    ["landcover_wood", "fill-opacity", 0.3],
    ["landcover_grass", "fill-opacity", 0.35],
    ["label_city", "text-color", MAP_COLORS.label],
    ["label_city_capital", "text-color", MAP_COLORS.label],
    ["label_town", "text-color", MAP_COLORS.label],
    ["label_village", "text-color", MAP_COLORS.label],
  ];
  for (const [layer, property, value] of paint) {
    if (map.getLayer(layer)) map.setPaintProperty(layer, property, value);
  }
  for (const layer of HIDDEN_LAYERS) {
    if (map.getLayer(layer)) map.setLayoutProperty(layer, "visibility", "none");
  }
}

function addOverlayLayers(map: MapLibreMap) {
  const firstSymbol = map.getStyle().layers.find((layer) => layer.type === "symbol")?.id;
  const empty = { type: "FeatureCollection" as const, features: [] };
  map.addSource("cells", { type: "geojson", data: empty });
  map.addSource("routes", { type: "geojson", data: empty });
  map.addSource("route-risk", { type: "geojson", data: empty });
  map.addLayer(
    {
      id: "cells-fill",
      type: "fill",
      source: "cells",
      paint: {
        "fill-color": [
          "match",
          ["get", "level"],
          "moderate",
          RISK_HEX.moderate,
          "high",
          RISK_HEX.high,
          "severe",
          RISK_HEX.severe,
          "no_travel",
          RISK_HEX.no_travel,
          RISK_HEX.low,
        ],
        "fill-opacity": ["match", ["get", "level"], "low", 0.22, "no_travel", 0.6, 0.45],
        "fill-outline-color": "#ffffff",
      },
    },
    firstSymbol,
  );
  const lineLayout = {
    "line-cap": "round" as const,
    "line-join": "round" as const,
    "line-sort-key": ["case", ["get", "selected"], 1, 0] as [
      "case",
      ["get", string],
      number,
      number,
    ],
  };
  map.addLayer(
    {
      id: "routes-casing",
      type: "line",
      source: "routes",
      layout: lineLayout,
      paint: {
        "line-color": MAP_COLORS.routeCasing,
        "line-width": ["case", ["get", "selected"], 9, 6],
        "line-offset": ["get", "offset"],
      },
    },
    firstSymbol,
  );
  map.addLayer(
    {
      id: "routes-line",
      type: "line",
      source: "routes",
      layout: lineLayout,
      paint: {
        "line-color": ["case", ["get", "selected"], MAP_COLORS.routeSelected, MAP_COLORS.routeIdle],
        "line-width": ["case", ["get", "selected"], 5.5, 3.5],
        "line-offset": ["get", "offset"],
      },
    },
    firstSymbol,
  );
  map.addLayer(
    {
      id: "route-risk-line",
      type: "line",
      source: "route-risk",
      layout: { "line-cap": "butt", "line-join": "round" },
      paint: {
        "line-color": ["get", "color"],
        "line-width": 5.5,
        "line-offset": ["get", "offset"],
      },
    },
    firstSymbol,
  );
  // Wide, nearly invisible line so routes are easy to click or tap.
  map.addLayer({
    id: "routes-hit",
    type: "line",
    source: "routes",
    paint: { "line-color": "#000000", "line-opacity": 0.01, "line-width": 22 },
  });
}

function endpointElement(kind: "origin" | "destination", place: Place): HTMLElement {
  const el = document.createElement("div");
  el.setAttribute("role", "img");
  el.setAttribute("aria-label", `${kind === "origin" ? "Origin" : "Destination"}: ${place.name}`);
  // Origin is a hollow ring; destination is a solid cobalt diamond. The shape sits on an
  // inner element because MapLibre positions the outer one with its own transform.
  const shape = document.createElement("span");
  shape.className =
    kind === "origin"
      ? "block size-4 rounded-full border-4 border-foreground bg-card shadow-sm"
      : "block size-4 rotate-45 rounded-[3px] border-2 border-card bg-primary shadow-sm";
  el.appendChild(shape);
  return el;
}

function routeBadgeElement(
  route: RouteOption,
  selected: boolean,
  onClick: () => void,
): HTMLElement {
  const el = document.createElement("button");
  el.type = "button";
  el.textContent = route.id;
  el.setAttribute("aria-label", `Select route ${route.id} ${route.name}`);
  el.setAttribute("aria-pressed", String(selected));
  el.className = cn(
    "flex size-7 cursor-pointer items-center justify-center rounded-md border text-xs font-bold shadow-sm focus-visible:outline-hidden focus-visible:ring-3 focus-visible:ring-ring/50",
    selected
      ? "border-primary bg-primary text-primary-foreground"
      : "border-input bg-card text-foreground hover:bg-accent",
  );
  el.addEventListener("click", (event) => {
    event.stopPropagation();
    onClick();
  });
  return el;
}

function checkpointElement(
  checkpoint: Checkpoint,
  selected: boolean,
  highest: boolean,
  onClick: () => void,
): HTMLElement {
  const level = checkpoint.assessment?.level;
  const el = document.createElement("button");
  el.type = "button";
  const mile = Math.round(checkpoint.mile * 10) / 10;
  const label = !level
    ? "Weather unavailable"
    : checkpoint.source === "nws_wind"
      ? `${RISK_LABEL[level]} wind risk only`
      : RISK_LABEL[level];
  el.setAttribute("aria-label", `Checkpoint mile ${mile}, ${label}`);
  if (highest && level)
    el.setAttribute(
      "aria-label",
      `Highest risk, mile ${Math.round(checkpoint.mile * 10) / 10}, ${RISK_LABEL[level]}`,
    );
  if (selected) el.setAttribute("aria-current", "true");
  el.className = cn(
    "flex size-5 cursor-pointer items-center justify-center rounded-full border-2 shadow-sm focus-visible:outline-hidden focus-visible:ring-3 focus-visible:ring-ring/50",
    level === "no_travel"
      ? "border-no-travel bg-card text-no-travel"
      : !level
        ? "size-2 border-muted-foreground bg-card"
        : checkpoint.source === "nws_wind"
          ? "border-muted-foreground bg-card"
          : cn("border-card", RISK_SWATCH[level]),
    selected && "size-7 ring-3 ring-primary",
  );
  if (level === "no_travel") el.innerHTML = X_ICON;
  if (highest && level) {
    const label = document.createElement("span");
    label.className =
      "pointer-events-none absolute bottom-full mb-1 whitespace-nowrap rounded bg-card px-1.5 py-0.5 text-[10px] font-semibold text-foreground shadow-panel";
    label.textContent = `Highest risk · ${RISK_LABEL[level]}`;
    el.appendChild(label);
  }
  el.style.zIndex = selected ? "3" : highest ? "2" : level ? "1" : "0";
  el.addEventListener("click", (event) => {
    event.stopPropagation();
    onClick();
  });
  return el;
}

export default function MapCanvas({
  origin,
  destination,
  routes,
  selectedRouteId,
  onSelectRoute,
  checkpoints,
  selectedCheckpointMile,
  onSelectCheckpoint,
  cells,
  riskRoute,
  sheetRef,
  sheetHeight,
  tripKey,
}: MapCanvasProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const mapRef = useRef<MapLibreMap | null>(null);
  const [ready, setReady] = useState(false);
  const [failed, setFailed] = useState(false);
  const [basemapFailed, setBasemapFailed] = useState(false);
  const handlers = useRef({ onSelectRoute, onSelectCheckpoint });
  handlers.current = { onSelectRoute, onSelectCheckpoint };

  // One map for the lifetime of the screen; views only change what is drawn on it.
  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;
    let map: MapLibreMap;
    try {
      map = new MapLibreMap({
        container,
        style: BASEMAP_STYLE,
        bounds: [mutable(CORRIDOR_BOUNDS[0]), mutable(CORRIDOR_BOUNDS[1])],
        fitBoundsOptions: { padding: viewPadding() },
        attributionControl: false,
        dragRotate: false,
        pitchWithRotate: false,
        maxZoom: 14,
      });
    } catch (error) {
      console.error("Map failed to start", error);
      setFailed(true);
      return;
    }
    map.touchZoomRotate.disableRotation();
    map.addControl(new AttributionControl({ compact: true }), "top-right");
    let usingFallback = false;
    map.on("error", ({ error }) => {
      if (usingFallback || !(error instanceof AJAXError) || error.url !== BASEMAP_STYLE) return;
      usingFallback = true;
      setBasemapFailed(true);
      map.setStyle(
        {
          version: 8,
          sources: {},
          layers: [
            {
              id: "background",
              type: "background",
              paint: { "background-color": MAP_COLORS.land },
            },
          ],
        },
        { diff: false },
      );
    });
    map.on("load", () => {
      // Start with the map credit folded behind its (i) button so it never covers the header.
      const credit = container.querySelector(".maplibregl-ctrl-attrib");
      credit?.classList.remove("maplibregl-compact-show");
      credit?.removeAttribute("open");
      applyQuietTheme(map);
      addOverlayLayers(map);
      map.on("click", "routes-hit", (event) => {
        const id = event.features?.[0]?.properties["id"];
        if (typeof id === "string") handlers.current.onSelectRoute(id);
      });
      map.on("mouseenter", "routes-hit", () => {
        map.getCanvas().style.cursor = "pointer";
      });
      map.on("mouseleave", "routes-hit", () => {
        map.getCanvas().style.cursor = "";
      });
      mapRef.current = map;
      setReady(true);
    });
    return () => {
      mapRef.current = null;
      map.remove();
    };
  }, []);

  // Route lines.
  useEffect(() => {
    const map = mapRef.current;
    if (!ready || !map) return;
    map.getSource<GeoJSONSource>("routes")?.setData({
      type: "FeatureCollection",
      features: routes.map((route) => ({
        type: "Feature",
        properties: {
          id: route.id,
          selected: route.id === selectedRouteId,
          offset: ROUTE_OFFSET[route.id] ?? 0,
        },
        geometry: { type: "LineString", coordinates: route.geometry.map(mutable) },
      })),
    });
  }, [ready, routes, selectedRouteId]);

  useEffect(() => {
    const map = mapRef.current;
    if (!ready || !map) return;
    map.getSource<GeoJSONSource>("route-risk")?.setData({
      type: "FeatureCollection",
      features: (riskRoute?.riskSegments ?? []).map((segment) => ({
        type: "Feature",
        properties: {
          color: segment.level ? RISK_HEX[segment.level] : MAP_COLORS.routeIdle,
          offset: ROUTE_OFFSET[riskRoute?.id ?? ""] ?? 0,
        },
        geometry: { type: "LineString", coordinates: segment.geometry.map(mutable) },
      })),
    });
  }, [ready, riskRoute]);

  // Fit the initial roads once. Weather updates and forecast scrubbing leave the camera alone.
  const framedTrip = useRef<string | null>(null);
  const checkpointOpen = selectedCheckpointMile !== null;
  useEffect(() => {
    const map = mapRef.current;
    const first = routes[0]?.geometry[0];
    if (!ready || !map || !first || checkpointOpen || framedTrip.current === tripKey) return;
    framedTrip.current = tripKey;
    const bounds = new LngLatBounds(mutable(first), mutable(first));
    for (const route of routes) for (const point of route.geometry) bounds.extend(mutable(point));
    map.fitBounds(bounds, { padding: viewPadding(), duration: 600 });
  }, [ready, routes, checkpointOpen, tripKey]);

  // Endpoint symbols and route name badges.
  useEffect(() => {
    const map = mapRef.current;
    if (!ready || !map) return;
    const markers: Marker[] = [];
    if (origin) {
      markers.push(
        new Marker({ element: endpointElement("origin", origin) }).setLngLat(
          mutable(origin.coordinates),
        ),
      );
    }
    if (destination) {
      markers.push(
        new Marker({ element: endpointElement("destination", destination) }).setLngLat(
          mutable(destination.coordinates),
        ),
      );
    }
    for (const route of routes) {
      const element = routeBadgeElement(route, route.id === selectedRouteId, () =>
        handlers.current.onSelectRoute(route.id),
      );
      markers.push(new Marker({ element }).setLngLat(mutable(route.labelCoordinates)));
    }
    for (const marker of markers) marker.addTo(map);
    return () => {
      for (const marker of markers) marker.remove();
    };
  }, [ready, origin, destination, routes, selectedRouteId]);

  const highestMile = riskRoute?.highestRiskCheckpointMile;
  // Checkpoint markers for the route being inspected.
  useEffect(() => {
    const map = mapRef.current;
    if (!ready || !map) return;
    const markers = checkpoints.map((checkpoint) => {
      const element = checkpointElement(
        checkpoint,
        checkpoint.mile === selectedCheckpointMile,
        checkpoint.mile === highestMile,
        () => handlers.current.onSelectCheckpoint(checkpoint.mile),
      );
      return new Marker({ element }).setLngLat(mutable(checkpoint.coordinates)).addTo(map);
    });
    return () => {
      for (const marker of markers) marker.remove();
    };
  }, [ready, checkpoints, selectedCheckpointMile, highestMile]);

  // Bring the open checkpoint into the visible part of the map.
  useEffect(() => {
    const map = mapRef.current;
    const checkpoint = checkpoints.find((c) => c.mile === selectedCheckpointMile);
    if (!ready || !map || !checkpoint) return;
    const canvas = map.getContainer().getBoundingClientRect();
    const panel = sheetRef.current?.getBoundingClientRect();
    const mobile = !window.matchMedia("(min-width: 768px)").matches;
    // Use the target sheet height so the checkpoint clears it during expansion as well.
    const visibleBottom = mobile
      ? canvas.height * (1 - Number.parseInt(sheetHeight) / 100)
      : canvas.height;
    const left = mobile || !panel ? 0 : panel.right - canvas.left;
    const point = map.project(mutable(checkpoint.coordinates));
    map.panBy([point.x - (left + canvas.width) / 2, point.y - (56 + visibleBottom) / 2], {
      duration: window.matchMedia("(prefers-reduced-motion: reduce)").matches ? 0 : 350,
    });
  }, [ready, checkpoints, selectedCheckpointMile, sheetHeight, sheetRef]);

  // Corridor weather cells.
  useEffect(() => {
    const map = mapRef.current;
    if (!ready || !map) return;
    map.getSource<GeoJSONSource>("cells")?.setData({
      type: "FeatureCollection",
      features: (cells ?? []).map((cell) => {
        const [west, south, east, north] = cell.bounds;
        return {
          type: "Feature",
          properties: { id: cell.id, level: cell.level },
          geometry: {
            type: "Polygon",
            coordinates: [
              [
                [west, south],
                [east, south],
                [east, north],
                [west, north],
                [west, south],
              ],
            ],
          },
        };
      }),
    });
  }, [ready, cells]);

  return (
    <div className="absolute inset-0 bg-map">
      {/* MapLibre sets position: relative on its container, so size it with h/w, not inset. */}
      <div ref={containerRef} className="h-full w-full" data-testid="map" data-ready={ready} />
      {basemapFailed && !failed ? (
        <p
          role="status"
          className="absolute top-16 left-3 rounded-lg bg-card p-2 text-xs shadow-panel md:left-auto md:right-4"
        >
          Basemap unavailable
        </p>
      ) : null}
      {failed ? (
        <p className="absolute inset-x-4 top-20 mx-auto max-w-sm rounded-lg bg-card p-3 text-center text-sm text-muted-foreground shadow-panel">
          The map couldn't start in this browser. Trip details still work in the panel.
        </p>
      ) : null}
      <div className="absolute top-24 right-3 z-10 flex flex-col overflow-hidden rounded-xl border border-border bg-card shadow-panel md:top-auto md:right-4 md:bottom-6">
        <button
          type="button"
          aria-label="Zoom in"
          onClick={() => mapRef.current?.zoomIn()}
          className="flex size-10 cursor-pointer items-center justify-center text-foreground hover:bg-accent focus-visible:outline-hidden focus-visible:ring-3 focus-visible:ring-inset focus-visible:ring-ring/50"
        >
          <Plus aria-hidden className="size-4" />
        </button>
        <span aria-hidden className="h-px bg-border" />
        <button
          type="button"
          aria-label="Zoom out"
          onClick={() => mapRef.current?.zoomOut()}
          className="flex size-10 cursor-pointer items-center justify-center text-foreground hover:bg-accent focus-visible:outline-hidden focus-visible:ring-3 focus-visible:ring-inset focus-visible:ring-ring/50"
        >
          <Minus aria-hidden className="size-4" />
        </button>
      </div>
    </div>
  );
}
