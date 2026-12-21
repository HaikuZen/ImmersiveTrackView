import { fileURLToPath } from "node:url";
import { expect, test } from "@playwright/test";

const track = fileURLToPath(new URL("../fixtures/synthetic-sella-loop.gpx", import.meta.url));

/** The player's state and the camera's, as the page exposes them for the tests. */
const state = (page: import("@playwright/test").Page) =>
  page.evaluate(() => {
    const scope = window as unknown as { player: { state: { distance: number; isPlaying: boolean; isViewAdjusted: boolean } }; map: { view: { zoom: number; pitch: number; bearing: number } } };
    return { ...scope.player.state, zoom: scope.map.view.zoom, pitch: scope.map.view.pitch, bearing: scope.map.view.bearing };
  });

test("loads a GPX file, flies over it and plays it from the street", async ({ page }) => {
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await page.goto("/");
  // The map draws: the readout leaves "starting…".
  await expect(page.locator("#hud")).not.toHaveText("starting…", { timeout: 30_000 });

  await page.setInputFiles("input[type=file]", track);
  await expect(page.locator("#stats h2")).toHaveText("Synthetic Sella loop");
  await expect(page.locator("#stats")).toContainText("24.2 km");
  await expect(page.locator("#player")).toBeVisible();
  await expect(page.locator("#profile")).toBeVisible();

  // The bird's-eye view settles over the whole track.
  await expect.poll(async () => (await state(page)).zoom, { timeout: 15_000 }).toBeLessThan(12);

  await page.click("#play");
  // Down to the chase view, then along the track.
  await expect.poll(async () => (await state(page)).zoom, { timeout: 15_000 }).toBeGreaterThan(16.9);
  const first = (await state(page)).distance;
  await page.waitForTimeout(1500);
  const second = await state(page);
  expect(second.isPlaying).toBe(true);
  expect(second.distance).toBeGreaterThan(first);

  // Zooming looks around: the route plays on, at the user's zoom.
  await page.mouse.move(640, 300);
  await page.mouse.wheel(0, -150);
  await expect.poll(async () => (await state(page)).zoom).toBeGreaterThan(17.3);
  const zoomed = await state(page);
  await page.waitForTimeout(1000);
  expect((await state(page)).isPlaying).toBe(true);
  expect((await state(page)).distance).toBeGreaterThan(zoomed.distance);

  // A right-button drag turns and tilts while the camera is driven along: the
  // route plays on, and the view keeps the user's turn and tilt after it.
  const beforeLook = await state(page);
  await page.mouse.move(640, 400);
  await page.mouse.down({ button: "right" });
  await page.mouse.move(820, 300, { steps: 12 });
  await page.mouse.up({ button: "right" });
  await page.waitForTimeout(1000);
  const looked = await state(page);
  expect(looked.isPlaying).toBe(true);
  expect(looked.isViewAdjusted).toBe(true);
  expect(looked.distance).toBeGreaterThan(beforeLook.distance);
  const turned = Math.abs(Math.atan2(Math.sin(looked.bearing - beforeLook.bearing), Math.cos(looked.bearing - beforeLook.bearing)));
  expect(turned + Math.abs(looked.pitch - beforeLook.pitch)).toBeGreaterThan(0.3);

  // A drag peeks away from the track: the route plays on.
  await page.mouse.move(640, 300);
  await page.mouse.down();
  await page.mouse.move(420, 300, { steps: 8 });
  await page.mouse.up();
  const peeked = await state(page);
  await page.waitForTimeout(1000);
  expect((await state(page)).isPlaying).toBe(true);
  expect((await state(page)).distance).toBeGreaterThan(peeked.distance);

  // Paused, a drag leaves the camera to the user, who can play on from there.
  await page.click("#play");
  await expect.poll(async () => (await state(page)).isPlaying).toBe(false);
  await page.mouse.move(640, 300);
  await page.mouse.down();
  await page.mouse.move(420, 300, { steps: 8 });
  await page.mouse.up();
  await expect(page.locator("#from-here")).toBeVisible();

  expect(errors).toEqual([]);
});

test("says why a file that is not GPX cannot be read", async ({ page }) => {
  await page.goto("/");
  await page.setInputFiles("input[type=file]", { name: "route.kml", mimeType: "application/xml", buffer: Buffer.from('<kml xmlns="http://www.opengis.net/kml/2.2"/>') });
  await expect(page.locator("#message")).toHaveText("route.kml: The file is XML, but not GPX.");
});

test("the About box shows the versions and the credits, and closes", async ({ page }) => {
  await page.goto("/");
  await page.click("#about-open");
  await expect(page.locator("#about")).toBeVisible();
  await expect(page.locator("#about-version")).toHaveText(/^Version \d+\.\d+\.\d+ · ImmersiveMap \d+\.\d+\.\d+$/);
  await expect(page.locator("#about")).toContainText("OpenStreetMap contributors");
  await page.keyboard.press("Escape");
  await expect(page.locator("#about")).toBeHidden();
  await page.click("#about-open");
  await page.click("#about-close");
  await expect(page.locator("#about")).toBeHidden();
});

test("makes the video of the route from the marker to the end, offline", async ({ page }) => {
  const errors: string[] = [];
  page.on("pageerror", (error) => errors.push(error.message));
  await page.goto("/");
  await expect(page.locator("#hud")).not.toHaveText("starting…", { timeout: 30_000 });
  const canExport = await page.evaluate(() => typeof VideoEncoder !== "undefined");
  test.skip(!canExport, "this browser has no WebCodecs");
  await page.setInputFiles("input[type=file]", track);
  await expect(page.locator("#record")).toBeVisible();
  // The last ten minutes of the track at 300×: two seconds of video.
  await page.selectOption("#speed", "recorded:300");
  await page.evaluate(() => {
    const scope = window as unknown as { player: { seek(distance: number): void }; route: { duration: number; distanceAtElapsed(seconds: number): number } };
    scope.player.seek(scope.route.distanceAtElapsed(scope.route.duration - 600));
  });
  const downloading = page.waitForEvent("download", { timeout: 80_000 });
  await page.click("#record");
  await expect(page.locator("#record")).toHaveText(/Cancel/);
  const download = await downloading;
  expect(download.suggestedFilename()).toBe("synthetic-sella-loop.mp4");
  const path = await download.path();
  const { statSync, readFileSync } = await import("node:fs");
  expect(statSync(path).size).toBeGreaterThan(20_000);
  // An MP4: its first box is the file type.
  expect(readFileSync(path).subarray(4, 8).toString("ascii")).toBe("ftyp");
  await expect(page.locator("#record")).toHaveText("● Record");
  await expect(page.locator("#message")).toBeHidden();
  expect(errors).toEqual([]);
});
