// The track as one line measured by distance: what the player moves along.

import { type Track, type TrackPoint, distance } from "./track.ts";

export interface RoutePoint {
  readonly latitude: number;
  readonly longitude: number;
  readonly elevation: number | null;
}

/**
 * The track's segments joined end to end, with the distance from the start
 * at each point. The player crosses a gap between segments in a straight
 * line, so here the gaps count: `length` can be longer than the track's
 * stats distance, which leaves them out.
 */
export class Route {
  readonly points: readonly TrackPoint[];
  /** The distance from the start at each point, in metres. */
  readonly distances: readonly number[];
  readonly length: number;
  /**
   * The recorded time from the start at each point, in seconds, with each
   * stop held to at most [MAXIMUM_PAUSE]; null when the track has no times
   * to play at its own pace (fewer than nine points in ten carry one).
   */
  readonly elapsed: readonly number[] | null;
  readonly duration: number;

  constructor(track: Track) {
    const points = track.segments.flat();
    const distances: number[] = [];
    let total = 0;
    points.forEach((point, index) => {
      if (index > 0) total += distance(points[index - 1]!, point);
      distances.push(total);
    });
    this.points = points;
    this.distances = distances;
    this.length = total;
    this.elapsed = recordedTimeline(points, distances);
    this.duration = this.elapsed?.[this.elapsed.length - 1] ?? 0;
  }

  /** The recorded time, in seconds from the start, when the track was `at` metres along it; 0 without times. */
  elapsedAt(at: number): number {
    const elapsed = this.elapsed;
    if (elapsed === null) return 0;
    const clamped = Math.min(Math.max(at, 0), this.length);
    const index = this.indexAt(clamped);
    const next = Math.min(index + 1, this.points.length - 1);
    const span = this.distances[next]! - this.distances[index]!;
    const share = span > 0 ? (clamped - this.distances[index]!) / span : 0;
    return elapsed[index]! + (elapsed[next]! - elapsed[index]!) * share;
  }

  /** How far along the track was `seconds` into the recording: still during a stop. */
  distanceAtElapsed(seconds: number): number {
    const elapsed = this.elapsed;
    if (elapsed === null) return 0;
    const clamped = Math.min(Math.max(seconds, 0), this.duration);
    let low = 0;
    let high = elapsed.length - 1;
    while (low < high) {
      const middle = (low + high + 1) >> 1;
      if (elapsed[middle]! <= clamped) low = middle;
      else high = middle - 1;
    }
    const next = Math.min(low + 1, elapsed.length - 1);
    const span = elapsed[next]! - elapsed[low]!;
    const share = span > 0 ? (clamped - elapsed[low]!) / span : 0;
    return this.distances[low]! + (this.distances[next]! - this.distances[low]!) * share;
  }

  /** The index of the last point at or before `at` metres. */
  private indexAt(at: number): number {
    let low = 0;
    let high = this.distances.length - 1;
    while (low < high) {
      const middle = (low + high + 1) >> 1;
      if (this.distances[middle]! <= at) low = middle;
      else high = middle - 1;
    }
    return low;
  }

  /** The place `at` metres from the start, between the points around it; clamped to the route. */
  pointAt(at: number): RoutePoint {
    const clamped = Math.min(Math.max(at, 0), this.length);
    const index = this.indexAt(clamped);
    const from = this.points[index]!;
    const to = this.points[Math.min(index + 1, this.points.length - 1)]!;
    const span = this.distances[Math.min(index + 1, this.points.length - 1)]! - this.distances[index]!;
    const share = span > 0 ? (clamped - this.distances[index]!) / span : 0;
    const elevation = from.elevation !== null && to.elevation !== null ? from.elevation + (to.elevation - from.elevation) * share : (from.elevation ?? to.elevation);
    return {
      latitude: from.latitude + (to.latitude - from.latitude) * share,
      longitude: from.longitude + (to.longitude - from.longitude) * share,
      elevation,
    };
  }

  /** The direction of travel `at` metres from the start, radians clockwise from north, over `span` metres around it. */
  courseAt(at: number, span = 60): number {
    const from = this.pointAt(Math.max(0, Math.min(at, this.length - span)));
    const to = this.pointAt(Math.min(this.length, Math.max(at, 0) + span));
    const north = to.latitude - from.latitude;
    const east = (to.longitude - from.longitude) * Math.cos((from.latitude * Math.PI) / 180);
    return Math.atan2(east, north);
  }

  /** The point nearest a place, as metres from the start: where "resume from here" picks up. */
  nearestDistance(place: { latitude: number; longitude: number }): number {
    let best = 0;
    let bestDistance = Infinity;
    const cosine = Math.cos((place.latitude * Math.PI) / 180);
    for (let index = 0; index < this.points.length - 1; index++) {
      const a = this.points[index]!;
      const b = this.points[index + 1]!;
      // On a local flat plane: fine over the length of one step.
      const ax = (a.longitude - place.longitude) * cosine;
      const ay = a.latitude - place.latitude;
      const dx = (b.longitude - a.longitude) * cosine;
      const dy = b.latitude - a.latitude;
      const lengthSquared = dx * dx + dy * dy;
      const share = lengthSquared > 0 ? Math.min(1, Math.max(0, -(ax * dx + ay * dy) / lengthSquared)) : 0;
      const ex = ax + dx * share;
      const ey = ay + dy * share;
      const gap = ex * ex + ey * ey;
      if (gap < bestDistance) {
        bestDistance = gap;
        best = this.distances[index]! + (this.distances[index + 1]! - this.distances[index]!) * share;
      }
    }
    return best;
  }
}

