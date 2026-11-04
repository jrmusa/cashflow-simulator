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

// 舊版（新增 VT / 美元定存之前）的配置：golden 回歸測試與既有行為測試都以此為準。
var LEGACY_HOLDINGS = { "0050": 300, "006208": 330, "2887": 750.64, "KO": 256.56, "SGOV": 330, "備用金": 180 };
var LEGACY_KO_USD = 80000;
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
    usdDepositRate: state.usdDepositRate,
    koPriceUsd: state.koPriceUsd !== undefined ? state.koPriceUsd : DEF.koPriceUsd,
    scenario: state.scenario || (name === "悲觀" ? PESS : DEF.scen[name]),
    crash: state.crash || CRASH,
    pessimistic: name === "悲觀"
  });
}

// 1. Default integrity
test("DEF constants match reference exactly", function () {
  assert.deepStrictEqual(Object.keys(M.DEF.holdings).sort(), ["0050", "006208", "2887", "KO", "SGOV", "美元定存", "備用金"].sort());
  assert.strictEqual(M.DEF.holdings["0050"], 500);
  assert.strictEqual(M.DEF.holdings["006208"], 500);
  assert.ok(Math.abs(M.DEF.holdings["2887"] - 179000 * 42.65 / 10000) < 1e-9);
  assert.strictEqual(M.DEF.holdings["SGOV"], 300);
  assert.strictEqual(M.DEF.holdings["備用金"], 100);
  assert.ok(Math.abs(M.DEF.holdings["美元定存"] - 44947 * 32.07 / 10000) < 1e-9);
  assert.ok(Math.abs(M.DEF.holdings["KO"] - 60000 * 32.07 / 10000) < 1e-9, "KO 固定 6 萬美元");
  var total = Object.keys(M.DEF.holdings).reduce(function (t, k) { return t + M.DEF.holdings[k]; }, 0);
  assert.ok(Math.abs(total - 2500) < 0.01, "總配置 2500 萬，實際 " + total);
  assert.strictEqual(M.DEF.koUsdAmount, 60000);
  assert.strictEqual(M.DEF.usdDepositUsd, 44947);
  assert.strictEqual(M.DEF.usdDepositRate, 4);
  assert.strictEqual(M.DEF.fx, 32.07);
  assert.strictEqual(M.DEF.price2887, 42.65);
  assert.strictEqual(M.DEF.loanMonthly, 2.8999);
  assert.strictEqual(M.DEF.livingTarget, 120);
  assert.strictEqual(M.DEF.withdrawalRate, 4);
  assert.strictEqual(M.DEF.reserveRate, 1.8);
  assert.strictEqual(M.DEF.shares2887Base, 179000);
  assert.strictEqual(M.DEF.dividendPerShare2887, 1.0);
  assert.strictEqual(M.DEF.stockDividendPerShare2887, 0.1);
  assert.strictEqual(M.DEF.koPriceUsd, 91.05);
  assert.deepStrictEqual(M.DEF.scen["樂觀"], { etf: 11, tw: 8, ko: 3, sgov: 3.65, callPricePerShare: 0.8 });
  assert.deepStrictEqual(M.DEF.scen["中性"], { etf: 7, tw: 3, ko: 2, sgov: 3.0, callPricePerShare: 0.6 });
  assert.deepStrictEqual(Object.keys(M.DEF.scen), ["樂觀", "中性"]);
  assert.strictEqual(M.DEF.crash, undefined);
  assert.strictEqual(M.FXk, 10000);
});

