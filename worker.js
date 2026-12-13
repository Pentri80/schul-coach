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

export default {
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
