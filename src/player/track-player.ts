// Playing the route: the camera following the track from the street or from
// above, with play, pause, seek, the pace and the view.
//
// The player drives the camera itself, one `camera.jump` a frame (the way
// the library supports an app driving the camera), rather than with
// `camera.follow`. The follow's course is the heading over a sample of the
// path every 0.25 degrees of arc, about 28 km: on a track shorter than that
// it points across the whole track, not along the street. Driving it here
// also keeps the player's distance exact rather than estimated by a clock.

import { CameraFlightOptions, ImmersiveMapCameraPosition, type ImmersiveMap, type ImmersiveMapRouteVideoFrame } from "@artembobkin/immersive-map";
import { MARKER_PIN_ID } from "../map/track-layer.ts";
import type { CameraPath, Route } from "../track/route.ts";
import { advancePlace, angleDifference, BASE_SPEED, cameraCenter, type Drive, type DriveRules, easeCamera, type Pace, placeAt, secondsToEnd, targetHeading } from "./drive.ts";

export { BASE_SPEED, type Pace };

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

/** The multiples of [BASE_SPEED] the fixed pace offers. */
export const FIXED_SPEEDS = [0.25, 0.5, 1, 2, 4] as const;
/** The multiples of real time the recorded pace offers: a 2-hour hike in 4, 2, 1 or ½ minutes. */
export const RECORDED_SPEEDS = [30, 60, 120, 300] as const;

/** The pace a route starts with: its own when it has times. */
export function defaultPace(route: Route): Pace {
  return route.elapsed === null ? { kind: "fixed", multiple: 1 } : { kind: "recorded", multiple: 60 };
}

/** A frame longer than this, in seconds (a background tab), moves no further than this. */
const MAXIMUM_FRAME_TIME = 0.1;
/** How far one pointer moves, in CSS pixels, before its drag is a pan: a peek away from the track. */
const PAN_DISTANCE = 10;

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

/** A video of the route from the marker to the end: how long it plays, and the camera and the marker at each moment. */
export interface RouteVideoPlan {
  readonly duration: number;
  /** Called with increasing times from 0, as the video's frames are made. */
  readonly sample: (seconds: number) => ImmersiveMapRouteVideoFrame;
}

export class TrackPlayer {
  /** Where the player is and how its camera stands (`drive.ts`): the place, the recorded time, the heading, the zoom, the pitch, a peek's offset. */
  private readonly now: Drive = { distance: 0, elapsed: 0, heading: 0, zoom: VIEWS.chase.zoom, pitch: VIEWS.chase.pitch, centerOffset: { latitude: 0, longitude: 0 } };
  private get distance(): number {
    return this.now.distance;
  }
  private set distance(distance: number) {
    this.now.distance = distance;
  }
  private get elapsed(): number {
    return this.now.elapsed;
  }
  private set elapsed(elapsed: number) {
    this.now.elapsed = elapsed;
  }
  private get heading(): number {
    return this.now.heading;
  }
  private set heading(heading: number) {
    this.now.heading = heading;
  }
  private get zoom(): number {
    return this.now.zoom;
  }
  private set zoom(zoom: number) {
    this.now.zoom = zoom;
  }
  private get pitch(): number {
    return this.now.pitch;
  }
  private set pitch(pitch: number) {
    this.now.pitch = pitch;
  }
  private get centerOffset(): { latitude: number; longitude: number } {
    return this.now.centerOffset;
  }
  private set centerOffset(offset: { latitude: number; longitude: number }) {
    this.now.centerOffset = offset;
  }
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
  /** The pointers down on the map, each by where it started. */
  private readonly pointers = new Map<number, { x: number; y: number }>();
  /**
   * Whether the gesture under way is a look: it has had two pointers, or a
   * mouse's turn or tilt. It stays one until every pointer has lifted, so the
   * finger left down when a pinch's other one lifts first is not a pan.
   */
  private gestureLooks = false;
  /**
   * Whether the user is dragging the map while it plays: a peek. The camera
   * stays where the drag puts it while the route plays on; when the drag
   * ends, it glides back onto the track from there.
   */
  private isPeeking = false;
  private hasCamera = false;
  private userMovedCamera = false;
  /** Bumped by every command, so a superseded flight's completion is ignored. */
  private generation = 0;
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
        this.pointers.set(event.pointerId, { x: event.clientX, y: event.clientY });
        // A turn or tilt with the mouse, or a second finger: a look, not a pan, for the rest of the gesture.
        if (looks || this.pointers.size >= 2) this.gestureLooks = true;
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

