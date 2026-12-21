import { CameraFlightOptions, ImmersiveMap, ImmersiveMapCameraPosition, ImmersiveMapSettings, dayStyleFile, nightStyleFile } from "@artembobkin/immersive-map";
import { showTrack as drawTrack, showHoverPin } from "./map/track-layer.ts";
import { TrackPlayer } from "./player/track-player.ts";
import { type Viewport, fitBounds } from "./track/fit-bounds.ts";
import { CameraPath, Route } from "./track/route.ts";
import { type Track, trackStats } from "./track/track.ts";
import { installAbout } from "./ui/about.ts";
import { ElevationProfile } from "./ui/elevation-profile.ts";
import { PlayerBar } from "./ui/player-bar.ts";
import { renderStats } from "./ui/stats-panel.ts";
import { lastFile, rememberFile } from "./ui/last-file.ts";
import { RouteRecorder, recordingType, saveVideo } from "./ui/route-recorder.ts";
import { RouteVideoExporter, canExportRouteVideo, videoSize } from "./ui/route-video.ts";
import { installTrackLoader, loadGpxText } from "./ui/track-loader.ts";

installAbout(document.getElementById("about-open") as HTMLButtonElement, document.getElementById("about") as HTMLDialogElement);

const hud = document.getElementById("hud")!;
const message = document.getElementById("message")!;
const stats = document.getElementById("stats")!;
const degrees = Math.PI / 180;
/** The bird's-eye view over a whole track: tilted enough to show the relief, not so much the far end shrinks away. */
const BIRD_VIEW_PITCH = 40 * degrees;
/** Tilting shows the near half larger than from above: this much farther out keeps it on screen. */
const BIRD_VIEW_ZOOM_OUT = 0.6;

function showFatalError(text: string): void {
  const error = document.getElementById("error")!;
  error.textContent = text;
  error.style.display = "grid";
}

function showMessage(text: string | null): void {
  message.textContent = text ?? "";
  message.hidden = text === null;
}

/**
 * A style file's settings as the app wants them: the relief raised, as it
 * raises hiking tracks' mountains in the bird's-eye view, and the tilt drag
 * the way Google Maps has it (fingers or mouse pulled up tilt the map, down
 * levels it), at the file's own speed.
 */
function appSettings(styleFile: typeof dayStyleFile): ImmersiveMapSettings {
  const settings = ImmersiveMapSettings.fromStyleFile(styleFile);
  return settings
    .groundRelief({ isEnabled: true })
    .tiltGestureSensitivity(-Math.abs(settings.camera.tiltGestureSensitivity));
}

/** The day and the night: the two style files the library ships, each the whole of the map's settings. */
const styles = {
  day: appSettings(dayStyleFile),
  night: appSettings(nightStyleFile),
};

