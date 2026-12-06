// Surveille le vent et envoie les alertes sur le téléphone via ntfy.
// Lancé toutes les 30 minutes par .github/workflows/alertes.yml. Réglages : alertes.json.
import { readFileSync } from "node:fs";

const cfg = JSON.parse(readFileSync(new URL("../alertes.json", import.meta.url), "utf8"));
const TOPIC = (process.env.NTFY_TOPIC || "").trim();
const TEST = process.env.TEST === "true";
const MODELS = ["meteofrance_seamless", "icon_seamless", "gfs_seamless", "ecmwf_ifs025"];
const DIR8 = ["nord", "nord-est", "est", "sud-est", "sud", "sud-ouest", "ouest", "nord-ouest"];
const JOURS = ["dimanche", "lundi", "mardi", "mercredi", "jeudi", "vendredi", "samedi"];

const rnd = v => Math.round(v);
const dir8 = d => DIR8[Math.round(d / 45) % 8];
const dec = iso => +iso.slice(11, 13) + (+iso.slice(14, 16)) / 60;
const hm = iso => +iso.slice(11, 13) + "h" + iso.slice(14, 16);
const median = a => { if (!a.length) return null; const s = [...a].sort((x, y) => x - y), m = s.length >> 1; return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; };
const meanDir = a => { let x = 0, y = 0; a.forEach(d => { x += Math.cos(d * Math.PI / 180); y += Math.sin(d * Math.PI / 180); }); return (Math.atan2(y, x) * 180 / Math.PI + 360) % 360; };
const inSector = (d, sec) => sec && (sec[0] <= sec[1] ? d >= sec[0] && d <= sec[1] : d >= sec[0] || d <= sec[1]);
const wing = kn => Math.min(7, Math.max(2.5, Math.round(cfg.kg / Math.max(kn, 8) * 2) / 2)).toLocaleString("fr-FR");
const range = v => { const lo = rnd(Math.min(...v)), hi = rnd(Math.max(...v)); return lo === hi ? String(lo) : `${lo} à ${hi}`; };
const jour = day => { const d = new Date(Date.UTC(+day.slice(0, 4), +day.slice(5, 7) - 1, +day.slice(8, 10))); return JOURS[d.getUTCDay()] + " " + d.getUTCDate(); };

async function getJSON(url) {
  const r = await fetch(url);
  if (!r.ok) throw new Error(`${r.status} sur ${url}`);
  return r.json();
}

// Les messages déjà envoyés depuis 12 h, pour ne pas répéter une alerte.
async function recent() {
  if (!TOPIC) return [];
  try {
    const r = await fetch(`https://ntfy.sh/${TOPIC}/json?poll=1&since=12h`);
    if (!r.ok) return [];
    return (await r.text()).split("\n").filter(Boolean).map(l => JSON.parse(l)).filter(m => m.event === "message");
  } catch { return []; }
}

async function send(title, message, priority = 3) {
  console.log(`\n>>> ${title}\n${message}`);
  if (!TOPIC) { console.log("(NTFY_TOPIC absent : rien n'est envoyé)"); return; }
  const r = await fetch("https://ntfy.sh/", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ topic: TOPIC, title, message, priority, tags: ["wind_face"], click: cfg.url })
  });
  if (!r.ok) throw new Error(`ntfy a répondu ${r.status}`);
  console.log("Envoyé.");
}

function analyse(multi, cur) {
  const h = multi.hourly, sun = {};
  cur.daily.time.forEach((d, i) => sun[d] = { up: cur.daily.sunrise[i], down: cur.daily.sunset[i] });
  const ms = MODELS.filter(m => h["wind_speed_10m_" + m]);
  const hours = h.time.map((t, i) => {
    const per = ms.map(m => ({ s: h["wind_speed_10m_" + m][i], g: h["wind_gusts_10m_" + m][i], d: h["wind_direction_10m_" + m][i] }));
    const ok = per.filter(p => p.s != null), day = t.slice(0, 10), hr = +t.slice(11, 13), su = sun[day];
    return { day, hr, per, n: ok.length, s: median(ok.map(p => p.s)), g: median(ok.filter(p => p.g != null).map(p => p.g)),
      d: ok.length ? meanDir(ok.filter(p => p.d != null).map(p => p.d)) : null,
      light: su ? hr + 0.5 > dec(su.up) && hr + 0.5 < dec(su.down) : hr >= 8 && hr <= 18 };
  });
  const now = cur.current.time, today = now.slice(0, 10), nowHr = +now.slice(11, 13);
  const go = x => x.s != null && x.s >= cfg.min && (x.g == null || x.g <= cfg.max);
  const days = [...new Set(hours.map(x => x.day))].map(day => {
    let hrs = hours.filter(x => x.day === day && x.light && x.n > 0);
    if (day === today) hrs = hrs.filter(x => x.hr >= nowHr);
    let best = null, run = null;
    hrs.forEach(x => { if (go(x)) { run = run && run[run.length - 1].hr === x.hr - 1 ? run.concat(x) : [x]; if (!best || run.length > best.length) best = run; } else run = null; });
    if (!best || best.length < 2) return { day, go: false };
    const avail = ms.filter((m, j) => best.some(x => x.per[j].s != null)).length;
    const agree = ms.filter((m, j) => { const v = best.map(x => x.per[j].s).filter(v => v != null); return v.length && v.reduce((a, b) => a + b, 0) / v.length >= cfg.min; }).length;
    const text = `${best[0].hr}h à ${best[best.length - 1].hr + 1}h, ${range(best.map(x => x.s))} nds de ${dir8(meanDir(best.map(x => x.d)))}, rafales ${rnd(Math.max(...best.map(x => x.g || 0)))}`;
    return { day, go: true, sure: agree >= Math.ceil(cfg.accord * avail), agree, avail, text, off: inSector(meanDir(best.map(x => x.d)), cfg.spot.off) };
  });
  return { days, today, now, nowHr, sun: sun[today] };
}

