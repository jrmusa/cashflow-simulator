(function (root, factory) {
  if (typeof module === "object" && module.exports) {
    module.exports = factory();
  } else {
    root.CFMModel = factory();
  }
})(typeof self !== "undefined" ? self : this, function () {
  "use strict";

  var W = (typeof module === "object" && module.exports) ? require("./withdrawal.js") : CFMWithdrawal;

  var FXk = 10000;
  var FACE_VALUE_2887 = 10; // 台股每股面額，配股換算股數的基準

  // 預設值依 2026-10 公開資料校準（詳見 Reference/assumptions-check.md）；配置金額（2026-11，使用者指定）：
  // 0050、006208 各 400 萬、2887 84,985 股（2026/11/26 股價 35.30 元 × 股數 ≈ 300 萬）、SPCX 固定 3 萬美元、SGOV 100 萬（還貸）、
  // BND 300 萬（SGOV 不夠還貸時賣出、也是提領池）、備用金 100 萬。美元定存已於 2026-11-26 移除。
  // 2026-11-26：KO 換成 SPCX（SpaceX，2026/6 上市）。程式內部仍沿用 ko / koUsdAmount / koPriceUsd 等欄位名稱，
  // 代表「美股 covered call 部位」，目前標的為 SPCX（holdings 的 key 為 "SPCX"）。
  // 2887 與 SPCX 的市值皆由「股數/金額 × 價格」推得，不再手填，避免市值與股數、股價互相矛盾。
  var DEF = {
    holdings: { "0050": 400, "006208": 400, "2887": (84985 * 35.30) / 10000, "SPCX": (30000 * 32.07) / 10000, "SGOV": 100, "BND": 300, "備用金": 100 },
    allocVersion: 3,          // 配置版本：2 = KO 換 SPCX、新增 BND、SGOV 100 萬；3 = 0050/006208 各 400 萬、2887 300 萬、移除美元定存（app 讀舊存檔時據此一次性套用新預設）
    fx: 32.07,                // 央行 2026/10/14 銀行間收盤 32.073
    price2887: 35.30,         // 2887 每股市價(元，2026/11/26 收盤)：市值 = 原始股數 × 每股市價 ÷ 10000
    // 注意：holdings 的 2887 / SPCX 為上述推導值（84985 × 35.30 ÷ 10000；30000 × 32.07 ÷ 10000）
    loanMonthly: 2.8999,
    livingTarget: 120,
    withdrawalRate: W.WITHDRAWAL_DEF.withdrawalRate,         // 0050 + 006208 提領%
    withdrawalRate2887: W.WITHDRAWAL_DEF.withdrawalRate2887, // 2887 提領%
    withdrawalRateKo: W.WITHDRAWAL_DEF.withdrawalRateKo,     // SPCX 提領%（舊固定模式用）
    inflation: W.WITHDRAWAL_DEF.inflation,                   // 通膨率%：生活費目標逐年成長
    years: W.WITHDRAWAL_DEF.years,                           // 推演年數
    loanYears: 10,                                           // 貸款年限（超過後不再還貸）
    reserveRate: 1.8,
    shares2887Base: 84985,   // = floor(300 萬 ÷ 35.30)
    dividendPerShare2887: 1.0,
    stockDividendPerShare2887: 0.1,
    koUsdAmount: 30000,  // SPCX 總投入金額(美元，固定 3 萬美元)：用來自動換算股數/口數
    koPriceUsd: 127.47,  // SPCX 每股市價(美元，2026/11/25 收盤，Finnhub)：股數 = 總投入金額 / 每股市價；app 會即時抓報價覆蓋
    bearDrawdown: 20,    // 熊市門檻：ETF 距高點跌 ≥ 此%，當年備用金優先提領（0 = 關閉）；回到高點後從 ETF 補回
    // GK 動態提領（Guyton-Klinger 護欄，2006）：第 1 年生活費 = 月生活費目標 × 12，初始提領率 = 生活費 ÷ 可提領資產；
    // 之後每年：前一年投資組合報酬為負且提領率高於初始 → 不調通膨（凍結）；提領率 > 初始 × (1 + 上護欄%) → 生活費減 調整幅度%
    // （最後 gkProtectYears 年不減）；提領率 < 初始 × (1 − 下護欄%) → 生活費加 調整幅度%。
    minBondPct: 20,      // 每年年底檢視：BND 至少佔股債部位（0050+006208+2887+SPCX+BND）的 20%，不足時依賣股順序賣股票補進 BND（0 = 關閉）
    gkEnabled: true,
    gkUpper: 20,         // 上護欄%：提領率比初始高 20% 以上 → 減少生活費（資本保存規則）
    gkLower: 20,         // 下護欄%：提領率比初始低 20% 以上 → 增加生活費（繁榮規則）
    gkAdjust: 10,        // 每次調整幅度%
    gkProtectYears: 15,  // 最後幾年不再減少生活費
    // SGOV、BND 都是每月配息，配息以現金入帳、撥入生活費。美國券商先預扣 30%，屬於利息的部分（QII）隔年退回。
    usWithholding: 30,   // 美國股息預扣稅%（台灣稅務居民，無租稅協定）
    sgovRefund: 100,     // SGOV 預扣稅隔年退回%（全為美國公債利息）
    bndRefund: 90,       // BND 預扣稅隔年退回%（含部分外國發行人債券，約九成；券商不退稅請設 0）
    koCapHist: 8,        // 歷史推演：SPCX 每年淨漲上限%（covered call 被履約，賺不到大漲）
    scen: {
      "樂觀": { etf: 11, tw: 8, ko: 3, bnd: 4.5, bndYield: 4.2, sgov: 3.65, callPricePerShare: 0.8 },
      "中性": { etf: 7, tw: 3, ko: 2, bnd: 3.5, bndYield: 3.5, sgov: 3.0, callPricePerShare: 0.6 }
    }
  };

  // 2887 市值(萬) = 股數 × 每股市價(元) ÷ 10000；SPCX 市值(萬) = 美元金額 × 匯率 ÷ 10000。
  function value2887(shares, priceTwd) { return (shares * priceTwd) / FXk; }
  function valueKo(usdAmount, fx) { return (usdAmount * fx) / FXk; }

  function clampNumber(value, min, max) {
    var result = value;
    if (typeof min === "number") result = Math.max(min, result);
    if (typeof max === "number") result = Math.min(max, result);
    return result;
  }

  // Sanitizes a raw (possibly typed) value against the last known-good value.
  // Empty/non-numeric input reverts to previousValidValue rather than 0, so a
  // user mid-edit never gets silently reset to a misleading number.
  function sanitizeNumber(raw, previousValidValue, opts) {
    opts = opts || {};
    if (raw === "" || raw === null || raw === undefined) return previousValidValue;
    var n = typeof raw === "number" ? raw : parseFloat(raw);
    if (!isFinite(n) || isNaN(n)) return previousValidValue;
    var result = n;
    if (typeof opts.decimals === "number") {
      var factor = Math.pow(10, opts.decimals);
      result = Math.round(result * factor) / factor;
    }
    result = clampNumber(result, opts.min, opts.max);
    return result;
  }

  function deepClone(obj) {
    return JSON.parse(JSON.stringify(obj));
  }

  // 即時報價失敗時的分類（純函式，供 app.js 決定要不要自動重試、顯示什麼原因）：
  // status 為 HTTP 狀態碼（網路錯誤或沒有回應時為 0），message 為其他錯誤訊息（例如「無報價資料」）。
  // - 5xx（例如 Cloudflare 520）/ 網路錯誤 / 429：暫時性問題 → 重試
  // - 401 / 403：金鑰無效或沒有權限 → 不重試
  // - 查無報價（c = 0）：不重試
  function classifyQuoteError(status, message) {
    if (status >= 500) return { retry: true, reason: "Finnhub 伺服器暫時故障（HTTP " + status + "）" };
    if (status === 429) return { retry: true, reason: "查詢太頻繁（HTTP 429），稍後再試" };
    if (status === 401 || status === 403) return { retry: false, reason: "API 金鑰無效或沒有權限（HTTP " + status + "）" };
    if (status > 0) return { retry: false, reason: "HTTP " + status };
    if (message === "無報價資料") return { retry: false, reason: "查無報價資料" };
    return { retry: true, reason: "網路錯誤，無法連到 Finnhub" };
  }

  // Covered call 部位：股數 = 美元金額 / 美元市價；口數 = 股數 / 100 無條件捨去
  // （每口(1 contract) = 100 股，不足 100 股的零股無法賣出該口）。
  function koPosition(usdAmount, priceUsd) {
    var shares = priceUsd > 0 ? usdAmount / priceUsd : 0;
    var contracts = Math.floor(shares / 100);
    return { shares: shares, contracts: contracts };
  }

  // Runs a single N-year (params.years, default 30) projection for one scenario.
  // params: { holdings, fx, loanMonthly, livingTarget, shares2887, scenario, crash, pessimistic }
  // - holdings: {"0050","006208","2887","SPCX"(舊資料為 "KO"),"SGOV","BND","備用金"} pool values (萬)
  // - livingTarget: ANNUAL target (萬)
  // - koUsdAmount/koPriceUsd: SPCX USD position size + USD market price -> shares -> contracts
  // - scenario: {etf,tw,ko,bnd,sgov,callPricePerShare} percentages / USD-per-share option quote
  //   (options are always quoted per share; one contract = 100 shares, so a quote of 0.9
  //   means a $90 premium per contract per month)
  // - bondFirstOnDown（預設 true）：前一年度大盤（0050+006208 報酬）為負 → 當年優先賣 BND，否則照原順序賣股票。
  //   第 1 年的「前一年」用 params.prevMarketReturn（%），未提供則視為非負。
  // - gk: {upper, lower, adjust, protectYears}（%／年）啟用 GK 動態提領：每年生活費目標改由護欄規則決定（僅 target 模式）。
  //   可提領資產 = 0050 + 006208 + 2887 + SPCX + BND + 備用金（SGOV 為還貸專款，不計入），以當年還貸後、提領前的市值計算。
  // - minBondPct（%，僅 target 模式）：每年年底（當年報酬與提領之後）檢視 BND ÷ (0050+006208+2887+SPCX+BND)，
  //   低於此比例時依賣股順序（2887 → 0050+006208 → SPCX）賣股票轉入 BND，剛好補到此比例；股債總額不變。
  // - scenario.bndYield（%，未提供則等於 bnd）：BND 年配息率，已含在 bnd 總報酬內；價格漲跌 = bnd − bndYield。
  // - usWithholding / sgovRefund / bndRefund（%，未提供視為 0）：配息預扣稅率，以及隔年退回的比例。
  //   target 模式下 SGOV、BND 的稅後配息與前一年退稅都是生活費收入；當年生活費已達標時，多出的配息買回 BND。
  // - crash: {y1,m1,y2,m2} only applied when pessimistic is true（產品已移除悲觀情境與股災設定，
  //   此為保留的壓力測試機制，僅供測試使用；crash 可省略）
  function run(params) {
    var holdings = Object.assign({}, params.holdings);
    // 舊資料的美股部位 key 為 "KO"，統一換成 "SPCX"。
    if (holdings["SPCX"] === undefined && holdings["KO"] !== undefined) holdings["SPCX"] = holdings["KO"];
    delete holdings["KO"];
    if (holdings["SPCX"] === undefined) holdings["SPCX"] = 0;
    var fx = params.fx;
    var loanMonthly = params.loanMonthly;
    var livingTarget = params.livingTarget;
    var withdrawalRate = params.withdrawalRate;
    var withdrawalRate2887 = params.withdrawalRate2887 || 0;
    var withdrawalRateKo = params.withdrawalRateKo || 0;
    var years = typeof params.years === "number" ? params.years : W.WITHDRAWAL_DEF.years;
    var loanYears = typeof params.loanYears === "number" ? params.loanYears : 10;
    var reserveRate = params.reserveRate;
    var shares2887Base = params.shares2887Base;
    var dividendPerShare2887 = params.dividendPerShare2887;
    var stockDividendPerShare2887 = params.stockDividendPerShare2887;
    var s = params.scenario;
    var crashCfg = params.crash || {};
    var pessimistic = params.pessimistic;
    var koPos = koPosition(params.koUsdAmount, params.koPriceUsd);

    var v = holdings;
    delete v["美元定存"];               // 美元定存已移除：舊資料若仍帶此部位，直接忽略
    v["BND"] = v["BND"] || 0;            // BND：SGOV 不夠還貸時先賣；也是提領池；配息撥入生活費
    var loanAnnual = loanMonthly * 12;
    var loanTotal = loanAnnual * loanYears;
    var loanPaid = 0;
    var koShares = koPos.shares;     // 隨提領逐年縮減
    var shares2887 = shares2887Base; // running total (base + accumulated whole stock-dividend shares)

    var crash = {};
    if (pessimistic && crashCfg.y1 !== undefined) {
      crash[crashCfg.y1] = crashCfg.m1 / 100;
      crash[crashCfg.y2] = crashCfg.m2 / 100;
    }

    var inflation = typeof params.inflation === "number" ? params.inflation : 0;
    // 提領模式：預設 "target"（目標提領率，由生活費目標反推）；"fixed" 為舊版固定提領率。
    var mode = params.withdrawalMode || "target";

    var rows = [];
    var prevRet = null;
    // 債券 ETF 配息（僅 target 模式；舊版 fixed 模式維持利息滾回部位，只供回歸測試）。
    var distOn = mode !== "fixed";
    var taxRate = (params.usWithholding || 0) / 100;
    var sgovRefund = (params.sgovRefund || 0) / 100;
    var bndRefund = (params.bndRefund || 0) / 100;
    var refundDue = 0; // 前一年預扣、今年退回的稅

    // 熊市提領規則（params.bearRule = {drawdown: 20, refill: true}，僅 target 模式）：
    // 以 ETF（0050+006208）的「報酬指數」（不受提領影響）判斷，年初若距歷史高點已跌 ≥ drawdown%，
    // 當年提領改為「備用金優先」，備用金用完才照原順序賣股；之後 ETF 指數回到高點（創新高）的那年年初，
    // 從 0050+006208 賣出把熊市期間用掉的備用金補回（不超過原始備用金）。
    var bearCfg = mode !== "fixed" && params.bearRule && params.bearRule.drawdown > 0 ? params.bearRule : null;
    // 債券優先規則：前一年度大盤報酬為負 → 當年先賣 BND（僅 target 模式）。
    var bondRule = mode !== "fixed" && params.bondFirstOnDown !== false;
    var prevMkt = typeof params.prevMarketReturn === "number" ? params.prevMarketReturn / 100 : null;
    var gk = mode !== "fixed" && params.gk ? params.gk : null;
    var gkS = null, gkIWR = null, prevPortRet = null;
    var etfIdx = 1, etfPeak = 1, bearUsed = 0;
    var initRes = holdings["備用金"];
    for (var yr = 1; yr <= years; yr++) {
      // 隨機路徑（蒙地卡羅）：params.pathReturns[yr-1] 可覆寫當年 etf/tw/ko/bnd 報酬%，未提供則用情境固定值。
      var ys = params.pathReturns && params.pathReturns[yr - 1] ? Object.assign({}, s, params.pathReturns[yr - 1]) : s;
      var etfRet = ys.etf / 100;
      if (crash[yr] !== undefined) etfRet = crash[yr];
      var bndRet = typeof ys.bnd === "number" ? ys.bnd / 100 : 0;
      var bndYield = !distOn ? 0 : typeof ys.bndYield === "number" ? ys.bndYield / 100 : Math.max(0, bndRet);
      var bndPriceRet = bndRet - bndYield; // 配息發出後，留在部位內的只有價格漲跌
      // 該年度生活費目標（年，萬）：第 1 年為設定值，之後每年乘上 (1 + 通膨率)。
      var yearTarget = livingTarget * Math.pow(1 + inflation / 100, yr - 1);

      var drawdown = 1 - etfIdx / etfPeak; // 年初已知：ETF 指數距高點的跌幅
      var bear = !!bearCfg && drawdown >= bearCfg.drawdown / 100 - 1e-12;
      var refill = 0;
      if (bearCfg && bearCfg.refill && !bear && bearUsed > 0 && etfIdx >= etfPeak - 1e-12) {
        var etfTot = v["0050"] + v["006208"];
        refill = Math.max(0, Math.min(bearUsed, initRes - v["備用金"], etfTot));
        if (refill > 0) {
          var keep = 1 - refill / etfTot;
          v["0050"] *= keep;
          v["006208"] *= keep;
          v["備用金"] += refill;
        }
        bearUsed = 0;
      }

      // 先處理與提領無關的 SGOV 還貸、SGOV 配息與備用金利息（不受提領率影響）。
      // SGOV 不夠還貸時：先賣 BND 補足，BND 也賣光才由備用金補。
      // 還貸來源拆帳（每年 loanPay = sgovLoan + bndLoan + resLoan + loanStock，供表格顯示由誰付；未付清的部分為 loanUnpaid）。
      // SGOV 配息撥入生活費（不滾回專款），還貸只賣本金；每月還款後剩餘的市值才領得到當月配息。
      var loanPayYr = yr <= loanYears ? loanAnnual : 0;
      var sgovDist = distOn ? W.monthlyDistributions(v["SGOV"], 0, loanPayYr, s.sgov / 100) : 0;
      var sgovInt = distOn ? 0 : v["SGOV"] * (s.sgov / 100);
      var sgovNet = sgovDist * (1 - taxRate);
      var taxRefund = refundDue; // 前一年預扣稅今年退回
      var sgovAvail = Math.max(0, v["SGOV"] + sgovInt);
      var sgovLoan = Math.min(loanPayYr, sgovAvail);
      v["SGOV"] = v["SGOV"] + sgovInt - loanPayYr;
      var bndLoan = 0;
      if (v["SGOV"] < 0 && v["BND"] > 0) {
        bndLoan = Math.min(-v["SGOV"], v["BND"]);
        v["BND"] -= bndLoan;
        v["SGOV"] += bndLoan;
      }
      var loanStock = 0, resLoan = 0, loanUnpaid = 0;
      if (v["SGOV"] < 0) {
        var loanNeed = -v["SGOV"];
        v["SGOV"] = 0;
        var fromRes = Math.min(loanNeed, Math.max(0, v["備用金"]));
        v["備用金"] -= fromRes;
        loanNeed -= fromRes;
        resLoan = fromRes;
        // SGOV、BND、備用金都不夠還貸：依原賣股順序賣 2887 → 0050+006208 → SPCX
        // （不讓備用金變成負數）。股數/口數依賣出比例同步縮減。
        if (loanNeed > 1e-12 && v["2887"] > 0) {
          var t1 = Math.min(loanNeed, v["2887"]);
          shares2887 = Math.floor(shares2887 * (1 - t1 / v["2887"]));
          v["2887"] -= t1; loanNeed -= t1; loanStock += t1;
        }
        var etfAll = v["0050"] + v["006208"];
        if (loanNeed > 1e-12 && etfAll > 0) {
          var t2 = Math.min(loanNeed, etfAll);
          var keepE = 1 - t2 / etfAll;
          v["0050"] *= keepE; v["006208"] *= keepE;
          loanNeed -= t2; loanStock += t2;
        }
        if (loanNeed > 1e-12 && v["SPCX"] > 0) {
          var t3 = Math.min(loanNeed, v["SPCX"]);
          koShares *= 1 - t3 / v["SPCX"];
          v["SPCX"] -= t3; loanNeed -= t3; loanStock += t3;
        }
        loanUnpaid = loanNeed > 1e-12 ? loanNeed : 0;
      }
      loanPaid += loanPayYr;

      var resRate = reserveRate / 100;
      // 備用金利息全數撥入生活費（不再滾回本金），因此餘額只會因 SGOV 還貸缺口與股災補缺口而減少。
      var resInt = Math.min(v["備用金"], 100) * resRate;

      // GK 動態提領：決定今年的生活費目標（萬/年）。
      var gkRule = "", gkWr = null;
      var gkStart = { e: v["0050"] + v["006208"], t: v["2887"], k: v["SPCX"], b: v["BND"] };
      if (gk) {
        var gkP = gkStart.e + gkStart.t + gkStart.k + gkStart.b + Math.max(0, v["備用金"]);
        if (gkS === null) {
          gkS = livingTarget;
          gkIWR = gkP > 0 ? gkS / gkP : Infinity;
        } else {
          var gkUp = gkS * (1 + inflation / 100);
          // 通膨規則：前一年投資組合報酬為負，且調整後提領率高於初始提領率 → 今年不調通膨
          if (prevPortRet !== null && prevPortRet < 0 && (gkP <= 0 || gkUp / gkP > gkIWR)) gkRule = "freeze";
          else gkS = gkUp;
          var gkNow = gkP > 0 ? gkS / gkP : Infinity;
          var gkProtect = typeof gk.protectYears === "number" ? gk.protectYears : 15;
          if (gkNow > gkIWR * (1 + gk.upper / 100) && yr <= years - gkProtect) {
            gkS *= 1 - gk.adjust / 100;            // 資本保存規則
            gkRule = gkRule ? "freeze+cut" : "cut";
          } else if (gkNow < gkIWR * (1 - gk.lower / 100)) {
            gkS *= 1 + gk.adjust / 100;            // 繁榮規則
            gkRule = "raise";
          }
        }
        gkWr = gkP > 0 ? gkS / gkP : null;
        yearTarget = gkS;
      }

      // 模擬各提領池一年（純函式，不改動 v / shares）：rates = {etf, s2887, ko, bnd}（小數）。
      // 提領邏輯集中在 withdrawal.js：每月月初先扣款、剩餘部位才賺當月報酬（annuity-due），
      // 全年提領額 = 年初市值 × 提領率。
      function simulate(rates) {
        var etfRes = {};
        var etfWdSum = 0;
        ["0050", "006208"].forEach(function (k) {
          var res = W.applyWithdrawal(v[k], etfRet, rates.etf);
          etfRes[k] = res.end;
          etfWdSum += res.withdrawn;
        });

        // 2887 提領：賣出的股數同步從總股數扣除（取整數），之後的現金股利與配股都以提領後的股數計算。
        var r2887 = W.applyWithdrawal(v["2887"], ys.tw / 100, rates.s2887);
        var sh = shares2887;
        if (rates.s2887 > 0) sh = Math.floor(sh * r2887.ratio);
        // 配息與配股都以「當年最新總股數」（原始股數＋歷年累積配股）計算，會逐年成長。
        // 配股：股票股利金額(元) = 目前總股數 × 配股(元/股)；股數 = 股票股利金額 / 面額(10元)。
        // 未滿 1 股的零股改發等值現金（以面額折算），併入當年現金股利，不計入不可售的累積股數。
        var newSharesFloat = (sh * stockDividendPerShare2887) / FACE_VALUE_2887;
        var newSharesWhole = Math.floor(newSharesFloat);
        var cashInLieuYuan = (newSharesFloat - newSharesWhole) * FACE_VALUE_2887;
        var div = (sh * dividendPerShare2887 + cashInLieuYuan) / FXk;

        // 情境的 2887 年報酬% 為「含股利」總報酬：現金股利已經算在報酬裡，且會撥入生活費（離開部位），
        // 因此市值只保留「總報酬 − 現金股利」；配股為股票股利，價值留在部位內，不另外扣除。
        // （舊版 fixed 模式維持原本把整個報酬都留在市值的算法，僅供回歸測試。）
        var s2887End = mode === "fixed" ? r2887.end : Math.max(0, r2887.end - div);

        // SPCX 提領：賣出的股數同步縮減，口數 = 剩餘股數 ÷ 100 無條件捨去，covered call 收入隨之減少。
        var rKo = W.applyWithdrawal(v["SPCX"], ys.ko / 100, rates.ko);
        var ks = koShares;
        if (rates.ko > 0) ks = ks * rKo.ratio;
        var contracts = Math.floor(ks / 100); // 以目前剩餘股數計（前幾年賣過的話口數不會回復）
        var call = (contracts * 100 * s.callPricePerShare * 12 * fx) / FXk;
        var koEnd = rKo.end;
        if (crash[yr] !== undefined) koEnd *= 1 + crash[yr] * 0.6;

        // BND：每月配息（稅後）與賣出的金額都撥入生活費，部位只留價格漲跌。
        var rBnd = W.applyWithdrawal(v["BND"], bndPriceRet, rates.bnd || 0);
        var bndDist = W.monthlyDistributions(v["BND"], bndPriceRet, v["BND"] * (rates.bnd || 0), bndYield);
        var bndNet = bndDist * (1 - taxRate);

        return {
          etfRes: etfRes, etfWd: etfWdSum,
          s2887End: s2887End, wd2887: r2887.withdrawn, shares: sh + newSharesWhole, div: div,
          koEnd: koEnd, koWd: rKo.withdrawn, koShares: ks, contracts: contracts, call: call,
          bndEnd: rBnd.end, bndWd: rBnd.withdrawn, bndDist: bndDist, bndNet: bndNet,
          living: etfWdSum + r2887.withdrawn + rKo.withdrawn + rBnd.withdrawn + div + call + resInt + sgovNet + bndNet + taxRefund
        };
      }

      var rates;
      var effOrder = null;
      var bondFirst = false;
      if (mode === "fixed") {
        rates = { etf: withdrawalRate / 100, s2887: withdrawalRate2887 / 100, ko: withdrawalRateKo / 100, bnd: 0 };
      } else {
        // 提領順序（瀑布）：預設 2887 → 0050+006208 → SPCX → BND → 備用金（最後手段）；
        // 前一年度大盤為負時改為 BND 優先（BND → 2887 → 0050+006208 → SPCX → 備用金）。
        // params.order 可自訂（"res" 代表備用金、"bnd" 代表 BND），params.order === "prorata" 則股票三池套用同一提領率。
        var lv = function (rt) { return simulate(rt).living; };
        var order = params.order || ["2887", "etf", "ko", "bnd", "res"];
        // order 也可以是函式：每年依當下狀態（市值、上一年報酬）動態決定順序。
        if (typeof order === "function") order = order({ yr: yr, v: Object.assign({}, v), init: holdings, prev: prevRet, target: yearTarget });
        // 債券優先：只看前一年度大盤（0050+006208）報酬是否為負，與 GK 動態提領是否啟用無關（GK 只決定今年要領多少，這裡決定先賣哪一池）。
        bondFirst = bondRule && prevMkt !== null && prevMkt < 0 && v["BND"] > 0;
        if (Array.isArray(order)) {
          if (bondFirst) order = ["bnd"].concat(order.filter(function (x) { return x !== "bnd"; }));
          // 熊市年：備用金移到最前面優先動用（若當年也是 BND 優先，順序為 BND → 備用金 → 股票）。
          if (bear) {
            var rest = order.filter(function (x) { return x !== "res"; });
            var at = rest[0] === "bnd" && bondFirst ? 1 : 0;
            order = rest.slice(0, at).concat(["res"], rest.slice(at));
          }
          effOrder = order.slice();
        }
        rates = { etf: 0, s2887: 0, ko: 0, bnd: 0 };
        var resPlan = 0;
        var poolValue = function (pl) {
          return pl === "etf" ? v["0050"] + v["006208"] : pl === "2887" ? v["2887"] : pl === "ko" ? v["SPCX"] : pl === "bnd" ? v["BND"] : v["備用金"];
        };
        if (order === "prorata") {
          var rp = W.solveTargetRate(function (x) { return lv({ etf: x, s2887: x, ko: x, bnd: 0 }); }, yearTarget);
          rates = { etf: rp, s2887: rp, ko: rp, bnd: 0 };
        } else {
          // 動態上限（params.capMult，例 1 = 每池每年最多領「該池年報酬」）：先在上限內由報酬低的池依序提領，
          // 各池都到上限仍不足，才進入第二輪（不設上限）依序補足；備用金永遠最後。
          var pools = order.filter(function (x) { return x !== "res"; });
          var tail = order.indexOf("res") >= 0 ? ["res"] : [];
          var steps = [];
          if (typeof params.capMult === "number") {
            var callY = s.callPricePerShare * 12 / params.koPriceUsd;
            var capOf = { s2887: s.tw / 100, etf: s.etf / 100, ko: s.ko / 100 + callY, bnd: (s.bnd || 0) / 100 };
            pools.forEach(function (pl) {
              var k = pl === "2887" ? "s2887" : pl;
              steps.push({ pool: pl, cap: Math.max(0, (capOf[k] || 0) * params.capMult) });
            });
          }
          if (typeof params.capMult === "number") {
            pools.forEach(function (pl) { steps.push({ pool: pl, cap: 1 }); });
            tail.forEach(function (pl) { steps.push({ pool: pl, cap: 1 }); });
          } else {
            order.forEach(function (pl) { steps.push({ pool: pl, cap: 1 }); });
          }
          for (var oi = 0; oi < steps.length; oi++) {
            var pool = steps[oi].pool, cap = steps[oi].cap;
            var tgt = yearTarget - resPlan;
            if (lv(rates) >= tgt - 1e-9) break;
            if (poolValue(pool) <= 0) continue; // 沒有部位的池直接跳過
            if (pool === "res") {
              resPlan += Math.min(tgt - lv(rates), v["備用金"]);
            } else {
              var key = pool === "2887" ? "s2887" : pool;
              var solved = W.solveTargetRate(function (x) {
                var t = Object.assign({}, rates); t[key] = x; return lv(t);
              }, tgt);
              rates[key] = Math.max(rates[key] || 0, Math.min(solved, cap));
            }
          }
        }
      }
      var sim = simulate(rates);
      var wr = rates.etf;

      v["0050"] = sim.etfRes["0050"];
      v["006208"] = sim.etfRes["006208"];
      v["2887"] = sim.s2887End;
      shares2887 = sim.shares;
      v["SPCX"] = sim.koEnd;
      koShares = sim.koShares;
      v["BND"] = sim.bndEnd;
      var etfWd = sim.etfWd, wd2887 = sim.wd2887, koWd = sim.koWd, bndWd = sim.bndWd;
      var div2887 = sim.div, callInc = sim.call, koContracts = sim.contracts;
      var shares2887Total = shares2887;

      var living = sim.living;
      // 不必賣任何部位、收入就已超過目標：多出來的債券配息買回 BND，不當作花掉。
      var distReinvest = 0;
      if (distOn && living > yearTarget) {
        distReinvest = Math.min(living - yearTarget, sgovNet + sim.bndNet + taxRefund);
        living -= distReinvest;
        v["BND"] += distReinvest;
      }
      var usTax = (sgovDist + sim.bndDist) * taxRate;
      refundDue = (sgovDist * sgovRefund + sim.bndDist * bndRefund) * taxRate;
      var usedRes = 0;
      var gap = yearTarget - living;
      // 目標提領率模式：只要提領（含 100% 上限或提領池已領完）加其他收入仍達不到該年生活費目標，
      // 就動用備用金補缺口（不限股災年）；舊版固定提領率模式維持「僅股災年（ETF 跌 >5%）」才補。
      if (gap > 0 && (mode !== "fixed" || etfRet < -0.05)) {
        usedRes = Math.min(gap, v["備用金"]);
        v["備用金"] -= usedRes;
        living += usedRes;
      }
      // 今年投資組合報酬（以年初各池市值加權），供明年 GK 通膨規則判斷。
      var gkW = gkStart.e + gkStart.t + gkStart.k + gkStart.b;
      prevPortRet = gkW > 0 ? (gkStart.e * etfRet + gkStart.t * ys.tw / 100 + gkStart.k * ys.ko / 100 + gkStart.b * bndRet) / gkW : 0;

      if (bear) bearUsed += usedRes;
      etfIdx *= 1 + etfRet;
      if (etfIdx > etfPeak) etfPeak = etfIdx;

      // 年底債券比例檢視：BND 至少佔股債部位 minBondPct%，不足的部分依賣股順序賣股票補進 BND。
      var rebal = 0;
      var minBond = mode !== "fixed" && typeof params.minBondPct === "number" ? params.minBondPct / 100 : 0;
      if (minBond > 0) {
        var stk = v["0050"] + v["006208"] + v["2887"] + v["SPCX"];
        var need = minBond * (stk + v["BND"]) - v["BND"];
        if (need > 1e-9 && stk > 0) {
          var left = need;
          if (left > 1e-12 && v["2887"] > 0) {
            var r1 = Math.min(left, v["2887"]);
            shares2887 = Math.floor(shares2887 * (1 - r1 / v["2887"]));
            v["2887"] -= r1; left -= r1;
          }
          var eAll = v["0050"] + v["006208"];
          if (left > 1e-12 && eAll > 0) {
            var r2 = Math.min(left, eAll);
            var kE = 1 - r2 / eAll;
            v["0050"] *= kE; v["006208"] *= kE; left -= r2;
          }
          if (left > 1e-12 && v["SPCX"] > 0) {
            var r3 = Math.min(left, v["SPCX"]);
            koShares *= 1 - r3 / v["SPCX"];
            v["SPCX"] -= r3; left -= r3;
          }
          rebal = need - Math.max(0, left);
          v["BND"] += rebal;
          shares2887Total = shares2887;
          koContracts = Math.floor(koShares / 100);
        }
      }
      var stkEnd = v["0050"] + v["006208"] + v["2887"] + v["SPCX"];
      var bndPct = stkEnd + v["BND"] > 0 ? v["BND"] / (stkEnd + v["BND"]) : 0;

      var assets = Object.values(v).reduce(function (a, b) { return a + b; }, 0);
      var net = assets - (loanTotal - loanPaid);

      var prevMktRow = prevMkt;
      prevMkt = etfRet; // 下一年判斷「前一年度大盤」用
      prevRet = { etf: ys.etf, tw: ys.tw, ko: ys.ko, bnd: ys.bnd };
      rows.push({
        yr: yr, etfRet: etfRet, twRet: ys.tw / 100, koRet: ys.ko / 100, bndRet: bndRet, histYear: ys.year, wr: wr, wr2887: rates.s2887, wrKo: rates.ko, wrBnd: rates.bnd || 0, living: living, target: yearTarget,
        etf: v["0050"] + v["006208"], ko: v["SPCX"], s2887: v["2887"], bnd: v["BND"],
        sgov: v["SGOV"], res: v["備用金"], assets: assets, net: net,
        call: callInc, etfWd: etfWd, div2887: div2887, resInt: resInt, resRate: resRate,
        usedRes: usedRes, bear: bear, drawdown: drawdown, refill: refill, shortfall: Math.max(0, yearTarget - living), loanPay: loanPayYr, wd2887: wd2887, koWd: koWd, bndWd: bndWd, bndLoan: bndLoan, loanStock: loanStock, sgovLoan: sgovLoan, resLoan: resLoan, loanUnpaid: loanUnpaid, gkRule: gkRule, gkWr: gkWr, gkIWR: gkIWR, portRet: prevPortRet, rebal: rebal, bndPct: bndPct,
        sgovDist: sgovDist, bndDist: sim.bndDist, sgovNet: sgovNet, bndNet: sim.bndNet, usTax: usTax, taxRefund: taxRefund, taxRefundDue: refundDue, distReinvest: distReinvest, bndYield: bndYield,
        bondFirst: bondFirst, prevMkt: prevMktRow, order: effOrder, shares2887Total: shares2887Total,
        koShares: koShares, koContracts: koContracts
      });
    }
    return rows;
  }

  return {
    FXk: FXk,
    DEF: DEF,
    value2887: value2887,
    valueKo: valueKo,
    clampNumber: clampNumber,
    sanitizeNumber: sanitizeNumber,
    deepClone: deepClone,
    monthlyWithdrawalBalance: W.monthlyWithdrawalBalance,
    applyWithdrawal: W.applyWithdrawal,
    koPosition: koPosition,
    classifyQuoteError: classifyQuoteError,
    QUOTE_RETRY_DELAYS: [1500, 4000],   // 失敗後自動重試的等待時間（毫秒）：共最多 3 次
    run: run
  };
});
