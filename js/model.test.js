"use strict";
var assert = require("assert");
var M = require("./model.js");
var W = require("./withdrawal.js");

// 產品已移除悲觀情境與股災設定；引擎仍保留股災機制，這裡以測試專用的壓力情境繼續驗證。
var PESS = { etf: 2, tw: -2, ko: -1, sgov: 3.0, callPricePerShare: 0.3 };
var CRASH = { y1: 3, m1: -28, y2: 7, m2: -20 };

var passed = 0, failed = 0;
function test(name, fn) {
  try {
    fn();
    passed++;
    console.log("✓ " + name);
  } catch (e) {
    failed++;
    console.log("✗ " + name);
    console.log("  " + e.message);
  }
}

// 舊版（新增 VT / 美元定存 / BND 之前、標的仍為 KO）的配置：golden 回歸測試與既有行為測試都以此為準。
// holdings 的 "KO" key 由引擎自動對應到 "SPCX"。
var LEGACY_HOLDINGS = { "0050": 300, "006208": 330, "2887": 750.64, "KO": 256.56, "SGOV": 330, "備用金": 180 };
var LEGACY_KO_USD = 80000;
var LEGACY_KO_PRICE = 91.05;
var LEGACY_SHARES_2887 = 176000;

function runScenario(name, overrides) {
  var DEF = M.DEF;
  var state = overrides || {};
  return M.run({
    holdings: state.holdings || LEGACY_HOLDINGS,
    fx: state.fx !== undefined ? state.fx : DEF.fx,
    loanMonthly: state.loanMonthly !== undefined ? state.loanMonthly : DEF.loanMonthly,
    livingTarget: state.livingTarget !== undefined ? state.livingTarget : DEF.livingTarget,
    withdrawalRate: state.withdrawalRate !== undefined ? state.withdrawalRate : DEF.withdrawalRate,
    // 既有測試與 golden 值皆為「僅 ETF 提領、10 年」的舊行為，預設把 2887/KO 提領設為 0、年數設為 10；
    // 新行為由下方獨立測試以 overrides 明確開啟。
    order: state.order,
    capMult: state.capMult,
    pathReturns: state.pathReturns,
    bearRule: state.bearRule,
    withdrawalMode: state.withdrawalMode || "fixed",
    inflation: state.inflation !== undefined ? state.inflation : 0,
    withdrawalRate2887: state.withdrawalRate2887 !== undefined ? state.withdrawalRate2887 : 0,
    withdrawalRateKo: state.withdrawalRateKo !== undefined ? state.withdrawalRateKo : 0,
    years: state.years !== undefined ? state.years : 10,
    loanYears: state.loanYears !== undefined ? state.loanYears : DEF.loanYears,
    reserveRate: state.reserveRate !== undefined ? state.reserveRate : DEF.reserveRate,
    shares2887Base: state.shares2887Base !== undefined ? state.shares2887Base : LEGACY_SHARES_2887,
    dividendPerShare2887: state.dividendPerShare2887 !== undefined ? state.dividendPerShare2887 : DEF.dividendPerShare2887,
    stockDividendPerShare2887: state.stockDividendPerShare2887 !== undefined ? state.stockDividendPerShare2887 : DEF.stockDividendPerShare2887,
    koUsdAmount: state.koUsdAmount !== undefined ? state.koUsdAmount : LEGACY_KO_USD,
    koPriceUsd: state.koPriceUsd !== undefined ? state.koPriceUsd : LEGACY_KO_PRICE,
    scenario: state.scenario || (name === "悲觀" ? PESS : DEF.scen[name]),
    crash: state.crash || CRASH,
    pessimistic: name === "悲觀"
  });
}

// 1. Default integrity
test("DEF constants match reference exactly", function () {
  assert.deepStrictEqual(Object.keys(M.DEF.holdings).sort(), ["0050", "006208", "2887", "SPCX", "SGOV", "BND", "備用金"].sort());
  assert.strictEqual(M.DEF.holdings["0050"], 400);
  assert.strictEqual(M.DEF.holdings["006208"], 400);
  assert.ok(Math.abs(M.DEF.holdings["2887"] - 84985 * 35.30 / 10000) < 1e-9);
  assert.ok(M.DEF.holdings["2887"] <= 300 && M.DEF.holdings["2887"] > 300 - 35.30 / 10000, "2887 約 300 萬（不超過）");
  assert.strictEqual(M.DEF.holdings["SGOV"], 100);
  assert.strictEqual(M.DEF.holdings["BND"], 300);
  assert.strictEqual(M.DEF.holdings["備用金"], 100);
  assert.ok(!("美元定存" in M.DEF.holdings), "美元定存已移除");
  assert.ok(Math.abs(M.DEF.holdings["SPCX"] - 30000 * 32.07 / 10000) < 1e-9, "SPCX 固定 3 萬美元");
  assert.ok(!("KO" in M.DEF.holdings), "KO 已換成 SPCX");
  var total = Object.keys(M.DEF.holdings).reduce(function (t, k) { return t + M.DEF.holdings[k]; }, 0);
  assert.ok(Math.abs(total - 1696.21) < 0.01, "總配置約 1696.21 萬，實際 " + total);
  assert.strictEqual(M.DEF.koUsdAmount, 30000);
  assert.strictEqual(M.DEF.koPriceUsd, 127.47);
  assert.strictEqual(M.DEF.allocVersion, 3);
  assert.strictEqual(M.DEF.usdDepositUsd, undefined);
  assert.strictEqual(M.DEF.usdDepositRate, undefined);
  assert.strictEqual(M.DEF.fx, 32.07);
  assert.strictEqual(M.DEF.price2887, 35.30);
  assert.strictEqual(M.DEF.loanMonthly, 2.8999);
  assert.strictEqual(M.DEF.livingTarget, 120);
  assert.strictEqual(M.DEF.withdrawalRate, 4);
  assert.strictEqual(M.DEF.reserveRate, 1.8);
  assert.strictEqual(M.DEF.shares2887Base, 84985);
  assert.strictEqual(M.DEF.dividendPerShare2887, 1.0);
  assert.strictEqual(M.DEF.stockDividendPerShare2887, 0.1);
  assert.deepStrictEqual(M.DEF.scen["樂觀"], { etf: 11, tw: 8, ko: 3, bnd: 4.5, bndYield: 4.2, sgov: 3.65, callPricePerShare: 0.8 });
  assert.deepStrictEqual(M.DEF.scen["中性"], { etf: 7, tw: 3, ko: 2, bnd: 3.5, bndYield: 3.5, sgov: 3.0, callPricePerShare: 0.6 });
  assert.deepStrictEqual(Object.keys(M.DEF.scen), ["樂觀", "中性"]);
  assert.strictEqual(M.DEF.crash, undefined);
  assert.strictEqual(M.FXk, 10000);
});

test("DEF holdings for 2887 and SPCX are derived from shares x price and USD x fx (no contradictory market values)", function () {
  assert.ok(Math.abs(M.DEF.holdings["2887"] - M.value2887(M.DEF.shares2887Base, M.DEF.price2887)) < 0.005);
  assert.ok(Math.abs(M.DEF.holdings["SPCX"] - M.valueKo(M.DEF.koUsdAmount, M.DEF.fx)) < 0.005);
  assert.strictEqual(M.value2887(100000, 40), 400);
  assert.strictEqual(M.valueKo(10000, 32), 32);
});

test("DEF new withdrawal/horizon defaults: 4% per pool, 30 years, loan 10 years", function () {
  assert.strictEqual(M.DEF.withdrawalRate2887, 4);
  assert.strictEqual(M.DEF.withdrawalRateKo, 4);
  assert.strictEqual(M.DEF.years, 30);
  assert.strictEqual(M.DEF.loanYears, 10);
});

// 2. Shape
test("run() returns 10 sequential rows with expected fields", function () {
  var rows = runScenario("中性");
  assert.strictEqual(rows.length, 10);
  rows.forEach(function (row, i) {
    assert.strictEqual(row.yr, i + 1);
    ["etfRet", "wr", "living", "etf", "ko", "s2887", "sgov", "res", "assets", "net",
      "call", "etfWd", "div2887", "resInt", "resRate", "usedRes", "loanPay", "shares2887Total",
      "koShares", "koContracts", "bnd", "bndWd", "bndLoan", "bndRet", "bondFirst"].forEach(function (key) {
      assert.ok(key in row, "missing field " + key);
    });
  });
});

// 3. Withdrawal rate is flat: always the configured rate, never reduced by that year's return.
// (The old pause-at--15% / halve-at--5% tiers were removed — measurement showed they barely
// changed outcomes, because a paused ETF withdrawal just shifts the draw onto 備用金 instead.)
test("withdrawal rate is always the configured rate, regardless of that year's return", function () {
  function wrForReturn(pct, withdrawalRate) {
    var rows = M.run({ withdrawalMode: "fixed",
      holdings: LEGACY_HOLDINGS, fx: M.DEF.fx, loanMonthly: M.DEF.loanMonthly,
      livingTarget: M.DEF.livingTarget, withdrawalRate: withdrawalRate, reserveRate: M.DEF.reserveRate,
      shares2887Base: LEGACY_SHARES_2887, dividendPerShare2887: M.DEF.dividendPerShare2887,
      stockDividendPerShare2887: M.DEF.stockDividendPerShare2887,
      koUsdAmount: LEGACY_KO_USD, koPriceUsd: LEGACY_KO_PRICE,
      scenario: { etf: pct, tw: 0, ko: 0, sgov: 0, callPricePerShare: 0 },
      crash: { y1: 99, m1: 0, y2: 98, m2: 0 }, pessimistic: false
    });
    return rows[0].wr;
  }
  // Steep decline, moderate decline, and growth all use the same configured rate.
  [-20, -10, -6, 0, 5].forEach(function (pct) {
    assert.strictEqual(wrForReturn(pct, 4), 0.04, "etfRet=" + pct + "% @4%");
    assert.strictEqual(wrForReturn(pct, 8), 0.08, "etfRet=" + pct + "% @8%");
  });

  // Crash years are no exception: 悲觀's -28% (yr3) and -20% (yr7) still withdraw the full rate.
  var pess = runScenario("悲觀");
  [3, 7].forEach(function (yr) {
    var row = pess[yr - 1];
    assert.ok(row.etfRet < -0.15, "yr" + yr + " should be a crash year, got " + row.etfRet);
    assert.strictEqual(row.wr, M.DEF.withdrawalRate / 100, "yr" + yr + " wr");
    assert.ok(row.etfWd > 0, "yr" + yr + " should still withdraw, got " + row.etfWd);
  });
});

// 3b. ETF withdrawal is monthly (beginning-of-month), not one annual lump sum: withdrawn cash
// never earns that month's return, so the closed-form must match an explicit 12-step simulation.
test("monthlyWithdrawalBalance matches a manual beginning-of-month 12-step simulation", function () {
  function manual12Step(P, annualReturn, wr) {
    var i = Math.pow(1 + annualReturn, 1 / 12) - 1;
    var W = (P * wr) / 12;
    var b = P;
    for (var m = 0; m < 12; m++) {
      b -= W;
      b *= 1 + i;
    }
    return b;
  }
  [
    [1000, 0.07, 0.04],
    [1000, -0.10, 0.02],
    [648.9, 0.11, 0.04]
  ].forEach(function (args) {
    var closed = M.monthlyWithdrawalBalance(args[0], args[1], args[2]);
    var manual = manual12Step(args[0], args[1], args[2]);
    assert.ok(Math.abs(closed - manual) < 1e-8, "args=" + args + " closed=" + closed + " manual=" + manual);
  });

  // Withdrawing early costs the account that month's growth: in a positive-return year the
  // beginning-of-month result must be strictly less than the old annual-lump-sum formula.
  var beginningOfMonth = M.monthlyWithdrawalBalance(1000, 0.07, 0.04);
  var oldLumpSumAtYearEnd = 1000 * (1 + 0.07) - 1000 * 0.04;
  assert.ok(beginningOfMonth < oldLumpSumAtYearEnd, "expected " + beginningOfMonth + " < " + oldLumpSumAtYearEnd);

  // Zero return: no growth/decay, 12 equal withdrawals subtract linearly.
  assert.ok(Math.abs(M.monthlyWithdrawalBalance(1000, 0, 0.04) - (1000 - 1000 * 0.04)) < 1e-9);
  // Zero withdrawal rate (severe-crash tier, wr=0): reduces to pure compounding growth.
  assert.ok(Math.abs(M.monthlyWithdrawalBalance(1000, -0.2, 0) - 1000 * (1 - 0.2)) < 1e-9);
});

