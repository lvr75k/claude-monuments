# Public app

## [Open the app](https://lvr75k.github.io/claude-monuments/app/)

Free, no account needed. Works on iPhone, Android and desktop.

The whole app is in [`index.html`](index.html). GitHub shows its code: use the link above to run it.

Photos are analysed by the Cloudflare Worker in [`../worker`](../worker). When the page runs on `localhost`, it talks to a local Worker (`http://localhost:8787`) and uses Cloudflare's Turnstile test key, so it can be tested without touching the live service.
