// The app on the local network over HTTPS, for a tablet or a phone: WebGPU
// runs only in a secure context (HTTPS or localhost).
//
//   npm run dev:network
//
// then https://<this machine's address>:5180 from the other device, accepting
// the self-signed certificate once. The certificate and its key live outside
// the repository: DEV_CERT names their directory, ../dev-cert by default.
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { mergeConfig } from "vite";
import base from "./vite.config.ts";

const certs = process.env.DEV_CERT ?? resolve(import.meta.dirname, "../dev-cert");

export default mergeConfig(base, {
  server: {
    host: "0.0.0.0",
    https: { key: readFileSync(resolve(certs, "key.pem")), cert: readFileSync(resolve(certs, "cert.pem")) },
  },
});