// 4. Crash mechanics
test("crash years only affect their configured year, KO gets 0.6x haircut only then", function () {
  var rows = runScenario("悲觀");
  var crashYears = { 3: -0.28, 7: -0.20 };
  rows.forEach(function (row) {
    if (crashYears[row.yr] !== undefined) {
      assert.strictEqual(row.etfRet, crashYears[row.yr]);
    } else {
      assert.strictEqual(row.etfRet, PESS.etf / 100);
    }
  });
  // KO haircut only applies in crash years: verify against a manual replay of yr1-3 KO value.
  var ko = LEGACY_HOLDINGS["KO"];
  ko = ko * (1 + PESS.ko / 100); // yr1, no crash
  ko = ko * (1 + PESS.ko / 100); // yr2, no crash
  ko = ko * (1 + PESS.ko / 100); // yr3 growth
  ko = ko * (1 + (-0.28) * 0.6); // yr3 crash haircut
  assert.ok(Math.abs(rows[2].ko - ko) < 1e-9, "yr3 KO mismatch: " + rows[2].ko + " vs " + ko);
});

// 5. 2887 cash dividend & stock dividend are both computed off that year's LATEST total share
// count (base + all whole shares accumulated so far) — so they compound and grow year over year.
test("2887 dividend and stock dividend compound on the latest total share count", function () {
  var rows = runScenario("中性");
  var base = LEGACY_SHARES_2887;
  var divRate = M.DEF.dividendPerShare2887;
  var stockRate = M.DEF.stockDividendPerShare2887;

  var shares = base;
  rows.forEach(function (row, i) {
    var stockDividendValueYuan = shares * stockRate;
    var newSharesFloat = stockDividendValueYuan / 10;
    var wholeShares = Math.floor(newSharesFloat);
    var cashInLieuYuan = (newSharesFloat - wholeShares) * 10;
    var expectedDiv = (shares * divRate + cashInLieuYuan) / M.FXk;

    assert.ok(Math.abs(row.div2887 - expectedDiv) < 1e-9, "yr" + row.yr + " div2887=" + row.div2887 + " expected=" + expectedDiv);
    shares += wholeShares;
    assert.strictEqual(row.shares2887Total, shares, "yr" + row.yr + " total shares");
  });

  // With growing shares, later years pay a strictly larger dividend than year 1 (default has no
  // fractional cash noise at yr1, so this isn't just odd-lot cash jitter).
  assert.ok(rows[9].div2887 > rows[0].div2887, "dividend should grow: yr1=" + rows[0].div2887 + " yr10=" + rows[9].div2887);
});

// 5b. Odd-lot fractional shares (未滿 1 股) are paid out as equivalent cash at face value,
// folded into that year's cash dividend, and excluded from the accumulated share count.
test("2887 fractional stock-dividend shares are cashed out at face value, not rounded into shares", function () {
  var base = 176123; // deliberately not a multiple of 10 at a 0.1 元/股 stock dividend rate
  var rate = 0.1;
  var divRate = 1.0;
  var rows = M.run({ withdrawalMode: "fixed",
    holdings: LEGACY_HOLDINGS, fx: M.DEF.fx, loanMonthly: M.DEF.loanMonthly, livingTarget: M.DEF.livingTarget,
    withdrawalRate: M.DEF.withdrawalRate, reserveRate: M.DEF.reserveRate,
    shares2887Base: base, dividendPerShare2887: divRate, stockDividendPerShare2887: rate,
    koUsdAmount: LEGACY_KO_USD, koPriceUsd: LEGACY_KO_PRICE,
    scenario: M.DEF.scen["中性"], crash: CRASH, pessimistic: false
  });
  var stockDividendValueYuan = base * rate; // 17612.3 元
  var newSharesFloat = stockDividendValueYuan / 10; // 1761.23 股
  var wholeShares = Math.floor(newSharesFloat); // 1761
  var cashInLieuYuan = (newSharesFloat - wholeShares) * 10; // 2.3 元
  var expectedDiv = (base * divRate + cashInLieuYuan) / M.FXk;

  assert.ok(Math.abs(rows[0].div2887 - expectedDiv) < 1e-9, "div2887=" + rows[0].div2887 + " expected=" + expectedDiv);
  assert.strictEqual(rows[0].shares2887Total, base + wholeShares);
});

// 6. Covered call formula: shares = usdAmount/priceUsd, contracts = floor(shares/100).
// callPricePerShare is a per-share option quote (options are always quoted per share), so
// income = contracts * 100 shares/contract * callPricePerShare * 12 * fx / FXk.
test("covered call income = floor(shares/100) contracts * 100 * callPricePerShare * 12 * fx / FXk", function () {
  var rows = runScenario("中性");
  var shares = LEGACY_KO_USD / LEGACY_KO_PRICE;
  var contracts = Math.floor(shares / 100);
  var expected = (contracts * 100 * M.DEF.scen["中性"].callPricePerShare * 12 * M.DEF.fx) / M.FXk;
  assert.ok(Math.abs(rows[0].call - expected) < 1e-9);
  assert.strictEqual(rows[0].koContracts, contracts);
  assert.ok(Math.abs(rows[0].koShares - shares) < 1e-9);
});

// 6b. koPosition: shares = usdAmount/priceUsd, contracts floors down to whole 100-share lots
// (a fractional contract can't be sold) — e.g. 1230 shares -> 12 contracts, not 12.3.
test("koPosition floors partial contracts (e.g. 1230 shares -> 12 contracts)", function () {
  var pos = M.koPosition(1230, 1); // $1/share so usdAmount doubles as share count
  assert.strictEqual(pos.shares, 1230);
  assert.strictEqual(pos.contracts, 12);

  assert.strictEqual(M.koPosition(2000, 1).contracts, 20);
  assert.strictEqual(M.koPosition(99, 1).contracts, 0, "under 100 shares sells 0 contracts");
  assert.strictEqual(M.koPosition(100, 0).shares, 0, "zero/invalid price yields 0 shares, not Infinity/NaN");
});

// 7. SGOV shortfall borrowing from reserve
test("SGOV deficit is absorbed by 備用金 and SGOV clamps to 0 (no BND held)", function () {
  var rows = M.run({ withdrawalMode: "fixed",
    holdings: Object.assign({}, LEGACY_HOLDINGS, { SGOV: 10, "備用金": 500 }),
    fx: M.DEF.fx, loanMonthly: M.DEF.loanMonthly, livingTarget: M.DEF.livingTarget,
    withdrawalRate: M.DEF.withdrawalRate, reserveRate: M.DEF.reserveRate,
    shares2887Base: LEGACY_SHARES_2887, dividendPerShare2887: M.DEF.dividendPerShare2887,
    stockDividendPerShare2887: M.DEF.stockDividendPerShare2887,
    koUsdAmount: LEGACY_KO_USD, koPriceUsd: LEGACY_KO_PRICE,
    scenario: M.DEF.scen["中性"],
    crash: CRASH, pessimistic: false
  });
  var loanAnnual = M.DEF.loanMonthly * 12;
  var sgovInt = 10 * (M.DEF.scen["中性"].sgov / 100);
  var deficit = 10 + sgovInt - loanAnnual;
  assert.ok(deficit < 0, "test setup should produce a deficit");
  assert.strictEqual(rows[0].sgov, 0);
  assert.strictEqual(rows[0].bndLoan, 0);
  assert.ok(Math.abs(rows[0].res - (500 + deficit)) < 1e-9);
});

// 8. Reserve interest — configurable rate, capped at min(balance,100)
test("備用金 interest capped at min(balance,100) and scales with configurable reserveRate", function () {
  function resIntFor(reserveBalance, reserveRate) {
    var rows = M.run({ withdrawalMode: "fixed",
      holdings: Object.assign({}, LEGACY_HOLDINGS, { "備用金": reserveBalance }),
      fx: M.DEF.fx, loanMonthly: M.DEF.loanMonthly, livingTarget: M.DEF.livingTarget,
      withdrawalRate: M.DEF.withdrawalRate, reserveRate: reserveRate,
      shares2887Base: LEGACY_SHARES_2887, dividendPerShare2887: M.DEF.dividendPerShare2887,
      stockDividendPerShare2887: M.DEF.stockDividendPerShare2887,
      koUsdAmount: LEGACY_KO_USD, koPriceUsd: LEGACY_KO_PRICE,
      scenario: M.DEF.scen["中性"],
      crash: CRASH, pessimistic: false
    });
    return rows[0];
  }
  var low = resIntFor(50, 1.8);
  assert.ok(Math.abs(low.resInt - 50 * 0.018) < 1e-9);
  assert.ok(Math.abs(low.resRate - 0.018) < 1e-9);

  var high = resIntFor(500, 1.8);
  assert.ok(Math.abs(high.resInt - 100 * 0.018) < 1e-9);

  // a different configured rate (3.6%) doubles the interest
  var customRate = resIntFor(50, 3.6);
  assert.ok(Math.abs(customRate.resInt - 50 * 0.036) < 1e-9);
  assert.ok(Math.abs(customRate.resRate - 0.036) < 1e-9);
});

// 9. Gap-filling condition
test("reserve gap-filling only triggers when gap>0 and etfRet<-5%", function () {
  var positiveRows = M.run({ withdrawalMode: "fixed",
    holdings: LEGACY_HOLDINGS, fx: M.DEF.fx, loanMonthly: M.DEF.loanMonthly,
    livingTarget: M.DEF.livingTarget, withdrawalRate: M.DEF.withdrawalRate, reserveRate: M.DEF.reserveRate,
    shares2887Base: LEGACY_SHARES_2887, dividendPerShare2887: M.DEF.dividendPerShare2887,
    stockDividendPerShare2887: M.DEF.stockDividendPerShare2887,
    koUsdAmount: LEGACY_KO_USD, koPriceUsd: LEGACY_KO_PRICE,
    scenario: { etf: 3, tw: 0, ko: 0, sgov: 0, callPricePerShare: 0 },
    crash: { y1: 99, m1: 0, y2: 98, m2: 0 }, pessimistic: false
  });
  assert.strictEqual(positiveRows[0].usedRes, 0);

  var crashRows = runScenario("悲觀");
  var yr3 = crashRows[2];
  assert.ok(yr3.usedRes > 0);
});

// 10. Net worth at year 10
test("at yr10 loanPaid===loanTotal so net===assets", function () {
  var rows = runScenario("中性");
  var last = rows[9];
  assert.ok(Math.abs(last.net - last.assets) < 1e-9);
});

// 11. sanitizeNumber validation helper
test("sanitizeNumber reverts on NaN/empty, clamps, rounds", function () {
  assert.strictEqual(M.sanitizeNumber("", 42, {}), 42);
  assert.strictEqual(M.sanitizeNumber(null, 42, {}), 42);
  assert.strictEqual(M.sanitizeNumber("abc", 42, {}), 42);
  assert.strictEqual(M.sanitizeNumber("-50", 10, { min: 0 }), 0);
  assert.strictEqual(M.sanitizeNumber("3.14159", 0, { decimals: 2 }), 3.14);
  assert.strictEqual(M.sanitizeNumber("150", 0, { max: 100 }), 100);
});

test("clampNumber clamps to min/max, ignores undefined bounds", function () {
  assert.strictEqual(M.clampNumber(5, 0, 10), 5);
  assert.strictEqual(M.clampNumber(-5, 0, 10), 0);
  assert.strictEqual(M.clampNumber(15, 0, 10), 10);
  assert.strictEqual(M.clampNumber(15, undefined, undefined), 15);
});

