// Monuments Worker: receives a photo, asks a Workers AI vision model which
// monument it shows, and returns a small JSON answer. The photo is never stored
// or logged: it only exists in memory during the request.
import { DurableObject } from 'cloudflare:workers';

const MAX_BYTES = 1_500_000; // a 1024 px JPEG is ~100–400 KB

const PROMPT = `You identify monuments, landmarks and notable buildings in photos.
Look at the photo and answer ONLY with a JSON object, no other text:
{"monument": string or null, "city": string or null, "country": string or null,
 "confidence": number between 0 and 1,
 "alternatives": [{"monument": string, "city": string or null}, {"monument": string, "city": string or null}]}
Rules:
- "monument" is the usual name of the specific place, in French if it has a French name (e.g. "Tour Eiffel", "Colisée").
- If the photo shows no monument, landmark or notable building (a cat, food, a plant, an object, a plain landscape), set "monument" to null, "confidence" to 0 and "alternatives" to [].
- If you are unsure, still give your best guess but use a low confidence (below 0.5). Never invent a precise name you do not recognise.
- "alternatives" are the two next most likely places, different from "monument".`;

export default {
  async fetch(request, env) {
    const origin = request.headers.get('Origin') || '';
    const allowed = (env.ALLOWED_ORIGINS || '').split(',').map((s) => s.trim()).filter(Boolean);
    const okOrigin = allowed.includes(origin);
    const cors = okOrigin
      ? { 'Access-Control-Allow-Origin': origin, 'Access-Control-Allow-Methods': 'POST, OPTIONS',
          'Access-Control-Allow-Headers': 'Content-Type, X-Turnstile-Token', 'Access-Control-Max-Age': '86400', Vary: 'Origin' }
      : { Vary: 'Origin' };
    const reply = (status, body) => Response.json(body, { status, headers: { ...cors, 'Cache-Control': 'no-store' } });

    if (request.method === 'OPTIONS') return new Response(null, { status: okOrigin ? 204 : 403, headers: cors });
    const url = new URL(request.url);
    if (url.pathname !== '/identify') return reply(404, { status: 'error', error: 'not_found' });
    if (request.method !== 'POST') return reply(405, { status: 'error', error: 'method' });
    if (!okOrigin) return reply(403, { status: 'error', error: 'origin' });

    const bench = env.BENCH === '1'; // only ever set in the local .dev.vars file

    // 1. Anti-robot check (Cloudflare Turnstile).
    if (!bench) {
      const token = request.headers.get('X-Turnstile-Token') || '';
      if (!token || !(await turnstileOk(token, request, env, allowed))) return reply(403, { status: 'error', error: 'robot' });
    }

    // 2. Read and check the photo.
    const len = Number(request.headers.get('Content-Length') || 0);
    if (len > MAX_BYTES) return reply(413, { status: 'error', error: 'too_big' });
    let bytes = new Uint8Array(await request.arrayBuffer());
    if (bytes.length > MAX_BYTES) return reply(413, { status: 'error', error: 'too_big' });
    if (bytes.length < 4 || bytes[0] !== 0xff || bytes[1] !== 0xd8) return reply(415, { status: 'error', error: 'not_jpeg' });
    bytes = stripMetadata(bytes); // defence in depth: the app already removes GPS data

    // 3. Daily limits: per visitor and global.
    if (!bench) {
      const visitor = await hash((request.headers.get('CF-Connecting-IP') || 'unknown') + '|' + (env.VISITOR_SALT || ''));
      const quota = env.QUOTA.get(env.QUOTA.idFromName('global'));
      const q = await quota.take(visitor, Number(env.PER_VISITOR_DAILY || 10), Number(env.GLOBAL_DAILY || 100));
      if (!q.ok) return reply(429, { status: 'quota', scope: q.scope });
    }

    // 4. Ask the model.
    const model = bench && url.searchParams.get('model') ? url.searchParams.get('model') : env.MODEL;
    const started = Date.now();
    let raw;
    try {
      raw = await ask(env, model, bytes);
    } catch (e) {
      const msg = String(e?.message || e);
      // Workers AI free allocation used up for today.
      if (/neuron|quota|limit|3036|4006|capacity/i.test(msg)) return reply(429, { status: 'quota', scope: 'ai' });
      return reply(502, { status: 'error', error: 'model', ...(bench ? { detail: msg.slice(0, 300) } : {}) });
    }
    const result = clean(raw);
    if (!result) return reply(502, { status: 'error', error: 'bad_answer', ...(bench ? { raw: String(JSON.stringify(raw)).slice(0, 500) } : {}) });
    return reply(200, { status: result.monument ? 'ok' : 'none', result, ...(bench ? { ms: Date.now() - started, usage: raw?.usage } : {}) });
  },
};

