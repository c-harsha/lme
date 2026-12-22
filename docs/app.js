import {
  parseMetal, parseRates, alloy, convert, slice, valueAt, change, toDays, fromDays, PRESETS, presetFrom,
} from "./calc.js";

const RAW = "https://raw.githubusercontent.com/c-harsha/";
const RATES_URL = `${RAW}sbi-tt/main/data/usd.csv`;
const FILES = ["copper", "nickel", "aluminium", "zinc", "lead", "tin"];
// `c` is the colour slot. It belongs to the metal and never changes with what is shown.
const METALS = [
  { id: "copper", name: "Copper", c: 1 },
  { id: "cuni9010", name: "Cu-Ni 90-10", c: 2, mix: [["copper", 0.9], ["nickel", 0.1]] },
  { id: "cuni7030", name: "Cu-Ni 70-30", c: 3, mix: [["copper", 0.7], ["nickel", 0.3]] },
  { id: "nickel", name: "Nickel", c: 4 },
  { id: "aluminium", name: "Aluminium", c: 5 },
  { id: "zinc", name: "Zinc", c: 6 },
  { id: "lead", name: "Lead", c: 7 },
  { id: "tin", name: "Tin", c: 8 },
];
const UNIT_NAME = { inr_kg: "₹ per kg", inr_t: "₹ per tonne", usd_t: "US$ per tonne" };
const OLD_RATE_DAYS = 4;
const PAGE = 250;

const $ = (id) => document.getElementById(id);
const state = {
  unit: "inr_kg", side: "sell", mode: "price", preset: "1Y", from: "", to: "",
  on: new Set(["copper", "cuni9010", "cuni7030"]),
};
let usd = {};      // id -> [{date, usd}]
let rates = [];
let series = {};   // id -> points in the chosen unit
let bounds = {};   // first and last date in the chosen unit
let cut = false;     // the range was shortened because rupee prices start later
let beforeZoom = null;
let dailyRows = PAGE;
let view = null;   // what the graph currently shows, for the pointer and keys

// ---------- formatting ----------
const MONTHS = "Jan Feb Mar Apr May Jun Jul Aug Sep Oct Nov Dec".split(" ");
const fmtDate = (d) => `${+d.slice(8)} ${MONTHS[d.slice(5, 7) - 1]} ${d.slice(0, 4)}`;
const inr = () => state.unit !== "usd_t";
const number = (v, digits) => v.toLocaleString(inr() ? "en-IN" : "en-US",
  { minimumFractionDigits: digits, maximumFractionDigits: digits });
const digits = () => (state.unit === "inr_t" ? 0 : 2);
const money = (v) => (v < 0 ? "−" : "") + (inr() ? "₹" : "$") + number(Math.abs(v), digits());
const sign = (v, text) => (v > 0 ? "+" : "") + text;
const signedMoney = (v) => sign(v, money(v));
const percent = (v) => `${v > 0 ? "+" : v < 0 ? "−" : ""}${Math.abs(v).toFixed(2)}%`;
const arrow = (v) => (v > 0 ? "▲ " : v < 0 ? "▼ " : "");

function el(tag, props = {}, ...kids) {
  const node = Object.assign(document.createElement(tag), props);
  node.append(...kids);
  return node;
}
function svg(tag, attrs, text) {
  const node = document.createElementNS("http://www.w3.org/2000/svg", tag);
  for (const k in attrs) node.setAttribute(k, attrs[k]);
  if (text != null) node.textContent = text;
  return node;
}
const key = (m) => el("span", { className: `key c${m.c}` });
/** Where changes over the range are counted from: the same rule as the calculator. */
const startPoint = (id) => valueAt(series[id], state.from) ?? slice(series[id], state.from, state.to)[0];
const shown = () => METALS.filter((m) => state.on.has(m.id));

// ---------- loading ----------
async function getText(url) {
  const r = await fetch(url);
  if (!r.ok) throw new Error(`${url.split("/").pop()}: HTTP ${r.status}`);
  return r.text();
}