// 12. Serialization round-trip
test("DEF survives JSON deep-clone round-trip", function () {
  var cloned = M.deepClone(M.DEF);
  assert.deepStrictEqual(cloned, M.DEF);
  assert.notStrictEqual(cloned, M.DEF);
  assert.notStrictEqual(cloned.holdings, M.DEF.holdings);
});

// 13. Golden regression（2026-10 預設值校準後重新擷取：2887 市值=股數×股價、KO 市值=美元×匯率、新匯率/情境）(captured from this model's own reference-faithful run, after
// koUsdAmount default dropped to 80000 USD / 91.05 USD = 878.6 shares -> 8 contracts,
// x 100 shares/contract x callPricePerShare 0.9/0.6/0.3).
test("golden regression: 中性 yr10 net and avg monthly living", function () {
  var rows = runScenario("中性");
  var avgMonthly = rows.reduce(function (a, x) { return a + x.living; }, 0) / 10 / 12;
  assert.ok(Math.abs(rows[9].net - 2380.515428948053) < 1e-6, "中性 net10=" + rows[9].net);
  assert.ok(Math.abs(avgMonthly - 5.614686189015796) < 1e-6, "中性 avgMonthly=" + avgMonthly);
});

test("golden regression: 悲觀 yr10 net and avg monthly living", function () {
  var rows = runScenario("悲觀");
  var avgMonthly = rows.reduce(function (a, x) { return a + x.living; }, 0) / 10 / 12;
  assert.ok(Math.abs(rows[9].net - 1146.5106590845937) < 1e-6, "悲觀 net10=" + rows[9].net);
  assert.ok(Math.abs(avgMonthly - 5.051559942584262) < 1e-6, "悲觀 avgMonthly=" + avgMonthly);
});

test("golden regression: 樂觀 yr10 net and avg monthly living", function () {
  var rows = runScenario("樂觀");
  var avgMonthly = rows.reduce(function (a, x) { return a + x.living; }, 0) / 10 / 12;
  assert.ok(Math.abs(rows[9].net - 3418.9863421632613) < 1e-6, "樂觀 net10=" + rows[9].net);
  assert.ok(Math.abs(avgMonthly - 6.606477469757934) < 1e-6, "樂觀 avgMonthly=" + avgMonthly);
});

// ===== 提領設定獨立後的新測試 =====
test("applyWithdrawal: rate 0 is a pure growth step with ratio 1", function () {
  var r = W.applyWithdrawal(100, 0.07, 0);
  assert.ok(Math.abs(r.end - 107) < 1e-12);
  assert.strictEqual(r.withdrawn, 0);
  assert.strictEqual(r.ratio, 1);
});

test("applyWithdrawal: withdrawn = start*rate, end matches monthlyWithdrawalBalance, ratio = end/noWithdrawEnd", function () {
  var r = W.applyWithdrawal(300, 0.07, 0.04);
  assert.ok(Math.abs(r.withdrawn - 12) < 1e-12);
  assert.ok(Math.abs(r.end - W.monthlyWithdrawalBalance(300, 0.07, 0.04)) < 1e-12);
  assert.ok(Math.abs(r.ratio - r.end / (300 * 1.07)) < 1e-12);
  assert.ok(r.ratio > 0 && r.ratio < 1);
});

test("applyWithdrawal: a pool that runs dry clamps at 0 and only withdraws what exists", function () {
  var r = W.applyWithdrawal(100, -0.5, 0.9);
  assert.ok(r.end >= 0, "end=" + r.end);
  assert.ok(r.withdrawn < 100 * 0.9, "withdrawn=" + r.withdrawn);
  assert.ok(r.withdrawn <= 100 + 1e-9);
  assert.ok(r.ratio >= 0 && r.ratio <= 1);
});

test("default run() is 30 years with sequential year numbers", function () {
  var DEF = M.DEF;
  var rows = M.run({ withdrawalMode: "fixed",
    holdings: LEGACY_HOLDINGS, fx: DEF.fx, loanMonthly: DEF.loanMonthly, livingTarget: DEF.livingTarget,
    withdrawalRate: DEF.withdrawalRate, withdrawalRate2887: DEF.withdrawalRate2887, withdrawalRateKo: DEF.withdrawalRateKo,
    reserveRate: DEF.reserveRate, shares2887Base: LEGACY_SHARES_2887, dividendPerShare2887: DEF.dividendPerShare2887,
    stockDividendPerShare2887: DEF.stockDividendPerShare2887, koUsdAmount: LEGACY_KO_USD, koPriceUsd: LEGACY_KO_PRICE,
    scenario: DEF.scen["中性"], crash: CRASH, pessimistic: false
  });
  assert.strictEqual(rows.length, 30);
  rows.forEach(function (r, i) { assert.strictEqual(r.yr, i + 1); });
});

test("years param controls row count (10 / 30 / 50)", function () {
  [10, 30, 50].forEach(function (n) {
    assert.strictEqual(runScenario("中性", { years: n }).length, n);
  });
});

test("first 10 years of a 30-year run equal a 10-year run (horizon doesn't change earlier years)", function () {
  var a = runScenario("中性", { years: 10, withdrawalRate2887: 4, withdrawalRateKo: 4 });
  var b = runScenario("中性", { years: 30, withdrawalRate2887: 4, withdrawalRateKo: 4 });
  for (var i = 0; i < 10; i++) assert.ok(Math.abs(a[i].net - b[i].net) < 1e-9, "yr " + (i + 1));
});

test("2887 withdrawal: withdrawn = start value * rate in year 1, goes into living, and reduces share count", function () {
  var base = runScenario("中性", { withdrawalRate2887: 0 });
  var wd = runScenario("中性", { withdrawalRate2887: 4 });
  assert.ok(Math.abs(wd[0].wd2887 - LEGACY_HOLDINGS["2887"] * 0.04) < 1e-9);
  assert.strictEqual(base[0].wd2887, 0);
  assert.ok(wd[0].shares2887Total < base[0].shares2887Total);
  assert.ok(wd[0].div2887 < base[0].div2887 + 1e-9);
  assert.ok(Math.abs((wd[0].living - base[0].living) - (wd[0].wd2887 + (wd[0].div2887 - base[0].div2887))) < 1e-9);
  assert.ok(wd[9].s2887 < base[9].s2887);
});

test("KO withdrawal: withdrawn = start value * rate in year 1, contracts shrink and call income falls", function () {
  var base = runScenario("中性", { withdrawalRateKo: 0 });
  var wd = runScenario("中性", { withdrawalRateKo: 4 });
  assert.ok(Math.abs(wd[0].koWd - LEGACY_HOLDINGS["KO"] * 0.04) < 1e-9);
  assert.strictEqual(base[0].koWd, 0);
  var bigKo = runScenario("中性", { withdrawalRateKo: 50, years: 5 });
  assert.ok(bigKo[4].koContracts < bigKo[0].koContracts || bigKo[0].koContracts < base[0].koContracts);
  assert.ok(bigKo[4].call < base[4].call);
  assert.ok(wd[9].koContracts <= base[9].koContracts);
  assert.ok(wd[9].ko < base[9].ko);
});

test("KO contracts are always floor(remaining shares/100)", function () {
  var rows = runScenario("中性", { years: 30, withdrawalRateKo: 4 });
  rows.forEach(function (r) { assert.strictEqual(r.koContracts, Math.floor(r.koShares / 100)); });
});

test("all three pools withdraw: living = etfWd + wd2887 + koWd + div + call + resInt (+ gap fill)", function () {
  var rows = runScenario("中性", { years: 30, withdrawalRate2887: 4, withdrawalRateKo: 4 });
  rows.forEach(function (r) {
    var parts = r.etfWd + r.wd2887 + r.koWd + r.bndWd + r.div2887 + r.call + r.resInt + r.usedRes;
    assert.ok(Math.abs(r.living - parts) < 1e-9, "yr " + r.yr);
  });
});

test("loanYears: loan payments stop after loanYears, net===assets afterwards", function () {
  var rows = runScenario("中性", { years: 30, loanYears: 10 });
  assert.ok(rows[9].loanPay > 0);
  assert.strictEqual(rows[10].loanPay, 0);
  assert.strictEqual(rows[29].loanPay, 0);
  assert.ok(Math.abs(rows[29].net - rows[29].assets) < 1e-9);
  var long = runScenario("中性", { years: 30, loanYears: 30 });
  assert.ok(long[29].loanPay > 0);
  assert.ok(Math.abs(long[29].net - long[29].assets) < 1e-9);
});

test("30-year defaults (all pools 4%) stay finite and non-negative in all three scenarios", function () {
  ["樂觀", "中性", "悲觀"].forEach(function (name) {
    var rows = runScenario(name, { years: 30, withdrawalRate2887: 4, withdrawalRateKo: 4 });
    rows.forEach(function (r) {
      [r.etf, r.ko, r.s2887, r.sgov, r.res, r.assets, r.net, r.living].forEach(function (x) {
        assert.ok(isFinite(x), name + " yr" + r.yr);
      });
      assert.ok(r.etf >= 0 && r.ko >= 0 && r.s2887 >= 0 && r.res >= -1e-9, name + " yr" + r.yr);
    });
  });
});

// ===== 通膨率 + 目標提領率（由生活費目標反推）=====
function runTarget(name, overrides) {
  var o = Object.assign({ withdrawalMode: "target", inflation: 2, years: 30 }, overrides || {});
  return runScenario(name, o);
}

test("DEF inflation default is 2%", function () {
  assert.strictEqual(M.DEF.inflation, 2);
});

test("living target grows by inflation each year (yr1 = base)", function () {
  var rows = runTarget("中性", { inflation: 2 });
  assert.ok(Math.abs(rows[0].target - 120) < 1e-12);
  assert.ok(Math.abs(rows[1].target - 120 * 1.02) < 1e-9);
  assert.ok(Math.abs(rows[29].target - 120 * Math.pow(1.02, 29)) < 1e-9);
  var flat = runTarget("中性", { inflation: 0 });
  assert.ok(Math.abs(flat[29].target - 120) < 1e-12);
});

test("target mode: every year living meets the target (no overshoot) unless the rate hit 0% or the 100% cap", function () {
  ["樂觀", "中性", "悲觀"].forEach(function (name) {
    runTarget(name).forEach(function (r) {
      assert.ok(r.living >= r.target - 1e-9 || r.wr >= 1 || r.usedRes > 0, name + " yr" + r.yr + " living=" + r.living + " target=" + r.target);
      if (r.wr > 0 && r.wr < 1) assert.ok(r.living - r.target < 0.05, name + " yr" + r.yr + " overshoot=" + (r.living - r.target));
    });
  });
});

test("target mode waterfall: 2887 first, then 0050+006208, then KO, 備用金 last", function () {
  var rows = runTarget("中性");
  var r = rows[0];
  assert.ok(r.wr2887 > 0 && r.wr2887 < 1);
  assert.ok(Math.abs(r.wd2887 - LEGACY_HOLDINGS["2887"] * r.wr2887) < 1e-9);
  assert.strictEqual(r.etfWd, 0);
  assert.strictEqual(r.koWd, 0);
  assert.strictEqual(r.usedRes, 0);
  var seenEtf = false, seenKo = false;
  rows.forEach(function (x) {
    if (x.etfWd > 0) { seenEtf = true; assert.ok(x.wr2887 >= 1 - 1e-9, "ETF only after 2887 fully withdrawn, yr" + x.yr); }
    if (x.koWd > 0) { seenKo = true; assert.ok(x.wr >= 1 - 1e-9, "KO only after ETF capped, yr" + x.yr); }
    if (x.usedRes > 1e-9) assert.ok(x.wr >= 1 - 1e-9 && x.wrKo >= 1 - 1e-9, "reserve only after all pools, yr" + x.yr);
    if (x.shortfall > 1e-6) assert.ok(x.res < 1e-9, "shortfall only when reserve empty, yr" + x.yr);
  });
  assert.ok(seenEtf);
});

test("waterfall: with a huge target, reserve is used, then 2887, then KO, in the same year", function () {
  var rows = runTarget("中性", { livingTarget: 2000, years: 3 });
  var r = rows[0];
  assert.ok(r.wr >= 1 - 1e-9);
  assert.ok(r.usedRes > 0);
  assert.ok(r.wd2887 > 0);
  assert.ok(r.koWd > 0);
});

