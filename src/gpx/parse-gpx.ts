// GPX 1.0 and 1.1 text to a Track, with the browser's DOMParser.

import type { Track, TrackPoint, Waypoint } from "../track/track.ts";

export type GpxErrorKind = "notXML" | "notGPX" | "noPoints";

export class GpxError extends Error {
  constructor(
    readonly kind: GpxErrorKind,
    message: string,
  ) {
    super(message);
    this.name = "GpxError";
  }
}

/** The children of an element with a local name, whatever namespace prefix the file uses. */
function children(parent: Element, name: string): Element[] {
  return Array.from(parent.children).filter((child) => child.localName === name);
}

function childText(parent: Element, name: string): string | null {
  const text = children(parent, name)[0]?.textContent?.trim();
  return text ? text : null;
}

function childNumber(parent: Element, name: string): number | null {
  const text = childText(parent, name);
  if (text === null) return null;
  const value = Number(text);
  return Number.isFinite(value) ? value : null;
}

/** The point's coordinate, or null when it has none a map can place. */
function coordinate(element: Element): { latitude: number; longitude: number } | null {
  const latitude = Number(element.getAttribute("lat"));
  const longitude = Number(element.getAttribute("lon"));
  if (element.getAttribute("lat") === null || element.getAttribute("lon") === null) return null;
  if (!Number.isFinite(latitude) || !Number.isFinite(longitude) || Math.abs(latitude) > 90 || Math.abs(longitude) > 180) return null;
  return { latitude, longitude };
}

function trackPoint(element: Element): TrackPoint | null {
  const at = coordinate(element);
  if (at === null) return null;
  const timeText = childText(element, "time");
  const time = timeText === null ? null : Date.parse(timeText);
  return { ...at, elevation: childNumber(element, "ele"), time: time === null || Number.isNaN(time) ? null : time };
}

/** A segment's readable points, with the repeats of one place in a row dropped. */
function segmentPoints(elements: Element[]): TrackPoint[] {
  const points: TrackPoint[] = [];
  for (const element of elements) {
    const point = trackPoint(element);
    if (point === null) continue;
    const last = points[points.length - 1];
    if (last && last.latitude === point.latitude && last.longitude === point.longitude) continue;
    points.push(point);
  }
  return points;
}

/**
 * Reads a GPX document. The way is every `trk`'s segments, in order; a file
 * with no track point takes its `rte` routes instead. `wpt` are the
 * waypoints. Segments of fewer than two points are left out, and a file left
 * with none is a `GpxError`.
 */
export function parseGpx(text: string): Track {
  const document = new DOMParser().parseFromString(text, "application/xml");
  if (document.getElementsByTagName("parsererror").length > 0) {
    throw new GpxError("notXML", "The file is not valid XML.");
  }
  const root = document.documentElement;
  if (root?.localName !== "gpx") {
    throw new GpxError("notGPX", "The file is XML, but not GPX.");
  }

  const tracks = children(root, "trk");
  let source: Track["source"] = "track";
  let segments = tracks.flatMap((track) => children(track, "trkseg").map((segment) => segmentPoints(children(segment, "trkpt"))));
  segments = segments.filter((segment) => segment.length >= 2);
  const routes = children(root, "rte");
  if (segments.length === 0) {
    source = "route";
    segments = routes.map((route) => segmentPoints(children(route, "rtept"))).filter((segment) => segment.length >= 2);
  }
  if (segments.length === 0) {
    throw new GpxError("noPoints", "The file has no track or route of two points or more.");
  }

  const waypoints: Waypoint[] = [];
  for (const element of children(root, "wpt")) {
    const at = coordinate(element);
    if (at) waypoints.push({ ...at, elevation: childNumber(element, "ele"), name: childText(element, "name") });
  }

  const metadata = children(root, "metadata")[0];
  const named = source === "track" ? tracks : routes;
  const name = named.map((element) => childText(element, "name")).find((value) => value !== null) ?? (metadata ? childText(metadata, "name") : null) ?? childText(root, "name");

  return { name, source, segments, waypoints };
}
