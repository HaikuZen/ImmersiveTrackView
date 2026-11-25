// A video of the route as it plays: the map's canvas recorded in real time
// with the browser's MediaRecorder, as MP4 where the browser writes it and
// WebM otherwise.
//
// The library's ImmersiveMapTourVideoRecorder records a camera tour, flights
// between fixed shots, each eased in and out: a route cut into shots would
// surge and stop at every one, and it cannot follow the player's camera,
// which is driven frame by frame. Recording the canvas keeps exactly what the
// screen shows. The pins are drawn by the map, so they are in it; the HTML
// panels are not.
//
// The data's licences ask for their credit wherever the map is shown, a
// video included, and the badge is HTML. So the recording is of a second
// canvas: each frame, the map's picture and, in its bottom right corner,
// the credit line the map's badge shows at that moment (Mapterhorn only
// while the relief stands, as on screen).
//
// The copy is made in the map's frame listener, which runs right after the
// map has drawn: a WebGPU canvas reads back as transparent outside the frame
// it was drawn in, so a copy on a timer of its own records black.

/** The containers and codecs tried, best first. */
const TYPES = ["video/mp4;codecs=avc1.640028", "video/mp4", "video/webm;codecs=vp9", "video/webm;codecs=vp8", "video/webm"];

export function recordingType(): string | null {
  if (typeof MediaRecorder === "undefined") return null;
  return TYPES.find((type) => MediaRecorder.isTypeSupported(type)) ?? null;
}

/** The credit line the map's attribution badge shows now, its links' texts. */
function currentCredit(container: HTMLElement): string {
  const badge = container.querySelector<HTMLElement>("[data-immersive-map-attribution]");
  return badge?.innerText.replace(/\s+/g, " ").trim() ?? "© OpenStreetMap";
}

export class RouteRecorder {
  private recorder: MediaRecorder | null = null;
  private chunks: Blob[] = [];
  private stopComposing: (() => void) | null = null;

  constructor(
    private readonly canvas: HTMLCanvasElement,
    /** The map's element, which holds its attribution badge. */
    private readonly container: HTMLElement,
    /** Listens to the map's drawn frames (`map.onFrame`), returning what stops listening. */
    private readonly onMapFrame: (listener: () => void) => () => void,
  ) {}

  /** Copies each frame the map draws and writes the credit over it, while recording. */
  private compose(target: HTMLCanvasElement): void {
    const context = target.getContext("2d")!;
    target.width = this.canvas.width;
    target.height = this.canvas.height;
    const draw = () => {
      if (target.width !== this.canvas.width || target.height !== this.canvas.height) {
        target.width = this.canvas.width;
        target.height = this.canvas.height;
      }
      context.drawImage(this.canvas, 0, 0);
      const scale = this.canvas.width / Math.max(1, this.canvas.clientWidth);
      const credit = currentCredit(this.container);
      context.font = `${Math.round(12 * scale)}px system-ui, sans-serif`;
      const padding = Math.round(5 * scale);
      const width = context.measureText(credit).width + 2 * padding;
      const height = Math.round(20 * scale);
      context.fillStyle = "rgb(255 255 255 / 0.75)";
      context.fillRect(target.width - width, target.height - height, width, height);
      context.fillStyle = "#222";
      context.textBaseline = "middle";
      context.fillText(credit, target.width - width + padding, target.height - height / 2);
    };
    this.stopComposing = this.onMapFrame(draw);
  }

  get isRecording(): boolean {
    return this.recorder !== null;
  }

  /** Starts recording; false when this browser records no video. */
  start(): boolean {
    const type = recordingType();
    if (type === null || this.recorder !== null) return false;
    const composite = document.createElement("canvas");
    this.compose(composite);
    const stream = composite.captureStream(60);
    this.chunks = [];
    const recorder = new MediaRecorder(stream, { mimeType: type, videoBitsPerSecond: 16_000_000 });
    recorder.ondataavailable = (event) => {
      if (event.data.size > 0) this.chunks.push(event.data);
    };
    // In pieces of a second, so a long recording is not one buffer at the end.
    recorder.start(1000);
    this.recorder = recorder;
    return true;
  }

  /** Stops and gives the video, or null when nothing was recording. */
  stop(): Promise<Blob | null> {
    const recorder = this.recorder;
    if (recorder === null) return Promise.resolve(null);
    this.recorder = null;
    this.stopComposing?.();
    this.stopComposing = null;
    return new Promise((resolve) => {
      recorder.onstop = () => {
        for (const track of recorder.stream.getTracks()) track.stop();
        resolve(new Blob(this.chunks, { type: recorder.mimeType }));
        this.chunks = [];
      };
      recorder.stop();
    });
  }
}

/** Hands the video to the user as a download named after the track. */
export function saveVideo(video: Blob, trackName: string): void {
  const extension = video.type.startsWith("video/mp4") ? "mp4" : "webm";
  const base = trackName.replace(/\.gpx$/i, "").replace(/[^\p{L}\p{N} _-]+/gu, "").trim() || "track";
  const url = URL.createObjectURL(video);
  const link = Object.assign(document.createElement("a"), { href: url, download: `${base}.${extension}` });
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
}