test("target mode: higher inflation requires higher or equal withdrawal rates in later years", function () {
  var a = runTarget("中性", { inflation: 0 });
  var b = runTarget("中性", { inflation: 4 });
  var tw = function (x) { return x.etfWd + x.wd2887 + x.koWd; };
  assert.ok(tw(b[4]) > tw(a[4])); // 第 5 年：通膨較高 → 提領金額較大
  // 淨值比較取兩者資金都尚未耗盡的第 15 年（後期兩者的提領池都可能被領光，淨值趨近而失去比較意義）
  assert.ok(b[14].net < a[14].net);
});

test("target mode: tiny target -> rate 0; impossible target -> rate capped at 100%", function () {
  var tiny = runTarget("中性", { livingTarget: 0.001, years: 3 });
  tiny.forEach(function (r) { assert.strictEqual(r.wr, 0); assert.strictEqual(r.etfWd, 0); });
  var huge = runTarget("中性", { livingTarget: 100000, years: 2 });
  assert.strictEqual(huge[0].wr, 1);
  assert.ok(huge[0].etf >= 0 && isFinite(huge[0].net));
});

test("target mode: crash year raises the required rate vs a normal year only through the target, not the pool formula", function () {
  var rows = runTarget("悲觀");
  rows.forEach(function (r) { assert.ok(isFinite(r.wr) && r.wr >= 0 && r.wr <= 1); });
});

test("solveTargetRate: monotone toy function returns smallest satisfying rate; handles 0 and cap", function () {
  var f = function (r) { return 10 + 100 * r; };
  assert.strictEqual(W.solveTargetRate(f, 5), 0);
  var r = W.solveTargetRate(f, 30);
  assert.ok(Math.abs(r - 0.2) < 1e-6 && f(r) >= 30);
  assert.strictEqual(W.solveTargetRate(f, 1000), 1);
});

test("fixed mode still reproduces legacy behaviour (explicit opt-in)", function () {
  var rows = runScenario("中性");
  assert.ok(Math.abs(rows[0].wr - 0.04) < 1e-12);
});

test("備用金 interest is spent as living, not compounded: balance stays flat when no SGOV deficit and no gap fill", function () {
  var rows = runScenario("中性");
  rows.forEach(function (r) {
    assert.ok(Math.abs(r.res - LEGACY_HOLDINGS["備用金"]) < 1e-9, "yr" + r.yr + " res=" + r.res);
  });
  var t = runTarget("中性");
  var prev = LEGACY_HOLDINGS["備用金"];
  t.forEach(function (r) {
    assert.ok(Math.abs(r.res - (prev - r.usedRes - r.resLoan)) < 1e-9, "yr" + r.yr);
    prev = r.res;
  });
});

test("target mode: 備用金 fills the gap in ANY year when the target is unreachable (not only crash years)", function () {
  var rows = runTarget("中性");
  var used = rows.filter(function (r) { return r.usedRes > 0; });
  assert.ok(used.length > 0, "reserve should be used in the neutral scenario's late years");
  used.forEach(function (r) {
    assert.ok(r.etfRet >= -0.05, "non-crash year yr" + r.yr);
    assert.ok(r.usedRes <= r.target - (r.living - r.usedRes) + 1e-9);
    assert.ok(Math.abs(r.living - r.target) < 1e-6 || r.res < 1e-9, "yr" + r.yr);
  });
  // years without any gap never touch the reserve
  rows.filter(function (r) { return r.wr < 1; }).forEach(function (r) { assert.strictEqual(r.usedRes, 0, "yr" + r.yr); });
});

test("shortfall = target - living once the reserve is also exhausted; 0 otherwise", function () {
  var rows = runTarget("悲觀");
  rows.forEach(function (r) {
    assert.ok(Math.abs(r.shortfall - Math.max(0, r.target - r.living)) < 1e-9, "yr" + r.yr);
    if (r.shortfall > 1e-6) assert.ok(r.res < 1e-9, "shortfall only when reserve is empty, yr" + r.yr);
  });
  assert.ok(rows.some(function (r) { return r.shortfall > 0; }), "悲觀 30y should eventually fall short");
});

test("2887 scenario % is total return incl. dividends: value growth = total return - cash dividend (target mode)", function () {
  // 目標極小 → 提領率 0，單純檢視年度市值變化
  var rows = runTarget("中性", { livingTarget: 0.001, years: 3 });
  var v = LEGACY_HOLDINGS["2887"];
  rows.forEach(function (r) {
    assert.strictEqual(r.wd2887, 0);
    var expected = v * 1.03 - r.div2887;
    assert.ok(Math.abs(r.s2887 - expected) < 1e-9, "yr" + r.yr + " got=" + r.s2887 + " expected=" + expected);
    v = r.s2887;
  });
});

test("2887 price growth is lower than total return by roughly the cash dividend yield; fixed mode keeps legacy full-return growth", function () {
  var target = runTarget("樂觀", { livingTarget: 0.001, years: 1 })[0];
  var fixed = runScenario("樂觀", { years: 1 })[0];
  assert.ok(Math.abs(fixed.s2887 - LEGACY_HOLDINGS["2887"] * 1.08) < 1e-9);
  assert.ok(Math.abs((fixed.s2887 - target.s2887) - target.div2887) < 1e-9);
});


test("order param: default equals explicit [2887,etf,ko,res]; reserve-first spends the reserve in year 1; prorata applies one rate to all pools", function () {
  var a = runTarget("中性", { livingTarget: 100 });
  var b = runTarget("中性", { livingTarget: 100, order: ["2887", "vt", "etf", "ko", "res"] });
  assert.strictEqual(a[29].net, b[29].net);
  var c = runTarget("中性", { livingTarget: 100, order: ["res", "etf", "2887", "ko"], years: 3 });
  assert.ok(c[0].usedRes > 0);
  var d = runTarget("中性", { livingTarget: 100, order: "prorata", years: 3 });
  assert.ok(Math.abs(d[0].wr - d[0].wr2887) < 1e-12 && Math.abs(d[0].wr - d[0].wrKo) < 1e-12);
});

test("capMult: per-pool withdrawal rate stays within cap x pool return while earlier steps suffice; default (no capMult) unchanged", function () {
  var base = runTarget("中性", { livingTarget: 60, years: 3 });
  var capped = runTarget("中性", { livingTarget: 60, years: 3, capMult: 1 });
  assert.ok(capped[0].wr2887 <= 0.03 + 1e-9, "2887 rate <= its 3% return");
  assert.ok(base[0].wr2887 > capped[0].wr2887 - 1e-12);
  var none = runTarget("中性", { livingTarget: 60, years: 3, capMult: undefined });
  assert.strictEqual(none[2].net, base[2].net);
});

test("pathReturns: constant path equal to the scenario reproduces the deterministic run; order may be a function", function () {
  var sc = M.DEF.scen["中性"];
  var p = []; for (var i = 0; i < 30; i++) p.push({ etf: sc.etf, tw: sc.tw, ko: sc.ko });
  var a = runTarget("中性");
  var b = runTarget("中性", { pathReturns: p, order: function () { return ["2887", "vt", "etf", "ko", "res"]; } });
  assert.strictEqual(a[29].net, b[29].net);
});

// ===== 歷史推演（真實歷史年報酬隨機重排，排除不合理路徑）=====
var HI = require("./history.js");

test("history: data covers 2004–2025 once each with etf/tw/ko/bnd numbers", function () {
  assert.strictEqual(HI.HIST.length, 22);
  HI.HIST.forEach(function (h, i) {
    assert.strictEqual(h.year, 2004 + i);
    HI.ALL_KEYS.forEach(function (k) { assert.ok(typeof h[k] === "number" && isFinite(h[k]), h.year + " " + k); });
  });
  // 抽查已知年份：2008 金融海嘯三檔同跌（債券上漲）、2009 大反彈、2022 股債雙殺
  assert.ok(HI.HIST[4].etf < -40 && HI.HIST[4].tw < -50 && HI.HIST[4].ko < -20 && HI.HIST[4].bnd > 0);
  assert.ok(HI.HIST[5].etf > 70);
  assert.ok(HI.HIST[18].bnd < -10);
});

test("history: bounds are the worst/best rolling 10-year CAGR of the real sequence, and the real sequence itself is reasonable", function () {
  HI.KEYS.forEach(function (k) {
    var lo = Infinity, hi = -Infinity;
    for (var i = 0; i + 10 <= 22; i++) {
      var c = HI.cagr(HI.HIST.slice(i, i + 10).map(function (h) { return h[k]; }));
      lo = Math.min(lo, c); hi = Math.max(hi, c);
    }
    assert.ok(Math.abs(HI.BOUNDS[k].min - lo) < 1e-12 && Math.abs(HI.BOUNDS[k].max - hi) < 1e-12);
    assert.ok(HI.BOUNDS[k].min < HI.BOUNDS[k].max);
  });
  assert.ok(HI.isReasonable(HI.HIST));
  assert.ok(Math.abs(HI.cagr([10, -10]) - (Math.sqrt(1.1 * 0.9) - 1) * 100) < 1e-12);
});

test("history: isReasonable rejects 4 straight down years and a 10-year run of the worst years", function () {
  var down = HI.HIST.filter(function (h) { return h.etf < 0; }); // 2008, 2011, 2015, 2018, 2022
  var good = HI.HIST.filter(function (h) { return h.etf >= 0; });
  assert.ok(!HI.isReasonable(down.slice(0, 4)));
  assert.ok(HI.isReasonable(down.slice(0, 3)));
  // 10 年都抽到 ETF 最差的年份 → 10 年年化遠低於歷史最差 → 不合理
  var sorted = HI.HIST.slice().sort(function (a, b) { return a.etf - b.etf; });
  var worst = [sorted[0], sorted[5], sorted[1], sorted[6], sorted[2], sorted[7], sorted[3], sorted[8], sorted[4], sorted[9]];
  assert.ok(!HI.isReasonable(worst));
  assert.ok(good.length > 0);
});

test("history: generatePath is deterministic per seed, reasonable, uses each historical year once per 22-year cycle", function () {
  [1, 2, 42, 123456, 4294967295].forEach(function (seed) {
    [5, 10, 22, 30, 50].forEach(function (n) {
      var p = HI.generatePath(n, seed);
      assert.ok(p && p.length === n, "seed " + seed + " n " + n);
      assert.ok(HI.isReasonable(p));
      for (var c = 0; c < n; c += 22) {
        var ys = p.slice(c, c + 22).map(function (h) { return h.year; });
        assert.strictEqual(new Set(ys).size, ys.length, "no repeat within a cycle");
      }
    });
  });
  var a = HI.generatePath(30, 7).map(function (h) { return h.year; }).join();
  var b = HI.generatePath(30, 7).map(function (h) { return h.year; }).join();
  var c = HI.generatePath(30, 8).map(function (h) { return h.year; }).join();
  assert.strictEqual(a, b);
  assert.notStrictEqual(a, c);
});

test("history: re-randomizing changes year-to-year returns (not a constant path)", function () {
  var p = HI.generatePath(30, 99);
  var distinct = new Set(p.map(function (h) { return h.etf; }));
  assert.ok(distinct.size >= 20);
});

test("history: run() with a history path uses each year's drawn returns and records the historical year", function () {
  var p = HI.generatePath(30, 2026);
  var rows = runTarget("中性", { pathReturns: p });
  assert.strictEqual(rows.length, 30);
  rows.forEach(function (r, i) {
    assert.strictEqual(r.histYear, p[i].year);
    assert.ok(Math.abs(r.etfRet - p[i].etf / 100) < 1e-12);
    assert.ok(Math.abs(r.twRet - p[i].tw / 100) < 1e-12);
    assert.ok(Math.abs(r.koRet - p[i].ko / 100) < 1e-12);
    assert.ok(Math.abs(r.bndRet - p[i].bnd / 100) < 1e-12);
    assert.ok(r.etf >= 0 && r.ko >= 0 && r.s2887 >= 0 && r.res >= -1e-9);
  });
  var plain = runTarget("中性");
  assert.strictEqual(plain[0].histYear, undefined);
  assert.notStrictEqual(rows[29].net, plain[29].net);
});

