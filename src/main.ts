import { CameraFlightOptions, ImmersiveMap, ImmersiveMapCameraPosition, ImmersiveMapSettings } from "@artembobkin/immersive-map";
import { showTrack as drawTrack, showHoverPin } from "./map/track-layer.ts";
import { TrackPlayer } from "./player/track-player.ts";
import { type Viewport, fitBounds } from "./track/fit-bounds.ts";
import { CameraPath, Route } from "./track/route.ts";
import { type Track, trackStats } from "./track/track.ts";
import { ElevationProfile } from "./ui/elevation-profile.ts";
import { PlayerBar } from "./ui/player-bar.ts";
import { renderStats } from "./ui/stats-panel.ts";
import { installTrackLoader } from "./ui/track-loader.ts";

const hud = document.getElementById("hud")!;
const message = document.getElementById("message")!;
const stats = document.getElementById("stats")!;
const degrees = Math.PI / 180;
/** The bird's-eye view over a whole track: tilted enough to show the relief, not so much the far end shrinks away. */
const BIRD_VIEW_PITCH = 40 * degrees;
/** Tilting shows the near half larger than from above: this much farther out keeps it on screen. */
const BIRD_VIEW_ZOOM_OUT = 0.6;
let loads = 0;

function showFatalError(text: string): void {
  const error = document.getElementById("error")!;
  error.textContent = text;
  error.style.display = "grid";
}

function showMessage(text: string | null): void {
  message.textContent = text ?? "";
  message.hidden = text === null;
}

let map: ImmersiveMap;
try {
  map = await ImmersiveMap.create({
    container: document.getElementById("map")!,
    settings: ImmersiveMapSettings.default
      // The relief raises hiking tracks' mountains in the bird's-eye view.
      .groundRelief({ isEnabled: true })
      // The published 0.2.2 defaults to -0.6, which turns the map against the
      // fingers on a touch screen (ImmersiveMapWeb PR #2 fixes the default).
      // Drop this once a release has the fix.
      .cameraSettings({ rotationGestureSensitivity: 0.6 }),
    // The Dolomites, until a track is loaded.
    camera: { center: [11.8468, 46.5405], zoom: 11, bearing: 0, pitch: 50 * degrees },
  });
} catch (error) {
  // ImmersiveMap.create rejects where WebGPU is missing, with a message that says so.
  showFatalError(`The map could not start: ${error instanceof Error ? error.message : String(error)}`);
  throw error;
}

map.onFrame(() => {
  const view = map.view;
  hud.textContent = `${view.center[1].toFixed(4)}, ${view.center[0].toFixed(4)}  z ${view.zoom.toFixed(1)}  pitch ${(view.pitch / degrees).toFixed(0)}°`;
});

/**
 * The screen the track has to fit in: all of it but the panels. The track
 * goes beside the side panel or below it, whichever leaves it more room (beside
 * on a wide screen, below on a tall one), and above the player bar.
 */
function freeViewport(): Viewport {
  const side = document.getElementById("side")!.getBoundingClientRect();
  const { innerWidth: width, innerHeight: height } = window;
  const bar = document.getElementById("player")!;
  const bottom = bar.hidden ? 0 : height - bar.getBoundingClientRect().top;
  const beside = (side.left - 0) * (height - bottom);
  const below = width * Math.max(0, height - bottom - side.bottom);
  const inset = below > beside ? { top: side.bottom, bottom } : { right: width - side.left, bottom };
  // Room for the pins, which stand out beyond the track, and for the tilt, which widens the near side.
  return { width, height, inset, padding: 64 };
}

let player: TrackPlayer | null = null;
let route: Route | null = null;
let shownBounds: ReturnType<typeof trackStats>["bounds"] | null = null;

const playerBar = new PlayerBar(document.getElementById("player")!, {
  onPlay: () => player?.play(),
  onPause: () => player?.pause(),
  onSeek: (distance) => player?.seek(distance),
  onPace: (pace) => player?.setPace(pace),
  onOverview: () => {
    player?.releaseCamera();
    flyToOverview(2.5);
  },
  onView: (view) => player?.setView(view),
  onPlayFromHere: () => player?.playFromHere(),
});

const profile = new ElevationProfile(document.getElementById("profile") as HTMLCanvasElement, document.getElementById("profile-tip")!, {
  onSeek: (distance) => player?.seek(distance),
  onHover: (distance) => showHoverPin(map, distance === null || route === null ? null : route.pointAt(distance)),
});

// A tap on the track: the player goes to the place tapped (the camera with it, if the player has it).
map.onLayerTap((event) => {
  if (event.layer.source === "track" && route !== null) player?.seek(route.nearestDistance(event.coordinate));
});

/** The bird's-eye view over the whole track, in the part of the screen the panels leave free. */
function flyToOverview(duration: number): void {
  if (shownBounds === null) return;
  const fitted = fitBounds(shownBounds, freeViewport());
  const birdView = ImmersiveMapCameraPosition.make(fitted.latitude, fitted.longitude, fitted.zoom - BIRD_VIEW_ZOOM_OUT, 0, BIRD_VIEW_PITCH);
  map.camera.fly(birdView, CameraFlightOptions.make(duration, "automatic", "overviewFirst"));
}

function showTrack(track: Track, fileName: string): void {
  showMessage(null);
  const numbers = trackStats(track);
  renderStats(stats, track, numbers, fileName);
  player?.dispose();
  drawTrack(map, track, `${++loads}:${fileName}`);
  route = new Route(track);
  player = new TrackPlayer(map, route, new CameraPath(route), (state) => {
    playerBar.update(state);
    profile.setPosition(state.distance);
  });
  playerBar.show(route);
  profile.show(route);
  playerBar.update(player.state);
  shownBounds = numbers.bounds;
  // The panels have their new sizes once they have been laid out.
  requestAnimationFrame(() => flyToOverview(4));
  Object.assign(window, { track, trackStats: numbers, player, route });
}

installTrackLoader({
  button: document.getElementById("open") as HTMLButtonElement,
  dropOverlay: document.getElementById("drop")!,
  onTrack: showTrack,
  onError: showMessage,
});

Object.assign(window, { map });