async function load() {
  const [metals, sbi] = await Promise.allSettled([
    Promise.all(FILES.map((f) => getText(`${RAW}lme/main/data/${f}.csv`).then(parseMetal))),
    getText(RATES_URL).then(parseRates),
  ]);
  if (metals.status === "rejected") {
    showError(`The metal prices could not be loaded (${metals.reason.message}). Reload the page to try again.`);
    $("asof").textContent = "";
    return;
  }
  FILES.forEach((f, i) => { usd[f] = metals.value[i]; });
  for (const m of METALS) if (m.mix) usd[m.id] = alloy(m.mix.map(([id, w]) => [usd[id], w]));
  if (sbi.status === "fulfilled" && sbi.value.length) rates = sbi.value;
  readHash();
  if (!rates.length) {
    state.unit = "usd_t";
    for (const o of $("unit").options) o.disabled = o.value !== "usd_t";
    showError("The SBI rates could not be loaded, so prices are in US dollars only. Reload the page to try again.");
  }
  build();
  recalc();
  setCalcDates();
  render();
  $("main").setAttribute("aria-busy", "false");
}

function showError(text) { $("error").textContent = text; $("error").hidden = false; }

/** Rebuild every series in the chosen unit, and fit the dates to what exists. */
function recalc() {
  for (const m of METALS) series[m.id] = convert(usd[m.id], rates, state.unit, state.side);
  const all = Object.values(series);
  bounds = {
    first: all.map((s) => s[0].date).sort()[0],
    last: all.map((s) => s.at(-1).date).sort().at(-1),
  };
  for (const id of ["from", "to", "calc-from", "calc-to"]) { $(id).min = bounds.first; $(id).max = bounds.last; }
  if (state.preset) {
    state.to = bounds.last;
    state.from = presetFrom(state.preset, bounds.last, bounds.first);
    cut = inr() && ["10Y", "ALL"].includes(state.preset);
  } else clampDates();
}

function clampDates() {
  const clamp = (d) => (d < bounds.first ? bounds.first : d > bounds.last ? bounds.last : d);
  cut = inr() && state.from < bounds.first;
  state.from = clamp(state.from);
  state.to = clamp(state.to);
  // The whole range was before the first rupee price: show everything there is.
  if (state.from >= state.to) Object.assign(state, { preset: "ALL", from: bounds.first, to: bounds.last });
}

// ---------- link that remembers the view ----------
const isDate = (d) => /^\d{4}-\d\d-\d\d$/.test(d) && !isNaN(Date.parse(d));

function readHash() {
  const q = new URLSearchParams(location.hash.slice(1));
  if (UNIT_NAME[q.get("unit")]) state.unit = q.get("unit");
  if (["sell", "buy"].includes(q.get("rate"))) state.side = q.get("rate");
  if (["price", "pct"].includes(q.get("show"))) state.mode = q.get("show");
  if (q.has("metals")) {
    const ids = q.get("metals").split(",").filter((id) => METALS.some((m) => m.id === id));
    if (ids.length) state.on = new Set(ids);
  }
  if (Object.hasOwn(PRESETS, q.get("range"))) state.preset = q.get("range");
  else if (isDate(q.get("from")) && isDate(q.get("to")) && q.get("from") < q.get("to")) {
    Object.assign(state, { preset: "", from: q.get("from"), to: q.get("to") });
  }
}

function writeHash() {
  const range = state.preset ? `range=${state.preset}` : `from=${state.from}&to=${state.to}`;
  const metals = shown().map((m) => m.id).join(",");
  history.replaceState(null, "", `#${range}&unit=${state.unit}&rate=${state.side}&show=${state.mode}&metals=${metals}`);
}

// ---------- controls ----------
function build() {
  for (const [id, name] of Object.entries(PRESETS)) {
    const b = el("button", { type: "button", textContent: name });
    b.dataset.preset = id;
    b.onclick = () => { state.preset = id; beforeZoom = null; dailyRows = PAGE; recalc(); render(); };
    $("presets").append(b);
  }
  for (const m of METALS) {
    const b = el("button", { type: "button" }, key(m), m.name);
    b.dataset.metal = m.id;
    b.onclick = () => {
      if (!state.on.delete(m.id)) state.on.add(m.id);
      render();
    };
    $("legend").append(b);
    $("calc-metal").append(el("option", { value: m.id, textContent: m.name }));
  }
  for (const id of ["unit", "side", "mode"]) {
    $(id).onchange = () => { state[id] = $(id).value; recalc(); render(); };
  }
  for (const id of ["from", "to"]) $(id).onchange = () => customRange($("from").value, $("to").value);
  $("unzoom").onclick = () => { Object.assign(state, beforeZoom); beforeZoom = null; recalc(); render(); };
  for (const id of ["calc-metal", "calc-from", "calc-to"]) $(id).onchange = renderCalc;
  $("calc-sync").onclick = () => { setCalcDates(); renderCalc(); };
  $("daily-box").ontoggle = renderDaily;
  $("more").onclick = () => { dailyRows += PAGE; renderDaily(); };
  new ResizeObserver(drawChart).observe($("chart"));
}