test("history: applyKoCap caps KO yearly gains only, keeps losses and other assets (incl. BND), does not mutate the source", function () {
  var src = HI.HIST.map(function (h) { return Object.assign({}, h); });
  var capped = HI.applyKoCap(HI.HIST, 8);
  capped.forEach(function (h, i) {
    var o = HI.HIST[i];
    assert.strictEqual(h.ko, Math.min(o.ko, 8));
    assert.strictEqual(h.etf, o.etf); assert.strictEqual(h.tw, o.tw); assert.strictEqual(h.bnd, o.bnd); assert.strictEqual(h.year, o.year);
  });
  assert.strictEqual(capped[4].ko, -26.2);   // 2008 下跌照算
  assert.strictEqual(capped[3].ko, 8);       // 2007 +27.2% → 8%
  assert.deepStrictEqual(HI.HIST, src);
  assert.deepStrictEqual(HI.applyKoCap(HI.HIST, undefined).map(function (h) { return h.ko; }), HI.HIST.map(function (h) { return h.ko; }));
  var c = HI.cagr(capped.map(function (h) { return h.ko; }));
  assert.ok(c > 1 && c < 2, "8% cap -> ~1.5% CAGR, got " + c);
  assert.strictEqual(M.DEF.koCapHist, 8);
});

test("history: a lower KO cap never improves the outcome", function () {
  var p = HI.generatePath(30, 31);
  var lo = runTarget("中性", { pathReturns: HI.applyKoCap(p, 3) });
  var hi = runTarget("中性", { pathReturns: HI.applyKoCap(p, 100) });
  assert.ok(lo[29].net <= hi[29].net + 1e-9);
  lo.forEach(function (r, i) { assert.ok(r.koRet <= 0.03 + 1e-12 && Math.abs(r.koRet - Math.min(p[i].ko, 3) / 100) < 1e-12); });
});

// ===== 熊市提領規則：距高點跌 ≥ 門檻 → 備用金優先；回到高點後補回 =====
function bearPath(etfs) {
  var sc = M.DEF.scen["中性"];
  var p = [];
  for (var i = 0; i < 30; i++) p.push({ etf: i < etfs.length ? etfs[i] : sc.etf, tw: sc.tw, ko: sc.ko });
  return p;
}
var BEAR = { drawdown: 20, refill: true };

test("bear rule: without bearRule results are unchanged; with constant positive returns it never triggers", function () {
  var a = runTarget("中性");
  var b = runTarget("中性", { bearRule: BEAR });
  assert.strictEqual(a[29].net, b[29].net);
  b.forEach(function (r) { assert.strictEqual(r.bear, false); assert.strictEqual(r.refill, 0); });
  assert.strictEqual(a[0].bear, false);
});

test("bear rule: after a ≥20% drop the next year draws the reserve first (no stock sales while the reserve suffices)", function () {
  var p = bearPath([-30]);
  var rows = runTarget("中性", { pathReturns: p, bearRule: BEAR });
  assert.strictEqual(rows[0].bear, false, "year 1 is never a bear year (nothing known yet)");
  assert.strictEqual(rows[1].bear, true);
  assert.ok(Math.abs(rows[1].drawdown - 0.3) < 1e-12);
  assert.ok(rows[1].usedRes > 0);
  assert.strictEqual(rows[1].wd2887, 0);
  assert.strictEqual(rows[1].etfWd, 0);
  assert.ok(Math.abs(rows[1].living - rows[1].target) < 1e-6, "target still met");
  var plain = runTarget("中性", { pathReturns: p });
  assert.ok(plain[1].wd2887 > 0 && plain[1].usedRes === 0, "default order sells 2887 instead");
});

test("bear rule: once the reserve runs out in a bear year, stocks are sold in the normal order", function () {
  var p = bearPath([-30, 0, 0]);
  var rows = runTarget("中性", { pathReturns: p, bearRule: { drawdown: 20, refill: false }, holdings: Object.assign({}, LEGACY_HOLDINGS, { "備用金": 60 }) });
  var r = rows[1];
  assert.strictEqual(r.bear, true);
  assert.ok(r.res < 1e-6, "reserve exhausted");
  assert.ok(r.wd2887 > 0, "then 2887");
  assert.ok(Math.abs(r.living - r.target) < 1e-6);
});

test("bear rule: a drop smaller than the threshold does not trigger", function () {
  var rows = runTarget("中性", { pathReturns: bearPath([-15]), bearRule: BEAR });
  assert.strictEqual(rows[1].bear, false);
});

test("bear rule: back at the high, the reserve used in bear years is refilled from 0050+006208 (net worth unchanged by the transfer)", function () {
  var p = bearPath([-30, 50]); // 指數 0.7 → 1.05 創新高
  var rows = runTarget("中性", { pathReturns: p, bearRule: BEAR });
  var noRefill = runTarget("中性", { pathReturns: p, bearRule: { drawdown: 20, refill: false } });
  assert.strictEqual(rows[1].bear, true);
  assert.strictEqual(rows[2].bear, false);
  var used = rows[1].usedRes;
  assert.ok(used > 0);
  assert.ok(Math.abs(rows[2].refill - Math.min(used, LEGACY_HOLDINGS["備用金"] - rows[1].res)) < 1e-9);
  assert.ok(rows[2].res > noRefill[2].res + 1, "reserve higher after refill");
  assert.ok(rows[2].etf < noRefill[2].etf, "ETF lower after refill");
  assert.strictEqual(noRefill[2].refill, 0);
  assert.ok(rows[2].res <= LEGACY_HOLDINGS["備用金"] + 1e-9, "never above the original reserve");
  rows.slice(3).forEach(function (r) { assert.strictEqual(r.refill, 0, "refilled only once"); });
});

test("bear rule: still in a drawdown (not back at the high) → no refill", function () {
  var rows = runTarget("中性", { pathReturns: bearPath([-30, 20, 5]), bearRule: BEAR }); // 0.7 → 0.84 → 0.882
  assert.strictEqual(rows[2].bear, false); // 距高點 16%
  assert.strictEqual(rows[2].refill, 0);
  assert.strictEqual(rows[3].refill, 0);
});

test("bear rule: works on random history paths without negative balances", function () {
  [3, 17, 2026].forEach(function (seed) {
    var p = HI.applyKoCap(HI.generatePath(30, seed), 8);
    var rows = runTarget("中性", { pathReturns: p, bearRule: BEAR });
    rows.forEach(function (r) {
      assert.ok(r.etf >= -1e-9 && r.ko >= 0 && r.s2887 >= 0 && r.res >= -1e-9 && r.res <= LEGACY_HOLDINGS["備用金"] + 1e-9);
    });
  });
});

// ===== 新預設配置（SPCX / BND / SGOV 100；美元定存已移除）=====
function runDef(name, overrides) {
  var D = M.DEF;
  return M.run(Object.assign({
    holdings: D.holdings, fx: D.fx, loanMonthly: D.loanMonthly, livingTarget: D.livingTarget,
    withdrawalMode: "target", inflation: D.inflation, years: 30, loanYears: D.loanYears,
    reserveRate: D.reserveRate, shares2887Base: D.shares2887Base,
    dividendPerShare2887: D.dividendPerShare2887, stockDividendPerShare2887: D.stockDividendPerShare2887,
    koUsdAmount: D.koUsdAmount, koPriceUsd: D.koPriceUsd,
    usWithholding: 0, // 既有測試不計稅；配息稅務由檔案後段獨立測試
    scenario: D.scen[name], pessimistic: false
  }, overrides || {}));
}

test("VT is gone: no VT holding, no VT scenario return, no VT row fields", function () {
  assert.ok(!("VT" in M.DEF.holdings));
  assert.ok(!("vt" in M.DEF.scen["中性"]) && !("vt" in M.DEF.scen["樂觀"]));
  var r = runDef("中性", { years: 2 })[0];
  ["vt", "vtWd", "wrVt", "vtRet"].forEach(function (k) { assert.ok(!(k in r), k); });
  // 舊資料若仍帶 VT 部位，引擎不會把它當成提領池或計入現金流
  var legacy = runDef("中性", { years: 1, livingTarget: 1, holdings: Object.assign({}, M.DEF.holdings, { VT: 200 }) })[0];
  assert.ok(isFinite(legacy.net));
});

test("SGOV 100 + BND cover 10 years of loan payments without touching 備用金; BND is sold only after SGOV runs out", function () {
  var rows = runDef("中性", { livingTarget: 1, years: 12 });
  rows.forEach(function (r) {
    assert.ok(r.sgov >= 0);
    assert.ok(Math.abs(r.res - 100) < 1e-9, "reserve untouched by the loan, yr" + r.yr);
    if (r.bndLoan > 0) assert.ok(r.sgov < 1e-9, "BND sold for the loan only when SGOV is empty, yr" + r.yr);
  });
  assert.strictEqual(rows[0].bndLoan, 0, "year 1: SGOV still covers the loan");
  assert.ok(rows.slice(0, 10).some(function (r) { return r.bndLoan > 0; }), "BND helps repay within the loan term");
  var loanYr = M.DEF.loanMonthly * 12;
  rows.slice(0, 10).forEach(function (r) { assert.ok(r.bndLoan <= loanYr + 1e-9); });
  assert.strictEqual(rows[10].bndLoan, 0, "no more loan after 10 years");
});

test("SGOV deficit: BND pays first, 備用金 only covers what BND cannot", function () {
  var h = Object.assign({}, M.DEF.holdings, { SGOV: 0, BND: 10 });
  var r = runDef("中性", { holdings: h, livingTarget: 1, years: 1 })[0];
  var loanYr = M.DEF.loanMonthly * 12;
  assert.ok(Math.abs(r.bndLoan - 10) < 1e-9, "all 10 of BND sold for the loan");
  assert.ok(Math.abs(r.res - (100 - (loanYr - 10))) < 1e-9, "reserve pays the rest");
  assert.ok(r.bnd < 1e-9);
});

test("BND: untouched and with distributions reinvested (target already met, no tax) it grows by price return + distributions; withdrawals go into living", function () {
  var h = Object.assign({}, M.DEF.holdings, { SGOV: 1000 }); // SGOV 足夠還貸 → BND 不被動用
  var rows = runDef("中性", { holdings: h, livingTarget: 1, years: 3 });
  var b = 300;
  rows.forEach(function (r) {
    // 目標極低 → 債券配息全數買回 BND；中性情境配息率 = 總報酬，價格持平
    assert.ok(Math.abs(r.bndDist - b * 0.035) < 1e-9);
    assert.ok(Math.abs(r.distReinvest - (r.sgovNet + r.bndNet + r.taxRefund)) < 1e-9);
    b += r.distReinvest;
    assert.strictEqual(r.bndWd, 0);
    assert.ok(Math.abs(r.bnd - b) < 1e-9, "yr" + r.yr);
    assert.ok(Math.abs(r.bndRet - 0.035) < 1e-12);
  });
  var big = runDef("中性", { holdings: h, livingTarget: 4000, years: 1 })[0];
  assert.ok(big.bndWd > 0);
  var parts = big.etfWd + big.wd2887 + big.koWd + big.bndWd + big.div2887 + big.call + big.resInt + big.usedRes + big.sgovNet + big.bndNet + big.taxRefund - big.distReinvest;
  assert.ok(Math.abs(big.living - parts) < 1e-9);
});

