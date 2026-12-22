// Dashboard calculations. No page access here, so tests/calc.test.mjs can check them.
// Dates are "YYYY-MM-DD" strings, which sort and compare correctly as text.

function rows(text, header) {
  const lines = text.trim().split(/\r?\n/);
  if (lines[0] !== header) throw new Error(`unexpected CSV columns: ${lines[0].slice(0, 80)}`);
  return lines.slice(1).map((line) => line.split(","));
}

/** LME CSV -> [{date, usd}], where usd is the cash settlement in USD/tonne. */
export function parseMetal(text) {
  return rows(text, "date,cash_settlement,three_month,lme_stock")
    .map(([date, cash]) => ({ date, usd: Number(cash) }))
    .filter((p) => p.usd > 0);
}

/** SBI CSV -> [{date, buy, sell}] in date order. The later entry of a repeated date wins. */
export function parseRates(text) {
  const byDate = new Map();
  for (const [date, , buy, sell] of rows(text, "date,currency,tt_buy,tt_sell")) {
    if (buy > 0 && sell > 0) byDate.set(date, { date, buy: Number(buy), sell: Number(sell) });
  }
  return [...byDate.values()].sort((a, b) => (a.date < b.date ? -1 : 1));
}

/** Weighted metal value, e.g. alloy([[copper, 0.9], [nickel, 0.1]]). */
export function alloy(parts) {
  const maps = parts.map(([s, w]) => [new Map(s.map((p) => [p.date, p.usd])), w]);
  return parts[0][0]
    .filter((p) => maps.every(([m]) => m.has(p.date)))
    .map(({ date }) => ({ date, usd: maps.reduce((sum, [m, w]) => sum + m.get(date) * w, 0) }));
}

/** Add `value` in the chosen unit: "inr_kg", "inr_t" or "usd_t". side is "sell" or "buy". */
export function convert(series, rates, unit, side) {
  if (unit === "usd_t") return series.map((p) => ({ ...p, value: p.usd }));
  const perTonne = unit === "inr_kg" ? 1000 : 1;
  const out = [];
  let i = -1;
  for (const p of series) {
    while (i + 1 < rates.length && rates[i + 1].date <= p.date) i++;
    if (i < 0) continue; // before the first SBI rate
    const rate = rates[i][side];
    out.push({ ...p, rate, rateDate: rates[i].date, value: (p.usd * rate) / perTonne });
  }
  return out;
}

export const slice = (series, from, to) => series.filter((p) => p.date >= from && p.date <= to);

/** The point on `date`, or the last one before it, or null. */
export function valueAt(series, date) {
  let lo = 0, hi = series.length;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (series[mid].date <= date) lo = mid + 1; else hi = mid;
  }
  return lo ? series[lo - 1] : null;
}

/** Increase from point a to point b. In INR it is also split into metal and rupee parts. */
export function change(a, b) {
  const out = { abs: b.value - a.value, pct: (b.value / a.value - 1) * 100 };
  if (a.rate && b.rate) {
    // Averages of start and end, so the two parts add up exactly to the increase.
    const fa = a.value / a.usd, fb = b.value / b.usd; // the rate, scaled to the unit shown
    out.metal = ((b.usd - a.usd) * (fa + fb)) / 2;
    out.rupee = ((fb - fa) * (a.usd + b.usd)) / 2;
  }
  return out;
}

const DAY = 86400000;
export const toDays = (date) => Date.parse(date) / DAY;
export const fromDays = (n) => new Date(n * DAY).toISOString().slice(0, 10);

export function subtractMonths(date, n) {
  const [y, m, d] = date.split("-").map(Number);
  const lastDay = new Date(Date.UTC(y, m - n, 0)).getUTCDate();
  return new Date(Date.UTC(y, m - 1 - n, Math.min(d, lastDay))).toISOString().slice(0, 10);
}

export const PRESETS = {
  "1W": "1 week", "1M": "1 month", "3M": "1 quarter", "6M": "6 months", "1Y": "1 year",
  "2Y": "2 years", "5Y": "5 years", "10Y": "10 years", ALL: "All",
};

/** Start date of a preset that ends on `last`, never earlier than `first`. */
export function presetFrom(key, last, first) {
  if (key === "ALL") return first;
  const n = parseInt(key, 10);
  const from = key.endsWith("W") ? fromDays(toDays(last) - 7 * n)
    : subtractMonths(last, key.endsWith("Y") ? 12 * n : n);
  return from < first ? first : from;
}
