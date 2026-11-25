# ImmersiveTrackView

Load a GPX track and travel it on a 3D map: a bird's-eye flight over the whole route first, then the camera following the track just above street level. It is built on [ImmersiveMap Web](https://github.com/artembobkin/ImmersiveMapWeb) (`@artembobkin/immersive-map`), which draws with WebGPU.

The GPX file never leaves the browser.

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
npm run build        # type check and production build into dist/
```

## License

MIT, see [LICENSE](LICENSE).
