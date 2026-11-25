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
/** The ground speed at 1×, in metres a second: a drone's, about 144 km/h. */
export const BASE_SPEED = 40;
export const SPEEDS = [0.25, 0.5, 1, 2, 4] as const;
/** How the view turns toward the way ahead: it closes half the gap in this many seconds, so a bend is rounded, not snapped. */
const TURN_HALF_LIFE = 0.5;
/** A frame longer than this, in seconds (a background tab), moves no further than this. */
const MAXIMUM_FRAME_TIME = 0.1;

export interface PlayerState {
  /** Metres from the start. */
  readonly distance: number;
  readonly isPlaying: boolean;
  /** A multiple of [BASE_SPEED]. */
  readonly speed: number;
}

/** The angle from `from` to `to` the short way round, in -π…π. */
function angleDifference(from: number, to: number): number {
  return Math.atan2(Math.sin(to - from), Math.cos(to - from));
}

export class TrackPlayer {
  private distance = 0;
  private isPlaying = false;
  private speed = 1;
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
    this.heading = cameraPath.headingAt(0);
    // The user taking the camera pauses where the player got to.
    this.interactionToken = map.camera.addUserInteractionObserver(() => this.pause());
    this.moveMarker();
  }

  get state(): PlayerState {
    return { distance: this.distance, isPlaying: this.isPlaying, speed: this.speed };
  }

  /** Plays from where the player is, from the start again once it has reached the end. */
  play(): void {
    if (this.isPlaying) return;
    if (this.distance >= this.route.length - 1) this.distance = 0;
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
    this.distance = Math.min(Math.max(distance, 0), this.route.length);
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

  setSpeed(speed: number): void {
    this.speed = speed;
    this.notify();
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
    this.distance = Math.min(this.route.length, this.distance + seconds * BASE_SPEED * this.speed);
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
