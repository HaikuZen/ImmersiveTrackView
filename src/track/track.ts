// The track a GPX file holds, and what can be measured on it.

/** A point of the track: degrees, metres above sea level, milliseconds since the epoch. */
export interface TrackPoint {
  readonly latitude: number;
  readonly longitude: number;
  readonly elevation: number | null;
  readonly time: number | null;
}

/** A named point of interest along the way (a GPX `wpt`). */
export interface Waypoint {
  readonly latitude: number;
  readonly longitude: number;
  readonly elevation: number | null;
  readonly name: string | null;
}

export interface Track {
  readonly name: string | null;
  /** Where the points came from: recorded track points, or a planned route's points. */
  readonly source: "track" | "route";
  /**
   * The segments, each two or more points. Segments are kept apart: the gap
   * between them (a pause in the recording, a ferry) is not part of the way.
   */
  readonly segments: readonly (readonly TrackPoint[])[];
  readonly waypoints: readonly Waypoint[];
}

export interface Bounds {
  readonly south: number;
  readonly west: number;
  readonly north: number;
  readonly east: number;
}

export interface TrackStats {
  /** Along the segments, not across the gaps between them, in metres. */
  readonly distance: number;
  /** Climb and descent in metres, with the GPS noise under [ELEVATION_NOISE] left out. Null with no elevations. */
  readonly ascent: number | null;
  readonly descent: number | null;
  readonly minimumElevation: number | null;
  readonly maximumElevation: number | null;
  /** From the first time to the last, in milliseconds. Null without times. */
  readonly duration: number | null;
  /** The time spent moving faster than [MOVING_SPEED], in milliseconds. Null without times. */
  readonly movingTime: number | null;
  readonly bounds: Bounds;
  readonly pointCount: number;
}

const EARTH_RADIUS = 6_371_008.8;
/** Elevation changes smaller than this, in metres, are taken for GPS noise. */
export const ELEVATION_NOISE = 5;
/** Slower than this, in metres a second, counts as standing still. */
export const MOVING_SPEED = 0.5;

/** The great-circle distance between two points, in metres. */
export function distance(a: { latitude: number; longitude: number }, b: { latitude: number; longitude: number }): number {
  const toRadians = Math.PI / 180;
  const phi1 = a.latitude * toRadians;
  const phi2 = b.latitude * toRadians;
  const deltaPhi = phi2 - phi1;
  const deltaLambda = (b.longitude - a.longitude) * toRadians;
  const h = Math.sin(deltaPhi / 2) ** 2 + Math.cos(phi1) * Math.cos(phi2) * Math.sin(deltaLambda / 2) ** 2;
  return 2 * EARTH_RADIUS * Math.asin(Math.min(1, Math.sqrt(h)));
}

export function trackStats(track: Track): TrackStats {
  let length = 0;
  let ascent = 0;
  let descent = 0;
  let hasElevation = false;
  let minimumElevation = Infinity;
  let maximumElevation = -Infinity;
  let firstTime = Infinity;
  let lastTime = -Infinity;
  let movingTime = 0;
  let hasTime = false;
  let south = Infinity;
  let west = Infinity;
  let north = -Infinity;
  let east = -Infinity;
  let pointCount = 0;

  for (const segment of track.segments) {
    // The last elevation counted: the climb is measured from it once the track has moved past the noise.
    let reference: number | null = null;
    for (let index = 0; index < segment.length; index++) {
      const point = segment[index]!;
      pointCount++;
      south = Math.min(south, point.latitude);
      north = Math.max(north, point.latitude);
      west = Math.min(west, point.longitude);
      east = Math.max(east, point.longitude);
      if (point.elevation !== null) {
        hasElevation = true;
        minimumElevation = Math.min(minimumElevation, point.elevation);
        maximumElevation = Math.max(maximumElevation, point.elevation);
        if (reference === null) {
          reference = point.elevation;
        } else if (Math.abs(point.elevation - reference) >= ELEVATION_NOISE) {
          if (point.elevation > reference) ascent += point.elevation - reference;
          else descent += reference - point.elevation;
          reference = point.elevation;
        }
      }
      if (point.time !== null) {
        hasTime = true;
        firstTime = Math.min(firstTime, point.time);
        lastTime = Math.max(lastTime, point.time);
      }
      const previous = segment[index - 1];
      if (previous === undefined) continue;
      const step = distance(previous, point);
      length += step;
      if (previous.time !== null && point.time !== null && point.time > previous.time) {
        const seconds = (point.time - previous.time) / 1000;
        if (step / seconds >= MOVING_SPEED) movingTime += point.time - previous.time;
      }
    }
  }

  return {
    distance: length,
    ascent: hasElevation ? ascent : null,
    descent: hasElevation ? descent : null,
    minimumElevation: hasElevation ? minimumElevation : null,
    maximumElevation: hasElevation ? maximumElevation : null,
    duration: hasTime ? lastTime - firstTime : null,
    movingTime: hasTime ? movingTime : null,
    bounds: { south, west, north, east },
    pointCount,
  };
}

/**
 * A name for the line `track` draws, from its points alone: the same points
 * always give the same name, other points (almost surely) another. The map
 * keeps a line's shapes on disk under its name between visits, so a name
 * from the file's name would show an old file's line for a new file of the
 * same name ("track.gpx" is common).
 */
export function lineIdentity(track: Track): string {
  // Two FNV-1a hashes with different seeds, over every point to a micro-degree.
  let a = 0x811c9dc5;
  let b = 0x01000193 ^ 0x9e3779b9;
  const add = (value: number) => {
    a = Math.imul(a ^ value, 0x01000193);
    b = Math.imul(b ^ value, 0x5bd1e995);
    b ^= b >>> 15;
  };
  for (const segment of track.segments) {
    add(segment.length);
    for (const point of segment) {
      add(Math.round(point.latitude * 1e6));
      add(Math.round(point.longitude * 1e6));
    }
  }
  const hex = (n: number) => (n >>> 0).toString(16).padStart(8, "0");
  return `track:${hex(a)}${hex(b)}`;
}
