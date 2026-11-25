// Playing the route: the camera just above the street, following the track,
// with play, pause, seek and speed.
//
// The player drives the camera itself, one `camera.jump` a frame (the way
// the library supports an app driving the camera), rather than with
// `camera.follow`. The follow's course is the heading over a sample of the
// path every 0.25 degrees of arc, about 28 km: on a track shorter than that
// it points across the whole track, not along the street. Driving it here
// also keeps the player's distance exact rather than estimated by a clock.

import { CameraFlightOptions, ImmersiveMapCameraPosition, type ImmersiveMap } from "@artembobkin/immersive-map";
import { MARKER_PIN_ID } from "../map/track-layer.ts";
import type { CameraPath, Route } from "../track/route.ts";

const degrees = Math.PI / 180;
/** The chase view: low over the street, looking along the way. */
export const CHASE_ZOOM = 17;
export const CHASE_PITCH = 60 * degrees;
/** The ground speed at 1× of the fixed pace, in metres a second: a drone's, about 144 km/h. */
export const BASE_SPEED = 40;
/** The multiples of [BASE_SPEED] the fixed pace offers. */
export const FIXED_SPEEDS = [0.25, 0.5, 1, 2, 4] as const;
/** The multiples of real time the recorded pace offers: a 2-hour hike in 4, 2, 1 or ½ minutes. */
export const RECORDED_SPEEDS = [30, 60, 120, 300] as const;

/**
 * How fast the player goes: the track's own pace, as recorded, sped up by
 * `multiple` (slow on the climbs, still at the stops), or one ground speed
 * of `multiple` × [BASE_SPEED] throughout.
 */
export type Pace = { readonly kind: "recorded"; readonly multiple: number } | { readonly kind: "fixed"; readonly multiple: number };

/** The pace a route starts with: its own when it has times. */
export function defaultPace(route: Route): Pace {
  return route.elapsed === null ? { kind: "fixed", multiple: 1 } : { kind: "recorded", multiple: 60 };
}
/** How the view turns toward the way ahead: it closes half the gap in this many seconds, so a bend is rounded, not snapped. */
const TURN_HALF_LIFE = 0.5;
/** A frame longer than this, in seconds (a background tab), moves no further than this. */
const MAXIMUM_FRAME_TIME = 0.1;

export interface PlayerState {
  /** Metres from the start. */
  readonly distance: number;
  readonly isPlaying: boolean;
  readonly pace: Pace;
  /** The recorded time at the place, in seconds from the start; null for a track without times. */
  readonly elapsed: number | null;
}

/** The angle from `from` to `to` the short way round, in -π…π. */
function angleDifference(from: number, to: number): number {
  return Math.atan2(Math.sin(to - from), Math.cos(to - from));
}

export class TrackPlayer {
  private distance = 0;
  private isPlaying = false;
  private pace: Pace;
  /**
   * The recorded time the player is at, in seconds: the recorded pace moves
   * this, and the distance follows (standing still through a stop, where
   * the distance alone could not tell where in the stop it is).
   */
  private elapsed = 0;
  /** Bumped by every command, so a superseded flight's completion is ignored. */
  private generation = 0;
  /** The compass heading the view looks along now, eased toward the way ahead. */
  private heading = 0;
  /** While driving the camera: the last frame's time, in milliseconds. */
  private lastFrameTime: number | null = null;
  private frame = 0;
  /** Set while the player moves the camera, so its own jumps are not taken for the user's gestures. */
  private readonly interactionToken: symbol;

  constructor(
    private readonly map: ImmersiveMap,
    private readonly route: Route,
    private readonly cameraPath: CameraPath,
    private readonly onChange: (state: PlayerState) => void,
  ) {
    this.pace = defaultPace(route);
    this.heading = cameraPath.headingAt(0);
    // The user taking the camera pauses where the player got to.
    this.interactionToken = map.camera.addUserInteractionObserver(() => this.pause());
    this.moveMarker();
  }

  get state(): PlayerState {
    return { distance: this.distance, isPlaying: this.isPlaying, pace: this.pace, elapsed: this.route.elapsed === null ? null : this.elapsed };
  }