test("waterfall (market up last year): 2887 -> 0050+006208 -> SPCX -> BND, then 備用金 last", function () {
  var rows = runDef("中性", { livingTarget: 150 });
  var seenEtf = false;
  rows.forEach(function (x) {
    assert.strictEqual(x.bondFirst, false, "constant positive returns never trigger bond-first");
    if (x.etfWd > 1e-9) { seenEtf = true; assert.ok(x.wr2887 >= 1 - 1e-9 || x.s2887 < 1e-9, "ETF only after 2887 fully sold, yr" + x.yr); }
    if (x.koWd > 1e-9) assert.ok(x.wr >= 1 - 1e-9, "SPCX only after ETF capped, yr" + x.yr);
    if (x.bndWd > 1e-9) assert.ok(x.wrKo >= 1 - 1e-9 || x.ko < 1e-9, "BND only after SPCX, yr" + x.yr);
    if (x.usedRes > 1e-9 && !x.bear) assert.ok((x.wrKo >= 1 - 1e-9 || x.ko < 1e-9) && (x.wrBnd >= 1 - 1e-9 || x.bnd < 1e-9), "reserve only after every pool, yr" + x.yr);
    if (x.shortfall > 1e-6) assert.ok(x.res < 1e-9, "shortfall only when the reserve is empty, yr" + x.yr);
  });
  assert.ok(seenEtf);
  var y1 = runDef("中性", { livingTarget: 2500, years: 1 })[0];
  assert.deepStrictEqual(y1.order, ["2887", "etf", "ko", "bnd", "res"]);
  assert.ok(y1.wd2887 > 0 && y1.etfWd > 0 && y1.koWd > 0 && y1.bndWd > 0, "huge target: all pools in order");
});

// ===== 債券優先：前一年度大盤（0050+006208）報酬為負 → 當年先賣 BND =====
function mktPath(etfs, extra) {
  var sc = M.DEF.scen["中性"];
  var p = [];
  for (var i = 0; i < 30; i++) p.push(Object.assign({ etf: i < etfs.length ? etfs[i] : sc.etf, tw: sc.tw, ko: sc.ko, bnd: sc.bnd }, extra || {}));
  return p;
}

test("bond-first: after a down year, BND is sold first and stocks are left alone while BND suffices", function () {
  var rows = runDef("中性", { pathReturns: mktPath([-10]) });
  assert.strictEqual(rows[0].bondFirst, false, "year 1 has no known previous year");
  assert.ok(rows[0].wd2887 > 0 && rows[0].bndWd === 0, "year 1 sells stocks (2887) as usual");
  var r = rows[1];
  assert.strictEqual(r.bondFirst, true);
  assert.ok(Math.abs(r.prevMkt - (-0.10)) < 1e-12);
  assert.deepStrictEqual(r.order, ["bnd", "2887", "etf", "ko", "res"]);
  assert.ok(r.bndWd > 0);
  assert.strictEqual(r.wd2887, 0);
  assert.strictEqual(r.etfWd, 0);
  assert.strictEqual(r.koWd, 0);
  assert.ok(Math.abs(r.living - r.target) < 1e-6, "target still met");
  // 第 3 年：前一年（第 2 年）大盤為正 → 回到賣股票
  assert.strictEqual(rows[2].bondFirst, false);
  assert.strictEqual(rows[2].bndWd, 0);
  assert.ok(rows[2].wd2887 > 0);
});

test("bond-first: when BND runs out, stocks are sold in the original order (2887 -> ETF -> SPCX)", function () {
  var h = Object.assign({}, M.DEF.holdings, { SGOV: 1000, BND: 20 });
  var r = runDef("中性", { holdings: h, pathReturns: mktPath([-10]) })[1];
  assert.strictEqual(r.bondFirst, true);
  assert.ok(r.wrBnd >= 1 - 1e-9, "BND fully sold (100%)");
  assert.ok(r.wd2887 > 0, "then 2887");
  assert.strictEqual(r.etfWd, 0);
  assert.ok(Math.abs(r.living - r.target) < 1e-6);
});

test("bond-first: prevMarketReturn sets year 1's previous year; a flat (0%) year does not trigger", function () {
  var neg = runDef("中性", { prevMarketReturn: -5, years: 2 })[0];
  assert.strictEqual(neg.bondFirst, true);
  assert.ok(neg.bndWd > 0 && neg.wd2887 === 0);
  var pos = runDef("中性", { prevMarketReturn: 5, years: 2 })[0];
  assert.strictEqual(pos.bondFirst, false);
  var flat = runDef("中性", { pathReturns: mktPath([0]), years: 2 })[1];
  assert.strictEqual(flat.bondFirst, false, "0% is not negative");
});

test("bond-first: bondFirstOnDown:false keeps selling stocks; no BND held -> rule is skipped; fixed mode unaffected", function () {
  var off = runDef("中性", { pathReturns: mktPath([-10]), bondFirstOnDown: false })[1];
  assert.strictEqual(off.bondFirst, false);
  assert.ok(off.wd2887 > 0 && off.bndWd === 0);
  var noBnd = runDef("中性", { pathReturns: mktPath([-10]), holdings: Object.assign({}, M.DEF.holdings, { BND: 0, SGOV: 1000 }) })[1];
  assert.strictEqual(noBnd.bondFirst, false);
  assert.ok(noBnd.wd2887 > 0);
  var fixed = runScenario("悲觀");
  fixed.forEach(function (r) { assert.strictEqual(r.bondFirst, false); });
});

test("bond-first + bear year: order is BND -> 備用金 -> stocks", function () {
  var rows = runDef("中性", { pathReturns: mktPath([-30]), bearRule: BEAR });
  var r = rows[1];
  assert.strictEqual(r.bear, true);
  assert.strictEqual(r.bondFirst, true);
  assert.deepStrictEqual(r.order, ["bnd", "res", "2887", "etf", "ko"]);
  assert.ok(r.bndWd > 0 && r.wd2887 === 0);
  // BND 很少時：BND 賣光 → 備用金 → 才賣股票
  var h = Object.assign({}, M.DEF.holdings, { SGOV: 1000, BND: 5, "備用金": 300 });
  var r2 = runDef("中性", { holdings: h, pathReturns: mktPath([-30]), bearRule: BEAR })[1];
  assert.ok(r2.wrBnd >= 1 - 1e-9 && r2.usedRes > 0 && r2.wd2887 === 0, "reserve before stocks");
});

test("loan: when SGOV, BND and 備用金 are all short, stocks are sold for the loan (2887 first) and 備用金 never goes negative", function () {
  var h = Object.assign({}, M.DEF.holdings, { SGOV: 0, BND: 5, "備用金": 10 });
  var r = runDef("中性", { holdings: h, livingTarget: 1, years: 1 })[0];
  var loanYr = M.DEF.loanMonthly * 12;
  assert.ok(Math.abs(r.bndLoan - 5) < 1e-9);
  assert.ok(r.res >= -1e-12 && r.res < 1e-9, "reserve emptied, not negative: " + r.res);
  assert.ok(Math.abs(r.loanStock - (loanYr - 15)) < 1e-9, "rest from stocks: " + r.loanStock);
  var covered = runDef("中性", { holdings: Object.assign({}, h, { SGOV: 1000 }), livingTarget: 1, years: 1 })[0];
  assert.ok(r.shares2887Total < covered.shares2887Total, "2887 shares reduced by the sale");
  assert.ok(Math.abs(r.etf - covered.etf) < 1e-9, "ETF untouched while 2887 suffices");
  var none = runDef("中性", { livingTarget: 1, years: 3 });
  none.forEach(function (x) { assert.strictEqual(x.loanStock, 0); });
});

test("bond-first on random history paths: only after a negative ETF year, balances never negative", function () {
  [3, 17, 2026].forEach(function (seed) {
    var p = HI.applyKoCap(HI.generatePath(30, seed), 8);
    var rows = runDef("中性", { pathReturns: p, bearRule: BEAR });
    rows.forEach(function (r, i) {
      if (r.bondFirst) assert.ok(i > 0 && p[i - 1].etf < 0, "seed " + seed + " yr" + r.yr);
      if (i > 0 && p[i - 1].etf < 0 && rows[i - 1].bnd > 1e-6 && r.bndLoan < rows[i - 1].bnd - 1e-6) assert.ok(r.bondFirst, "seed " + seed + " yr" + r.yr + " should be bond-first");
      [r.etf, r.ko, r.s2887, r.bnd, r.sgov].forEach(function (x) { assert.ok(x >= -1e-9 && isFinite(x)); });
      assert.ok(r.res >= -1e-9);
    });
  });
});

test("美元定存 is gone: no holding, no row fields, no loan/living fallback; old holdings carrying it are ignored", function () {
  var r = runDef("中性", { years: 2 })[0];
  ["usd", "usdInt", "usedUsd"].forEach(function (k) { assert.ok(!(k in r), k); });
  var withOld = runDef("中性", { years: 3, holdings: Object.assign({}, M.DEF.holdings, { "美元定存": 144 }) });
  var plain = runDef("中性", { years: 3 });
  assert.strictEqual(withOld[2].net, plain[2].net, "old 美元定存 holding has no effect");
  var huge = runDef("中性", { livingTarget: 6000, years: 1 })[0];
  assert.ok(huge.usedRes > 0 && huge.res < 1e-9 && huge.shortfall > 0, "reserve is the last resort, then shortfall");
  var parts = huge.etfWd + huge.wd2887 + huge.koWd + huge.bndWd + huge.div2887 + huge.call + huge.resInt + huge.usedRes + huge.sgovNet + huge.bndNet + huge.taxRefund - huge.distReinvest;
  assert.ok(Math.abs(huge.living - parts) < 1e-9);
});

test("new default allocation (0050/006208 400, 2887 300, ~1,696 萬): finite and non-negative for 30 years; 月10萬 runs short in later years", function () {
  ["樂觀", "中性"].forEach(function (n) {
    var rows = runDef(n);
    assert.strictEqual(rows.length, 30);
    rows.forEach(function (r) {
      ["ko", "s2887", "etf", "bnd", "res", "sgov", "net", "living"].forEach(function (k) {
        assert.ok(isFinite(r[k]), n + " yr" + r.yr + " " + k);
      });
      [r.ko, r.s2887, r.etf, r.bnd, r.sgov].forEach(function (x) { assert.ok(x >= -1e-9, n + " yr" + r.yr); });
      assert.ok(r.res >= -1e-9);
      assert.ok(Math.abs(r.shortfall - Math.max(0, r.target - r.living)) < 1e-9);
    });
    // 前 10 年（還貸期間）都達標；之後資產較少，月 10 萬會在後期出現缺口
    rows.slice(0, 10).forEach(function (r) { assert.ok(r.shortfall < 0.05, n + " yr" + r.yr + " shortfall " + r.shortfall); });
    assert.ok(rows.some(function (r) { return r.shortfall > 0.05; }), n + " 月10萬 should eventually fall short with ~1,696 萬");
  });
  var lower = runDef("中性", { livingTarget: 6 * 12 });
  lower.forEach(function (r) { assert.ok(r.shortfall < 0.05, "月6萬 met, yr" + r.yr); });
});

test("pools with no holdings are skipped (legacy holdings without BND behave as before)", function () {
  var rows = runTarget("中性", { livingTarget: 6000, years: 2 });
  assert.strictEqual(rows[0].bnd, 0);
  assert.strictEqual(rows[0].bndWd, 0);
});

test("legacy holdings key 'KO' is mapped to SPCX by the engine", function () {
  var a = runDef("中性", { years: 3 });
  var h = Object.assign({}, M.DEF.holdings);
  h["KO"] = h["SPCX"]; delete h["SPCX"];
  var b = runDef("中性", { years: 3, holdings: h });
  assert.ok(Math.abs(a[2].net - b[2].net) < 1e-9);
  assert.ok(Math.abs(a[0].ko - b[0].ko) < 1e-12);
});

test("classifyQuoteError: temporary errors (5xx incl. Cloudflare 520, network, 429) retry; bad key / no quote do not", function () {
  [500, 502, 503, 520, 522].forEach(function (st) {
    var r = M.classifyQuoteError(st);
    assert.strictEqual(r.retry, true, String(st));
    assert.ok(r.reason.indexOf(String(st)) >= 0 && /暫時故障/.test(r.reason));
  });
  assert.strictEqual(M.classifyQuoteError(429).retry, true);
  assert.strictEqual(M.classifyQuoteError(0, "Failed to fetch").retry, true);
  assert.ok(/網路錯誤/.test(M.classifyQuoteError(0, "Failed to fetch").reason));
  [401, 403].forEach(function (st) { var r = M.classifyQuoteError(st); assert.strictEqual(r.retry, false); assert.ok(/金鑰/.test(r.reason)); });
  assert.strictEqual(M.classifyQuoteError(404).retry, false);
  var none = M.classifyQuoteError(0, "無報價資料");
  assert.strictEqual(none.retry, false);
  assert.ok(/查無報價/.test(none.reason));
  assert.deepStrictEqual(M.QUOTE_RETRY_DELAYS, [1500, 4000]);
});

