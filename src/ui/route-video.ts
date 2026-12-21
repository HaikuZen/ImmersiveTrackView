// The route video, made offline by the library (`exportRoute`, 0.17.2): a
// second map, off screen, draws the route frame by frame at the video's own
// frame times, each frame waiting for its tiles, and the browser's encoder
// writes them to an MP4. Nothing on screen has to keep up: a slow phone, a
// stall or a tile late to load leaves no mark in the video, and the map on
// screen stays free to use while it is made. The library draws the data's
// credits into the video.
//
// The camera and the marker come from the player (`TrackPlayer.routeVideo`),
// which steps a copy of its own drive at each frame time, so the video moves
// as playing does. The track's line is a layer, which the export takes as it
// is at the start.
//
// Where the browser has no WebCodecs, the app records the screen instead
// (`route-recorder.ts`).

import { ImmersiveMapTourVideoRecorder, ImmersiveMapVideoExportError, type ImmersiveMap, type ImmersiveMapVideoCodec, type ImmersiveMapVideoExportProgress } from "@artembobkin/immersive-map";
import type { RouteVideoPlan } from "../player/track-player.ts";

/** The video's frame rate. */
const FRAMES_PER_SECOND = 30;
/** The codecs tried, the most widely played first. */
const CODECS: readonly ImmersiveMapVideoCodec[] = ["h264", "hevc", "av1"];

/** Whether this browser can make the video offline. */
export function canExportRouteVideo(): boolean {
  return typeof VideoEncoder !== "undefined";
}

/** The video's size: 1080p, upright when the screen is. */
export function videoSize(screenWidth: number, screenHeight: number): { width: number; height: number } {
  return screenHeight > screenWidth ? { width: 1080, height: 1920 } : { width: 1920, height: 1080 };
}

export class RouteVideoExporter {
  private readonly recorder = new ImmersiveMapTourVideoRecorder();
  private running = false;

  constructor(map: ImmersiveMap) {
    map.tourVideoRecorder = this.recorder;
  }

  get isExporting(): boolean {
    return this.running;
  }

  /**
   * Makes the video of `plan` at `size`, telling its progress. Resolves
   * with the MP4, or null when it was cancelled.
   */
  async export(plan: RouteVideoPlan, size: { width: number; height: number }, onProgress: (progress: ImmersiveMapVideoExportProgress) => void): Promise<Blob | null> {
    if (this.running) return null;
    this.running = true;
    try {
      const wanted = { ...size, framesPerSecond: FRAMES_PER_SECOND };
      const supported = await ImmersiveMapTourVideoRecorder.supportedCodecs(wanted);
      const codec = CODECS.find((candidate) => supported.includes(candidate));
      if (codec === undefined) throw new ImmersiveMapVideoExportError("codecUnsupported", `none of ${CODECS.join(", ")} at ${size.width}×${size.height}`);
      this.recorder.onProgress = onProgress;
      return await this.recorder.exportRoute({ duration: plan.duration, sample: plan.sample, configuration: { ...wanted, codec } });
    } catch (error) {
      if (error instanceof ImmersiveMapVideoExportError && error.code === "cancelled") return null;
      throw error;
    } finally {
      this.recorder.onProgress = null;
      this.running = false;
    }
  }

  /** Stops the video being made; its `export` resolves with null. */
  cancel(): void {
    this.recorder.cancel();
  }
}
