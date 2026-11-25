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
/** How far one pointer moves, in CSS pixels, before its drag is a pan: a peek away from the track. */
const PAN_DISTANCE = 10;
/** After a peek, how the camera glides back onto the track: it closes half the gap in this many seconds. */
const RETURN_HALF_LIFE = 0.35;
/** After a turn or a tilt ends, how long the library's easing of it runs on, in milliseconds: the player leaves it the angles meanwhile. */
const LOOK_SETTLE = 700;

export interface PlayerState {
  /** Metres from the start. */
  readonly distance: number;
  readonly isPlaying: boolean;
  readonly pace: Pace;
  readonly view: PlayerView;
  /** Whether the user has turned, tilted or zoomed the view while it plays: then neither view button is lit. */
  readonly isViewAdjusted: boolean;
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
  /**
   * The user's own framing while playing: set once they turn, tilt or zoom.
   * The camera then keeps their zoom and pitch, and their turn as an angle
   * off the view's heading, while it moves on along the track.
   */
  private isViewAdjusted = false;
  private headingOffset = 0;
  /** What the player last put the camera at, to tell the user's gestures from it. */
  private lastSet: { zoom: number; pitch: number; bearing: number } | null = null;
  private readonly listening = new AbortController();
  /** The pointers down on the map: where each started, and whether it is a mouse's turn or tilt (right button, or Alt). */
  private readonly pointers = new Map<number, { x: number; y: number; looks: boolean }>();
  /**
   * Whether the gesture under way is a look: it has had two pointers, or a
   * mouse's turn or tilt. It stays one until every pointer has lifted, so the
   * finger left down when a pinch's other one lifts first is not a pan.
   */
  private gestureLooks = false;
  /**
   * Until when the user is turning or tilting, in performance.now()
   * milliseconds. The library eases those toward a target over a few frames,
   * an animation a jump would cancel: meanwhile the player moves only the
   * camera's centre and leaves it the angles.
   */
  private lookingUntil = 0;
  /**
   * Whether the user is dragging the map while it plays: a peek. The camera
   * stays where the drag puts it while the route plays on; when the drag
   * ends, it glides back onto the track from there.
   */
  private isPeeking = false;
  /** How far the camera's centre is off the track, in degrees, closing to nothing after a peek. */
  private centerOffset = { latitude: 0, longitude: 0 };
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
    /** The map's element, whose pointers tell a peek (a drag) from a look (a turn, a tilt, a pinch). */
    container: HTMLElement,
  ) {
    this.pace = defaultPace(route);
    this.heading = cameraPath.headingAt(0);
    // While paused, any gesture leaves the camera to the user. While playing,
    // none pauses: a turn, a tilt or a zoom adjusts the view, and a drag peeks
    // away from the track, while the route plays on.
    this.interactionToken = map.camera.addUserInteractionObserver(() => {
      if (this.isPlaying) return;
      this.hasCamera = false;
      this.userMovedCamera = true;
      this.notify();
    });
    const options = { capture: true, signal: this.listening.signal };
    container.addEventListener(
      "pointerdown",
      (event) => {
        const looks = event.pointerType === "mouse" && (event.button !== 0 || event.altKey);
        this.pointers.set(event.pointerId, { x: event.clientX, y: event.clientY, looks });
        // A turn or tilt with the mouse, or a second finger: a look, not a pan, for the rest of the gesture.
        if (looks || this.pointers.size >= 2) {
          this.gestureLooks = true;
          this.lookingUntil = Infinity;
        }
      },
      options,
    );
    container.addEventListener(
      "pointermove",
      (event) => {
        const pointer = this.pointers.get(event.pointerId);
        if (pointer === undefined || this.gestureLooks || !this.isPlaying || this.isPeeking) return;
        if (Math.hypot(event.clientX - pointer.x, event.clientY - pointer.y) >= PAN_DISTANCE) this.isPeeking = true;
      },
      options,
    );
    const lift = (event: PointerEvent) => {
      this.pointers.delete(event.pointerId);
      if (this.pointers.size === 0) {
        this.gestureLooks = false;
        if (this.isPeeking) this.endPeek();
      }
      if (this.lookingUntil === Infinity && ![...this.pointers.values()].some((pointer) => pointer.looks) && this.pointers.size < 2) {
        this.lookingUntil = performance.now() + LOOK_SETTLE;
      }
    };
    container.addEventListener("pointerup", lift, options);
    container.addEventListener("pointercancel", lift, options);
    this.moveMarker();
  }

  /** The drag is over: the camera glides back onto the track from where the user left it. */
  private endPeek(): void {
    this.isPeeking = false;
    const center = this.map.view.center;
    const at = this.cameraPath.at(this.distance);
    this.centerOffset = { latitude: center[1] - at.latitude, longitude: center[0] - at.longitude };
  }

  /** The camera's centre now: the track's place, off by what remains of a peek. */
  private cameraCenter(): { latitude: number; longitude: number } {
    const at = this.cameraPath.at(this.distance);
    return { latitude: at.latitude + this.centerOffset.latitude, longitude: at.longitude + this.centerOffset.longitude };
  }

  get state(): PlayerState {
    return {
      distance: this.distance,
      isPlaying: this.isPlaying,
      pace: this.pace,
      view: this.view,
      isViewAdjusted: this.isViewAdjusted,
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
    this.isPeeking = false;
    this.centerOffset = { latitude: 0, longitude: 0 };
    const generation = ++this.generation;
    this.aimAtView();
    // To the view first, from wherever the camera is: the overview, where the user took it, or the player's own place.
    const current = this.map.camera.currentCameraPosition();
    const target = VIEWS[this.view];
    const isClose = this.hasCamera && current !== null && Math.abs(current.zoom - target.zoom) < 0.5 && Math.abs(current.pitch - target.pitch) < 10 * degrees;
    this.map.camera.fly(this.cameraPosition(), CameraFlightOptions.make(isClose ? 0.4 : 3, "automatic", "direct"), (finished) => {
      if (generation !== this.generation) return;
      // Interrupted by a turn, a tilt or a zoom (a pan would have paused, superseding this): play on from there.
      this.hasCamera = true;
      this.drive();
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
    this.centerOffset = { latitude: 0, longitude: 0 };
    this.aimAtView();
    if (this.isPlaying && this.lastFrameTime === null) {
      // Still flying to the view: start driving from the new place at once.
      this.generation++;
      this.map.camera.cancelFlight();
      this.hasCamera = true;
      this.drive();
    }
    if (this.hasCamera) this.placeCamera();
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
    if (view === this.view && !this.isViewAdjusted) return;
    this.view = view;
    this.isViewAdjusted = false;
    this.headingOffset = 0;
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
    this.listening.abort();
    cancelAnimationFrame(this.frame);
    this.map.camera.removeUserInteractionObserver(this.interactionToken);
    if (this.isPlaying) this.map.camera.cancelFlight();
  }

  /** Puts the player at a distance, and the recorded time at the time the track got there. */
  private setDistance(distance: number): void {
    this.distance = Math.min(Math.max(distance, 0), this.route.length);
    this.elapsed = this.route.elapsedAt(this.distance);
  }

  /** The heading the view looks along at the place: the way ahead, or north from above, turned by the user's offset. */
  private targetHeading(): number {
    return (this.view === "chase" ? this.cameraPath.headingAt(this.distance) : 0) + this.headingOffset;
  }

  /** The camera's angles and zoom set to the view's at once, for a jump or a flight. */
  private aimAtView(): void {
    this.heading = this.targetHeading();
    if (!this.isViewAdjusted) {
      this.zoom = VIEWS[this.view].zoom;
      this.pitch = VIEWS[this.view].pitch;
    }
  }

  /**
   * Takes in what the user's gestures changed since the player last placed
   * the camera: a zoom, a tilt or a turn becomes the user's own framing.
   * The centre is the player's: the camera stays on the track.
   */
  private adoptGestures(): void {
    const last = this.lastSet;
    if (last === null) return;
    const view = this.map.view;
    const turned = angleDifference(last.bearing, view.bearing);
    const changed = Math.abs(view.zoom - last.zoom) > 1e-6 || Math.abs(view.pitch - last.pitch) > 1e-6 || Math.abs(turned) > 1e-6;
    if (!changed) return;
    this.zoom = view.zoom;
    this.pitch = view.pitch;
    // The bearing turns the map: the user's turn of the bearing is minus a turn of the heading.
    this.heading -= turned;
    this.headingOffset -= turned;
    if (!this.isViewAdjusted) {
      this.isViewAdjusted = true;
      this.notify();
    }
  }

  private cameraPosition(): ImmersiveMapCameraPosition {
    const at = this.cameraCenter();
    // The map's bearing turns the map: a heading up the screen is minus the heading.
    return ImmersiveMapCameraPosition.make(at.latitude, at.longitude, this.zoom, -this.heading, this.pitch);
  }

  /** Puts the camera at the player's place, and remembers it to tell the user's gestures from it next frame. */
  private placeCamera(): void {
    const position = this.cameraPosition();
    this.map.camera.jump(position);
    // Read back: the camera may clamp what it is given, which is not a gesture.
    const view = this.map.view;
    this.lastSet = { zoom: view.zoom, pitch: view.pitch, bearing: view.bearing };
  }

  /** Moves the camera along the way, one frame at a time, until the end or a pause. */
  private drive(): void {
    this.lastFrameTime = null;
    // The flight may have been turned or zoomed by the user on the way down: start from where it is.
    const view = this.map.view;
    this.lastSet = { zoom: view.zoom, pitch: view.pitch, bearing: view.bearing };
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
    if (this.isPeeking) {
      // The user is dragging the map: the camera is theirs, and the marker plays on.
      const view = this.map.view;
      this.lastSet = { zoom: view.zoom, pitch: view.pitch, bearing: view.bearing };
      this.moveMarker();
      this.notify();
      this.frame = requestAnimationFrame(this.step);
      return;
    }
    const back = 0.5 ** (seconds / RETURN_HALF_LIFE);
    this.centerOffset = { latitude: this.centerOffset.latitude * back, longitude: this.centerOffset.longitude * back };
    this.adoptGestures();
    if (time < this.lookingUntil) {
      // The user is turning or tilting: only the centre moves on, and the angles are theirs.
      const at = this.cameraCenter();
      this.map.view = { center: [at.longitude, at.latitude] };
      const view = this.map.view;
      this.lastSet = { zoom: view.zoom, pitch: view.pitch, bearing: view.bearing };
      this.moveMarker();
      this.notify();
      this.frame = requestAnimationFrame(this.step);
      return;
    }
    const turn = 1 - 0.5 ** (seconds / TURN_HALF_LIFE);
    this.heading += angleDifference(this.heading, this.targetHeading()) * turn;
    if (!this.isViewAdjusted) {
      const settle = 1 - 0.5 ** (seconds / VIEW_HALF_LIFE);
      const view = VIEWS[this.view];
      this.zoom += (view.zoom - this.zoom) * settle;
      this.pitch += (view.pitch - this.pitch) * settle;
    }
    this.placeCamera();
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
