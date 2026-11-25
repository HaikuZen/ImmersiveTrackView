import { CameraFlightOptions, ImmersiveMap, ImmersiveMapCameraPosition, ImmersiveMapSettings } from "@artembobkin/immersive-map";
import { type Track, trackStats } from "./track/track.ts";
import { renderStats } from "./ui/stats-panel.ts";
import { installTrackLoader } from "./ui/track-loader.ts";

const hud = document.getElementById("hud")!;
const message = document.getElementById("message")!;
const stats = document.getElementById("stats")!;
const degrees = Math.PI / 180;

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

function showTrack(track: Track, fileName: string): void {
  showMessage(null);
  const numbers = trackStats(track);
  renderStats(stats, track, numbers, fileName);
  // Until phase 3 draws the track and fits it to the view: over its middle, from above.
  const { south, west, north, east } = numbers.bounds;
  map.camera.fly(ImmersiveMapCameraPosition.make((south + north) / 2, (west + east) / 2, 12, 0, 40 * degrees), CameraFlightOptions.make(3, "automatic", "overviewFirst"));
  Object.assign(window, { track, trackStats: numbers });
}

installTrackLoader({
  button: document.getElementById("open") as HTMLButtonElement,
  dropOverlay: document.getElementById("drop")!,
  onTrack: showTrack,
  onError: showMessage,
});

Object.assign(window, { map });
