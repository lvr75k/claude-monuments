# Monuments Around Me

Take a photo of a monument: an AI recognises it and the app shows its Wikipedia article. Free, no account needed. The app itself is in French.

## [Open the app](https://lvr75k.github.io/claude-monuments/app/)

**Add it to an iPhone:** open the link in Safari, then tap **Share** → **Add to Home Screen**.

**Add it to an Android phone:** open the link in Chrome, then tap **⋮** → **Add to Home screen**.

## How it works

1. You take a photo, or pick one from your gallery.
2. The app shrinks it to 1024 px and re-encodes it, which removes hidden data such as the GPS position.
3. The photo is sent to a [Cloudflare Worker](worker) that asks a vision AI model which monument it shows. The photo is not stored.
4. The app looks up that name on French Wikipedia and shows the article's picture, summary, source and credits. The facts come from Wikipedia, not from the AI.
5. If the AI is unsure, or no article matches, the app says so. **Ce n'est pas ça** ("That's not it") shows the AI's other guesses and the nearby search.

Location is optional. **Chercher autour de vous** ("Search around you") lists nearby places from Wikipedia using your position or a place name, and can compare your photo with their pictures directly in your browser. The app falls back to this mode when the daily number of free analyses is used up.

**Privacy:** your photo is sent to Cloudflare for analysis and is not kept. If you use the nearby search, your location is sent to Wikipedia. Artworks displayed in museums are not supported.

## Repository

| Folder | Contents |
|---|---|
| [`app/`](app) | the public app |
| [`worker/`](worker) | the Cloudflare Worker that analyses photos |
| [`code/`](code) | raw code of two variants that use Claude |
