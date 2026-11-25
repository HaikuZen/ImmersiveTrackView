import { CameraFlightOptions, ImmersiveMap, ImmersiveMapCameraPosition, ImmersiveMapSettings } from "@artembobkin/immersive-map";
import { showTrack as drawTrack } from "./map/track-layer.ts";
import { type Viewport, fitBounds } from "./track/fit-bounds.ts";
import { type Track, trackStats } from "./track/track.ts";
import { renderStats } from "./ui/stats-panel.ts";
import { installTrackLoader } from "./ui/track-loader.ts";

const hud = document.getElementById("hud")!;
const message = document.getElementById("message")!;
const stats = document.getElementById("stats")!;
const degrees = Math.PI / 180;
/** The bird's-eye view over a whole track: tilted enough to show the relief, not so much the far end shrinks away. */
const BIRD_VIEW_PITCH = 40 * degrees;
/** Tilting shows the near half larger than from above: this much farther out keeps it on screen. */
const BIRD_VIEW_ZOOM_OUT = 0.4;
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
 * The screen the track has to fit in: all of it but the side panel, which
 * stands on the right on a wide screen and across the top on a narrow one.
 */
function freeViewport(): Viewport {
  const side = document.getElementById("side")!.getBoundingClientRect();
  const { innerWidth: width, innerHeight: height } = window;
  const inset = side.width > width / 2 ? { top: side.bottom } : { right: width - side.left };
  return { width, height, inset, padding: 48 };
}

function showTrack(track: Track, fileName: string): void {
  showMessage(null);
  const numbers = trackStats(track);
  renderStats(stats, track, numbers, fileName);
  drawTrack(map, track, `${++loads}:${fileName}`);
  // The panel has its new size once it has been laid out.
  requestAnimationFrame(() => {
    const fitted = fitBounds(numbers.bounds, freeViewport());
    const birdView = ImmersiveMapCameraPosition.make(fitted.latitude, fitted.longitude, fitted.zoom - BIRD_VIEW_ZOOM_OUT, 0, BIRD_VIEW_PITCH);
    map.camera.fly(birdView, CameraFlightOptions.make(4, "automatic", "overviewFirst"));
  });
  Object.assign(window, { track, trackStats: numbers });
}

installTrackLoader({
  button: document.getElementById("open") as HTMLButtonElement,
  dropOverlay: document.getElementById("drop")!,
  onTrack: showTrack,
  onError: showMessage,
});

Object.assign(window, { map });
