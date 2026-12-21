# ImmersiveTrackView

Load a GPX track and travel it on a 3D map: a bird's-eye flight over the whole route first, then the camera following the track just above street level. It is built on [ImmersiveMap Web](https://github.com/artembobkin/ImmersiveMapWeb) (`@artembobkin/immersive-map`), which draws with WebGPU.

The GPX file never leaves the browser.

## What it does

- **Open a GPX file** with the button or by dropping it on the page: its tracks (or a planned route), waypoints, elevations and times. The panel shows the distance, the climb and descent, the elevation range, and the time and moving time.
- **See it whole:** the track drawn on the map, with pins at the start, the end and the waypoints, from a bird's-eye view that flies in over the relief.
- **Play it:** the camera follows the track from just above the street (Chase) or from above with north up (Overhead). A file with times plays at its recorded pace, 30× to 300×; any track can also play at a fixed ground speed.
- **The elevation profile** shows where the player is. Hover it to see the place on the map; click or drag it to go there.
- **Explore while it plays:** no gesture pauses it. Turn, tilt and zoom to look around (two fingers, the right mouse button or Alt, the wheel; drag up to tilt and down to level, as in Google Maps): the camera keeps your framing and moves on along the track, until you pick Chase or Overhead again. Drag the map to peek away from the track: the camera stays where you hold it while the marker moves on, and glides back when you let go. A tap on the track goes there.
- **Explore while paused:** the camera is yours; "Play from here" carries on from the track's point nearest the middle of the screen.
- **Night** switches to the map's night style.
- **Record** makes a video of the route from the marker to the end, at the pace and in the view chosen (a zoom or turn set before pressing it included), and saves it as MP4. The library renders it off screen frame by frame, each frame with its tiles in, so the video has no stutters or gaps however fast the device is; the button shows the progress and a second press cancels. The map's credits are drawn into the video, as the data's licences ask. In a browser without WebCodecs it records the screen while the route plays instead (MP4 or WebM).
- The last file opened is kept in the browser, to **reopen** it with one press.
- **About** shows the app's version and the map library's, and the credits of the map's data.

## Running it

```sh
npm install
npm run dev          # http://localhost:5180
npm run dev:network  # HTTPS on the local network, for a tablet or a phone
```

WebGPU needs a secure context: `localhost`, or HTTPS from another device. `dev:network` reads a self-signed certificate (`key.pem`, `cert.pem`) from the directory `DEV_CERT` names, `../dev-cert` by default.

It needs Chrome or Edge 113 or later on the desktop, Chrome 121 or later on Android, Safari 26 or later, or Firefox 141 or later on Windows.

```sh
npm test             # unit tests
npm run smoke        # the app in Chromium with WebGPU (Playwright), against the dev server
npm run build        # type check and production build into dist/
```

## License

MIT, see [LICENSE](LICENSE).