function setCalcDates() { $("calc-from").value = state.from; $("calc-to").value = state.to; }

function customRange(from, to) {
  if (!from || !to) return; // still being typed
  if (from >= to) { note("The From date must be before the To date."); return; }
  Object.assign(state, { preset: "", from, to });
  beforeZoom = null;
  dailyRows = PAGE;
  clampDates();
  render();
}

function note(text) { $("range-note").textContent = text; $("range-note").hidden = !text; }

// ---------- drawing ----------
function render() {
  writeHash();
  for (const id of ["unit", "side", "mode", "from", "to"]) $(id).value = state[id];
  $("side-label").hidden = !inr();
  $("unzoom").hidden = !beforeZoom;
  for (const b of $("presets").children) b.setAttribute("aria-pressed", b.dataset.preset === state.preset);
  for (const b of $("legend").children) b.setAttribute("aria-pressed", state.on.has(b.dataset.metal));
  note(cut ? `Rupee prices start on ${fmtDate(bounds.first)}, when the SBI rates begin. Choose US$ to see back to 2008.` : "");

  const last = usd.copper.at(-1).date, rate = rates.at(-1);
  $("asof").textContent = `Prices to ${fmtDate(last)}.`
    + (rate ? ` Latest SBI TT ${state.side} rate: ₹${rate[state.side].toFixed(2)} per US$ (${fmtDate(rate.date)}).` : "");
  drawChart();
  renderCalc();
  renderSummary();
  renderDaily();
}

function niceTicks(lo, hi, count) {
  const raw = (hi - lo) / count, mag = 10 ** Math.floor(Math.log10(raw));
  const step = [1, 2, 2.5, 5, 10].find((s) => s * mag >= raw) * mag;
  const out = [];
  for (let v = Math.ceil(lo / step) * step; v <= hi + step * 1e-6; v += step) out.push(Math.abs(v) < step / 1e6 ? 0 : v);
  // Minor lines split each step into round parts: 200 into 50s, 100 into 20s, 250 into 50s.
  const minorStep = step / (step === 2 * mag ? 4 : 5), minor = [];
  for (let n = Math.ceil(lo / minorStep); n * minorStep <= hi; n++) minor.push(n * minorStep);
  return { ticks: out, step, minor, minorStep };
}

function timeTicks(from, to, count) {
  const span = toDays(to) - toDays(from), out = [];
  if (span <= 62) {
    const step = Math.max(1, Math.ceil(span / count));
    for (let d = toDays(from); d <= toDays(to); d += step) {
      const s = fromDays(d);
      out.push([s, `${+s.slice(8)} ${MONTHS[s.slice(5, 7) - 1]}`]);
    }
    return { major: out, minor: step > 1 ? dayStarts(from, to, 1) : [] };
  }
  const months = [1, 2, 3, 4, 6, 12, 24, 36, 60].find((m) => span / 30.4 / m <= count) ?? 120;
  const label = (s) => (months >= 12 ? s.slice(0, 4) : `${MONTHS[s.slice(5, 7) - 1]} ${s.slice(0, 4)}`);
  return {
    major: monthStarts(from, to, months).map((s) => [s, label(s)]),
    minor: months === 1 ? dayStarts(from, to, 7) : monthStarts(from, to, { 12: 3, 24: 6 }[months] ?? (months > 12 ? 12 : 1)),
  };
}

function dayStarts(from, to, step) {
  const out = [];
  for (let d = toDays(from); d <= toDays(to); d += step) out.push(fromDays(d));
  return out;
}

function monthStarts(from, to, step) {
  const out = [];
  for (let y = +from.slice(0, 4), m = 0; ; m += step) {
    const s = new Date(Date.UTC(y, m, 1)).toISOString().slice(0, 10);
    if (s > to) return out;
    if (s >= from) out.push(s);
  }
}

