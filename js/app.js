(function () {
  "use strict";

  var STORAGE_KEY = "cfm";
  var THEME_KEY = "cfm-theme";
  var HIST_NAME = "歷史推演";
  var SCEN_COLORS = { "樂觀": "#34C759", "中性": "#8E8E93", "歷史推演": "#0A84FF" };
  var HOLDING_COLORS = ["#0A84FF", "#34C759", "#FF9F0A", "#64D2FF", "#FF375F", "#5E5CE6", "#BF5AF2", "#8E8E93"];

  // 美股 covered call 標的（2026-11 起由 KO 換成 SPCX）每股市價即時報價（Finnhub 免費額度）。
  // Key 綁定固定網域使用，屬公開唯讀報價 API。程式內部仍沿用 ko* 欄位名稱代表此部位。
  var FINNHUB_TOKEN = "daifkl1r01qr9o8h2jdgdaifkl1r01qr9o8h2je0";
  var FINNHUB_SYMBOL = "SPCX";
  var STOCK_NAME = "SPCX";

  function roundTo(v, decimals) {
    if (typeof decimals !== "number") return v;
    var factor = Math.pow(10, decimals);
    return Math.round(v * factor) / factor;
  }

  function cssVar(name) {
    return getComputedStyle(document.documentElement).getPropertyValue(name).trim();
  }

  function loadTheme() {
    try {
      var t = localStorage.getItem(THEME_KEY);
      if (t === "light" || t === "dark") return t;
    } catch (e) {}
    return "light";
  }
  function saveTheme(theme) {
    try { localStorage.setItem(THEME_KEY, theme); } catch (e) {}
  }
  // Applied synchronously, before any rendering, so the page never flashes the wrong theme.
  document.documentElement.setAttribute("data-theme", loadTheme());

  function loadState() {
    try {
      var raw = localStorage.getItem(STORAGE_KEY);
      if (raw) {
        var parsed = JSON.parse(raw);
        // Guard against a stale localStorage shape from before the 2887
        // dividend/stock-dividend split — fall back to fresh defaults instead
        // of running with undefined fields.
        if (parsed && typeof parsed.withdrawalRate === "number" && typeof parsed.reserveRate === "number") {
          var D = CFMModel.DEF;
          // Migrate state saved before covered call became shares/contracts-based
          // (總投入金額 ÷ 每股市價 → 股數 → 口數 × 每口報價 × 100股), so older
          // localStorage doesn't end up with undefined koUsdAmount/koPriceUsd/callPricePerShare.
          if (typeof parsed.koUsdAmount !== "number") parsed.koUsdAmount = D.koUsdAmount;
          if (typeof parsed.koPriceUsd !== "number") parsed.koPriceUsd = D.koPriceUsd;
          Object.keys(D.scen).forEach(function (name) {
            var scenario = parsed.scen && parsed.scen[name];
            if (scenario && typeof scenario.callPricePerShare !== "number") {
              scenario.callPricePerShare = D.scen[name].callPricePerShare;
              delete scenario.call;
              delete scenario.callPerContract;
            }
            // BND 年報酬%（2026-11 新增）：舊資料補預設值。
            if (scenario && typeof scenario.bnd !== "number") scenario.bnd = D.scen[name].bnd;
            // BND 配息率%（2026-12 新增）：預設值不高於使用者自己設定的含息總報酬。
            if (scenario && typeof scenario.bndYield !== "number") scenario.bndYield = Math.max(0, Math.min(D.scen[name].bndYield, scenario.bnd));
          });
          // 提領設定獨立後新增的欄位（通膨率、推演年數、貸款年限）：舊資料補預設值。
          ["inflation", "years", "loanYears", "koCapHist", "bearDrawdown", "gkUpper", "gkLower", "gkAdjust", "gkProtectYears", "minBondPct", "usWithholding", "sgovRefund", "bndRefund"].forEach(function (k) {
            if (typeof parsed[k] !== "number") parsed[k] = D[k];
          });
          // GK 動態提領（2026-11-26 新增）：舊資料補預設值。
          if (typeof parsed.gkEnabled !== "boolean") parsed.gkEnabled = D.gkEnabled;
          // 悲觀情境與股災設定已移除：清掉舊 localStorage 內的殘留資料。
          if (parsed.scen) delete parsed.scen["悲觀"];
          delete parsed.crash;
          parsed.holdings = parsed.holdings || {};
          // 2026-11 配置調整（舊存檔只套用一次，之後使用者自己改的數值會保留）：
          // allocVersion 2：KO 換成 SPCX（3 萬美元）、新增 BND 300 萬、SGOV 改為 100 萬。
          // allocVersion 3：0050、006208 各 400 萬，2887 依最新股價改為約 300 萬（股數與股價），移除美元定存。
          var av = typeof parsed.allocVersion === "number" ? parsed.allocVersion : 1;
          if (av < 2) {
            parsed.koUsdAmount = D.koUsdAmount;
            parsed.koPriceUsd = D.koPriceUsd;
            parsed.holdings["SGOV"] = D.holdings["SGOV"];
            parsed.holdings["BND"] = D.holdings["BND"];
          }
          if (av < 3) {
            parsed.holdings["0050"] = D.holdings["0050"];
            parsed.holdings["006208"] = D.holdings["006208"];
            parsed.shares2887Base = D.shares2887Base;
            parsed.price2887 = D.price2887;
          }
          parsed.allocVersion = D.allocVersion;
          delete parsed.holdings["KO"];
          if (typeof parsed.holdings["BND"] !== "number") parsed.holdings["BND"] = D.holdings["BND"];
          // holdings.SPCX 由「總投入金額(USD) × 匯率」推得，讀檔時一律重算。
          parsed.holdings["SPCX"] = CFMModel.valueKo(parsed.koUsdAmount, parsed.fx);
          // VT、美元定存已移除：清掉舊資料。
          delete parsed.holdings["VT"];
          delete parsed.holdings["美元定存"];
          delete parsed.usdDepositUsd;
          delete parsed.usdDepositRate;
          Object.keys(D.scen).forEach(function (name) {
            if (parsed.scen && parsed.scen[name]) delete parsed.scen[name].vt;
          });
          // 依預設順序重排 key（圓餅圖與配色依 key 順序）。
          var ordered = {};
          Object.keys(D.holdings).forEach(function (k) { ordered[k] = parsed.holdings[k]; });
          parsed.holdings = ordered;
          // 2887 市值改由「原始股數 × 每股市價」推得：舊資料沒有每股市價時補預設值並重算市值。
          if (typeof parsed.price2887 !== "number") parsed.price2887 = D.price2887;
          parsed.holdings["2887"] = CFMModel.value2887(parsed.shares2887Base, parsed.price2887);
          return parsed;
        }
      }
    } catch (e) {}
    return CFMModel.deepClone(CFMModel.DEF);
  }

  function saveState() {
    try { localStorage.setItem(STORAGE_KEY, JSON.stringify(S)); } catch (e) {}
  }

  var S = loadState();
  ensureHistSeed();

  // 歷史推演的隨機種子：存在 localStorage，重開頁面同一組配置；按「重新隨機配置」才換。
  function ensureHistSeed() {
    if (typeof S.histSeed !== "number" || !isFinite(S.histSeed)) S.histSeed = CFMHistory.newSeed();
  }
  var recalcTimer = null;
  function scheduleRecalc() {
    saveState();
    if (recalcTimer) clearTimeout(recalcTimer);
    recalcTimer = setTimeout(calc, 200);
  }

  // ===== Stepper input component =====
  // cfg: {id,label,value,min,max,step,decimals,onChange,formatDisplay,hideLabel,compactWidth}
  function createStepperInput(cfg) {
    var current = cfg.value;

    var control = document.createElement("div");
    control.className = "stepper-field__control";

    var minusBtn = document.createElement("button");
    minusBtn.type = "button";
    minusBtn.className = "stepper-btn stepper-btn--minus";
    minusBtn.setAttribute("aria-label", "減少");
    minusBtn.textContent = "−";

    var input = document.createElement("input");
    input.type = "text";
    input.inputMode = "decimal";
    input.className = "stepper-field__input";
    input.id = "input-" + cfg.id;
    if (cfg.compactWidth) input.classList.add("scen-input");

    var plusBtn = document.createElement("button");
    plusBtn.type = "button";
    plusBtn.className = "stepper-btn stepper-btn--plus";
    plusBtn.setAttribute("aria-label", "增加");
    plusBtn.textContent = "＋";

    control.appendChild(minusBtn);
    control.appendChild(input);
    control.appendChild(plusBtn);

    var el = control;
    if (!cfg.hideLabel) {
      var wrapper = document.createElement("div");
      wrapper.className = "stepper-field";
      wrapper.dataset.id = cfg.id;
      var label = document.createElement("label");
      label.className = "stepper-field__label";
      label.setAttribute("for", input.id);
      label.textContent = cfg.label;
      wrapper.appendChild(label);
      wrapper.appendChild(control);
      el = wrapper;
    }

    function display(v) {
      return cfg.formatDisplay ? cfg.formatDisplay(v) : String(v);
    }
    function refreshButtons() {
      minusBtn.disabled = typeof cfg.min === "number" && current <= cfg.min;
      plusBtn.disabled = typeof cfg.max === "number" && current >= cfg.max;
    }
    function setValue(v, opts) {
      current = v;
      input.value = display(current);
      refreshButtons();
      if (!(opts && opts.silent) && cfg.onChange) cfg.onChange(current);
    }

    input.value = display(current);
    refreshButtons();

    minusBtn.addEventListener("click", function () {
      var next = CFMModel.clampNumber(roundTo(current - cfg.step, cfg.decimals), cfg.min, cfg.max);
      setValue(next);
    });
    plusBtn.addEventListener("click", function () {
      var next = CFMModel.clampNumber(roundTo(current + cfg.step, cfg.decimals), cfg.min, cfg.max);
      setValue(next);
    });
    function commit() {
      var raw = input.value.replace(/,/g, "");
      var next = CFMModel.sanitizeNumber(raw, current, { min: cfg.min, max: cfg.max, decimals: cfg.decimals });
      setValue(next);
    }
    input.addEventListener("blur", commit);
    input.addEventListener("keydown", function (e) {
      if (e.key === "Enter") input.blur();
    });

    return { el: el, setValue: setValue, getValue: function () { return current; } };
  }

  // ===== Input builders (grouped by cash-flow role) =====
  function buildEtfInputs() {
    var container = document.getElementById("etfInputs");
    container.innerHTML = "";
    ["0050", "006208"].forEach(function (key) {
      var field = createStepperInput({
        id: "h_" + key, label: key, value: S.holdings[key],
        min: 0, step: 10, decimals: 0,
        onChange: function (v) { S.holdings[key] = v; scheduleRecalc(); }
      });
      container.appendChild(field.el);
    });
  }

  // ===== 提領設定（獨立分頁）：月生活費目標、通膨率、推演年數 =====
  // ===== BND（債券 ETF）：市值以新台幣萬元輸入；配息撥入生活費；SGOV 不夠還貸時先賣，前一年大盤下跌時優先提領 =====
  // 稅後配息說明：第 1 年約略金額（以中性情境配息率計，未扣除年中賣出的部分）。
  function distText(value, yieldPct, refundPct) {
    var gross = value * (yieldPct || 0) / 100;
    var tax = gross * S.usWithholding / 100;
    return "以目前市值計，中性情境每年稅前配息約 " + gross.toFixed(1) + " 萬，預扣 " + S.usWithholding + "% 後實領約 " + (gross - tax).toFixed(1) +
      " 萬（每月約 " + ((gross - tax) / 12).toFixed(2) + " 萬），隔年退稅約 " + (tax * refundPct / 100).toFixed(1) + " 萬，全部撥入生活費。";
  }
  var sgovInfoEl = null;
  function updateSgovInfo() {
    if (!sgovInfoEl) return;
    sgovInfoEl.textContent = distText(S.holdings["SGOV"], S.scen["中性"].sgov, S.sgovRefund) + "還貸會逐月賣出本金，配息隨之減少。";
  }
  var bndInfoEl = null;
  function updateBndInfo() {
    if (!bndInfoEl) return;
    var v = S.holdings["BND"] || 0;
    var stk = S.holdings["0050"] + S.holdings["006208"] + S.holdings["2887"] + S.holdings["SPCX"];
    var pct = stk + v > 0 ? v / (stk + v) * 100 : 0;
    bndInfoEl.textContent = "約 " + Math.round(v * CFMModel.FXk / S.fx).toLocaleString() + " 美元（市值 ÷ 匯率）；目前佔股債部位 " + pct.toFixed(1) + "%" +
      (S.minBondPct > 0 ? "（下限 " + S.minBondPct + "%" + (pct < S.minBondPct - 1e-9 ? "，第 1 年底會先賣股票補足" : "") + "）" : "") +
      "。" + distText(v, S.scen["中性"].bndYield, S.bndRefund);
  }
  function buildBndInputs() {
    var container = document.getElementById("bndInputs");
    if (!container) return;
    container.innerHTML = "";
    container.appendChild(createStepperInput({
      id: "h_BND", label: "市值(萬)", value: S.holdings["BND"], min: 0, step: 10, decimals: 0,
      onChange: function (v) { S.holdings["BND"] = v; updateBndInfo(); scheduleRecalc(); }
    }).el);
    container.appendChild(createStepperInput({
      id: "g_minbond", label: "債券最低比例%（每年檢視）", value: S.minBondPct, min: 0, max: 100, step: 5, decimals: 0,
      formatDisplay: function (v) { return v > 0 ? String(v) : "關閉"; },
      onChange: function (v) { S.minBondPct = v; updateBndInfo(); scheduleRecalc(); }
    }).el);
    container.appendChild(createStepperInput({
      id: "g_bndrefund", label: "預扣稅隔年退回%", value: S.bndRefund, min: 0, max: 100, step: 5, decimals: 1,
      onChange: function (v) { S.bndRefund = v; updateBndInfo(); scheduleRecalc(); }
    }).el);
    var info = document.createElement("p");
    info.className = "small ko-info";
    bndInfoEl = info;
    container.appendChild(info);
    updateBndInfo();
  }

  function buildWithdrawalInputs() {
    var container = document.getElementById("withdrawalInputs");
    container.innerHTML = "";
    container.appendChild(createStepperInput({
      id: "g_lt", label: "月生活費目標(萬)", value: roundTo(S.livingTarget / 12, 1), min: 0, step: 1, decimals: 1,
      onChange: function (v) { S.livingTarget = v * 12; scheduleRecalc(); }
    }).el);
    container.appendChild(createStepperInput({
      id: "g_infl", label: "通膨率%", value: S.inflation, min: 0, max: 30, step: 0.5, decimals: 1,
      onChange: function (v) { S.inflation = v; scheduleRecalc(); }
    }).el);
  }

  // ===== GK 動態提領（Guyton-Klinger 護欄）：開關 + 參數 =====
  var gkInfoEl = null;
  function buildGkInputs() {
    var container = document.getElementById("gkInputs");
    if (!container) return;
    container.innerHTML = "";
    var row = document.createElement("div");
    row.className = "stepper-field switch-field";
    var lab = document.createElement("label");
    lab.className = "stepper-field__label";
    lab.setAttribute("for", "input-gk_on");
    lab.textContent = "啟用 GK 動態提領";
    var sw = document.createElement("input");
    sw.type = "checkbox";
    sw.id = "input-gk_on";
    sw.className = "ios-switch";
    sw.setAttribute("role", "switch");
    sw.checked = !!S.gkEnabled;
    sw.addEventListener("change", function () {
      S.gkEnabled = sw.checked;
      container.classList.toggle("is-off", !S.gkEnabled);
      scheduleRecalc();
    });
    row.appendChild(lab);
    row.appendChild(sw);
    container.appendChild(row);
    [
      { id: "gk_upper", key: "gkUpper", label: "上護欄：提領率高於初始%", min: 1, max: 100, step: 5, decimals: 0 },
      { id: "gk_lower", key: "gkLower", label: "下護欄：提領率低於初始%", min: 1, max: 100, step: 5, decimals: 0 },
      { id: "gk_adjust", key: "gkAdjust", label: "每次調整生活費%", min: 1, max: 50, step: 1, decimals: 0 },
      { id: "gk_protect", key: "gkProtectYears", label: "最後幾年不再減少", min: 0, max: CFMWithdrawal.MAX_YEARS, step: 1, decimals: 0 }
    ].forEach(function (cfg) {
      var field = createStepperInput({
        id: cfg.id, label: cfg.label, value: S[cfg.key], min: cfg.min, max: cfg.max, step: cfg.step, decimals: cfg.decimals,
        onChange: function (v) { S[cfg.key] = v; scheduleRecalc(); }
      });
      field.el.classList.add("gk-param");
      container.appendChild(field.el);
    });
    var info = document.createElement("p");
    info.className = "small ko-info";
    gkInfoEl = info;
    container.appendChild(info);
    container.classList.toggle("is-off", !S.gkEnabled);
  }
  function updateGkInfo(results) {
    if (!gkInfoEl) return;
    var r0 = results && results["中性"] && results["中性"][0];
    if (!S.gkEnabled || !r0 || !(r0.gkIWR > 0) || !isFinite(r0.gkIWR)) {
      gkInfoEl.textContent = S.gkEnabled ? "" : "已關閉：每年生活費 = 第 1 年目標 × (1 + 通膨率)，固定不調整。";
      return;
    }
    var iwr = r0.gkIWR * 100;
    gkInfoEl.textContent = "初始提領率 " + iwr.toFixed(2) + "%（第 1 年生活費 " + Math.round(S.livingTarget) + " 萬 ÷ 可提領資產）；上護欄 " +
      (iwr * (1 + S.gkUpper / 100)).toFixed(2) + "%、下護欄 " + (iwr * (1 - S.gkLower / 100)).toFixed(2) + "%。" +
      (iwr > 6 ? " 初始提領率偏高（GK 研究建議約 5.2–5.6%），生活費可能會被多次調降。" : "");
  }

  function buildBearInputs() {
    var container = document.getElementById("bearInputs");
    if (!container) return;
    container.innerHTML = "";
    container.appendChild(createStepperInput({
      id: "g_bear", label: "熊市門檻：距高點跌%", value: S.bearDrawdown, min: 0, max: 90, step: 5, decimals: 0,
      formatDisplay: function (v) { return v > 0 ? String(v) : "關閉"; },
      onChange: function (v) { S.bearDrawdown = v; scheduleRecalc(); }
    }).el);
  }

  function buildHorizonInputs() {
    var container = document.getElementById("horizonInputs");
    container.innerHTML = "";
    container.appendChild(createStepperInput({
      id: "g_years", label: "推演年數", value: S.years, min: 1, max: CFMWithdrawal.MAX_YEARS, step: 1, decimals: 0,
      onChange: function (v) { S.years = v; scheduleRecalc(); }
    }).el);
  }

  function build2887Inputs() {
    var container = document.getElementById("s2887Inputs");
    container.innerHTML = "";
    var configs = [
      { id: "p_2887", label: "每股市價(元)", value: S.price2887, min: 0.01, step: 0.5, decimals: 2,
        onChange: function (v) { S.price2887 = v; sync2887HoldingValue(); update2887Info(); scheduleRecalc(); } },
      { id: "s2887_base", label: "原始股數", value: S.shares2887Base, min: 0, step: 1000, decimals: 0,
        formatDisplay: function (v) { return v.toLocaleString(); },
        onChange: function (v) { S.shares2887Base = v; sync2887HoldingValue(); update2887Info(); scheduleRecalc(); } },
      { id: "s2887_div", label: "平均年配息(元/股)", value: S.dividendPerShare2887, min: 0, step: 0.1, decimals: 2,
        onChange: function (v) { S.dividendPerShare2887 = v; update2887Info(); scheduleRecalc(); } },
      { id: "s2887_grant", label: "平均年配股(元)", value: S.stockDividendPerShare2887, min: 0, step: 0.1, decimals: 2,
        onChange: function (v) { S.stockDividendPerShare2887 = v; scheduleRecalc(); } }
    ];
    configs.forEach(function (cfg) {
      container.appendChild(createStepperInput(cfg).el);
    });
    var info = document.createElement("p");
    info.className = "small ko-info";
    info2887El = info;
    container.appendChild(info);
    sync2887HoldingValue();
    update2887Info();
  }

  // holdings["2887"] 為推導值：原始股數 × 每股市價 ÷ 10000（萬），與 SPCX 一致，避免市值與股數、股價矛盾。
  var info2887El = null;
  function sync2887HoldingValue() {
    S.holdings["2887"] = CFMModel.value2887(S.shares2887Base, S.price2887);
  }
  function update2887Info() {
    if (!info2887El) return;
    var value = S.holdings["2887"];
    var yieldPct = S.price2887 > 0 ? (S.dividendPerShare2887 / S.price2887) * 100 : 0;
    info2887El.textContent = "自動計算：市值約 " + Math.round(value).toLocaleString() + " 萬（原始股數 × 每股市價）；現金殖利率約 " +
      yieldPct.toFixed(2) + "%（平均年配息 ÷ 每股市價）";
  }

  // holdings["SPCX"] is not entered directly — it's the TWD-萬 market value used for
  // pie-chart / net-worth compounding, derived from the USD position so there's one source
  // of truth: 總投入金額(USD) × 匯率.
  function syncKoHoldingValue() {
    S.holdings["SPCX"] = (S.koUsdAmount * S.fx) / CFMModel.FXk;
  }

  var koInfoEl = null;
  function updateKoInfo() {
    if (!koInfoEl) return;
    var pos = CFMModel.koPosition(S.koUsdAmount, S.koPriceUsd);
    koInfoEl.textContent = "自動計算：約 " + Math.round(pos.shares).toLocaleString() + " 股 → " +
      pos.contracts + " 口（股數 = 總投入金額 ÷ 每股市價；口數 = 股數 ÷ 100，無條件捨去）";
  }

  // ===== SPCX 每股市價：即時報價（Finnhub），失敗時沿用上次成功值/預設值 =====
  var koPriceValueEl = null, koPriceMetaEl = null, koRefreshBtnEl = null;

  function formatClockTime(date) {
    var pad = function (n) { return n < 10 ? "0" + n : String(n); };
    return pad(date.getHours()) + ":" + pad(date.getMinutes()) + ":" + pad(date.getSeconds());
  }

  function setKoPriceUiState(state) {
    if (!koPriceValueEl) return;
    if (state.status === "loading") {
      koPriceValueEl.textContent = "擷取中…";
      koPriceValueEl.classList.remove("is-error");
      koPriceMetaEl.textContent = "正在向 Finnhub 取得即時報價";
      koRefreshBtnEl.classList.add("is-loading");
      koRefreshBtnEl.disabled = true;
    } else if (state.status === "ok") {
      koPriceValueEl.textContent = "US$ " + state.price.toFixed(2);
      koPriceValueEl.classList.remove("is-error");
      koPriceMetaEl.textContent = "即時報價・更新於 " + formatClockTime(state.time);
      koRefreshBtnEl.classList.remove("is-loading");
      koRefreshBtnEl.disabled = false;
    } else if (state.status === "error") {
      koPriceValueEl.textContent = "US$ " + S.koPriceUsd.toFixed(2);
      koPriceValueEl.classList.add("is-error");
      koPriceMetaEl.textContent = "取得失敗，暫用上次數值（" + state.reason + "，點擊重試）";
      koRefreshBtnEl.classList.remove("is-loading");
      koRefreshBtnEl.disabled = false;
    }
  }

  // 抓即時報價：暫時性錯誤（Finnhub 5xx、網路錯誤、429）自動重試，最多 3 次；仍失敗才顯示原因並沿用上次數值。
  var koFetchSeq = 0;
  function fetchKoPrice() {
    var seq = ++koFetchSeq; // 使用者連按重新整理時，只採用最後一次的結果
    var delays = CFMModel.QUOTE_RETRY_DELAYS;
    setKoPriceUiState({ status: "loading" });
    function attempt(n) {
      fetch("https://finnhub.io/api/v1/quote?symbol=" + FINNHUB_SYMBOL + "&token=" + FINNHUB_TOKEN)
        .then(function (res) {
          if (!res.ok) { var e = new Error("HTTP " + res.status); e.status = res.status; throw e; }
          return res.json();
        })
        .then(function (data) {
          if (seq !== koFetchSeq) return;
          // Finnhub 回傳 c=0 代表查無報價（symbol 錯誤或非交易時段的極端情況）
          if (!data || typeof data.c !== "number" || data.c <= 0) throw new Error("無報價資料");
          S.koPriceUsd = data.c;
          syncKoHoldingValue();
          updateKoInfo();
          setKoPriceUiState({ status: "ok", price: data.c, time: new Date() });
          scheduleRecalc();
        })
        .catch(function (err) {
          if (seq !== koFetchSeq) return;
          var info = CFMModel.classifyQuoteError(err && err.status ? err.status : 0, err && err.message);
          if (info.retry && n < delays.length) {
            if (koPriceMetaEl) koPriceMetaEl.textContent = info.reason + "，" + Math.round(delays[n] / 1000) + " 秒後自動重試（第 " + (n + 2) + " 次）";
            setTimeout(function () { if (seq === koFetchSeq) attempt(n + 1); }, delays[n]);
            return;
          }
          setKoPriceUiState({ status: "error", reason: info.reason });
        });
    }
    attempt(0);
  }

  function buildKoInputs() {
    var container = document.getElementById("koInputs");
    container.innerHTML = "";

    var priceRow = document.createElement("div");
    priceRow.className = "stepper-field ko-price-field";
    var labelCol = document.createElement("div");
    labelCol.className = "ko-price-field__label-col";
    var labelEl = document.createElement("span");
    labelEl.className = "stepper-field__label";
    labelEl.textContent = "每股市價";
    var metaEl = document.createElement("span");
    metaEl.className = "ko-price-field__meta small";
    labelCol.appendChild(labelEl);
    labelCol.appendChild(metaEl);

    var valueCol = document.createElement("div");
    valueCol.className = "ko-price-field__value-col";
    var valueEl = document.createElement("span");
    valueEl.className = "ko-price-field__value";
    var refreshBtn = document.createElement("button");
    refreshBtn.type = "button";
    refreshBtn.className = "ko-refresh-btn";
    refreshBtn.setAttribute("aria-label", "重新整理股價");
    refreshBtn.textContent = "⟳";
    refreshBtn.addEventListener("click", fetchKoPrice);
    valueCol.appendChild(valueEl);
    valueCol.appendChild(refreshBtn);

    priceRow.appendChild(labelCol);
    priceRow.appendChild(valueCol);
    container.appendChild(priceRow);

    koPriceValueEl = valueEl;
    koPriceMetaEl = metaEl;
    koRefreshBtnEl = refreshBtn;
    valueEl.textContent = "US$ " + S.koPriceUsd.toFixed(2);
    metaEl.textContent = "尚未取得即時報價";

    var usdField = createStepperInput({
      id: "h_KO_usdAmount", label: "總投入金額(美元)", value: S.koUsdAmount,
      min: 0, step: 1000, decimals: 0,
      formatDisplay: function (v) { return v.toLocaleString(); },
      onChange: function (v) { S.koUsdAmount = v; syncKoHoldingValue(); updateKoInfo(); scheduleRecalc(); }
    });
    container.appendChild(usdField.el);

    var info = document.createElement("p");
    info.className = "small ko-info";
    koInfoEl = info;
    container.appendChild(info);
    syncKoHoldingValue();
    updateKoInfo();
    fetchKoPrice();
  }

  function buildSgovInputs() {
    var container = document.getElementById("sgovInputs");
    container.innerHTML = "";
    var configs = [
      { id: "h_SGOV", label: "市值(萬)", value: S.holdings["SGOV"], min: 0, step: 10, decimals: 0,
        onChange: function (v) { S.holdings["SGOV"] = v; updateSgovInfo(); scheduleRecalc(); } },
      { id: "g_lm", label: "貸款月付(萬)", value: S.loanMonthly, min: 0, step: 0.1, decimals: 4,
        onChange: function (v) { S.loanMonthly = v; scheduleRecalc(); } },
      { id: "g_ly", label: "貸款年限(年)", value: S.loanYears, min: 0, max: CFMWithdrawal.MAX_YEARS, step: 1, decimals: 0,
        onChange: function (v) { S.loanYears = v; scheduleRecalc(); } },
      { id: "g_sgovrefund", label: "預扣稅隔年退回%", value: S.sgovRefund, min: 0, max: 100, step: 5, decimals: 1,
        onChange: function (v) { S.sgovRefund = v; updateSgovInfo(); scheduleRecalc(); } }
    ];
    configs.forEach(function (cfg) {
      container.appendChild(createStepperInput(cfg).el);
    });
    var info = document.createElement("p");
    info.className = "small ko-info";
    sgovInfoEl = info;
    container.appendChild(info);
    updateSgovInfo();
  }

  function buildReserveInputs() {
    var container = document.getElementById("reserveInputs");
    container.innerHTML = "";
    var configs = [
      { id: "h_reserve", label: "備用金(萬)", value: S.holdings["備用金"], min: 0, step: 10, decimals: 0,
        onChange: function (v) { S.holdings["備用金"] = v; scheduleRecalc(); } },
      { id: "g_rr", label: "利率%", value: S.reserveRate, min: 0, max: 100, step: 0.1, decimals: 2,
        onChange: function (v) { S.reserveRate = v; scheduleRecalc(); } }
    ];
    configs.forEach(function (cfg) {
      container.appendChild(createStepperInput(cfg).el);
    });
  }

  function buildGlobalInputs() {
    var container = document.getElementById("globalInputs");
    container.innerHTML = "";
    var configs = [
      { id: "g_fx", label: "匯率 USD/TWD", value: S.fx, min: 0.01, step: 0.1, decimals: 2,
        onChange: function (v) { S.fx = v; syncKoHoldingValue(); updateKoInfo(); updateBndInfo(); scheduleRecalc(); } },
      { id: "g_ustax", label: "美國股息預扣稅%", value: S.usWithholding, min: 0, max: 100, step: 5, decimals: 1,
        onChange: function (v) { S.usWithholding = v; updateBndInfo(); updateSgovInfo(); scheduleRecalc(); } }
    ];
    configs.forEach(function (cfg) {
      container.appendChild(createStepperInput(cfg).el);
    });
  }

  function buildScenarioTable() {
    var table = document.getElementById("scenTable");
    var oldRows = table.querySelectorAll("tr.r");
    oldRows.forEach(function (r) { r.remove(); });

    // 欄位順序需與 index.html 的表頭一致：ETF、2887、SPCX、BND 總報酬、BND 配息率、SGOV、每口價格。
    var configs = [
      { key: "etf", min: -100, max: 100, step: 0.5, decimals: 1 },
      { key: "tw", min: -100, max: 100, step: 0.5, decimals: 1 },
      { key: "ko", min: -100, max: 100, step: 0.5, decimals: 1 },
      { key: "bnd", min: -100, max: 100, step: 0.5, decimals: 1 },
      { key: "bndYield", min: 0, max: 100, step: 0.1, decimals: 2 },
      { key: "sgov", min: 0, max: 100, step: 0.1, decimals: 1 },
      { key: "callPricePerShare", min: 0, max: null, step: 0.1, decimals: 2 }
    ];

    Object.keys(S.scen).forEach(function (name) {
      var scenario = S.scen[name];
      var tr = document.createElement("tr");
      tr.className = "r";
      var nameTd = document.createElement("td");
      nameTd.textContent = name;
      tr.appendChild(nameTd);
      configs.forEach(function (cfg) {
        var td = document.createElement("td");
        var field = createStepperInput({
          id: "s_" + name + "_" + cfg.key,
          value: scenario[cfg.key],
          min: cfg.min, max: cfg.max, step: cfg.step, decimals: cfg.decimals,
          hideLabel: true, compactWidth: true,
          onChange: (function (key) {
            return function (v) { scenario[key] = v; scheduleRecalc(); };
          })(cfg.key)
        });
        td.appendChild(field.el);
        tr.appendChild(td);
      });
      table.appendChild(tr);
    });

    // 歷史推演：唯讀列，顯示 2004–2025 真實歷史的年化報酬（每年實際值由隨機配置決定）。
    var hs = CFMHistory.summary(CFMHistory.applyKoCap(CFMHistory.HIST, S.koCapHist));
    var htr = document.createElement("tr");
    htr.className = "r hist-row";
    var cells = [HIST_NAME, "歷史抽樣<br><span class=\"small\">年化 " + hs.etf.toFixed(1) + "%</span>",
      "歷史抽樣<br><span class=\"small\">年化 " + hs.tw.toFixed(1) + "%</span>",
      "KO 歷史代替<br><span class=\"small\">年化 " + hs.ko.toFixed(1) + "%</span>",
      "歷史抽樣<br><span class=\"small\">年化 " + hs.bnd.toFixed(1) + "%</span>",
      "歷史抽樣<br><span class=\"small\">平均 " + (CFMHistory.HIST.reduce(function (a, h) { return a + h.bndYield; }, 0) / CFMHistory.HIST.length).toFixed(1) + "%</span>",
      "同中性", "同中性"];
    cells.forEach(function (html, i) {
      var td = document.createElement("td");
      td.innerHTML = html;
      if (i === 0) td.style.color = SCEN_COLORS[HIST_NAME];
      htr.appendChild(td);
    });
    table.appendChild(htr);
  }

  function buildAllInputs() {
    buildEtfInputs();
    buildWithdrawalInputs();
    buildHorizonInputs();
    buildBearInputs();
    buildGkInputs();
    build2887Inputs();
    buildKoInputs();
    buildSgovInputs();
    buildBndInputs();
    buildReserveInputs();
    buildGlobalInputs();
    buildScenarioTable();
    buildHistInputs();
  }

  // 歷史推演設定：SPCX 每年淨漲上限%（covered call 被履約的近似）。
  function buildHistInputs() {
    var container = document.getElementById("histInputs");
    if (!container) return;
    container.innerHTML = "";
    container.appendChild(createStepperInput({
      id: "h_kocap", label: STOCK_NAME + " 每年淨漲上限%", value: S.koCapHist, min: 0, max: 100, step: 1, decimals: 1,
      onChange: function (v) { S.koCapHist = v; buildScenarioTable(); scheduleRecalc(); }
    }).el);
  }

  // ===== Tab navigation =====
  function initTabs() {
    var tabBar = document.getElementById("tabBar");
    var buttons = Array.prototype.slice.call(tabBar.querySelectorAll(".tab-bar__item"));
    var panels = Array.prototype.slice.call(document.querySelectorAll(".tab-panel"));
    function activate(target) {
      buttons.forEach(function (b) {
        var active = b.getAttribute("data-tab") === target;
        b.classList.toggle("is-active", active);
        b.setAttribute("aria-selected", active ? "true" : "false");
      });
      panels.forEach(function (p) {
        p.classList.toggle("is-active", p.getAttribute("data-tab") === target);
      });
      document.dispatchEvent(new CustomEvent("cfm-tab", { detail: target }));
    }
    switchTab = activate;
    buttons.forEach(function (btn) {
      btn.addEventListener("click", function () { activate(btn.getAttribute("data-tab")); });
    });
  }
  var switchTab = function () {};

  // ===== Number count-up animation =====
  function animateNumber(el, from, to, duration, decimals) {
    var reduceMotion = window.matchMedia && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    function format(v) {
      return decimals === 0 ? Math.round(v).toLocaleString() : v.toFixed(decimals);
    }
    if (reduceMotion || !duration) {
      el.textContent = format(to);
      return;
    }
    var start = null;
    function step(ts) {
      if (!start) start = ts;
      var progress = Math.min((ts - start) / duration, 1);
      var eased = 1 - Math.pow(1 - progress, 3);
      el.textContent = format(from + (to - from) * eased);
      if (progress < 1) requestAnimationFrame(step);
    }
    requestAnimationFrame(step);
  }

  // ===== Charts =====
  var pieChart, lineChart;

  function drawPie() {
    var labelColor = cssVar("--ios-label");
    var subLabelColor = cssVar("--ios-label-secondary");
    var elevatedBg = cssVar("--ios-bg-elevated");

    var labels = Object.keys(S.holdings);
    var vals = labels.map(function (k) { return S.holdings[k]; });
    var total = vals.reduce(function (a, b) { return a + b; }, 0);
    var ctx = document.getElementById("pie");
    if (pieChart) pieChart.destroy();
    pieChart = new Chart(ctx, {
      type: "doughnut",
      data: {
        labels: labels.map(function (k, i) {
          var pct = total ? (vals[i] / total * 100).toFixed(1) : "0.0";
          return k + " " + pct + "%";
        }),
        datasets: [{ data: vals, backgroundColor: HOLDING_COLORS, borderColor: elevatedBg, borderWidth: 2, hoverOffset: 6 }]
      },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        animation: { duration: 600, easing: "easeOutQuart" },
        plugins: {
          legend: { position: "right", labels: { font: { size: 11 }, color: subLabelColor } },
          title: { display: true, text: "總投入 " + Math.round(total).toLocaleString() + " 萬", color: labelColor, font: { size: 13, weight: "600" } },
          tooltip: {
            callbacks: {
              label: function (c) { return c.label.split(" ")[0] + ": " + Math.round(c.parsed).toLocaleString() + " 萬"; }
            }
          }
        }
      }
    });
  }

  // 折線圖：實線 = 淨值（左軸），虛線 = 每月平均提領金額（當年生活費合計 ÷ 12，萬/月，右軸）；顏色同情境。
  function drawLineChart(results) {
    var labelColor = cssVar("--ios-label");
    var subLabelColor = cssVar("--ios-label-secondary");
    var gridColor = cssVar("--ios-separator");

    var labels = [];
    for (var i = 1; i <= S.years; i++) labels.push("第" + i + "年");
    var datasets = [];
    Object.keys(results).forEach(function (name) {
      var color = SCEN_COLORS[name];
      datasets.push({
        label: name + " 淨值",
        data: results[name].map(function (x) { return Math.round(x.net); }),
        yAxisID: "y",
        borderColor: color,
        backgroundColor: color,
        tension: 0.3,
        pointRadius: 3,
        pointBackgroundColor: color,
        fill: false
      });
    });
    Object.keys(results).forEach(function (name) {
      var color = SCEN_COLORS[name];
      datasets.push({
        label: name + " 提領",
        data: results[name].map(function (x) { return Math.round(x.living / 12 * 100) / 100; }),
        yAxisID: "y1",
        borderColor: color,
        backgroundColor: "transparent",
        borderDash: [6, 4],
        borderWidth: 2,
        tension: 0.3,
        pointRadius: 0,
        pointHoverRadius: 4,
        pointStyle: "line",
        fill: false
      });
    });
    var ctx = document.getElementById("chart");
    if (lineChart) lineChart.destroy();
    lineChart = new Chart(ctx, {
      type: "line",
      data: { labels: labels, datasets: datasets },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        interaction: { mode: "index", intersect: false },
        animation: { duration: 600, easing: "easeOutQuart" },
        plugins: {
          title: { display: true, text: "淨值（實線）與每月提領金額（虛線）", color: labelColor, font: { size: 13, weight: "600" } },
          legend: { labels: { color: subLabelColor, usePointStyle: true, boxWidth: 18, boxHeight: 7 } },
          tooltip: {
            callbacks: {
              label: function (c) {
                var isWd = c.dataset.yAxisID === "y1";
                return isWd
                  ? c.dataset.label + "：每月 " + c.parsed.y.toFixed(2) + " 萬（全年 " + (c.parsed.y * 12).toFixed(1) + " 萬）"
                  : c.dataset.label + "：" + c.parsed.y.toLocaleString() + " 萬";
              }
            }
          }
        },
        scales: {
          x: { ticks: { color: subLabelColor }, grid: { color: gridColor } },
          y: {
            position: "left",
            title: { display: true, text: "淨值（萬）", color: subLabelColor },
            ticks: { color: subLabelColor, callback: function (v) { return v.toLocaleString(); } },
            grid: { color: gridColor }
          },
          y1: {
            position: "right",
            beginAtZero: true,
            title: { display: true, text: "每月提領（萬）", color: subLabelColor },
            ticks: { color: subLabelColor, callback: function (v) { return v.toLocaleString(); } },
            grid: { drawOnChartArea: false }
          }
        }
      }
    });
  }

  // ===== Result cards =====
  function renderCards(results) {
    var container = document.getElementById("cards");
    container.innerHTML = "";
    Object.keys(results).forEach(function (name, idx) {
      var rows = results[name];
      var avgMonthly = rows.reduce(function (a, x) { return a + x.living; }, 0) / rows.length / 12;
      var endNet = rows[rows.length - 1].net;
      var color = SCEN_COLORS[name];

      var card = document.createElement("div");
      card.className = "card";
      card.style.animationDelay = (idx * 70) + "ms";

      var h3 = document.createElement("h3");
      h3.style.color = color;
      h3.textContent = name;
      card.appendChild(h3);

      var bigLiving = document.createElement("div");
      bigLiving.className = "big count-up";
      var livingTarget = document.createElement("span");
      livingTarget.textContent = "0.0";
      var livingSub = document.createElement("span");
      livingSub.className = "sub";
      livingSub.textContent = " 萬/月";
      bigLiving.appendChild(livingTarget);
      bigLiving.appendChild(livingSub);
      card.appendChild(bigLiving);

      var subLiving = document.createElement("div");
      subLiving.className = "sub";
      subLiving.textContent = "平均生活費（" + rows.length + " 年）";
      card.appendChild(subLiving);

      var bigNet = document.createElement("div");
      bigNet.className = "big count-up";
      bigNet.style.fontSize = "1.15em";
      bigNet.style.marginTop = "6px";
      var netTarget = document.createElement("span");
      netTarget.textContent = "0";
      bigNet.appendChild(netTarget);
      card.appendChild(bigNet);

      var subNet = document.createElement("div");
      subNet.className = "sub";
      subNet.textContent = "第 " + rows.length + " 年期末淨值(萬)";
      card.appendChild(subNet);

      container.appendChild(card);

      animateNumber(livingTarget, 0, avgMonthly, 500, 1);
      animateNumber(netTarget, 0, endNet, 500, 0);
    });
  }

  // 目標提領率：依當年實際提領順序，顯示最後一個有動用的池與其提領率。
  function rateLabel(x) {
    var pools = {
      "2887": { wd: x.wd2887, rate: x.wr2887, name: "2887" },
      etf: { wd: x.etfWd, rate: x.wr, name: "ETF" },
      ko: { wd: x.koWd, rate: x.wrKo, name: STOCK_NAME },
      bnd: { wd: x.bndWd, rate: x.wrBnd, name: "BND" }
    };
    var order = x.order || ["2887", "etf", "ko", "bnd"];
    var last = null;
    order.forEach(function (p) { if (pools[p] && pools[p].wd > 0) last = p; });
    if (!last) {
      if (x.bear && x.usedRes > 0) return "備用金優先";
      var first = order.filter(function (p) { return pools[p]; })[0] || "2887";
      return pools[first].name + " 0.0%";
    }
    return pools[last].name + " " + (pools[last].rate * 100).toFixed(1) + "%";
  }

  // ===== Detail tables =====
  function renderTables(results) {
    var container = document.getElementById("tables");
    container.innerHTML = "";
    Object.keys(results).forEach(function (name) {
      var rows = results[name];
      var color = SCEN_COLORS[name];

      var block = document.createElement("div");
      block.className = "scenario-block";

      var h3 = document.createElement("h3");
      h3.style.color = color;
      h3.textContent = name + "情境";
      block.appendChild(h3);

      // 熊市規則與債券優先規則對所有情境都啟用；固定報酬情境每年都是正報酬，永遠不會觸發，在此註明避免誤會。
      var allUp = rows.every(function (x) { return x.etfRet >= 0; });
      if (S.bearDrawdown > 0 && !rows.some(function (x) { return x.bear; })) {
        var bearNote = document.createElement("p");
        bearNote.className = "small bear-note";
        bearNote.textContent = allUp
          ? "🐻 熊市提領規則已啟用，但此情境 0050+006208 每年報酬固定為 " + (rows[0].etfRet * 100).toFixed(1) + "%，不會出現距高點跌 " + S.bearDrawdown + "% 的熊市，因此不會觸發。"
          : "🐻 熊市提領規則已啟用，本次路徑中 0050+006208 未曾距高點跌達 " + S.bearDrawdown + "%，因此沒有觸發。";
        block.appendChild(bearNote);
      }
      if (allUp && (S.holdings["BND"] || 0) > 0) {
        var bondNote = document.createElement("p");
        bondNote.className = "small bear-note";
        bondNote.textContent = "📉 債券優先規則（前一年大盤下跌 → 先賣 BND）已啟用，但此情境每年大盤報酬固定為正數，因此一律先賣股票，BND 只在股票都賣完後才賣出（每月配息仍照常撥入生活費）。";
        block.appendChild(bondNote);
      }

      var p1 = document.createElement("p");
      p1.className = "small";
      p1.style.margin = ".6em 0 .2em";
      p1.textContent = "各投資池對應現金流（萬/年）";
      block.appendChild(p1);

      var hasReinvest = rows.some(function (x) { return x.distReinvest > 0.05; });
      var tot = { sgovNet: 0, bndNet: 0, taxRefund: 0, distReinvest: 0, shortfall: 0, etfWd: 0, wd2887: 0, div2887: 0, call: 0, resInt: 0, usedRes: 0, living: 0, loanPay: 0, koWd: 0, bndWd: 0, sgovLoan: 0, bndLoan: 0, resLoan: 0, loanStock: 0 };
      var gkOn = rows.some(function (x) { return x.gkWr !== null && x.gkWr !== undefined; });
      var GK_LABEL = { "": "—", freeze: "凍結通膨", cut: "−" + S.gkAdjust + "%", "freeze+cut": "凍結 −" + S.gkAdjust + "%", raise: "+" + S.gkAdjust + "%" };
      var rowsHtml = "<tr><th>年</th><th>" + (gkOn ? "GK<br>月生活費" : "月生活費<br>目標") + "</th>" + (gkOn ? "<th>GK<br>調整</th><th>GK<br>提領率</th>" : "") + "<th>目標<br>提領率</th><th>2887<br>提領</th><th>0050+006208<br>提領</th><th>" + STOCK_NAME + "<br>提領</th><th>BND<br>提領</th><th>2887<br>現金股利</th><th>SGOV配息<br>(稅後)</th><th>BND配息<br>(稅後)</th><th>美國<br>退稅</th>" + (hasReinvest ? "<th>配息<br>再投入BND</th>" : "") + "<th>" + STOCK_NAME + "<br>Covered Call</th><th>備用金<br>利息</th><th>備用金<br>補缺口</th><th>生活費<br>合計</th><th>未達標<br>缺口</th><th>每年<br>還貸</th><th>SGOV→<br>還貸</th><th>BND→<br>還貸</th><th>備用金→<br>還貸</th><th>賣股→<br>還貸</th></tr>";
      rows.forEach(function (x) {
        var rc = x.etfRet < 0 ? ' class="neg"' : '';
        var uc = x.usedRes > 0 ? ' class="neg"' : '';
        rowsHtml += "<tr><td" + rc + ">" + x.yr + (x.bondFirst ? " 📉" : "") + (x.bear ? " 🐻" : "") + "</td><td>" + (x.target / 12).toFixed(2) + "</td>" +
          (gkOn ? "<td" + (/cut/.test(x.gkRule) ? ' class="neg"' : x.gkRule === "raise" ? ' class="pos"' : "") + ">" + GK_LABEL[x.gkRule || ""] + "</td><td>" + (x.gkWr !== null && isFinite(x.gkWr) ? (x.gkWr * 100).toFixed(1) + "%" : "—") + "</td>" : "") +
          "<td" + (x.wr >= 1 ? ' class="neg"' : '') + "><strong>" + rateLabel(x) + "</strong></td><td>" + x.wd2887.toFixed(1) + "</td><td>" + x.etfWd.toFixed(1) + "</td><td>" + x.koWd.toFixed(1) + "</td><td>" + x.bndWd.toFixed(1) + "</td><td>" + x.div2887.toFixed(1) + "</td><td>" + x.sgovNet.toFixed(1) + "</td><td>" + x.bndNet.toFixed(1) + "</td><td>" + x.taxRefund.toFixed(1) + "</td>" + (hasReinvest ? "<td>" + (x.distReinvest > 0.05 ? "−" : "") + x.distReinvest.toFixed(1) + "</td>" : "") +
          "<td>" + x.call.toFixed(1) + "</td><td>" + x.resInt.toFixed(1) + "</td><td" + uc + ">" + x.usedRes.toFixed(1) + "</td>" +
          "<td><strong>" + x.living.toFixed(1) + "</strong></td><td" + (x.shortfall > 0.05 ? ' class="neg"' : '') + ">" + x.shortfall.toFixed(1) + "</td><td>" + x.loanPay.toFixed(1) + "</td><td>" + x.sgovLoan.toFixed(1) + "</td><td>" + x.bndLoan.toFixed(1) + "</td><td" + (x.resLoan > 0 ? ' class="neg"' : '') + ">" + x.resLoan.toFixed(1) + "</td><td" + (x.loanStock > 0 ? ' class="neg"' : '') + ">" + x.loanStock.toFixed(1) + "</td></tr>";
        Object.keys(tot).forEach(function (k) { tot[k] += x[k] || 0; });
      });
      rowsHtml += "<tr><th>" + rows.length + "年合計</th><th>—</th>" + (gkOn ? "<th>減 " + rows.filter(function (x) { return /cut/.test(x.gkRule); }).length + "／加 " + rows.filter(function (x) { return x.gkRule === "raise"; }).length + " 次</th><th>—</th>" : "") + "<th>—</th><th>" + tot.wd2887.toFixed(0) + "</th><th>" + tot.etfWd.toFixed(0) + "</th><th>" + tot.koWd.toFixed(0) + "</th><th>" + tot.bndWd.toFixed(0) + "</th><th>" + tot.div2887.toFixed(0) + "</th><th>" + tot.sgovNet.toFixed(0) + "</th><th>" + tot.bndNet.toFixed(0) + "</th><th>" + tot.taxRefund.toFixed(0) + "</th>" + (hasReinvest ? "<th>−" + tot.distReinvest.toFixed(0) + "</th>" : "") +
        "<th>" + tot.call.toFixed(0) + "</th><th>" + tot.resInt.toFixed(0) + "</th><th>" + tot.usedRes.toFixed(0) + "</th>" +
        "<th>" + tot.living.toFixed(0) + "</th><th>" + tot.shortfall.toFixed(0) + "</th><th>" + tot.loanPay.toFixed(0) + "</th><th>" + tot.sgovLoan.toFixed(0) + "</th><th>" + tot.bndLoan.toFixed(0) + "</th><th>" + tot.resLoan.toFixed(0) + "</th><th>" + tot.loanStock.toFixed(0) + "</th></tr>";

      var scroll1 = document.createElement("div");
      scroll1.className = "table-scroll";
      var table1 = document.createElement("table");
      table1.innerHTML = rowsHtml;
      scroll1.appendChild(table1);
      block.appendChild(scroll1);

      var p2 = document.createElement("p");
      p2.className = "small";
      p2.style.margin = ".6em 0 .2em";
      p2.textContent = "資產與淨值推演（萬）";
      block.appendChild(p2);

      var isHist = name === HIST_NAME;
      var rows2Html = "<tr><th>年</th>" + (isHist ? "<th>歷史<br>年份</th>" : "") + "<th>ETF報酬</th><th>2887<br>報酬</th><th>" + STOCK_NAME + "<br>淨漲</th><th>BND<br>報酬</th><th>ETF值</th><th>" + STOCK_NAME + "值</th><th>" + STOCK_NAME + "<br>口數</th><th>2887值</th><th>2887<br>總股數</th><th>SGOV</th><th>BND</th><th>BND<br>比例</th><th>股→債<br>再平衡</th><th>備用金</th><th>補回<br>備用金</th><th>ETF距<br>高點</th><th>備用金<br>利率%</th><th>總資產</th><th>淨值</th></tr>";
      rows.forEach(function (x) {
        var rc = x.etfRet < 0 ? ' class="neg"' : '';
        var pct = function (v) { return "<td" + (v < 0 ? ' class="neg"' : '') + ">" + (v * 100).toFixed(0) + "%</td>"; };
        var pct1 = function (v) { return "<td" + (v < 0 ? ' class="neg"' : '') + ">" + (v * 100).toFixed(1) + "%</td>"; };
        rows2Html += "<tr><td>" + x.yr + "</td>" + (isHist ? "<td>" + x.histYear + "</td>" : "") + "<td" + rc + ">" + (x.etfRet * 100).toFixed(0) + "%</td>" + pct(x.twRet) + pct(x.koRet) + pct1(x.bndRet) +
          "<td>" + x.etf.toFixed(0) + "</td><td>" + x.ko.toFixed(0) + "</td><td>" + x.koContracts + "</td><td>" + x.s2887.toFixed(0) + "</td>" +
          "<td>" + x.shares2887Total.toLocaleString() + "</td>" +
          "<td>" + x.sgov.toFixed(0) + "</td><td>" + x.bnd.toFixed(0) + "</td><td>" + (x.bndPct * 100).toFixed(1) + "%</td><td" + (x.rebal > 0 ? ' class="pos"' : "") + ">" + x.rebal.toFixed(1) + "</td><td>" + x.res.toFixed(0) + "</td>" +
          "<td" + (x.refill > 0 ? ' class="pos"' : '') + ">" + x.refill.toFixed(0) + "</td>" +
          "<td" + (x.bear ? ' class="neg"' : '') + ">" + (x.drawdown > 1e-9 ? "−" + (x.drawdown * 100).toFixed(0) + "%" : "高點") + "</td>" +
          "<td>" + (x.resRate * 100).toFixed(2) + "%</td>" +
          "<td>" + x.assets.toFixed(0) + "</td>" +
          "<td><strong>" + x.net.toFixed(0) + "</strong></td></tr>";
      });

      var scroll2 = document.createElement("div");
      scroll2.className = "table-scroll";
      var table2 = document.createElement("table");
      table2.innerHTML = rows2Html;
      scroll2.appendChild(table2);
      block.appendChild(scroll2);

      container.appendChild(block);
    });
  }

  // ===== Orchestration =====
  function runAll() {
    var results = {};
    Object.keys(S.scen).forEach(function (name) {
      results[name] = CFMModel.run(lastParams(S.scen[name]));
    });
    // 歷史推演：SGOV 殖利率與每口價格沿用中性情境，ETF/2887/SPCX/BND 每年報酬由隨機配置的歷史年份決定。
    var base = S.scen["中性"] || S.scen[Object.keys(S.scen)[0]];
    var histParams = Object.assign({}, lastParams(base), { pathReturns: getHistPath() });
    results[HIST_NAME] = CFMModel.run(histParams);
    return results;
  }

  function lastParams(scenario) {
    return {
      holdings: S.holdings, fx: S.fx, loanMonthly: S.loanMonthly, livingTarget: S.livingTarget,
      withdrawalMode: "target", inflation: S.inflation, years: S.years, loanYears: S.loanYears,
      reserveRate: S.reserveRate, shares2887Base: S.shares2887Base,
      dividendPerShare2887: S.dividendPerShare2887, stockDividendPerShare2887: S.stockDividendPerShare2887,
      koUsdAmount: S.koUsdAmount, koPriceUsd: S.koPriceUsd, scenario: scenario,
      usWithholding: S.usWithholding, sgovRefund: S.sgovRefund, bndRefund: S.bndRefund,
      bearRule: bearRule(), bondFirstOnDown: true, gk: gkRule(), minBondPct: S.minBondPct, pessimistic: false
    };
  }

  // GK 動態提領：關閉時回傳 null（每年生活費只隨通膨成長）。
  function gkRule() {
    return S.gkEnabled ? { upper: S.gkUpper, lower: S.gkLower, adjust: S.gkAdjust, protectYears: S.gkProtectYears } : null;
  }

  // 熊市提領規則：門檻 0 = 關閉；回到高點後一律補回備用金。
  function bearRule() {
    return S.bearDrawdown > 0 ? { drawdown: S.bearDrawdown, refill: true } : null;
  }

  // 同一組 seed + 年數只產生一次路徑（產生時要回溯排除不合理組合，避免每次輸入都重算）。
  var histCache = { key: null, path: null };
  function getHistPath() {
    var key = S.histSeed + ":" + S.years;
    if (histCache.key !== key) {
      histCache = { key: key, path: CFMHistory.generatePath(S.years, S.histSeed) };
    }
    return CFMHistory.applyKoCap(histCache.path, S.koCapHist);
  }

  // ===== 歷史推演卡片：摘要＋每年抽到的歷史年份 =====
  var selectedHistIdx = null;
  function renderHistCard() {
    var path = getHistPath();
    var summaryEl = document.getElementById("histSummary");
    var strip = document.getElementById("histStrip");
    if (!summaryEl || !strip || !path) return;
    var cg = function (k) { return CFMHistory.cagr(path.map(function (h) { return h[k]; })).toFixed(1); };
    var hs = CFMHistory.summary(CFMHistory.applyKoCap(CFMHistory.HIST, S.koCapHist));
    summaryEl.textContent = "本次 " + path.length + " 年配置年化：0050 " + cg("etf") + "%、2887 " + cg("tw") + "%、" + STOCK_NAME + " 淨漲 " + cg("ko") + "%、BND " + cg("bnd") +
      "%（真實歷史 2004–2025：" + hs.etf.toFixed(1) + "%、" + hs.tw.toFixed(1) + "%、" + hs.ko.toFixed(1) + "%、" + hs.bnd.toFixed(1) + "%；" + STOCK_NAME + " 無歷史資料，以 KO 代替，每年漲幅上限 " + S.koCapHist + "%）";

    strip.innerHTML = "";
    var detail = document.getElementById("histDetail");
    if (!detail) {
      detail = document.createElement("p");
      detail.id = "histDetail";
      detail.className = "hist-chip-detail";
      strip.parentNode.insertBefore(detail, strip.nextSibling);
    }
    detail.textContent = "";
    selectedHistIdx = null;
    var fmt = function (v) { return (v > 0 ? "+" : "") + v.toFixed(1) + "%"; };
    path.forEach(function (h, i) {
      var chip = document.createElement("button");
      chip.type = "button";
      chip.className = "hist-chip " + (h.etf >= 0 ? "is-up" : "is-down");
      chip.style.animationDelay = Math.min(i * 18, 600) + "ms";
      chip.innerHTML = '<span class="hist-chip__idx">第' + (i + 1) + '年</span><span class="hist-chip__year">' + h.year +
        '</span><span class="hist-chip__ret">' + fmt(h.etf) + "</span>";
      chip.setAttribute("aria-label", "第" + (i + 1) + "年抽到 " + h.year + " 年");
      chip.addEventListener("click", function () {
        var chips = strip.querySelectorAll(".hist-chip");
        chips.forEach(function (c) { c.classList.remove("is-selected"); });
        if (selectedHistIdx === i) { selectedHistIdx = null; detail.textContent = ""; return; }
        selectedHistIdx = i;
        chip.classList.add("is-selected");
        detail.textContent = "第 " + (i + 1) + " 年 ← " + h.year + " 年：0050 " + fmt(h.etf) + "、2887 " + fmt(h.tw) + "、" + STOCK_NAME + "（KO 代替）淨漲 " + fmt(h.ko) + "、BND " + fmt(h.bnd);
      });
      strip.appendChild(chip);
    });
  }

  function reshuffleHistory() {
    var prev = S.histSeed;
    do { S.histSeed = CFMHistory.newSeed(); } while (S.histSeed === prev);
    saveState();
    var btn = document.getElementById("btn-shuffle");
    if (btn) {
      btn.classList.remove("is-rolling");
      void btn.offsetWidth; // 重新觸發動畫
      btn.classList.add("is-rolling");
    }
    calc();
  }

  var lastResults = null;
  function calc() {
    drawPie();
    var results = runAll();
    lastResults = results;
    renderCards(results);
    drawLineChart(results);
    renderTables(results);
    renderHistCard();
    updateGkInfo(results);
    updateBndInfo();
    updateSgovInfo();
  }

  function resetDefaults() {
    var keepSeed = S.histSeed;
    S = CFMModel.deepClone(CFMModel.DEF);
    S.histSeed = keepSeed;
    ensureHistSeed();
    saveState();
    buildAllInputs();
    calc();
  }

  // ===== Theme toggle (light/dark) =====
  function buildThemeToggle() {
    var container = document.getElementById("themeToggle");
    if (!container) return;
    var buttons = Array.prototype.slice.call(container.querySelectorAll(".theme-toggle__option"));

    function reflect(theme) {
      buttons.forEach(function (btn) {
        var active = btn.getAttribute("data-theme-value") === theme;
        btn.classList.toggle("is-active", active);
        btn.setAttribute("aria-pressed", active ? "true" : "false");
      });
    }

    reflect(document.documentElement.getAttribute("data-theme"));

    buttons.forEach(function (btn) {
      btn.addEventListener("click", function () {
        var theme = btn.getAttribute("data-theme-value");
        if (document.documentElement.getAttribute("data-theme") === theme) return;
        document.documentElement.setAttribute("data-theme", theme);
        saveTheme(theme);
        reflect(theme);
        // Re-render charts only — cards/tables don't depend on theme colors,
        // so skip re-animating their count-up numbers on a pure theme switch.
        drawPie();
        if (lastResults) drawLineChart(lastResults);
        document.dispatchEvent(new CustomEvent("cfm-theme", { detail: theme }));
      });
    });
  }

  function init() {
    initTabs();
    buildThemeToggle();
    buildAllInputs();
    calc();

    document.getElementById("btn-recalc").addEventListener("click", function () {
      if (recalcTimer) clearTimeout(recalcTimer);
      saveState();
      calc();
      switchTab("results");
      window.scrollTo(0, 0);
    });
    document.getElementById("btn-reset").addEventListener("click", resetDefaults);
    document.getElementById("btn-shuffle").addEventListener("click", reshuffleHistory);
  }

  init();
})();
