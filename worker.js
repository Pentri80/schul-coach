// Schul-Coach Worker. Bindings: KV "DATA". Secrets: ANTHROPIC_API_KEY, USERS (z. B. "joerg|p|CODE1,frau|p|CODE2,anna|k|CODE3,ben|k|CODE4"). Optional: ALLOWED_ORIGIN, MODEL
const esc = s => String(s).replace(/\\/g, "\\\\").replace(/;/g, "\\;").replace(/,/g, "\\,").replace(/\n/g, "\\n");
const d8 = s => s.replace(/-/g, "");
const hmm = m => String(Math.floor(m / 60)).padStart(2, "0") + String(m % 60).padStart(2, "0") + "00";
const nextDay = d => { const x = new Date(d + "T00:00:00Z"); x.setUTCDate(x.getUTCDate() + 1); return x.toISOString().slice(0, 10); };
async function tok(env, kid) {
  const k = await crypto.subtle.importKey("raw", new TextEncoder().encode(env.CAL_SECRET || ""), {name: "HMAC", hash: "SHA-256"}, false, ["sign"]);
  const s = await crypto.subtle.sign("HMAC", k, new TextEncoder().encode("cal:" + kid));
  return [...new Uint8Array(s)].map(b => b.toString(16).padStart(2, "0")).join("").slice(0, 32);
}
function ics(kid, list) {
  const L = ["BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//Schul-Coach//DE", "CALSCALE:GREGORIAN", "X-WR-CALNAME:Schul-Coach " + kid, "REFRESH-INTERVAL;VALUE=DURATION:PT1H", "X-PUBLISHED-TTL:PT1H"];
  const stamp = new Date().toISOString().replace(/[-:]/g, "").replace(/\.\d+/, "");
  for (const x of list) {
    L.push("BEGIN:VEVENT", "UID:" + kid + "-" + x.u + "-" + x.d + "@schulcoach", "DTSTAMP:" + stamp);
    if (x.t != null) L.push("DTSTART:" + d8(x.d) + "T" + hmm(x.t), "DTEND:" + d8(x.d) + "T" + hmm(Math.min(x.t + (x.du || 30), 1439)));
    else L.push("DTSTART;VALUE=DATE:" + d8(x.d), "DTEND;VALUE=DATE:" + d8(x.e || nextDay(x.d)));
    L.push("SUMMARY:" + esc(x.s));
    if (x.al) L.push("BEGIN:VALARM", "ACTION:DISPLAY", "DESCRIPTION:" + esc(x.s), "TRIGGER:" + x.al, "END:VALARM");
    L.push("END:VEVENT");
  }
  L.push("END:VCALENDAR");
  return L.join("\r\n") + "\r\n";
}