  /** Plays from where the player is, from the start again once it has reached the end. */
  play(): void {
    if (this.isPlaying) return;
    if (this.distance >= this.route.length - 1) this.setDistance(0);
    this.isPlaying = true;
    const generation = ++this.generation;
    this.heading = this.cameraPath.headingAt(this.distance);
    // Down to the chase view first, from wherever the camera is (the bird's-eye view, or where the user took it).
    const current = this.map.camera.currentCameraPosition();
    const isClose = current !== null && Math.abs(current.zoom - CHASE_ZOOM) < 0.5 && Math.abs(current.pitch - CHASE_PITCH) < 10 * degrees;
    this.map.camera.fly(this.chasePosition(), CameraFlightOptions.make(isClose ? 0.4 : 3, "automatic", "direct"), (finished) => {
      if (generation !== this.generation) return;
      if (finished) this.drive();
      else this.stop();
    });
    this.notify();
  }

  pause(): void {
    if (!this.isPlaying) return;
    this.generation++;
    this.map.camera.cancelFlight();
    this.stop();
  }

  /** Goes to `distance` metres: the camera jumps there and, when playing, carries on from there. */
  seek(distance: number): void {
    this.setDistance(distance);
    this.heading = this.cameraPath.headingAt(this.distance);
    if (this.isPlaying && this.lastFrameTime === null) {
      // Still flying down: start driving from the new place at once.
      this.generation++;
      this.map.camera.cancelFlight();
      this.drive();
    }
    this.map.camera.jump(this.chasePosition());
    this.moveMarker();
    this.notify();
  }

  setPace(pace: Pace): void {
    // The recorded pace needs the track's times.
    if (pace.kind === "recorded" && this.route.elapsed === null) return;
    this.pace = pace;
    this.notify();
  }

  /** Puts the player at a distance, and the recorded time at the time the track got there. */
  private setDistance(distance: number): void {
    this.distance = Math.min(Math.max(distance, 0), this.route.length);
    this.elapsed = this.route.elapsedAt(this.distance);
  }

  /** Stops playing for good: the player is being replaced. */
  dispose(): void {
    this.generation++;
    cancelAnimationFrame(this.frame);
    this.map.camera.removeUserInteractionObserver(this.interactionToken);
    if (this.isPlaying) this.map.camera.cancelFlight();
  }

  private chasePosition(): ImmersiveMapCameraPosition {
    const at = this.cameraPath.at(this.distance);
    // The map's bearing turns the map: a heading up the screen is minus the heading.
    return ImmersiveMapCameraPosition.make(at.latitude, at.longitude, CHASE_ZOOM, -this.heading, CHASE_PITCH);
  }

  /** Moves the camera along the way, one frame at a time, until the end or a pause. */
  private drive(): void {
    this.lastFrameTime = null;
    cancelAnimationFrame(this.frame);
    this.frame = requestAnimationFrame(this.step);
  }

  private step = (time: number): void => {
    if (!this.isPlaying) return;
    const seconds = this.lastFrameTime === null ? 0 : Math.min((time - this.lastFrameTime) / 1000, MAXIMUM_FRAME_TIME);
    this.lastFrameTime = time;
    if (this.pace.kind === "recorded") {
      this.elapsed = Math.min(this.route.duration, this.elapsed + seconds * this.pace.multiple);
      this.distance = this.elapsed >= this.route.duration ? this.route.length : this.route.distanceAtElapsed(this.elapsed);
    } else {
      this.setDistance(this.distance + seconds * BASE_SPEED * this.pace.multiple);
    }
    const target = this.cameraPath.headingAt(this.distance);
    this.heading += angleDifference(this.heading, target) * (1 - 0.5 ** (seconds / TURN_HALF_LIFE));
    this.map.camera.jump(this.chasePosition());
    this.moveMarker();
    if (this.distance >= this.route.length) {
      this.stop();
      return;
    }
    this.notify();
    this.frame = requestAnimationFrame(this.step);
  };

  private stop(): void {
    this.isPlaying = false;
    this.lastFrameTime = null;
    cancelAnimationFrame(this.frame);
    this.moveMarker();
    this.notify();
  }

  private moveMarker(): void {
    const at = this.route.pointAt(this.distance);
    this.map.pins.move(MARKER_PIN_ID, { latitude: at.latitude, longitude: at.longitude });
  }

  private notify(): void {
    this.onChange(this.state);
  }
}