function drawChart() {
  const box = $("chart"), W = box.clientWidth, H = box.clientHeight;
  if (!W || !state.from) return;
  hideTip();
  const pct = state.mode === "pct";
  const lines = shown().map((m) => {
    const pts = slice(series[m.id], state.from, state.to);
    const base = startPoint(m.id)?.value;
    return { m, pts, y: pts.map((p) => (pct ? (p.value / base - 1) * 100 : p.value)) };
  }).filter((l) => l.pts.length);
  $("chart-title").textContent = pct
    ? `Change since ${fmtDate(state.from)}, in ${inr() ? "rupees" : "US dollars"}`
    : `Price, ${UNIT_NAME[state.unit]}`;
  box.setAttribute("aria-label", `${$("chart-title").textContent}, ${fmtDate(state.from)} to ${fmtDate(state.to)}: `
    + (lines.map((l) => l.m.name).join(", ") || "nothing selected"));

  const root = svg("svg", { "aria-hidden": "true" });
  box.replaceChildren(root);
  view = null;
  if (!lines.length) {
    root.append(svg("text", { x: W / 2, y: H / 2, "text-anchor": "middle", class: "empty" },
      state.on.size ? "No prices on these dates." : "Choose a metal above to see its graph."));
    return;
  }

  let lo = Infinity, hi = -Infinity;
  for (const l of lines) for (const v of l.y) { if (v < lo) lo = v; if (v > hi) hi = v; }
  const pad = (hi - lo) * 0.06 || Math.abs(hi) * 0.02 || 1;
  lo -= pad; hi += pad;
  const { ticks, step, minor, minorStep } = niceTicks(lo, hi, 6);
  const dec = [0, 1, 2].find((d) => Math.abs(step * 10 ** d - Math.round(step * 10 ** d)) < 1e-6) ?? 3;
  const tickText = ticks.map((v) => (pct ? `${number(v, dec)}%`.replace("-", "−") : number(v, dec)));

  // Name the line ends only when they don't collide; the buttons above always name them.
  const endY = (l) => H - 28 - ((l.y.at(-1) - lo) / (hi - lo)) * (H - 38);
  const ends = lines.map(endY).sort((a, b) => a - b);
  const label = W > 640 && lines.length <= 4 && ends.every((y, i) => !i || y - ends[i - 1] >= 16);
  const left = 14 + 7.2 * Math.max(...tickText.map((t) => t.length)), right = label ? 92 : 12;
  const top = 10, bottom = 28;
  const d0 = toDays(state.from), d1 = Math.max(toDays(state.to), d0 + 1);
  const x = (date) => left + ((toDays(date) - d0) / (d1 - d0)) * (W - left - right);
  const y = (v) => H - bottom - ((v - lo) / (hi - lo)) * (H - top - bottom);

  const time = timeTicks(state.from, state.to, Math.max(2, Math.floor((W - left - right) / (W > 640 ? 85 : 66))));
  const across = (v, cls) => svg("line", { x1: left, x2: W - right, y1: y(v), y2: y(v), class: cls });
  const down = (date, cls) => svg("line", { x1: x(date), x2: x(date), y1: top, y2: H - bottom, class: cls });
  // Leave minor lines out where they would be too close together to read.
  if (y(0) - y(minorStep) >= 7) root.append(...minor.map((v) => across(v, "minor")));
  if (time.minor.length > 1 && x(time.minor[1]) - x(time.minor[0]) >= 7) root.append(...time.minor.map((d) => down(d, "minor")));
  root.append(...time.major.map(([d]) => down(d, "grid")));
  ticks.forEach((v, i) => {
    root.append(across(v, "grid"),
      svg("text", { x: left - 8, y: y(v) + 4, "text-anchor": "end" }, tickText[i]));
  });
  root.append(svg("line", { x1: left, x2: W - right, y1: H - bottom, y2: H - bottom, class: "axis" }));
  if (pct && lo < 0 && hi > 0) root.append(svg("line", { x1: left, x2: W - right, y1: y(0), y2: y(0), class: "axis" }));
  for (const [date, text] of time.major) {
    const at = x(date), half = text.length * 3.4;
    if (at - half < 0 || at + half > W) continue;
    root.append(svg("text", { x: at, y: H - 8, "text-anchor": "middle" }, text));
  }
  for (const l of lines) {
    const d = l.pts.map((p, i) => `${i ? "L" : "M"}${x(p.date).toFixed(1)} ${y(l.y[i]).toFixed(1)}`).join("");
    root.append(svg("path", { d, class: `line c${l.m.c}` }));
    const last = l.pts.at(-1);
    root.append(svg("circle", { cx: x(last.date), cy: y(l.y.at(-1)), r: 4, class: `dot c${l.m.c}` }));
    if (label) root.append(svg("text", { x: x(last.date) + 9, y: y(l.y.at(-1)) + 4, class: "end" }, l.m.name));
  }
  const hover = svg("g", {});
  const brush = svg("rect", { y: top, height: H - top - bottom, width: 0, class: "brush" });
  root.append(brush, hover);
  const dates = [...new Set(lines.flatMap((l) => l.pts.map((p) => p.date)))].sort();
  view = {
    W, H, left, right, top, bottom, x, y, lines, dates, hover, brush, at: null,
    dateAt: (px) => fromDays(Math.round(d0 + ((Math.min(Math.max(px, left), W - right) - left) / (W - left - right)) * (d1 - d0))),
  };
}

