// Trénink – server pro denní upozornění (Cloudflare Worker).
// V 7:00 (Praha), PO–SO, pošle push upozornění, pokud aplikace ještě nenahlásila,
// že je dnešní Daily zapsané (nebo že je den volna).
// Upozornění nese prázdný obsah; text zobrazí service worker aplikace.

const ORIGIN = 'https://cukij.github.io';
const TZ = 'Europe/Prague';
const SUBJECT = 'https://cukij.github.io/trenink/';
const cors = {
  'Access-Control-Allow-Origin': ORIGIN,
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type',
};
const json = (o, status = 200) => new Response(JSON.stringify(o), { status, headers: { ...cors, 'Content-Type': 'application/json' } });

export default {
  async fetch(req, env) {
    if (req.method === 'OPTIONS') return new Response(null, { headers: cors });
    if (req.method !== 'POST') return new Response('trenink-push ok', { headers: cors });
    const path = new URL(req.url).pathname;
    let body = {};
    try { body = await req.json(); } catch { return json({ error: 'bad json' }, 400); }

    if (path === '/subscribe') {
      const ep = body.subscription && body.subscription.endpoint;
      if (!ep || !/^https:\/\/[^/]+\//.test(ep)) return json({ error: 'bad subscription' }, 400);
      await env.KV.put('sub:' + await sha(ep), JSON.stringify({ endpoint: ep, created: Date.now() }));
      return json({ ok: true });
    }
    if (path === '/done') {
      const dates = (Array.isArray(body.dates) ? body.dates : []).filter(d => /^\d{4}-\d{2}-\d{2}$/.test(d)).slice(0, 14);
      await Promise.all(dates.map(d => env.KV.put('done:' + d, '1', { expirationTtl: 60 * 60 * 24 * 16 })));
      return json({ ok: true, dates });
    }
    if (path === '/test') {
      const ep = body.subscription && body.subscription.endpoint;
      if (!ep) return json({ error: 'missing subscription' }, 400);
      return json({ status: await sendPush(env, ep) });
    }
    return json({ error: 'not found' }, 404);
  },

  async scheduled(event, env, ctx) {
    ctx.waitUntil(daily(env));
  },
};

async function daily(env) {
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-CA', {
    timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', hour12: false, weekday: 'short',
  }).formatToParts(new Date()).map(x => [x.type, x.value]));
  // cron běží v 5:00 i 6:00 UTC (zimní/letní čas) – pošli jen v 7:00 pražského času
  if (p.hour !== '07' || p.weekday === 'Sun') return;
  const date = `${p.year}-${p.month}-${p.day}`;
  if (await env.KV.get('done:' + date)) return;
  const list = await env.KV.list({ prefix: 'sub:' });
  for (const k of list.keys) {
    const s = JSON.parse(await env.KV.get(k.name) || 'null');
    if (!s) continue;
    const status = await sendPush(env, s.endpoint);
    if (status === 404 || status === 410) await env.KV.delete(k.name);   // odběr zanikl
  }
}

async function sendPush(env, endpoint) {
  const jwt = await vapidJwt(env, new URL(endpoint).origin);
  const r = await fetch(endpoint, {
    method: 'POST',
    headers: { TTL: '7200', Urgency: 'high', Authorization: `vapid t=${jwt}, k=${env.VAPID_PUBLIC}` },
    body: '',
  });
  return r.status;
}

const b64u = bytes => btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const enc = s => new TextEncoder().encode(s);

async function vapidJwt(env, aud) {
  const head = b64u(enc(JSON.stringify({ typ: 'JWT', alg: 'ES256' })));
  const body = b64u(enc(JSON.stringify({ aud, exp: Math.floor(Date.now() / 1000) + 12 * 3600, sub: SUBJECT })));
  const key = await crypto.subtle.importKey('jwk', JSON.parse(env.VAPID_PRIVATE_JWK),
    { name: 'ECDSA', namedCurve: 'P-256' }, false, ['sign']);
  const sig = await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, key, enc(head + '.' + body));
  return `${head}.${body}.${b64u(new Uint8Array(sig))}`;
}

async function sha(s) {
  const h = await crypto.subtle.digest('SHA-256', enc(s));
  return [...new Uint8Array(h)].slice(0, 16).map(b => b.toString(16).padStart(2, '0')).join('');
}
