// How the camera moves along the track over one step of time, as plain
// functions of the player's state: the live player steps it once a frame by
// the frame's time, and the route video steps a copy of it at the video's
// exact frame time (`TrackPlayer.routeVideo`), so both move the same way.

import type { CameraPath, Route } from "../track/route.ts";

/** The ground speed at 1× of the fixed pace, in metres a second: a drone's, about 144 km/h. */
export const BASE_SPEED = 40;

/**
 * How fast the player goes: the track's own pace, as recorded, sped up by
 * `multiple` (slow on the climbs, still at the stops), or one ground speed
 * of `multiple` × [BASE_SPEED] throughout.
 */
export type Pace = { readonly kind: "recorded"; readonly multiple: number } | { readonly kind: "fixed"; readonly multiple: number };

/** How the view turns toward the way ahead: it closes half the gap in this many seconds, so a bend is rounded, not snapped. */
const TURN_HALF_LIFE = 0.5;
/** How a change of view eases while playing: zoom and pitch close half the gap in this many seconds. */
const VIEW_HALF_LIFE = 0.25;
/** After a peek, how the camera glides back onto the track: it closes half the gap in this many seconds. */
const RETURN_HALF_LIFE = 0.35;

/** Where the player is and how its camera stands: what a step changes. */
export interface Drive {
  /** Metres from the start. */
  distance: number;
  /** The recorded time at the place, in seconds (0 without times). */
  elapsed: number;
  /** The compass heading the view looks along, radians. */
  heading: number;
  zoom: number;
  pitch: number;
  /** How far the camera's centre is off the track, in degrees, closing to nothing after a peek. */
  centerOffset: { latitude: number; longitude: number };
}

/** What a step goes by, and does not change. */
export interface DriveRules {
  readonly route: Route;
  readonly cameraPath: CameraPath;
  readonly pace: Pace;
  /** The view's heading (`chase` the way ahead, `overhead` north), zoom and pitch. */
  readonly followsCourse: boolean;
  readonly zoom: number;
  readonly pitch: number;
  /** The user's own framing: then the zoom and pitch stay theirs. */
  readonly isViewAdjusted: boolean;
  /** The user's turn off the view's heading, radians. */
  readonly headingOffset: number;
}

/** The angle from `from` to `to` the short way round, in -π…π. */
export function angleDifference(from: number, to: number): number {
  return Math.atan2(Math.sin(to - from), Math.cos(to - from));
}

/** Puts the drive at a distance, and the recorded time at the time the track got there. */
export function placeAt(drive: Drive, route: Route, distance: number): void {
  drive.distance = Math.min(Math.max(distance, 0), route.length);
  drive.elapsed = route.elapsedAt(drive.distance);
}

/** The heading the view looks along at the drive's place, turned by the user's offset. */
export function targetHeading(drive: Drive, rules: DriveRules): number {
  return (rules.followsCourse ? rules.cameraPath.headingAt(drive.distance) : 0) + rules.headingOffset;
}

/** Moves the place on by `seconds` of the pace. */
export function advancePlace(drive: Drive, rules: DriveRules, seconds: number): void {
  const { route, pace } = rules;
  if (pace.kind === "recorded") {
    drive.elapsed = Math.min(route.duration, drive.elapsed + seconds * pace.multiple);
    drive.distance = drive.elapsed >= route.duration ? route.length : route.distanceAtElapsed(drive.elapsed);
  } else {
    placeAt(drive, route, drive.distance + seconds * BASE_SPEED * pace.multiple);
  }
}

/** Eases the camera by `seconds`: back onto the track, round toward the way ahead, and to the view's zoom and pitch. */
export function easeCamera(drive: Drive, rules: DriveRules, seconds: number): void {
  const back = 0.5 ** (seconds / RETURN_HALF_LIFE);
  drive.centerOffset = { latitude: drive.centerOffset.latitude * back, longitude: drive.centerOffset.longitude * back };
  const turn = 1 - 0.5 ** (seconds / TURN_HALF_LIFE);
  drive.heading += angleDifference(drive.heading, targetHeading(drive, rules)) * turn;
  if (!rules.isViewAdjusted) {
    const settle = 1 - 0.5 ** (seconds / VIEW_HALF_LIFE);
    drive.zoom += (rules.zoom - drive.zoom) * settle;
    drive.pitch += (rules.pitch - drive.pitch) * settle;
  }
}

/** The camera's centre: the track's place, off by what remains of a peek. */
export function cameraCenter(drive: Drive, rules: DriveRules): { latitude: number; longitude: number } {
  const at = rules.cameraPath.at(drive.distance);
  return { latitude: at.latitude + drive.centerOffset.latitude, longitude: at.longitude + drive.centerOffset.longitude };
}

/** The seconds of playing from the drive's place to the end of the route, at the pace. */
export function secondsToEnd(drive: Drive, rules: DriveRules): number {
  const { route, pace } = rules;
  return pace.kind === "recorded" ? (route.duration - drive.elapsed) / pace.multiple : (route.length - drive.distance) / (BASE_SPEED * pace.multiple);
}