  /** What a step of the drive goes by now (`drive.ts`). */
  private get rules(): DriveRules {
    const view = VIEWS[this.view];
    return { route: this.route, cameraPath: this.cameraPath, pace: this.pace, followsCourse: this.view === "chase", zoom: view.zoom, pitch: view.pitch, isViewAdjusted: this.isViewAdjusted, headingOffset: this.headingOffset };
  }

  /**
   * The route video from the marker to the end, at the pace and in the view
   * the player has: a copy of the drive, stepped at each of the video's
   * frame times as a frame of play steps it. It starts as play does once its
   * flight has landed: on the track, aimed along the view. Null at the end.
   */
  routeVideo(): RouteVideoPlan | null {
    const rules = this.rules;
    const drive: Drive = { ...this.now, centerOffset: { latitude: 0, longitude: 0 } };
    if (drive.distance >= this.route.length - 1) placeAt(drive, this.route, 0);
    drive.heading = targetHeading(drive, rules);
    if (!rules.isViewAdjusted) {
      drive.zoom = rules.zoom;
      drive.pitch = rules.pitch;
    }
    const duration = secondsToEnd(drive, rules);
    if (!(duration > 0)) return null;
    let last = 0;
    return {
      duration,
      sample: (seconds) => {
        const step = Math.max(0, seconds - last);
        last = seconds;
        if (step > 0) {
          advancePlace(drive, rules, step);
          easeCamera(drive, rules, step);
        }
        const at = cameraCenter(drive, rules);
        const marker = this.route.pointAt(drive.distance);
        return {
          position: ImmersiveMapCameraPosition.make(at.latitude, at.longitude, drive.zoom, -drive.heading, drive.pitch),
          pins: [{ id: MARKER_PIN_ID, coordinate: { latitude: marker.latitude, longitude: marker.longitude } }],
        };
      },
    };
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
    placeAt(this.now, this.route, distance);
  }

  /** The heading the view looks along at the place: the way ahead, or north from above, turned by the user's offset. */
  private targetHeading(): number {
    return targetHeading(this.now, this.rules);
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
    const at = cameraCenter(this.now, this.rules);
    // The map's bearing turns the map: a heading up the screen is minus the heading.
    return ImmersiveMapCameraPosition.make(at.latitude, at.longitude, this.zoom, -this.heading, this.pitch);
  }

  /**
   * Puts the camera at the player's place, and remembers it to tell the
   * user's gestures from it next frame. A turn, tilt or zoom under way, or
   * the library's easing after one, keeps the user's value for that part of
   * the camera (`yieldsToGestures`), and the next frame takes it in.
   */
  private placeCamera(): void {
    const position = this.cameraPosition();
    this.map.camera.jump(position, { yieldsToGestures: true });
    // Read back: the camera may clamp what it is given, and a gesture may keep its own part of it.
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
    advancePlace(this.now, this.rules, seconds);
    if (this.isPeeking) {
      // The user is dragging the map: the camera is theirs, and the marker plays on.
      const view = this.map.view;
      this.lastSet = { zoom: view.zoom, pitch: view.pitch, bearing: view.bearing };
      this.moveMarker();
      this.notify();
      this.frame = requestAnimationFrame(this.step);
      return;
    }
    // The user's turn, tilt or zoom since the last frame first: the easing then goes by their framing.
    this.adoptGestures();
    easeCamera(this.now, this.rules, seconds);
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