function hideTip() { $("tip").hidden = true; view?.hover.replaceChildren(); if (view) view.at = null; }

function nearest(date) {
  const list = view.dates, t = toDays(date);
  let lo = 0, hi = list.length - 1;
  while (lo < hi) { const mid = (lo + hi) >> 1; if (list[mid] < date) lo = mid + 1; else hi = mid; }
  return lo && t - toDays(list[lo - 1]) < toDays(list[lo]) - t ? lo - 1 : lo;
}

function showTip(i) {
  const v = view, date = v.dates[i], px = v.x(date);
  v.at = i;
  v.hover.replaceChildren(svg("line", { x1: px, x2: px, y1: v.top, y2: v.H - v.bottom, class: "cross" }));
  const tip = $("tip");
  tip.replaceChildren(el("div", { className: "muted", textContent: fmtDate(date) }));
  const found = [];
  for (const l of v.lines) {
    const p = valueAt(l.pts, date);
    if (p?.date === date) found.push({ m: l.m, p, y: l.y[l.pts.indexOf(p)] });
  }
  found.sort((a, b) => b.y - a.y);
  for (const f of found) {
    v.hover.append(svg("circle", { cx: px, cy: v.y(f.y), r: 4, class: `dot c${f.m.c}` }));
    tip.append(el("div", { className: "row" }, key(f.m), el("span", { textContent: f.m.name }),
      el("span", { textContent: state.mode === "pct" ? percent(f.y) : money(f.p.value) })));
  }
  const p = found[0]?.p;
  if (p?.rate) {
    const old = toDays(date) - toDays(p.rateDate) > OLD_RATE_DAYS;
    tip.append(el("div", { className: "muted", textContent: `US$ 1 = ₹${p.rate.toFixed(2)}${old ? ` (SBI rate of ${fmtDate(p.rateDate)})` : ""}` }));
  }
  tip.hidden = false;
  const box = $("chart"), at = box.offsetLeft + px, w = tip.offsetWidth;
  const flip = at + 14 + w > box.offsetLeft + v.W;
  tip.style.left = `${Math.max(4, flip ? at - 14 - w : at + 14)}px`;
  tip.style.top = `${box.offsetTop + v.top}px`;
}

function wireChart() {
  const box = $("chart");
  let start = null;
  const px = (e) => e.clientX - box.getBoundingClientRect().left;
  box.addEventListener("pointerdown", (e) => {
    if (!view) return;
    if (e.pointerType === "mouse" && e.button === 0) { start = px(e); box.setPointerCapture(e.pointerId); }
    else showTip(nearest(view.dateAt(px(e))));
  });
  box.addEventListener("pointermove", (e) => {
    if (!view) return;
    showTip(nearest(view.dateAt(px(e))));
    if (start == null) return;
    const lim = (v) => Math.min(Math.max(v, view.left), view.W - view.right);
    const a = lim(Math.min(start, px(e))), b = lim(Math.max(start, px(e)));
    view.brush.setAttribute("x", a);
    view.brush.setAttribute("width", b - a);
  });
  box.addEventListener("pointerup", (e) => {
    if (start == null || !view) return;
    const a = view.dateAt(Math.min(start, px(e))), b = view.dateAt(Math.max(start, px(e)));
    const far = Math.abs(px(e) - start) > 8;
    start = null;
    view.brush.setAttribute("width", 0);
    if (!far || toDays(b) - toDays(a) < 2) return;
    beforeZoom ??= { preset: state.preset, from: state.from, to: state.to };
    Object.assign(state, { preset: "", from: a, to: b });
    dailyRows = PAGE;
    clampDates();
    render();
  });
  box.addEventListener("pointercancel", () => { start = null; view?.brush.setAttribute("width", 0); hideTip(); });
  box.addEventListener("pointerleave", (e) => { if (e.pointerType === "mouse" && start == null) hideTip(); });
  box.addEventListener("blur", hideTip);
  box.addEventListener("keydown", (e) => {
    if (!view) return;
    const end = view.dates.length - 1, at = view.at ?? end;
    const to = { ArrowLeft: at - 1, ArrowRight: view.at == null ? end : at + 1, Home: 0, End: end }[e.key];
    if (e.key === "Escape") hideTip();
    if (to == null) return;
    e.preventDefault();
    showTip(Math.min(Math.max(to, 0), end));
  });
}

