# Photo analysis Worker

A [Cloudflare Worker](https://developers.cloudflare.com/workers/) that receives a photo from the app, asks a [Workers AI](https://developers.cloudflare.com/workers-ai/) vision model which monument it shows, and returns a small JSON answer:

```json
{"status": "ok", "result": {"monument": "Tour de Pise", "city": "Pise", "country": "Italie",
 "confidence": 0.9, "alternatives": [{"monument": "Cathédrale de Pise", "city": "Pise"}]}}
```

`status` is `ok`, `none` (no monument in the photo), `quota` (daily limit reached) or `error`.

It runs on Cloudflare's **free plan only**: no credit card, no paid model.

## Protection

- **Photo:** the app sends a JPEG of at most 1024 px, re-encoded without hidden data. The Worker also removes any EXIF/XMP segment, keeps the photo in memory only during the request, and never logs or stores it. Logs are turned off.
- **Origin:** only requests from `https://lvr75k.github.io` are accepted (`ALLOWED_ORIGINS`).
- **Robots:** each request needs a [Turnstile](https://developers.cloudflare.com/turnstile/) token, checked with Cloudflare.
- **Daily limits:** `PER_VISITOR_DAILY` photos per visitor and `GLOBAL_DAILY` photos for everyone. Counts live in a small SQLite Durable Object (free plan) that stores only a salted hash of the visitor's IP address and forgets it the next day. When a limit is reached, or the free AI allocation (10,000 neurons a day) is used up, the app shows a message and falls back to the nearby search.
- **No secrets on GitHub:** `TURNSTILE_SECRET` and `VISITOR_SALT` are stored in Cloudflare with `wrangler secret put`. Turnstile's site key is public by design.

## Model choice

Measured on 17 December 2026 with 30 freely licensed Wikimedia Commons photos: 15 famous monuments, 10 lesser-known ones and 5 photos without a monument. Every model received the same prompt and the same 1024 px photos. A "confident error" is a wrong answer given with a confidence of 60 % or more.

| Model | Correct | Famous | Lesser-known | No monument | Confident errors | Median time | Neurons per photo | Photos per day (free) |
|---|---|---|---|---|---|---|---|---|
| `@cf/meta/llama-3.2-11b-vision-instruct` | 25/30 | 15/15 | 5/10 | 5/5 | 4 | 2.1 s | 32 | ~310 |
| `@cf/meta/llama-4-scout-17b-16e-instruct` | 24/30 | 14/15 | 5/10 | 5/5 | 5 | 2.5 s | 57 | ~170 |
| `@cf/mistralai/mistral-small-3.1-24b-instruct` | 24/30 | 14/15 | 5/10 | 5/5 | 4 | 2.2 s | 63 | ~160 |

All three models give high confidence even when they are wrong, so the app does not rely on confidence alone: it checks that a matching Wikipedia article exists, shows where the name came from, and always offers **Ce n'est pas ça**.

The Worker uses Llama 3.2 11B Vision (`MODEL` in `wrangler.toml`): it was as accurate as the others and allows about twice as many photos a day. Meta's licence for this model must be accepted once per Cloudflare account. Its weak points: it rarely suggests alternatives, and it sometimes writes "Ch. Teau" for "Château" (the Worker corrects this). `GLOBAL_DAILY` is set below the measured capacity to leave a margin.

## Deploy

You need [Node.js](https://nodejs.org) and a free Cloudflare account.

```bash
cd worker
npm install
npx wrangler login
npx wrangler secret put TURNSTILE_SECRET   # from the Turnstile widget
npx wrangler secret put VISITOR_SALT       # any long random text
npx wrangler deploy
```

Then put the Worker URL and the Turnstile site key in `app/index.html` (`WORKER` and `SITEKEY`).

## Local test

Create `worker/.dev.vars` (never committed):

```
DEV=1
ALLOWED_ORIGINS=http://localhost:8000
TURNSTILE_SECRET=1x0000000000000000000000000000000AA
VISITOR_SALT=dev
```

Run `npx wrangler dev`, then serve `app/` on port 8000. The AI calls still use your account's free allocation. Setting `BENCH=1` skips Turnstile and the limits and accepts a `?model=` parameter, for comparing models.