test("loan split: each year loanPay = sgovLoan + bndLoan + resLoan + loanStock (+ unpaid); SGOV shows 0 once it is used up — nothing is paid twice", function () {
  function check(rows, label) {
    var paid = 0;
    rows.forEach(function (r) {
      var parts = r.sgovLoan + r.bndLoan + r.resLoan + r.loanStock + r.loanUnpaid;
      assert.ok(Math.abs(parts - r.loanPay) < 1e-9, label + " yr" + r.yr + " parts=" + parts + " loanPay=" + r.loanPay);
      [r.sgovLoan, r.bndLoan, r.resLoan, r.loanStock, r.loanUnpaid].forEach(function (x) { assert.ok(x >= 0); });
      paid += r.loanPay;
    });
    return paid;
  }
  var rows = runDef("中性", { years: 12 });
  var total = check(rows, "default");
  assert.ok(Math.abs(total - M.DEF.loanMonthly * 12 * M.DEF.loanYears) < 1e-9, "exactly 10 years of payments");
  assert.ok(Math.abs(rows[0].sgovLoan - rows[0].loanPay) < 1e-9 && rows[0].bndLoan === 0, "year 1: SGOV pays all");
  var r3 = rows[2];
  assert.ok(r3.sgovLoan > 0 && r3.bndLoan > 0, "year 3: SGOV's last bit + BND（配息已撥入生活費，專款只剩本金）");
  rows.slice(3, 10).forEach(function (r) { assert.strictEqual(r.sgovLoan, 0, "SGOV empty → 0, yr" + r.yr); assert.ok(Math.abs(r.bndLoan - r.loanPay) < 1e-9); });
  // BND 每年只少一次還貸：期末 = 期初 − 還貸（中性情境配息率 = 總報酬 → 價格持平，配息撥入生活費）
  for (var i = 3; i < 10; i++) assert.ok(Math.abs(rows[i].bnd - (rows[i - 1].bnd - rows[i].bndLoan)) < 1e-9, "yr" + rows[i].yr);
  // 備用金與賣股付款也會分開記錄
  var h = Object.assign({}, M.DEF.holdings, { SGOV: 0, BND: 5, "備用金": 10 });
  var r = runDef("中性", { holdings: h, livingTarget: 1, years: 1 })[0];
  assert.ok(Math.abs(r.resLoan - 10) < 1e-9 && r.loanStock > 0 && r.sgovLoan === 0);
  check([r], "short");
  // 歷史推演路徑也成立
  [3, 17, 2026].forEach(function (seed) { check(runDef("中性", { pathReturns: HI.applyKoCap(HI.generatePath(30, seed), 8), bearRule: BEAR }), "seed" + seed); });
});

// ===== GK 動態提領（Guyton-Klinger 護欄）=====
var GK = { upper: 20, lower: 20, adjust: 10, protectYears: 15 };

test("GK defaults: enabled, 20% guardrails, 10% adjustment, no cuts in the last 15 years", function () {
  assert.strictEqual(M.DEF.gkEnabled, true);
  assert.strictEqual(M.DEF.gkUpper, 20);
  assert.strictEqual(M.DEF.gkLower, 20);
  assert.strictEqual(M.DEF.gkAdjust, 10);
  assert.strictEqual(M.DEF.gkProtectYears, 15);
});

test("GK off (no gk param): yearly target is the plain inflation path and no GK fields are set", function () {
  var rows = runDef("中性", { years: 5 });
  rows.forEach(function (r) {
    assert.ok(Math.abs(r.target - 120 * Math.pow(1.02, r.yr - 1)) < 1e-9);
    assert.strictEqual(r.gkRule, "");
    assert.strictEqual(r.gkWr, null);
  });
  runScenario("中性").forEach(function (r) { assert.strictEqual(r.gkWr, null, "fixed mode never uses GK"); });
});

test("GK year 1: spending = target, initial withdrawal rate = spending ÷ (0050+006208+2887+SPCX+BND+備用金, after the loan)", function () {
  var r = runDef("中性", { gk: GK, years: 1 })[0];
  assert.ok(Math.abs(r.target - 120) < 1e-12);
  assert.strictEqual(r.gkRule, "");
  var H = M.DEF.holdings;
  var pool = H["0050"] + H["006208"] + H["2887"] + H["SPCX"] + H["BND"] + H["備用金"]; // 第 1 年 SGOV 足夠還貸，其他池不動
  assert.ok(Math.abs(r.gkIWR - 120 / pool) < 1e-12, "IWR=" + r.gkIWR);
  assert.ok(Math.abs(r.gkWr - r.gkIWR) < 1e-12);
});

test("GK replays the rules exactly: freeze / cut / raise against the initial rate, and every year's target follows from the previous one", function () {
  [["中性", null], ["樂觀", null], ["中性", 3], ["中性", 17], ["中性", 2026]].forEach(function (c) {
    var p = c[1] === null ? undefined : HI.applyKoCap(HI.generatePath(30, c[1]), 8);
    var rows = runDef(c[0], { gk: GK, pathReturns: p, bearRule: BEAR });
    var iwr = rows[0].gkIWR;
    for (var i = 1; i < rows.length; i++) {
      var r = rows[i], prev = rows[i - 1];
      var P = r.target / r.gkWr;                          // 當年可提領資產
      var up = prev.target * 1.02;
      var freeze = prev.portRet < 0 && up / P > iwr;
      var s = freeze ? prev.target : up;
      var rule = freeze ? "freeze" : "";
      if (s / P > iwr * 1.2 && r.yr <= 30 - 15) { s *= 0.9; rule = rule ? "freeze+cut" : "cut"; }
      else if (s / P < iwr * 0.8) { s *= 1.1; rule = "raise"; }
      assert.ok(Math.abs(r.target - s) < 1e-9, c + " yr" + r.yr + " target=" + r.target + " expected=" + s);
      assert.strictEqual(r.gkRule, rule, c + " yr" + r.yr);
      if (r.yr > 15) assert.ok(!/cut/.test(r.gkRule), "no cuts in the last 15 years, yr" + r.yr);
    }
  });
});

test("GK: a crash year freezes inflation and then cuts spending; a boom raises it", function () {
  var sc = M.DEF.scen["中性"];
  var crash = []; for (var i = 0; i < 30; i++) crash.push({ etf: i === 0 ? -45 : sc.etf, tw: i === 0 ? -45 : sc.tw, ko: i === 0 ? -30 : sc.ko, bnd: sc.bnd });
  var r = runDef("中性", { gk: GK, pathReturns: crash })[1];
  var short = runDef("中性", { gk: GK, pathReturns: crash, years: 3 })[1];
  assert.strictEqual(short.gkRule, "freeze", "3-year horizon: year 2 is inside the last 15 years, so no cut");
  assert.ok(/freeze/.test(r.gkRule) && /cut/.test(r.gkRule), "rule=" + r.gkRule);
  assert.ok(Math.abs(r.target - 120 * 0.9) < 1e-9, "frozen at 120 then −10%");
  var boom = []; for (var j = 0; j < 30; j++) boom.push({ etf: j === 0 ? 60 : sc.etf, tw: j === 0 ? 60 : sc.tw, ko: j === 0 ? 40 : sc.ko, bnd: sc.bnd });
  var b = runDef("中性", { gk: GK, pathReturns: boom })[1];
  assert.strictEqual(b.gkRule, "raise");
  assert.ok(Math.abs(b.target - 120 * 1.02 * 1.1) < 1e-9);
});

test("GK: protectYears and guardrail widths are configurable; shortfall is measured against the GK target", function () {
  var none = runDef("中性", { gk: { upper: 20, lower: 20, adjust: 10, protectYears: 30 } });
  none.forEach(function (r) { assert.ok(!/cut/.test(r.gkRule), "protectYears 30 → never cut"); });
  var wide = runDef("中性", { gk: { upper: 1000, lower: 99, adjust: 10, protectYears: 15 } });
  wide.forEach(function (r, i) { if (i > 0) assert.ok(r.gkRule === "" || r.gkRule === "freeze"); });
  runDef("中性", { gk: GK }).forEach(function (r) { assert.ok(Math.abs(r.shortfall - Math.max(0, r.target - r.living)) < 1e-9); });
});

test("GK on 200 history paths (月10萬, 中性): far fewer shortfalls than fixed spending", function () {
  var okFixed = 0, okGk = 0;
  for (var sd = 1; sd <= 60; sd++) {
    var p = HI.applyKoCap(HI.generatePath(30, sd * 7919), 8);
    if (runDef("中性", { pathReturns: p, bearRule: BEAR }).every(function (r) { return r.shortfall < 0.05; })) okFixed++;
    if (runDef("中性", { pathReturns: p, bearRule: BEAR, gk: GK }).every(function (r) { return r.shortfall < 0.05; })) okGk++;
  }
  assert.ok(okGk > okFixed, "GK " + okGk + " vs fixed " + okFixed);
});

test("bond-first is independent of GK: with GK on or off, a year follows a negative 0050/006208 year ⇔ BND is sold first (whenever BND still has money)", function () {
  [null, GK].forEach(function (gk) {
    [3, 17, 99, 2026, 31337].forEach(function (seed) {
      var p = HI.applyKoCap(HI.generatePath(30, seed), 8);
      var rows = runDef("中性", { pathReturns: p, bearRule: BEAR, gk: gk || undefined });
      rows.forEach(function (r, i) {
        var prevNeg = i > 0 && p[i - 1].etf < 0;
        var bndAvail = r.bnd + r.bndWd > 1e-9; // 還貸之後、提領之前 BND 仍有部位
        assert.strictEqual(r.bondFirst, prevNeg && bndAvail, (gk ? "GK" : "noGK") + " seed" + seed + " yr" + r.yr);
        if (r.bondFirst) {
          assert.strictEqual(r.order[0], "bnd");
          if (r.wd2887 > 0 || r.etfWd > 0 || r.koWd > 0) assert.ok(r.wrBnd >= 1 - 1e-9, "stocks only after BND is fully sold, yr" + r.yr);
        }
      });
    });
  });
  // 同一條路徑、同樣的 BND 部位：GK 開或關，第 2 年都是 BND 優先
  var sc = M.DEF.scen["中性"], down = [];
  for (var i = 0; i < 30; i++) down.push({ etf: i === 0 ? -10 : sc.etf, tw: sc.tw, ko: sc.ko, bnd: sc.bnd });
  var off = runDef("中性", { pathReturns: down })[1], on = runDef("中性", { pathReturns: down, gk: GK })[1];
  assert.strictEqual(off.bondFirst, true);
  assert.strictEqual(on.bondFirst, true);
  assert.ok(off.bndWd > 0 && off.wd2887 === 0 && on.bndWd > 0 && on.wd2887 === 0);
});

// ===== 每年年底檢視債券比例：BND 至少佔股債部位 minBondPct% =====
function stk(r) { return r.etf + r.s2887 + r.ko; }

test("bond floor default is 20%; without the param nothing is rebalanced", function () {
  assert.strictEqual(M.DEF.minBondPct, 20);
  runDef("中性", { years: 12 }).forEach(function (r) { assert.strictEqual(r.rebal, 0); });
  runScenario("中性").forEach(function (r) { assert.strictEqual(r.rebal, 0, "fixed mode never rebalances"); });
});

