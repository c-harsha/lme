// Checks for the dashboard calculations. Run from the repo root: node --test tests/calc.test.mjs
import test from "node:test";
import assert from "node:assert/strict";
import {
  parseMetal, parseRates, alloy, convert, slice, valueAt, change, subtractMonths, presetFrom,
} from "../docs/calc.js";

const near = (a, b) => assert.ok(Math.abs(a - b) < 1e-6, `${a} is not ${b}`);

test("parseMetal reads date and cash price, with LF or CRLF", () => {
  const want = [{ date: "2026-12-18", usd: 100 }, { date: "2026-12-21", usd: 110.5 }];
  const csv = "date,cash_settlement,three_month,lme_stock\n2026-12-18,100.0,1,2\n2026-12-21,110.5,1,2\n";
  assert.deepEqual(parseMetal(csv), want);
  assert.deepEqual(parseMetal(csv.replaceAll("\n", "\r\n")), want);
});

test("parseMetal rejects a file with different columns", () => {
  assert.throws(() => parseMetal("date,price\n2026-12-18,100\n"));
});

test("parseRates sorts by date and keeps the later entry of a repeated date", () => {
  const csv = "date,currency,tt_buy,tt_sell\n2024-06-05,USD,83,84\n2024-06-04,USD,83.05,83.9\n2024-06-04,USD,83.15,84.0\n";
  assert.deepEqual(parseRates(csv), [
    { date: "2024-06-04", buy: 83.15, sell: 84 },
    { date: "2024-06-05", buy: 83, sell: 84 },
  ]);
});

test("alloy weights the metals and skips dates where one is missing", () => {
  const cu = [{ date: "2026-01-01", usd: 10000 }, { date: "2026-01-02", usd: 11000 }];
  const ni = [{ date: "2026-01-01", usd: 20000 }, { date: "2026-01-03", usd: 1 }];
  assert.deepEqual(alloy([[cu, 0.9], [ni, 0.1]]), [{ date: "2026-01-01", usd: 11000 }]);
  assert.deepEqual(alloy([[cu, 0.7], [ni, 0.3]]), [{ date: "2026-01-01", usd: 13000 }]);
});

const rates = [
  { date: "2020-01-06", buy: 71, sell: 72 },
  { date: "2020-01-10", buy: 72, sell: 73 },
];

test("convert uses the last earlier rate and drops dates before the first rate", () => {
  const s = ["2020-01-03", "2020-01-06", "2020-01-09", "2020-01-10"].map((date) => ({ date, usd: 1000 }));
  const kg = convert(s, rates, "inr_kg", "sell");
  assert.deepEqual(kg.map((p) => [p.date, p.value, p.rateDate]), [
    ["2020-01-06", 72, "2020-01-06"], ["2020-01-09", 72, "2020-01-06"], ["2020-01-10", 73, "2020-01-10"],
  ]);
  assert.equal(convert(s, rates, "inr_t", "buy")[0].value, 71000);
  assert.deepEqual(convert(s, rates, "usd_t", "sell").map((p) => p.value), [1000, 1000, 1000, 1000]);
});

test("slice includes both end dates", () => {
  const s = ["2020-01-01", "2020-01-02", "2020-01-03"].map((date) => ({ date }));
  assert.equal(slice(s, "2020-01-01", "2020-01-02").length, 2);
});

test("valueAt falls back to the last trading day, and is null before the data starts", () => {
  const s = [{ date: "2026-12-18" }, { date: "2026-12-21" }];
  assert.equal(valueAt(s, "2026-12-20").date, "2026-12-18");
  assert.equal(valueAt(s, "2026-12-21").date, "2026-12-21");
  assert.equal(valueAt(s, "2026-12-17"), null);
});

test("change gives the increase, the % and a metal/rupee split that adds up", () => {
  const a = { usd: 10000, rate: 80, value: 800 }, b = { usd: 11000, rate: 90, value: 990 };
  const c = change(a, b);
  near(c.abs, 190); near(c.pct, 23.75);
  near(c.metal, 85); near(c.rupee, 105); near(c.metal + c.rupee, c.abs);
  near(change(b, a).pct, -19.1919191919);
  const usd = change({ usd: 100, value: 100 }, { usd: 150, value: 150 });
  near(usd.pct, 50); assert.equal(usd.metal, undefined);
});

test("date ranges go back by calendar month and handle short months", () => {
  assert.equal(subtractMonths("2026-05-31", 3), "2026-02-28");
  assert.equal(subtractMonths("2024-03-31", 1), "2024-02-29");
  assert.equal(subtractMonths("2026-01-15", 1), "2025-12-15");
  assert.equal(presetFrom("1W", "2026-01-03", "2008-01-02"), "2025-12-27");
  assert.equal(presetFrom("5Y", "2026-12-21", "2008-01-02"), "2021-12-21");
  assert.equal(presetFrom("ALL", "2026-12-21", "2008-01-02"), "2008-01-02");
  assert.equal(presetFrom("10Y", "2026-12-21", "2020-01-06"), "2020-01-06");
});