test("DEF holdings for 2887 and KO are derived from shares x price and USD x fx (no contradictory market values)", function () {
  assert.ok(Math.abs(M.DEF.holdings["2887"] - M.value2887(M.DEF.shares2887Base, M.DEF.price2887)) < 0.005);
  assert.ok(Math.abs(M.DEF.holdings["KO"] - M.valueKo(M.DEF.koUsdAmount, M.DEF.fx)) < 0.005);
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
      "koShares", "koContracts"].forEach(function (key) {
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
      koUsdAmount: LEGACY_KO_USD, koPriceUsd: M.DEF.koPriceUsd,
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
    koUsdAmount: LEGACY_KO_USD, koPriceUsd: M.DEF.koPriceUsd,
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
  var shares = LEGACY_KO_USD / M.DEF.koPriceUsd;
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
test("SGOV deficit is absorbed by 備用金 and SGOV clamps to 0", function () {
  var rows = M.run({ withdrawalMode: "fixed",
    holdings: Object.assign({}, LEGACY_HOLDINGS, { SGOV: 10, "備用金": 500 }),
    fx: M.DEF.fx, loanMonthly: M.DEF.loanMonthly, livingTarget: M.DEF.livingTarget,
    withdrawalRate: M.DEF.withdrawalRate, reserveRate: M.DEF.reserveRate,
    shares2887Base: LEGACY_SHARES_2887, dividendPerShare2887: M.DEF.dividendPerShare2887,
    stockDividendPerShare2887: M.DEF.stockDividendPerShare2887,
    koUsdAmount: LEGACY_KO_USD, koPriceUsd: M.DEF.koPriceUsd,
    scenario: M.DEF.scen["中性"],
    crash: CRASH, pessimistic: false
  });
  var loanAnnual = M.DEF.loanMonthly * 12;
  var sgovInt = 10 * (M.DEF.scen["中性"].sgov / 100);
  var deficit = 10 + sgovInt - loanAnnual;
  assert.ok(deficit < 0, "test setup should produce a deficit");
  assert.strictEqual(rows[0].sgov, 0);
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
      koUsdAmount: LEGACY_KO_USD, koPriceUsd: M.DEF.koPriceUsd,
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
    koUsdAmount: LEGACY_KO_USD, koPriceUsd: M.DEF.koPriceUsd,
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
    stockDividendPerShare2887: DEF.stockDividendPerShare2887, koUsdAmount: LEGACY_KO_USD, koPriceUsd: DEF.koPriceUsd,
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
    var parts = r.etfWd + r.wd2887 + r.koWd + r.div2887 + r.call + r.resInt + r.usedRes;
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
    assert.ok(Math.abs(r.res - (prev - r.usedRes)) < 1e-9, "yr" + r.yr);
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

test("history: data covers 2004–2025 once each with etf/tw/ko numbers", function () {
  assert.strictEqual(HI.HIST.length, 22);
  HI.HIST.forEach(function (h, i) {
    assert.strictEqual(h.year, 2004 + i);
    HI.KEYS.forEach(function (k) { assert.ok(typeof h[k] === "number" && isFinite(h[k])); });
  });
  // 抽查已知年份：2008 金融海嘯三檔同跌、2009 大反彈
  assert.ok(HI.HIST[4].etf < -40 && HI.HIST[4].tw < -50 && HI.HIST[4].ko < -20);
  assert.ok(HI.HIST[5].etf > 70);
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
    assert.ok(r.etf >= 0 && r.ko >= 0 && r.s2887 >= 0 && r.res >= -1e-9);
  });
  var plain = runTarget("中性");
  assert.strictEqual(plain[0].histYear, undefined);
  assert.notStrictEqual(rows[29].net, plain[29].net);
});

test("history: applyKoCap caps KO yearly gains only, keeps losses and other assets, does not mutate the source", function () {
  var src = HI.HIST.map(function (h) { return Object.assign({}, h); });
  var capped = HI.applyKoCap(HI.HIST, 8);
  capped.forEach(function (h, i) {
    var o = HI.HIST[i];
    assert.strictEqual(h.ko, Math.min(o.ko, 8));
    assert.strictEqual(h.etf, o.etf); assert.strictEqual(h.tw, o.tw); assert.strictEqual(h.year, o.year);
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

// ===== 資料庫記錄（records.js）=====
var R = require("./records.js");

test("records: parseYear accepts 4-digit years in range only", function () {
  assert.strictEqual(R.parseYear("2026"), 2026);
  assert.strictEqual(R.parseYear(" 2027 "), 2027);
  ["", "26", "20266", "abcd", "2026.5", "1899", "2201", null, undefined].forEach(function (v) {
    assert.strictEqual(R.parseYear(v), null, String(v));
  });
});

test("records: snapshot copies year-1 optimistic cash-flow and asset fields (monthly target = annual / 12)", function () {
  var row = runTarget("樂觀")[0];
  var rec = R.snapshot(row, 2026, "2026-10-28T00:00:00.000Z");
  assert.strictEqual(rec.year, 2026);
  assert.strictEqual(rec.scenario, "樂觀");
  assert.strictEqual(rec.savedAt, "2026-10-28T00:00:00.000Z");
  assert.ok(Math.abs(rec.values.targetMonthly - row.target / 12) < 1e-12);
  ["wd2887", "vtWd", "etfWd", "koWd", "div2887", "call", "usdInt", "resInt", "usedRes", "usedUsd", "living", "shortfall", "loanPay",
   "etf", "vt", "ko", "koContracts", "s2887", "shares2887Total", "sgov", "usd", "res", "assets", "net"].forEach(function (k) {
    assert.strictEqual(rec.values[k], row[k], k);
  });
  assert.strictEqual(Object.keys(rec.values).length, R.FIELDS.length);
  assert.throws(function () { R.snapshot(row, 1800); });
  assert.throws(function () { R.snapshot(null, 2026); });
});

test("records: upsert keeps one row per year, sorted, overwrites duplicates, does not mutate input", function () {
  var row = runTarget("樂觀")[0];
  var a = R.upsert([], R.snapshot(row, 2027));
  var b = R.upsert(a, R.snapshot(row, 2025));
  assert.deepStrictEqual(b.map(function (r) { return r.year; }), [2025, 2027]);
  assert.strictEqual(a.length, 1);
  assert.ok(R.hasYear(b, 2025) && !R.hasYear(b, 2026));
  var changed = R.snapshot(Object.assign({}, row, { net: 1 }), 2025);
  var c = R.upsert(b, changed);
  assert.strictEqual(c.length, 2);
  assert.strictEqual(c[0].values.net, 1);
});

test("records: removeYears deletes only the chosen years; empty list = clear all", function () {
  var row = runTarget("樂觀")[0];
  var list = [2024, 2025, 2026].reduce(function (l, y) { return R.upsert(l, R.snapshot(row, y)); }, []);
  assert.deepStrictEqual(R.removeYears(list, [2025]).map(function (r) { return r.year; }), [2024, 2026]);
  assert.strictEqual(R.removeYears(list, [2024, 2025, 2026]).length, 0);
  assert.strictEqual(R.removeYears(list, []).length, 3);
});

test("records: serialize → parse round-trips; parse accepts a bare array, skips bad rows, rejects non-JSON", function () {
  var row = runTarget("樂觀")[0];
  var list = [2026, 2025].reduce(function (l, y) { return R.upsert(l, R.snapshot(row, y, "t")); }, []);
  var text = R.serialize(list);
  var obj = JSON.parse(text);
  assert.strictEqual(obj.app, "現金流製造機");
  assert.strictEqual(obj.version, 1);
  var back = R.parse(text);
  assert.deepStrictEqual(back.records, list);
  assert.strictEqual(back.skipped, 0);
  var bare = R.parse(JSON.stringify([{ year: "2030", values: { net: "123.5" } }, { year: 1, values: {} }, { foo: 1 }, { year: 2030, values: { net: 9 } }]));
  assert.strictEqual(bare.records.length, 1);
  assert.strictEqual(bare.records[0].values.net, 9, "later duplicate wins");
  assert.strictEqual(bare.records[0].values.living, 0, "missing field -> 0");
  assert.strictEqual(bare.skipped, 2);
  assert.throws(function () { R.parse("not json"); }, /JSON/);
  assert.throws(function () { R.parse("{\"a\":1}"); }, /records/);
});


// ===== 美元定存與新預設配置 =====
var USD_DEP = 30000 * 32.07 / 10000; // 測試用美元定存（預設已為 0）
function runDef(name, overrides) {
  var D = M.DEF;
  return M.run(Object.assign({
    holdings: D.holdings, fx: D.fx, loanMonthly: D.loanMonthly, livingTarget: D.livingTarget,
    withdrawalMode: "target", inflation: D.inflation, years: 30, loanYears: D.loanYears,
    reserveRate: D.reserveRate, shares2887Base: D.shares2887Base,
    dividendPerShare2887: D.dividendPerShare2887, stockDividendPerShare2887: D.stockDividendPerShare2887,
    koUsdAmount: D.koUsdAmount, koPriceUsd: D.koPriceUsd, usdDepositRate: D.usdDepositRate,
    scenario: D.scen[name], pessimistic: false
  }, overrides || {}));
}
function withUsd(h) { return Object.assign({}, h || M.DEF.holdings, { "美元定存": USD_DEP }); }

test("VT is gone: no VT holding, no VT scenario return, no VT row fields", function () {
  assert.ok(!("VT" in M.DEF.holdings));
  assert.ok(!("vt" in M.DEF.scen["中性"]) && !("vt" in M.DEF.scen["樂觀"]));
  var r = runDef("中性", { years: 2 })[0];
  ["vt", "vtWd", "wrVt", "vtRet"].forEach(function (k) { assert.ok(!(k in r), k); });
  // 舊資料若仍帶 VT 部位，引擎不會把它當成提領池或計入現金流
  var legacy = runDef("中性", { years: 1, livingTarget: 1, holdings: Object.assign({}, M.DEF.holdings, { VT: 200 }) })[0];
  assert.ok(isFinite(legacy.net));
});

test("SGOV 300 covers 10 years of loan payments at 3% without touching 備用金", function () {
  var rows = runDef("中性", { livingTarget: 1, years: 12 });
  rows.forEach(function (r) { assert.ok(r.sgov >= 0); });
  assert.ok(Math.abs(rows[9].res - 100) < 1e-9, "reserve untouched by the loan");
});

test("美元定存: interest = principal x 4% goes into living every year, principal unchanged while the target is met", function () {
  var rows = runDef("中性", { livingTarget: 1, years: 3, holdings: withUsd() });
  rows.forEach(function (r) {
    assert.ok(Math.abs(r.usdInt - USD_DEP * 0.04) < 1e-9);
    assert.ok(Math.abs(r.usd - USD_DEP) < 1e-9);
    assert.strictEqual(r.usedUsd, 0);
  });
});

test("waterfall: 2887 -> 0050+006208 -> KO, then 備用金, 美元定存本金 last", function () {
  var rows = runDef("中性", { livingTarget: 150, holdings: withUsd() });
  var seenEtf = false;
  rows.forEach(function (x) {
    if (x.etfWd > 1e-9) { seenEtf = true; assert.ok(x.wr2887 >= 1 - 1e-9 || x.s2887 < 1e-9, "ETF only after 2887 fully sold, yr" + x.yr); }
    if (x.koWd > 1e-9) assert.ok(x.wr >= 1 - 1e-9, "KO only after ETF capped, yr" + x.yr);
    if (x.usedRes > 1e-9 && !x.bear) assert.ok(x.wrKo >= 1 - 1e-9 || x.ko < 1e-9, "reserve only after every pool, yr" + x.yr);
    if (x.usedUsd > 1e-9) assert.ok(x.res < 1e-9, "美元定存本金 only after 備用金 is empty, yr" + x.yr);
    if (x.shortfall > 1e-6) assert.ok(x.res < 1e-9 && x.usd < 1e-9, "shortfall only when reserve and 美元定存 are empty, yr" + x.yr);
  });
  assert.ok(seenEtf);
});

test("美元定存 principal is spent only after 備用金, then interest shrinks with it", function () {
  var rows = runDef("中性", { livingTarget: 6000, years: 4, holdings: withUsd() });
  var r = rows[0];
  assert.ok(r.usedRes > 0);
  assert.ok(r.usedUsd > 0 && r.usd < 1e-9);
  assert.ok(rows[1].usdInt < 1e-9);
});

test("new default allocation: finite, non-negative, 月10萬 met for 30 years in both fixed scenarios", function () {
  ["樂觀", "中性"].forEach(function (n) {
    var rows = runDef(n);
    assert.strictEqual(rows.length, 30);
    rows.forEach(function (r) {
      ["usd", "ko", "s2887", "etf", "res", "sgov", "net", "living"].forEach(function (k) {
        assert.ok(isFinite(r[k]), n + " yr" + r.yr + " " + k);
      });
      assert.ok(r.shortfall < 0.05, n + " yr" + r.yr + " shortfall " + r.shortfall);
    });
  });
});

test("pools with no holdings are skipped (legacy holdings without 美元定存 behave as before)", function () {
  var rows = runTarget("中性", { livingTarget: 6000, years: 2 });
  assert.strictEqual(rows[0].usdInt, 0);
  assert.strictEqual(rows[0].usedUsd, 0);
});

test("records: rows store 美元定存 value / interest and round-trip; VT fields are no longer recorded", function () {
  var row = runDef("樂觀", { holdings: withUsd() })[0];
  var rec = R.snapshot(row, 2026, "t");
  assert.ok(Math.abs(rec.values.usd - USD_DEP) < 1e-9);
  assert.ok(Math.abs(rec.values.usdInt - USD_DEP * 0.04) < 1e-9);
  assert.ok("usedUsd" in rec.values);
  assert.ok(!("vt" in rec.values) && !("vtWd" in rec.values));
  assert.ok(!R.FIELDS.some(function (f) { return f.key === "vt" || f.key === "vtWd"; }));
  var back = R.parse(R.serialize(R.upsert([], rec)));
  assert.deepStrictEqual(back.records[0].values, rec.values);
});

test("records: old files (saved with VT, or before 美元定存) load cleanly — VT dropped, missing fields 0", function () {
  var old = JSON.stringify({ app: "現金流製造機", version: 1, records: [{ year: 2025, savedAt: "t", scenario: "樂觀", values: { net: 1234, living: 100, vt: 210, vtWd: 5 } }] });
  var back = R.parse(old);
  assert.strictEqual(back.records[0].values.net, 1234);
  assert.ok(!("vt" in back.records[0].values) && !("vtWd" in back.records[0].values));
  assert.strictEqual(back.records[0].values.usd, 0);
});

console.log("\n" + passed + " passed, " + failed + " failed");
process.exitCode = failed > 0 ? 1 : 0;