/** The longest stop the recorded pace plays, in seconds: a lunch or a night between segments is cut to this. */
export const MAXIMUM_PAUSE = 300;

/**
 * Seconds from the start at each point, from the points' times. A point
 * missing its time takes one in proportion to the distance between the
 * timed points around it; time running backwards counts as none.
 */
function recordedTimeline(points: readonly TrackPoint[], distances: readonly number[]): number[] | null {
  const timed = points.flatMap((point, index) => (point.time === null ? [] : [index]));
  if (timed.length < 2 || timed.length < 0.9 * points.length) return null;
  const times = points.map((point) => point.time);
  for (let k = 0; k < timed.length - 1; k++) {
    const [a, b] = [timed[k]!, timed[k + 1]!];
    const span = distances[b]! - distances[a]!;
    for (let index = a + 1; index < b; index++) {
      const share = span > 0 ? (distances[index]! - distances[a]!) / span : (index - a) / (b - a);
      times[index] = times[a]! + (times[b]! - times[a]!) * share;
    }
  }
  // Before the first timed point and after the last: no time passes.
  for (let index = 0; index < timed[0]!; index++) times[index] = times[timed[0]!]!;
  for (let index = timed[timed.length - 1]! + 1; index < points.length; index++) times[index] = times[timed[timed.length - 1]!]!;
  const elapsed = [0];
  for (let index = 1; index < points.length; index++) {
    const seconds = Math.max(0, (times[index]! - times[index - 1]!) / 1000);
    elapsed.push(elapsed[index - 1]! + Math.min(seconds, MAXIMUM_PAUSE));
  }
  return elapsed[elapsed.length - 1]! > 0 ? elapsed : null;
}

/**
 * The line the camera follows: the route sampled every `spacing` metres and
 * smoothed over `window` metres, so GPS jitter does not shake the view.
 * Sample `i` stands for the route `i × spacing` metres from the start, and
 * the last sample is the route's end.
 */
export class CameraPath {
  readonly spacing: number;
  readonly samples: readonly { latitude: number; longitude: number }[];

  constructor(
    readonly route: Route,
    /** At most this many samples: a long route gets a wider spacing. */
    maximumSamples = 2000,
    window = 120,
  ) {
    this.spacing = Math.max(20, route.length / maximumSamples);
    const count = Math.max(2, Math.ceil(route.length / this.spacing) + 1);
    const raw = Array.from({ length: count }, (_, index) => route.pointAt(Math.min(index * this.spacing, route.length)));
    const reach = Math.max(0, Math.round(window / this.spacing / 2));
    this.samples = raw.map((_, index) => {
      // The ends stay where they are; elsewhere the window shrinks near them, so the line still starts and ends on the track.
      const half = Math.min(reach, index, count - 1 - index);
      let latitude = 0;
      let longitude = 0;
      for (let offset = -half; offset <= half; offset++) {
        latitude += raw[index + offset]!.latitude;
        longitude += raw[index + offset]!.longitude;
      }
      return { latitude: latitude / (2 * half + 1), longitude: longitude / (2 * half + 1) };
    });
  }

  /** The camera's place for the route `at` metres from the start, between the samples around it. */
  at(at: number): { latitude: number; longitude: number } {
    const length = this.route.length;
    const clamped = Math.min(Math.max(at, 0), length);
    // The last gap, up to the route's end, is shorter than the spacing.
    const index = Math.max(0, Math.min(Math.floor(clamped / this.spacing), this.samples.length - 2));
    const start = index * this.spacing;
    const end = Math.min((index + 1) * this.spacing, length);
    const share = end > start ? Math.min(1, (clamped - start) / (end - start)) : 0;
    const a = this.samples[index]!;
    const b = this.samples[Math.min(index + 1, this.samples.length - 1)]!;
    return { latitude: a.latitude + (b.latitude - a.latitude) * share, longitude: a.longitude + (b.longitude - a.longitude) * share };
  }

  /**
   * The direction the camera looks at `at` metres: from a little behind to
   * further ahead on the smoothed line, radians clockwise from north (a
   * compass heading). Near the ends the arm shortens to fit.
   */
  headingAt(at: number, behind = 40, ahead = 120): number {
    const length = this.route.length;
    let from = Math.max(0, at - behind);
    let to = Math.min(length, at + ahead);
    if (to - from < 1) {
      from = Math.max(0, length - behind - ahead);
      to = length;
    }
    const a = this.at(from);
    const b = this.at(to);
    const north = b.latitude - a.latitude;
    const east = (b.longitude - a.longitude) * Math.cos((a.latitude * Math.PI) / 180);
    return Math.atan2(east, north);
  }

  /** The camera's line from `at` metres to the end: where it is now, then the samples ahead. */
  from(at: number): { latitude: number; longitude: number }[] {
    const index = Math.floor(Math.min(Math.max(at / this.spacing, 0), this.samples.length - 1));
    return [this.at(at), ...this.samples.slice(index + 1)];
  }
}
