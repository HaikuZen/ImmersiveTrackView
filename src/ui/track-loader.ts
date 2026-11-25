// Opening a GPX file: the "Open GPX" button, or a file dropped anywhere on the page.

import { GpxError, parseGpx } from "../gpx/parse-gpx.ts";
import type { Track } from "../track/track.ts";

export interface TrackLoaderOptions {
  readonly button: HTMLButtonElement;
  /** Shown while a file is dragged over the page. */
  readonly dropOverlay: HTMLElement;
  readonly onTrack: (track: Track, fileName: string, text: string) => void;
  readonly onError: (message: string) => void;
}

/** Larger files than this are refused before they are read, in bytes. */
const MAXIMUM_FILE_SIZE = 50 * 1024 * 1024;

/** Reads a GPX document's text: the track, or the error, to the loader's listeners. */
export function loadGpxText(options: Pick<TrackLoaderOptions, "onTrack" | "onError">, fileName: string, text: string): void {
  try {
    options.onTrack(parseGpx(text), fileName, text);
  } catch (error) {
    const reason = error instanceof GpxError ? error.message : `It could not be read (${error instanceof Error ? error.message : String(error)}).`;
    options.onError(`${fileName}: ${reason}`);
  }
}

export function installTrackLoader(options: TrackLoaderOptions): void {
  const input = document.createElement("input");
  input.type = "file";
  input.accept = ".gpx,application/gpx+xml";
  input.hidden = true;
  document.body.append(input);

  const load = async (file: File) => {
    if (file.size > MAXIMUM_FILE_SIZE) {
      options.onError(`${file.name} is too large (${(file.size / 1024 / 1024).toFixed(0)} MB, at most 50 MB).`);
      return;
    }
    let text: string;
    try {
      text = await file.text();
    } catch (error) {
      options.onError(`${file.name}: It could not be read (${error instanceof Error ? error.message : String(error)}).`);
      return;
    }
    loadGpxText(options, file.name, text);
  };

  options.button.addEventListener("click", () => input.click());
  input.addEventListener("change", () => {
    const file = input.files?.[0];
    // The same file picked again fires a change too.
    input.value = "";
    if (file) void load(file);
  });

  // Dragging over children fires enter and leave on each: count them to know when the file has left the page.
  let depth = 0;
  const carriesFiles = (event: DragEvent) => event.dataTransfer?.types.includes("Files") ?? false;
  window.addEventListener("dragenter", (event) => {
    if (!carriesFiles(event)) return;
    depth++;
    options.dropOverlay.hidden = false;
  });
  window.addEventListener("dragleave", (event) => {
    if (!carriesFiles(event)) return;
    depth = Math.max(0, depth - 1);
    if (depth === 0) options.dropOverlay.hidden = true;
  });
  window.addEventListener("dragover", (event) => {
    if (!carriesFiles(event)) return;
    event.preventDefault();
    event.dataTransfer!.dropEffect = "copy";
  });
  window.addEventListener("drop", (event) => {
    if (!carriesFiles(event)) return;
    event.preventDefault();
    depth = 0;
    options.dropOverlay.hidden = true;
    const file = event.dataTransfer?.files[0];
    if (file) void load(file);
  });
}
