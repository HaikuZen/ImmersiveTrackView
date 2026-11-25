// Playing the route: the camera following the track from the street or from
// above, with play, pause, seek, the pace and the view.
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

/**
 * How the camera frames the place while the player has it: `chase` low over
 * the street with the way ahead up the screen, `overhead` from above with
 * north up.
 */
export type PlayerView = "chase" | "overhead";
export const VIEWS: Record<PlayerView, { readonly zoom: number; readonly pitch: number }> = {
  chase: { zoom: 17, pitch: 60 * degrees },
  overhead: { zoom: 15.5, pitch: 0 },
};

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
/** How a change of view eases while playing: zoom and pitch close half the gap in this many seconds. */
const VIEW_HALF_LIFE = 0.25;
/** A frame longer than this, in seconds (a background tab), moves no further than this. */
const MAXIMUM_FRAME_TIME = 0.1;

export interface PlayerState {
  /** Metres from the start. */
  readonly distance: number;
  readonly isPlaying: boolean;
  readonly pace: Pace;
  readonly view: PlayerView;
  /** The recorded time at the place, in seconds from the start; null for a track without times. */
  readonly elapsed: number | null;
  /**
   * Whether the camera is where the player put it. False once the user has
   * moved it or it has flown to the overview: a seek then moves only the
   * marker, and play flies the camera back to it.
   */
  readonly hasCamera: boolean;
  /** Whether the user moved the camera since the player last had it: "play from here" makes sense. */
  readonly userMovedCamera: boolean;
}

/** The angle from `from` to `to` the short way round, in -π…π. */
function angleDifference(from: number, to: number): number {
  return Math.atan2(Math.sin(to - from), Math.cos(to - from));
}

export class TrackPlayer {
  private distance = 0;
  private isPlaying = false;
  private pace: Pace;
  private view: PlayerView = "chase";
  private hasCamera = false;
  private userMovedCamera = false;
  /**
   * The recorded time the player is at, in seconds: the recorded pace moves
   * this, and the distance follows (standing still through a stop, where
   * the distance alone could not tell where in the stop it is).
   */
  private elapsed = 0;
  /** Bumped by every command, so a superseded flight's completion is ignored. */
  private generation = 0;
  /** The compass heading, zoom and pitch the camera has now, eased toward the view's. */
  private heading = 0;
  private zoom = VIEWS.chase.zoom;
  private pitch = VIEWS.chase.pitch;
  /** While driving the camera: the last frame's time, in milliseconds. */
  private lastFrameTime: number | null = null;
  private frame = 0;
  private readonly interactionToken: symbol;

  constructor(
    private readonly map: ImmersiveMap,
    private readonly route: Route,
    private readonly cameraPath: CameraPath,
    private readonly onChange: (state: PlayerState) => void,
  ) {
    this.pace = defaultPace(route);
    this.heading = cameraPath.headingAt(0);
    // The user taking the camera pauses where the player got to, and leaves the camera to them.
    this.interactionToken = map.camera.addUserInteractionObserver(() => {
      this.pause();
      this.hasCamera = false;
      this.userMovedCamera = true;
      this.notify();
    });
    this.moveMarker();
  }

  get state(): PlayerState {
    return {
      distance: this.distance,
      isPlaying: this.isPlaying,
      pace: this.pace,
      view: this.view,
      elapsed: this.route.elapsed === null ? null : this.elapsed,
      hasCamera: this.hasCamera,
      userMovedCamera: this.userMovedCamera,
    };
  }

  /** Plays from the marker, from the start again once it has reached the end. The camera flies to it first. */
  play(): void {
    if (this.isPlaying) return;
    if (this.distance >= this.route.length - 1) this.setDistance(0);
    this.isPlaying = true;
    this.userMovedCamera = false;
    const generation = ++this.generation;
    this.aimAtView();
    // To the view first, from wherever the camera is: the overview, where the user took it, or the player's own place.
    const current = this.map.camera.currentCameraPosition();
    const target = VIEWS[this.view];
    const isClose = this.hasCamera && current !== null && Math.abs(current.zoom - target.zoom) < 0.5 && Math.abs(current.pitch - target.pitch) < 10 * degrees;
    this.map.camera.fly(this.cameraPosition(), CameraFlightOptions.make(isClose ? 0.4 : 3, "automatic", "direct"), (finished) => {
      if (generation !== this.generation) return;
      if (finished) {
        this.hasCamera = true;
        this.drive();
      } else {
        this.stop();
      }
    });
    this.notify();
  }