// ---------- Web Push (RFC 8030 / 8291 / 8292) ----------
const te = s => new TextEncoder().encode(s);
const cat = (...a) => { const o = new Uint8Array(a.reduce((n, x) => n + x.length, 0)); let i = 0; for (const x of a) { o.set(x, i); i += x.length; } return o; };
const b64u = b => btoa(String.fromCharCode(...new Uint8Array(b))).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
const unb64u = s => Uint8Array.from(atob(s.replace(/-/g, "+").replace(/_/g, "/") + "=".repeat((4 - s.length % 4) % 4)), c => c.charCodeAt(0));
async function hkdf(salt, ikm, info, len) {
  const k = await crypto.subtle.importKey("raw", ikm, "HKDF", false, ["deriveBits"]);
  return new Uint8Array(await crypto.subtle.deriveBits({name: "HKDF", hash: "SHA-256", salt, info}, k, len * 8));
}
async function vapidAuth(env, endpoint) {
  const jwk = JSON.parse(env.VAPID_JWK);
  const key = await crypto.subtle.importKey("jwk", jwk, {name: "ECDSA", namedCurve: "P-256"}, false, ["sign"]);
  const enc = o => b64u(te(JSON.stringify(o)));
  const head = enc({typ: "JWT", alg: "ES256"}), body = enc({aud: new URL(endpoint).origin, exp: Math.floor(Date.now() / 1000) + 12 * 3600, sub: env.VAPID_SUB || "mailto:admin@example.com"});
  const sig = await crypto.subtle.sign({name: "ECDSA", hash: "SHA-256"}, key, te(head + "." + body));
  return "vapid t=" + head + "." + body + "." + b64u(sig) + ", k=" + b64u(cat(new Uint8Array([4]), unb64u(jwk.x), unb64u(jwk.y)));
}
async function encryptPush(sub, payload) {
  const ua = unb64u(sub.keys.p256dh), auth = unb64u(sub.keys.auth);
  const eph = await crypto.subtle.generateKey({name: "ECDH", namedCurve: "P-256"}, true, ["deriveBits"]);
  const asPub = new Uint8Array(await crypto.subtle.exportKey("raw", eph.publicKey));
  const uaKey = await crypto.subtle.importKey("raw", ua, {name: "ECDH", namedCurve: "P-256"}, false, []);
  const ecdh = new Uint8Array(await crypto.subtle.deriveBits({name: "ECDH", public: uaKey}, eph.privateKey, 256));
  const prk = await hkdf(auth, ecdh, cat(te("WebPush: info\0"), ua, asPub), 32);
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const cek = await hkdf(salt, prk, te("Content-Encoding: aes128gcm\0"), 16);
  const nonce = await hkdf(salt, prk, te("Content-Encoding: nonce\0"), 12);
  const ct = new Uint8Array(await crypto.subtle.encrypt({name: "AES-GCM", iv: nonce}, await crypto.subtle.importKey("raw", cek, "AES-GCM", false, ["encrypt"]), cat(te(payload), new Uint8Array([2]))));
  return cat(salt, new Uint8Array([0, 0, 16, 0, asPub.length]), asPub, ct);
}
async function sendPush(env, sub, obj) {
  const r = await fetch(sub.endpoint, {method: "POST", headers: {Authorization: await vapidAuth(env, sub.endpoint), "Content-Encoding": "aes128gcm", "Content-Type": "application/octet-stream", TTL: "43200", Urgency: "normal"}, body: await encryptPush(sub, JSON.stringify(obj))});
  return r.status;
}
const berlin = () => {
  const p = Object.fromEntries(new Intl.DateTimeFormat("en-GB", {timeZone: "Europe/Berlin", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hour12: false}).formatToParts(new Date()).map(x => [x.type, x.value]));
  return {day: p.year + "-" + p.month + "-" + p.day, min: (+p.hour % 24) * 60 + +p.minute};
};
async function kidInfo(env, kid, day) {
  const v = await env.DATA.get("d:" + kid), d = v ? JSON.parse(v) : {};
  const due = (d.voc || []).filter(x => (x.k || 0) < 7 && (!x.d || x.d <= day)).length;
  const sec = ((d.vlog || {})[day] || {}).s || 0;
  const pd = new Date(day + "T12:00:00Z"); pd.setUTCDate(pd.getUTCDate() - 1);
  const prev = pd.toISOString().slice(0, 10), fast = [];
  [[prev, "gestern"], [day, "heute"]].forEach(([k, w]) => { const e = (d.vlog || {})[k]; if (e && e.n >= 30 && e.s / e.n < 3) fast.push(w + " " + e.n + " Karten in " + Math.max(1, Math.round(e.s / 60)) + " Min. (Ø " + (e.s / e.n).toFixed(1).replace(".", ",") + " s)"); });
  return {kid, due, sec, fast};
}
async function pushText(env, u, kids, day) {
  const arr = await Promise.all((u.r === "p" ? kids : [u.n]).map(k => kidInfo(env, k, day)));
  const cap = s => s.charAt(0).toUpperCase() + s.slice(1);
  const tot = arr.reduce((n, x) => n + x.due, 0);
  if (u.r === "p") {
    const a = arr.filter(x => x.due > 0).map(x => cap(x.kid) + ": " + x.due + " fällig" + (x.sec ? " (" + Math.round(x.sec / 60) + " Min. geübt)" : "")).join(" · ");
    const w = arr.filter(x => x.fast.length).map(x => cap(x.kid) + ": " + x.fast.join(", ") + ", vermutlich durchgetippt").join(" · ");
    return {tot, hint: !!w, text: [a, w ? "Achtung: " + w : ""].filter(Boolean).join("\n")};
  }
  const x = arr[0];
  return {tot, text: x.due + (x.due === 1 ? " Vokabel" : " Vokabeln") + " fällig" + (x.sec ? " · heute " + Math.round(x.sec / 60) + " Min. geübt" : "") + ". Los geht's!"};
}
async function deliver(env, u, cfg, obj) {
  const out = [], keep = [];
  for (const sub of cfg.subs || []) {
    let st = 0;
    try { st = await sendPush(env, sub, obj); } catch (e) { st = -1; }
    out.push(st);
    if (st !== 404 && st !== 410) keep.push(sub);
  }
  if (keep.length !== (cfg.subs || []).length) { cfg.subs = keep; if (!keep.length) cfg.on = false; await env.DATA.put("p:" + u.n, JSON.stringify(cfg)); }
  return out;
}
const parseUsers = env => (env.USERS || "").split(",").map(s => s.trim().split("|").map(x => x.trim())).filter(a => a.length === 3).map(([n, r, c]) => ({n: n.toLowerCase(), r, c}));
async function runPush(env) {
  if (!env.VAPID_JWK) return;
  const users = parseUsers(env), kids = users.filter(x => x.r === "k").map(x => x.n), {day, min} = berlin();
  for (const u of users) {
    const v = await env.DATA.get("p:" + u.n); if (!v) continue;
    const cfg = JSON.parse(v); if (!cfg.on || !(cfg.subs || []).length || cfg.last === day) continue;
    const [h, m] = String(cfg.time || "17:00").split(":").map(Number), t = h * 60 + (m || 0);
    if (min < t || min >= t + 180) continue;
    const r = await pushText(env, u, kids, day);
    if (!r.tot && !r.hint) continue;
    cfg.last = day;
    await env.DATA.put("p:" + u.n, JSON.stringify(cfg));
    await deliver(env, u, cfg, {title: "Schul-Coach", body: r.text, n: r.tot, url: "./"});
  }
}

