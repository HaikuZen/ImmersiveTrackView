import { ImmersiveMap, ImmersiveMapSettings } from "@artembobkin/immersive-map";

const hud = document.getElementById("hud")!;
const degrees = Math.PI / 180;

function showError(message: string): void {
  const error = document.getElementById("error")!;
  error.textContent = message;
  error.style.display = "grid";
  hud.style.display = "none";
}

try {
  const map = await ImmersiveMap.create({
    container: document.getElementById("map")!,
    // The relief raises hiking tracks' mountains in the bird's-eye view.
    settings: ImmersiveMapSettings.default
      .groundRelief({ isEnabled: true })
      // The published 0.2.2 defaults to -0.6, which turns the map against the
      // fingers on a touch screen (ImmersiveMapWeb PR #2 fixes the default).
      // Drop this once a release has the fix.
      .cameraSettings({ rotationGestureSensitivity: 0.6 }),
    // The Dolomites, until a track is loaded.
    camera: { center: [11.8468, 46.5405], zoom: 11, bearing: 0, pitch: 50 * degrees },
  });
  map.onFrame(() => {
    const view = map.view;
    hud.textContent = `${view.center[1].toFixed(4)}, ${view.center[0].toFixed(4)}  z ${view.zoom.toFixed(1)}  pitch ${(view.pitch / degrees).toFixed(0)}°`;
  });
  Object.assign(window, { map });
} catch (error) {
  // ImmersiveMap.create rejects where WebGPU is missing, with a message that says so.
  showError(`The map could not start: ${error instanceof Error ? error.message : String(error)}`);
}