  /** Plays from the track's point nearest the middle of the screen: after the user has moved the camera there. */
  playFromHere(): void {
    const center = this.map.view.center;
    this.pause();
    this.setDistance(this.route.nearestDistance({ latitude: center[1], longitude: center[0] }));
    this.moveMarker();
    this.play();
  }

  pause(): void {
    if (!this.isPlaying) return;
    this.generation++;
    this.map.camera.cancelFlight();
    this.stop();
  }

  /**
   * Goes to `distance` metres. With the camera, it jumps there and, when
   * playing, carries on from there; without, only the marker moves.
   */
  seek(distance: number): void {
    this.setDistance(distance);
    this.aimAtView();
    if (this.isPlaying && this.lastFrameTime === null) {
      // Still flying to the view: start driving from the new place at once.
      this.generation++;
      this.map.camera.cancelFlight();
      this.hasCamera = true;
      this.drive();
    }
    if (this.hasCamera) this.map.camera.jump(this.cameraPosition());
    this.moveMarker();
    this.notify();
  }

  setPace(pace: Pace): void {
    // The recorded pace needs the track's times.
    if (pace.kind === "recorded" && this.route.elapsed === null) return;
    this.pace = pace;
    this.notify();
  }

  /** Changes how the camera frames the place: eased in while playing, a short flight while paused with the camera. */
  setView(view: PlayerView): void {
    if (view === this.view) return;
    this.view = view;
    if (!this.isPlaying && this.hasCamera) {
      this.aimAtView();
      this.map.camera.fly(this.cameraPosition(), CameraFlightOptions.make(0.8, "automatic", "direct"));
    }
    this.notify();
  }

  /** The camera has gone to the overview: the player no longer has it. */
  releaseCamera(): void {
    this.pause();
    this.hasCamera = false;
    this.userMovedCamera = false;
    this.notify();
  }

  /** Stops playing for good: the player is being replaced. */
  dispose(): void {
    this.generation++;
    cancelAnimationFrame(this.frame);
    this.map.camera.removeUserInteractionObserver(this.interactionToken);
    if (this.isPlaying) this.map.camera.cancelFlight();
  }

  /** Puts the player at a distance, and the recorded time at the time the track got there. */
  private setDistance(distance: number): void {
    this.distance = Math.min(Math.max(distance, 0), this.route.length);
    this.elapsed = this.route.elapsedAt(this.distance);
  }

  /** The heading the view looks along at the place: the way ahead, or north from above. */
  private targetHeading(): number {
    return this.view === "chase" ? this.cameraPath.headingAt(this.distance) : 0;
  }

  /** The camera's angles and zoom set to the view's at once, for a jump or a flight. */
  private aimAtView(): void {
    this.heading = this.targetHeading();
    this.zoom = VIEWS[this.view].zoom;
    this.pitch = VIEWS[this.view].pitch;
  }

  private cameraPosition(): ImmersiveMapCameraPosition {
    const at = this.cameraPath.at(this.distance);
    // The map's bearing turns the map: a heading up the screen is minus the heading.
    return ImmersiveMapCameraPosition.make(at.latitude, at.longitude, this.zoom, -this.heading, this.pitch);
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
    const turn = 1 - 0.5 ** (seconds / TURN_HALF_LIFE);
    const settle = 1 - 0.5 ** (seconds / VIEW_HALF_LIFE);
    const view = VIEWS[this.view];
    this.heading += angleDifference(this.heading, this.targetHeading()) * turn;
    this.zoom += (view.zoom - this.zoom) * settle;
    this.pitch += (view.pitch - this.pitch) * settle;
    this.map.camera.jump(this.cameraPosition());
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