function renderCalc() {
  const out = $("calc-out"), m = METALS.find((x) => x.id === $("calc-metal").value);
  const from = $("calc-from").value, to = $("calc-to").value;
  const say = (text) => out.replaceChildren(el("p", { className: "muted", textContent: text }));
  if (!from || !to) return say("Choose both dates.");
  if (from >= to) return say("The From date must be before the To date.");
  const a = valueAt(series[m.id], from), b = valueAt(series[m.id], to);
  if (!a) return say(`There is no ${m.name} price on or before ${fmtDate(from)} in ${UNIT_NAME[state.unit]}. Prices start on ${fmtDate(series[m.id][0].date)}.`);
  const c = change(a, b), dl = el("dl", { className: "result" });
  const item = (name, value, small, big) => dl.append(el("div", {}, el("dt", { textContent: name }),
    el("dd", { className: big ? "big" : "" }, value, ...(small ? [el("small", { textContent: small })] : []))));
  const when = (p, asked) => fmtDate(p.date) + (p.date === asked ? "" : " (last price before your date)");
  item(c.abs < 0 ? "Decrease" : "Increase", arrow(c.abs) + signedMoney(c.abs), UNIT_NAME[state.unit], true);
  item(c.abs < 0 ? "% decrease" : "% increase", percent(c.pct), "", true);
  item("Start price", money(a.value), when(a, from));
  item("End price", money(b.value), when(b, to));
  if (c.metal !== undefined) {
    item("From the metal price", signedMoney(c.metal), `US$ price ${percent((b.usd / a.usd - 1) * 100)}`);
    item("From the rupee", signedMoney(c.rupee), `US$ 1 = ₹${a.rate.toFixed(2)} → ₹${b.rate.toFixed(2)}`);
  }
  out.replaceChildren(dl);
}

function table(node, head, body) {
  const cells = (tag, list) => el("tr", {}, ...list.map((c) => {
    const cell = el(tag, tag === "th" ? { scope: "col" } : {});
    cell.append(...(Array.isArray(c) ? c : [c]));
    return cell;
  }));
  node.replaceChildren(el("thead", {}, cells("th", head)), el("tbody", {}, ...body.map((r) => cells("td", r))));
}

function renderSummary() {
  $("summary-title").textContent = `All metals, ${fmtDate(state.from)} to ${fmtDate(state.to)} (${UNIT_NAME[state.unit]})`;
  const body = [];
  for (const m of METALS) {
    const pts = slice(series[m.id], state.from, state.to);
    if (!pts.length) continue;
    const start = startPoint(m.id);
    if (start !== pts[0]) pts.unshift(start);
    const c = change(start, pts.at(-1));
    let low = pts[0], high = pts[0];
    for (const p of pts) { if (p.value < low.value) low = p; if (p.value > high.value) high = p; }
    body.push([[key(m), m.name], money(start.value), money(pts.at(-1).value), arrow(c.abs) + signedMoney(c.abs), percent(c.pct),
      `${money(low.value)} (${fmtDate(low.date)})`, `${money(high.value)} (${fmtDate(high.date)})`]);
  }
  table($("summary"), ["Metal", "Start", "End", "Change", "% change", "Lowest", "Highest"], body);
}

function renderDaily() {
  if (!$("daily-box").open) return;
  const list = shown().map((m) => [m, new Map(slice(series[m.id], state.from, state.to).map((p) => [p.date, p]))]);
  const dates = [...new Set(list.flatMap(([, map]) => [...map.keys()]))].sort().reverse();
  const head = ["Date", ...list.map(([m]) => [key(m), m.name])];
  if (inr()) head.push(`₹ per US$ (TT ${state.side})`);
  table($("daily"), head, dates.slice(0, dailyRows).map((d) => {
    const pts = list.map(([, map]) => map.get(d));
    const row = [fmtDate(d), ...pts.map((p) => (p ? money(p.value) : "–"))];
    if (inr()) row.push(pts.find(Boolean).rate.toFixed(2));
    return row;
  }));
  $("more").hidden = dates.length <= dailyRows;
}

wireChart();
load().catch((e) => showError(`Something went wrong while loading the page (${e.message}). Reload to try again.`));