async function main() {
  const s = cfg.spot;
  const base = `https://api.open-meteo.com/v1/forecast?latitude=${s.lat}&longitude=${s.lon}&wind_speed_unit=kn&timezone=Europe%2FParis&forecast_days=8`;
  const [multi, cur, sent] = await Promise.all([
    getJSON(base + "&hourly=wind_speed_10m,wind_gusts_10m,wind_direction_10m&models=" + MODELS.join(",")),
    getJSON(base + "&current=wind_speed_10m,wind_gusts_10m,wind_direction_10m&daily=sunrise,sunset"),
    recent()
  ]);
  const A = analyse(multi, cur), c = cur.current;
  const nowS = Date.now() / 1000;
  const already = (prefix, hours) => sent.some(m => (m.title || "").startsWith(prefix) && nowS - m.time < hours * 3600);
  const nowDec = dec(A.now), daylight = A.sun && nowDec > dec(A.sun.up) && nowDec < dec(A.sun.down) - 1;
  console.log(`${s.name}, ${A.now} : ${c.wind_speed_10m} nds, rafales ${c.wind_gusts_10m}, ${c.wind_direction_10m}°. Seuils ${cfg.min} à ${cfg.max} nds.`);
  console.log("Jours navigables :", A.days.filter(d => d.go).map(d => `${d.day} (${d.agree}/${d.avail})`).join(", ") || "aucun");

  if (TEST) {
    await send("Test des alertes Ça souffle", `Les alertes fonctionnent. En ce moment à ${s.name} : ${rnd(c.wind_speed_10m)} nds de ${dir8(c.wind_direction_10m)}, rafales ${rnd(c.wind_gusts_10m)}.`);
    return;
  }

  // 1. Ça souffle maintenant (une fois par demi-journée)
  if (daylight && c.wind_speed_10m >= cfg.min && c.wind_gusts_10m <= cfg.max && !already("Ça souffle", 6)) {
    const off = inSector(c.wind_direction_10m, s.off) ? " Vent de terre : ne pars pas seul." : "";
    await send(`Ça souffle à ${s.name}`, `${rnd(c.wind_speed_10m)} nds de ${dir8(c.wind_direction_10m)}, rafales ${rnd(c.wind_gusts_10m)}. Aile vers ${wing(c.wind_speed_10m)} m². Jour jusqu'à ${hm(A.sun.down)}.${off}`, 4);
  }

  // 2. Le matin, si la journée est navigable
  const todayD = A.days.find(d => d.day === A.today);
  if (A.nowHr >= 7 && A.nowHr <= 9 && todayD && todayD.go && todayD.sure && !already("Aujourd'hui", 12)) {
    await send(`Aujourd'hui, navigable à ${s.name}`, `${todayD.text}. ${todayD.agree} modèles sur ${todayD.avail} d'accord.${todayD.off ? " Vent de terre." : ""}`);
  }

  // 3. Le soir, les jours navigables de la semaine
  if (A.nowHr >= 19 && A.nowHr <= 21 && !already("Vent à venir", 12)) {
    const next = A.days.filter(d => d.day > A.today && d.go && d.sure).slice(0, 4);
    if (next.length) {
      await send(`Vent à venir à ${s.name}`, next.map(d => `${jour(d.day)} : ${d.text} (${d.agree}/${d.avail} modèles)`).join("\n"));
    }
  }
}

main().catch(e => { console.error(e); process.exit(1); });