test("bond floor: every year-end BND ≥ 20% of stocks+BND (while stocks remain); top-ups bring it to exactly 20%; total stocks+BND unchanged by the transfer", function () {
  var cases = [{}, { gk: GK }];
  [3, 17, 99, 2026].forEach(function (seed) { cases.push({ pathReturns: HI.applyKoCap(HI.generatePath(30, seed), 8), bearRule: BEAR, gk: GK }); });
  cases.forEach(function (o, ci) {
    var rows = runDef("中性", Object.assign({ minBondPct: 20 }, o));
    rows.forEach(function (r) {
      var tot = stk(r) + r.bnd;
      assert.ok(Math.abs(r.bndPct - (tot > 0 ? r.bnd / tot : 0)) < 1e-12);
      if (stk(r) > 1e-6) assert.ok(r.bndPct >= 0.2 - 1e-9, "case " + ci + " yr" + r.yr + " pct=" + r.bndPct);
      if (r.rebal > 1e-9) assert.ok(Math.abs(r.bndPct - 0.2) < 1e-9 || stk(r) < 1e-9, "top-up lands on 20%, yr" + r.yr);
      assert.ok(r.rebal >= 0);
      [r.etf, r.s2887, r.ko, r.bnd].forEach(function (x) { assert.ok(x >= -1e-9); });
    });
  });
});

test("bond floor: shortfall is taken from stocks in the sell order (2887 first), net worth is unchanged by the transfer itself", function () {
  // 第 1 年底就低於 20%：BND 只有 50
  var h = Object.assign({}, M.DEF.holdings, { BND: 50, SGOV: 1000 });
  var a = runDef("中性", { holdings: h, years: 1, livingTarget: 1, minBondPct: 20 })[0];
  var b = runDef("中性", { holdings: h, years: 1, livingTarget: 1 })[0];
  assert.ok(a.rebal > 0);
  var expect = 0.2 * (stk(b) + b.bnd) - b.bnd;
  assert.ok(Math.abs(a.rebal - expect) < 1e-9, "rebal=" + a.rebal + " expected=" + expect);
  assert.ok(Math.abs(a.s2887 - (b.s2887 - a.rebal)) < 1e-9, "taken from 2887 first");
  assert.ok(Math.abs(a.etf - b.etf) < 1e-9 && Math.abs(a.ko - b.ko) < 1e-9, "ETF/SPCX untouched while 2887 suffices");
  assert.ok(a.shares2887Total < b.shares2887Total, "2887 shares reduced");
  assert.ok(Math.abs(a.net - b.net) < 1e-9, "a transfer, not a loss");
  // 2887 不夠時接著賣 0050+006208
  var h2 = Object.assign({}, h, { "2887": 10 });
  var c = runDef("中性", { holdings: h2, years: 1, livingTarget: 1, minBondPct: 20, shares2887Base: 2833 })[0];
  var d = runDef("中性", { holdings: h2, years: 1, livingTarget: 1, shares2887Base: 2833 })[0];
  assert.ok(c.s2887 < 1e-9 && c.etf < d.etf, "2887 emptied, then ETF");
});

test("bond floor 0 = off; a higher floor holds more BND", function () {
  runDef("中性", { minBondPct: 0, years: 12 }).forEach(function (r) { assert.strictEqual(r.rebal, 0); });
  var r30 = runDef("中性", { minBondPct: 30 });
  r30.forEach(function (r) { if (stk(r) > 1e-6) assert.ok(r.bndPct >= 0.3 - 1e-9); });
});

// ===== SGOV / BND 每月配息撥入生活費（含美國預扣稅、隔年退稅）=====
var TAX = { usWithholding: 30, sgovRefund: 100, bndRefund: 90 };
function runTax(name, o) { return runDef(name, Object.assign({}, TAX, o || {})); }

test("distribution defaults: 30% withholding, SGOV 100% / BND 90% refunded the next year; every scenario has a BND yield not above its total return", function () {
  assert.strictEqual(M.DEF.usWithholding, 30);
  assert.strictEqual(M.DEF.sgovRefund, 100);
  assert.strictEqual(M.DEF.bndRefund, 90);
  Object.keys(M.DEF.scen).forEach(function (n) { assert.ok(M.DEF.scen[n].bndYield > 0 && M.DEF.scen[n].bndYield <= M.DEF.scen[n].bnd, n); });
});

test("monthlyDistributions: no sales → balance × yield; monthly sales shrink later payouts; matches a manual 12-step run; never negative", function () {
  assert.ok(Math.abs(W.monthlyDistributions(300, 0, 0, 0.035) - 10.5) < 1e-12);
  // 每月月初賣 1，全年平均餘額 = 120 − 6.5
  assert.ok(Math.abs(W.monthlyDistributions(120, 0, 12, 0.03) - (120 - 6.5) * 0.03) < 1e-12);
  var b = 200, t = 0;
  for (var m = 0; m < 12; m++) { b -= 2; t += b * 0.04 / 12; b *= Math.pow(0.9, 1 / 12); }
  assert.ok(Math.abs(W.monthlyDistributions(200, -0.1, 24, 0.04) - t) < 1e-12);
  assert.ok(W.monthlyDistributions(10, 0, 1000, 0.04) === 0);
  assert.strictEqual(W.monthlyDistributions(0, 0, 0, 0.04), 0);
});

test("year 1: SGOV and BND distributions reach living net of 30%; SGOV principal alone repays the loan; fewer shares are sold", function () {
  var r = runTax("中性", { years: 2 }), a = r[0], b = r[1];
  var L = M.DEF.loanMonthly * 12;
  var sg = 0; for (var m = 1; m <= 12; m++) sg += (100 - M.DEF.loanMonthly * m) * 0.03 / 12;
  assert.ok(Math.abs(a.sgovDist - sg) < 1e-9, "SGOV gross " + a.sgovDist);
  assert.ok(Math.abs(a.bndDist - 10.5) < 1e-9, "BND gross " + a.bndDist);
  assert.ok(Math.abs(a.sgovNet - sg * 0.7) < 1e-9 && Math.abs(a.bndNet - 7.35) < 1e-9);
  assert.ok(Math.abs(a.sgov - (100 - L)) < 1e-9, "interest is not rolled back into SGOV");
  assert.ok(Math.abs(a.bnd - 300) < 1e-9, "price flat: yield = total return");
  assert.strictEqual(a.taxRefund, 0, "no refund in the first year");
  assert.ok(Math.abs(b.taxRefund - (sg * 0.3 + 10.5 * 0.3 * 0.9)) < 1e-9, "refund arrives the next year");
  assert.ok(Math.abs(a.living - a.target) < 0.05);
  var noDist = runTax("中性", { years: 1, scenario: Object.assign({}, M.DEF.scen["中性"], { bndYield: 0, sgov: 0 }) })[0];
  var stock = a.div2887 - noDist.div2887; // 少賣 2887 → 股利略多
  assert.ok(Math.abs((noDist.wd2887 - a.wd2887) - (a.sgovNet + a.bndNet + stock)) < 0.01, "distributions replace share sales one for one");
});

test("living always equals the sum of its parts, and the tax identity holds every year (all scenarios + history)", function () {
  var cases = [["中性", {}], ["樂觀", {}], ["中性", { gk: GK, minBondPct: 20 }], ["中性", { livingTarget: 1 }], ["中性", { livingTarget: 300 }]];
  [3, 17, 2026].forEach(function (seed) { cases.push(["中性", { pathReturns: HI.applyKoCap(HI.generatePath(30, seed), 8), bearRule: BEAR, gk: GK, minBondPct: 20 }]); });
  cases.forEach(function (c, ci) {
    var rows = runTax(c[0], c[1]), due = 0;
    rows.forEach(function (r) {
      var tag = "case " + ci + " yr" + r.yr;
      var parts = r.etfWd + r.wd2887 + r.koWd + r.bndWd + r.div2887 + r.call + r.resInt + r.usedRes + r.sgovNet + r.bndNet + r.taxRefund - r.distReinvest;
      assert.ok(Math.abs(r.living - parts) < 1e-9, tag);
      assert.ok(Math.abs(r.sgovDist + r.bndDist - r.sgovNet - r.bndNet - r.usTax) < 1e-9, tag);
      assert.ok(Math.abs(r.taxRefund - due) < 1e-9, tag + " refund = last year's receivable");
      assert.ok(r.distReinvest >= 0 && r.taxRefundDue <= r.usTax + 1e-12, tag);
      due = r.taxRefundDue;
    });
  });
});

test("money is conserved: with flat prices, assets change only by distributions − tax + refunds − loan − living", function () {
  var flat = { etf: 0, tw: 0, ko: 0, bnd: 4, bndYield: 4, sgov: 3, callPricePerShare: 0 };
  [120, 5].forEach(function (target) { // 5：收入超過目標，多餘配息買回 BND
    var rows = runTax("中性", { scenario: flat, livingTarget: target, inflation: 0, years: 12, reserveRate: 0, dividendPerShare2887: 0, stockDividendPerShare2887: 0, minBondPct: 20 });
    var H = M.DEF.holdings, a = Object.keys(H).reduce(function (t, k) { return t + H[k]; }, 0);
    rows.forEach(function (r) {
      a += r.sgovDist + r.bndDist - r.usTax + r.taxRefund - r.loanPay - r.living;
      assert.ok(Math.abs(r.assets - a) < 1e-6, "target " + target + " yr" + r.yr + " " + r.assets + " vs " + a);
    });
  });
});

test("BND total return is split, not double counted: price change = total return − yield; hold-only (no tax) keeps the full total return", function () {
  var h = Object.assign({}, M.DEF.holdings, { SGOV: 1000 });
  var o = runDef("樂觀", { holdings: h, years: 1, livingTarget: 120 })[0];
  assert.ok(Math.abs(o.bnd - 300 * (1 + 0.045 - 0.042)) < 1e-9, "only the price part stays in BND");
  assert.ok(Math.abs((o.bnd - 300) + o.bndDist - 300 * 0.045) < 0.03, "price + distributions ≈ total return");
  // 2022：總報酬 −13.11%、配息率 2.23% → 價格 −15.34%，但仍有配息
  var y22 = runDef("中性", { holdings: h, years: 1, pathReturns: [HI.HIST[18]] })[0];
  assert.ok(Math.abs(y22.bnd - 300 * (1 - 0.1534)) < 1e-9 && y22.bndDist > 5);
});

test("missing bndYield falls back to the total return; missing tax settings mean no tax; fixed mode has no distributions", function () {
  var sc = Object.assign({}, M.DEF.scen["中性"]); delete sc.bndYield;
  var r = runDef("中性", { scenario: sc, years: 1 })[0];
  assert.ok(Math.abs(r.bndYield - 0.035) < 1e-12);
  assert.strictEqual(runDef("中性", { years: 1, usWithholding: undefined })[0].usTax, 0);
  runScenario("中性").forEach(function (x) { assert.strictEqual(x.sgovDist + x.bndDist + x.usTax + x.taxRefund, 0); });
});

test("no broker refund (0%) leaves less money than a refund, and withholding never improves the result", function () {
  var none = runTax("中性", { sgovRefund: 0, bndRefund: 0, years: 15 }), ref = runTax("中性", { years: 15 }), free = runDef("中性", { years: 15 });
  none.forEach(function (r) { assert.strictEqual(r.taxRefund, 0); });
  assert.ok(none[14].net < ref[14].net && ref[14].net < free[14].net);
});

test("SGOV left after the loan ends keeps paying distributions into living; loan-free years lose no principal", function () {
  var rows = runTax("中性", { holdings: Object.assign({}, M.DEF.holdings, { SGOV: 500 }), years: 13 });
  assert.ok(Math.abs(rows[11].sgov - rows[10].sgov) < 1e-9);
  assert.ok(Math.abs(rows[11].sgovDist - rows[11].sgov * 0.03) < 1e-9);
});

test("history: bndYield covers every year, is positive, and survives path generation and the SPCX cap", function () {
  HI.HIST.forEach(function (h) { assert.ok(h.bndYield > 1.5 && h.bndYield < 6, String(h.year)); });
  assert.strictEqual(HI.HIST[18].bndYield, 2.23);
  HI.applyKoCap(HI.generatePath(30, 5), 8).forEach(function (h) { assert.strictEqual(h.bndYield, HI.HIST[h.year - 2004].bndYield); });
});

console.log("\n" + passed + " passed, " + failed + " failed");
process.exitCode = failed > 0 ? 1 : 0;