let map: ImmersiveMap;
try {
  map = await ImmersiveMap.create({
    container: document.getElementById("map")!,
    settings: styles.day,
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
let trackFileName = "";
const recorder = new RouteRecorder(map.canvas, document.getElementById("map")!, (listener) => map.onFrame(listener));
/** The video made offline where the browser can (`route-video.ts`); the screen recorded where not. */
const exporter = canExportRouteVideo() ? new RouteVideoExporter(map) : null;
const recordButton = document.getElementById("record") as HTMLButtonElement;
const nightButton = document.getElementById("night") as HTMLButtonElement;
const reopenButton = document.getElementById("reopen") as HTMLButtonElement;

/**
 * Night: the library's night style file; again for the day's. Until the
 * map has drawn the new file with nothing left on its way, the button says
 * so and waits, as a second press would only start the change over. Since
 * 0.15 that is the first frame after the change.
 */
nightButton.addEventListener("click", () => {
  if (nightButton.disabled) return;
  const isNight = nightButton.getAttribute("aria-pressed") !== "true";
  map.settings = isNight ? styles.night : styles.day;
  nightButton.setAttribute("aria-pressed", String(isNight));
  nightButton.disabled = true;
  nightButton.textContent = isNight ? "☾ Switching to night…" : "☀ Switching to day…";
  const done = () => {
    stopListening();
    clearTimeout(giveUp);
    nightButton.disabled = false;
    nightButton.textContent = isNight ? "☀ Day" : "☾ Night";
  };
  // Settled: a frame of the new settings (the setter applies them at once)
  // with no tiles, terrain, layers or models still on their way.
  const stopListening = map.onFrame((frame) => {
    const pending = frame.loadingTiles + frame.pendingTerrainTiles + frame.pendingLayerMeshes + frame.pendingSceneModelMeshes;
    if (frame.renderedTiles > 0 && pending === 0) done();
  });
  // A map that never settles (no network) still gets its button back.
  const giveUp = setTimeout(done, 30_000);
});

/** The offline video of the route from the marker to the end: the button shows its progress, and a second press cancels it. */
async function exportVideo(): Promise<void> {
  const plan = player?.routeVideo() ?? null;
  if (exporter === null || plan === null) return;
  const name = trackFileName;
  showMessage(null);
  recordButton.setAttribute("aria-pressed", "true");
  recordButton.textContent = "■ Cancel · preparing";
  try {
    const video = await exporter.export(plan, videoSize(map.canvas.clientWidth, map.canvas.clientHeight), (progress) => {
      if (!exporter.isExporting) return;
      const percent = Math.floor(progress.fractionCompleted * 100);
      recordButton.textContent = progress.phase === "preparing" ? "■ Cancel · preparing" : progress.phase === "finishing" ? "■ Cancel · finishing" : `■ Cancel · ${percent}%`;
    });
    if (video !== null && video.size > 0) saveVideo(video, name);
  } catch (error) {
    showMessage(`The video could not be made: ${error instanceof Error ? error.message : String(error)}`);
  } finally {
    recordButton.setAttribute("aria-pressed", "false");
    recordButton.textContent = "● Record";
  }
}

/** Recording plays the route from the marker and stops with it: at the end, a pause, or a second press. */
async function stopRecording(): Promise<void> {
  recordButton.setAttribute("aria-pressed", "false");
  recordButton.textContent = "● Record";
  const video = await recorder.stop();
  if (video !== null && video.size > 0) saveVideo(video, trackFileName);
}
recordButton.addEventListener("click", () => {
  if (exporter !== null) {
    if (exporter.isExporting) exporter.cancel();
    else void exportVideo();
    return;
  }
  if (recorder.isRecording) {
    player?.pause();
    void stopRecording();
    return;
  }
  if (player === null || !recorder.start()) return;
  recordButton.setAttribute("aria-pressed", "true");
  recordButton.textContent = "■ Stop";
  player.play();
});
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
  drawTrack(map, track);
  route = new Route(track);
  if (recorder.isRecording) void stopRecording();
  if (exporter?.isExporting) exporter.cancel();
  trackFileName = fileName;
  player = new TrackPlayer(map, route, new CameraPath(route), (state) => {
    playerBar.update(state);
    profile.setPosition(state.distance);
    if (recorder.isRecording && !state.isPlaying) void stopRecording();
  }, document.getElementById("map")!);
  recordButton.hidden = exporter === null && recordingType() === null;
  recordButton.title = exporter !== null ? "Make a video of the route from the marker to the end, at the pace and in the view chosen" : "Play the route from the marker and save it as a video";
  playerBar.show(route);
  profile.show(route);
  playerBar.update(player.state);
  shownBounds = numbers.bounds;
  // The panels have their new sizes once they have been laid out.
  requestAnimationFrame(() => flyToOverview(4));
  Object.assign(window, { track, trackStats: numbers, player, route });
}

function onTrack(track: Track, fileName: string, text: string): void {
  showTrack(track, fileName);
  reopenButton.hidden = true;
  void rememberFile(fileName, text);
}

installTrackLoader({
  button: document.getElementById("open") as HTMLButtonElement,
  dropOverlay: document.getElementById("drop")!,
  onTrack,
  onError: showMessage,
});

// The file opened last time, kept in this browser: one press opens it again.
void lastFile().then((file) => {
  if (file === null || route !== null) return;
  reopenButton.textContent = `↺ Reopen ${file.name}`;
  reopenButton.hidden = false;
  reopenButton.onclick = () => loadGpxText({ onTrack, onError: showMessage }, file.name, file.text);
});

Object.assign(window, { map });