export default {
  async scheduled(event, env, ctx) { ctx.waitUntil(runPush(env)); },
  async fetch(req, env) {
    const h = {"Access-Control-Allow-Origin": env.ALLOWED_ORIGIN || "*", "Access-Control-Allow-Headers": "Content-Type", "Access-Control-Allow-Methods": "POST,OPTIONS"};
    const J = (o, s = 200) => new Response(JSON.stringify(o), {status: s, headers: {...h, "content-type": "application/json"}});
    const url = new URL(req.url);
    if (req.method === "GET" && url.pathname.startsWith("/cal/")) {
      const kid = decodeURIComponent(url.pathname.slice(5)).replace(/\.ics$/, "").toLowerCase();
      if (!env.CAL_SECRET) return new Response("CAL_SECRET fehlt", {status: 500});
      if (url.searchParams.get("t") !== await tok(env, kid)) return new Response("no", {status: 403});
      const v = await env.DATA.get("d:" + kid);
      const list = v ? (JSON.parse(v).cal || []) : [];
      return new Response(ics(kid, list), {headers: {"content-type": "text/calendar; charset=utf-8", "cache-control": "no-cache"}});
    }
    if (req.method === "OPTIONS") return new Response(null, {headers: h});
    if (req.method !== "POST") return J({e: "method"}, 405);
    let b; try { b = await req.json(); } catch { return J({e: "bad"}, 400); }
    const users = (env.USERS || "").split(",").map(s => s.trim().split("|").map(x => x.trim())).filter(a => a.length === 3).map(([n, r, c]) => ({n: n.toLowerCase(), r, c}));
    const u = b.code ? users.find(x => x.c === b.code) : null;
    if (!u) return J({e: "auth"}, 401);
    const kids = users.filter(x => x.r === "k").map(x => x.n);
    const mine = u.r === "p" ? kids : [u.n];
    if (b.a === "me") return J({name: u.n, role: u.r, kids: mine});
    if (b.a === "calurl") {
      if (!mine.includes(b.kid)) return J({e: "forbidden"}, 403);
      if (!env.CAL_SECRET) return J({e: "secret"}, 500);
      return J({url: new URL(req.url).origin + "/cal/" + b.kid + ".ics?t=" + await tok(env, b.kid)});
    }
    if (b.a === "pushsub" || b.a === "pushoff" || b.a === "pushcfg" || b.a === "pushtest") {
      const key = "p:" + u.n, v = await env.DATA.get(key), cfg = v ? JSON.parse(v) : {on: false, time: "17:00", subs: []};
      cfg.subs = cfg.subs || [];
      if (b.a === "pushcfg") return J({on: !!cfg.on, time: cfg.time || "17:00", n: cfg.subs.length, ready: !!env.VAPID_JWK, last: cfg.last || ""});
      if (b.a === "pushsub") {
        if (!env.VAPID_JWK) return J({e: "vapid"}, 500);
        const sb = b.sub;
        if (!sb || !sb.endpoint || !sb.keys || !sb.keys.p256dh || !sb.keys.auth || !/^https:\/\//.test(sb.endpoint)) return J({e: "bad"}, 400);
        cfg.subs = cfg.subs.filter(x => x.endpoint !== sb.endpoint).concat([{endpoint: sb.endpoint, keys: {p256dh: sb.keys.p256dh, auth: sb.keys.auth}}]).slice(-5);
        if (/^\d\d:\d\d$/.test(b.time || "")) cfg.time = b.time;
        cfg.on = true;
        await env.DATA.put(key, JSON.stringify(cfg));
        return J({ok: 1});
      }
      if (b.a === "pushoff") {
        cfg.subs = cfg.subs.filter(x => x.endpoint !== b.endpoint);
        if (!cfg.subs.length) cfg.on = false;
        await env.DATA.put(key, JSON.stringify(cfg));
        return J({ok: 1});
      }
      if (!env.VAPID_JWK) return J({e: "vapid"}, 500);
      const r = await pushText(env, u, kids, berlin().day);
      const st = await deliver(env, u, cfg, {title: "Schul-Coach · Test", body: r.tot ? r.text : "So sieht die Erinnerung aus. Aktuell ist nichts fällig.", n: r.tot, url: "./"});
      return J({ok: 1, status: st});
    }
    if (b.a === "get" || b.a === "put") {
      const fam = b.kid === "_family";
      if (!fam && !mine.includes(b.kid)) return J({e: "forbidden"}, 403);
      if (fam && b.a === "put" && u.r !== "p") return J({e: "forbidden"}, 403);
      if (b.a === "get") { const v = await env.DATA.get("d:" + b.kid); return J({data: v ? JSON.parse(v) : null}); }
      const s = JSON.stringify(b.data || {});
      if (s.length > 200000) return J({e: "size"}, 413);
      await env.DATA.put("d:" + b.kid, s);
      return J({ok: 1});
    }
    if (b.a === "ai") {
      const qk = "q:" + u.n + ":" + new Date().toISOString().slice(0, 10);
      const n = parseInt(await env.DATA.get(qk) || "0");
      if (n >= 80) return J({e: "limit"}, 429);
      await env.DATA.put(qk, String(n + 1), {expirationTtl: 172800});
      const content = [];
      for (const im of (b.images || []).slice(0, 2)) content.push({type: "image", source: {type: "base64", media_type: "image/jpeg", data: im}});
      content.push({type: "text", text: String(b.prompt || "").slice(0, 14000)});
      const r = await fetch("https://api.anthropic.com/v1/messages", {
        method: "POST",
        headers: {"x-api-key": env.ANTHROPIC_API_KEY, "anthropic-version": "2023-06-01", "content-type": "application/json"},
        body: JSON.stringify({model: env.MODEL || "claude-sonnet-5-5", max_tokens: 4000, messages: [{role: "user", content}]})
      });
      if (!r.ok) return J({e: "ai"}, 502);
      const d = await r.json();
      return J({text: (d.content || []).map(c => c.text || "").join("")});
    }
    return J({e: "action"}, 400);
  }
};