async function ask(env, model, bytes) {
  const dataUrl = 'data:image/jpeg;base64,' + toBase64(bytes);
  const messages = [
    { role: 'system', content: PROMPT },
    { role: 'user', content: [
      { type: 'text', text: 'Which monument is this? Answer with the JSON object only.' },
      { type: 'image_url', image_url: { url: dataUrl } },
    ] },
  ];
  const input = { messages, max_tokens: 300, temperature: 0.1 };
  return env.AI.run(model, input);
}

// Keeps only known fields, with sane lengths: the app must never show raw model text.
function clean(raw) {
  let r = raw?.response ?? raw?.choices?.[0]?.message?.content ?? raw;
  if (typeof r === 'string') {
    const m = r.match(/\{[\s\S]*\}/);
    if (!m) return null;
    try { r = JSON.parse(m[0]); } catch { return null; }
  }
  if (!r || typeof r !== 'object') return null;
  // Llama 3.2 sometimes mangles "Château" into "Ch. Teau".
  const fix = (v) => v.replace(/\bCh\.?\s?teau\b/gi, 'Château');
  const s = (v) => (typeof v === 'string' && v.trim() && !/^(null|none|unknown|n\/a)$/i.test(v.trim()) ? fix(v.trim()).slice(0, 120) : null);
  const key = (v) => (v || '').toLowerCase();
  const monument = s(r.monument);
  let confidence = Number(r.confidence);
  if (!Number.isFinite(confidence)) confidence = 0;
  if (confidence > 1 && confidence <= 100) confidence /= 100;
  confidence = Math.max(0, Math.min(1, confidence));
  const alternatives = (Array.isArray(r.alternatives) ? r.alternatives : [])
    .map((a) => (typeof a === 'string' ? { monument: s(a), city: null } : { monument: s(a?.monument ?? a?.name), city: s(a?.city) }))
    .filter((a, i, all) => a.monument && key(a.monument) !== key(monument) && all.findIndex((b) => key(b.monument) === key(a.monument)) === i)
    .slice(0, 2);
  return { monument, city: monument ? s(r.city) : null, country: monument ? s(r.country) : null,
    confidence: monument ? confidence : 0, alternatives: monument ? alternatives : [] };
}

async function turnstileOk(token, request, env, allowed) {
  const form = new FormData();
  form.append('secret', env.TURNSTILE_SECRET || '');
  form.append('response', token);
  const ip = request.headers.get('CF-Connecting-IP');
  if (ip) form.append('remoteip', ip);
  try {
    const r = await fetch('https://challenges.cloudflare.com/turnstile/v0/siteverify', { method: 'POST', body: form });
    const d = await r.json();
    const hosts = allowed.map((o) => { try { return new URL(o).hostname; } catch { return ''; } });
    // DEV is only set in the local .dev.vars file: Turnstile test keys report another hostname.
    return d.success === true && (hosts.includes(d.hostname) || env.DEV === '1');
  } catch { return false; }
}

// Removes APP1 (EXIF/XMP, where GPS lives), APP2–APP15 and comment segments from a JPEG.
function stripMetadata(b) {
  const out = [b.subarray(0, 2)];
  let i = 2;
  while (i + 4 <= b.length && b[i] === 0xff) {
    const marker = b[i + 1];
    if (marker === 0xda) break; // start of scan: the image data follows
    const size = (b[i + 2] << 8) | b[i + 3];
    const drop = (marker >= 0xe1 && marker <= 0xef) || marker === 0xfe;
    if (!drop) out.push(b.subarray(i, i + 2 + size));
    i += 2 + size;
  }
  out.push(b.subarray(i));
  const total = out.reduce((n, p) => n + p.length, 0), res = new Uint8Array(total);
  let o = 0;
  for (const p of out) { res.set(p, o); o += p.length; }
  return res;
}

function toBase64(bytes) {
  let s = '';
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
  return btoa(s);
}

async function hash(text) {
  const d = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
  return [...new Uint8Array(d)].slice(0, 12).map((x) => x.toString(16).padStart(2, '0')).join('');
}

// One small SQLite database (free plan) that counts today's photos.
// It only stores a hashed visitor id and a number, and forgets them the next day.
export class Quota extends DurableObject {
  constructor(ctx, env) {
    super(ctx, env);
    ctx.storage.sql.exec('CREATE TABLE IF NOT EXISTS uses (day TEXT, who TEXT, n INTEGER, PRIMARY KEY (day, who))');
  }
  take(visitor, perVisitor, global) {
    const sql = this.ctx.storage.sql, day = new Date().toISOString().slice(0, 10);
    sql.exec('DELETE FROM uses WHERE day <> ?', day);
    const n = (who) => sql.exec('SELECT n FROM uses WHERE day = ? AND who = ?', day, who).toArray()[0]?.n || 0;
    if (n('*') >= global) return { ok: false, scope: 'global' };
    if (n(visitor) >= perVisitor) return { ok: false, scope: 'visitor' };
    for (const who of ['*', visitor]) sql.exec('INSERT INTO uses (day, who, n) VALUES (?, ?, 1) ON CONFLICT (day, who) DO UPDATE SET n = n + 1', day, who);
    return { ok: true };
  }
}
