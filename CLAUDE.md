# Code Base
- Only use pure html, css and javascript to build an interactive web app
- Animated style would be my preference

# Coding Style
- Each logic should be tested before publish

# Format
- Only use Chinese to display content
- Use `IOS design style` to design any component

# 專案理解（2026-10-27 整理，2026-11-26 更新：KO→SPCX、新增 BND、債券優先規則、移除美元定存、新配置；2026-12-26 更新：SGOV/BND 配息撥入生活費）

## 用途
退休現金流模擬器「現金流製造機」：輸入持股配置與月生活費目標，逐年推演 30 年（可調 1–50）在「樂觀 / 中性」兩情境下的提領、被動收入、缺口與淨值。單位：金額多為「萬（新台幣）」，`FXk = 10000`。
Repo：`jrmusa/cashflow-simulator`（private，branch main）。

## 檔案結構
- `index.html`：4 個分頁（投資配置 / 提領設定 / 情境假設 / 結果）＋底部 tab bar；Chart.js 4.4.1 由 cdnjs 載入；依序載入 `withdrawal.js → history.js → model.js → app.js`。（資料庫分頁、`records.js`、`database.js` 及其樣式已於 2026-11-26 移除；舊資料可在 git 歷史找回。瀏覽器裡舊的 localStorage `cfm-db` / IndexedDB `cfm-db` 不再使用，程式不會主動刪除。）
- `js/withdrawal.js`（UMD，全域 `CFMWithdrawal`）：純提領數學。`applyWithdrawal(start, annualReturn, annualRate)` 月初提領（annuity-due）封閉解，回傳 `{end, withdrawn, ratio}`（ratio = 剩餘股數比例）；`solveTargetRate(livingAt, target)` 由生活費目標反推提領率（0 → 達標則 0；掃描 i/2000 再二分；到不了回傳 1）；`WITHDRAWAL_DEF`、`MAX_YEARS = 50`。注意：提領率 100% 不會讓部位剛好歸零（年內剩餘部位仍有報酬）。
- `js/model.js`（UMD，全域 `CFMModel`）：`DEF` 預設值、`run(params)` 逐年推演、`value2887(shares, price)`、`valueKo(usd, fx)`、`deepClone`。
- `js/app.js`：UI（iOS 風格 stepper 輸入、分頁切換 `switchTab`、圓餅圖/折線圖（實線 = 各情境淨值〔左軸 y〕，虛線 = 各情境每月平均提領金額 = living ÷ 12〔右軸 y1，萬/月，tooltip 附全年合計〕）、結果卡片與兩張表）、localStorage（key `cfm`，含舊資料遷移 `loadState`）、主題切換、Finnhub 抓 SPCX 即時股價（`FINNHUB_SYMBOL`；失敗時依 `CFMModel.classifyQuoteError` 判斷，5xx/網路錯誤/429 依 `QUOTE_RETRY_DELAYS` [1.5s, 4s] 自動重試共 3 次，401/403/查無報價不重試；2026-11-26 曾遇 Finnhub Cloudflare 520 暫時故障）。按「重新計算」會存檔、計算並自動跳到結果頁。`loadState` 以 `allocVersion`（DEF = 3）判斷舊存檔，一次性套用：<2 → SPCX 3 萬美元、SGOV 100、BND 300（刪除 holdings.KO）；<3 → 0050/006208 各 400、2887 股數 84,985 與股價 35.30。美元定存（holdings、usdDepositUsd/Rate）讀檔時一律刪除。
- `js/history.js`（UMD，全域 `CFMHistory`）：「歷史推演」情境。`HIST` = 2004–2025 真實年報酬（etf=0050 含息、tw=2887 含息〔companiesmarketcap 美元還原報酬按 FRED 12 月匯率換回台幣，近似〕、ko=KO 股價淨漲〔chartrow，現作為 SPCX 的代替資料，SPCX 2026/6 才上市〕、bnd=BND 含息〔2019–2025 BND 實際、2004–2018 用 Bloomberg US Aggregate 近似〕）；`generatePath(years, seed)` 以 mulberry32 亂數把歷史年份隨機重排（每 22 年一輪不重複、各檔同年一起抽），逐年回溯排除不合理組合：任何滾動 10 年年化須介於真實歷史最差～最好 10 年之間（`BOUNDS`），同一檔最多連續跌 3 年。合理性只檢查 `KEYS = [etf, tw, ko]`（加 BND 前後同 seed 抽到的年份不變），輸出與 `summary` 用 `ALL_KEYS`（含 bnd）。app 端 `S.histSeed` 存 localStorage，「重新隨機配置」按鈕換 seed；SGOV/權利金沿用中性；SPCX 每年淨漲上限 `S.koCapHist`（DEF 8%，近似 covered call 被履約，`applyKoCap` 只砍漲幅、下跌照算），在情境假設頁可調；model rows 多了 `twRet/koRet/bndRet/histYear`。
- `js/model.test.js`：自製 node 測試框架（`test()`、`runScenario()` 預設為舊 fixed 模式 10 年、`runTarget()` 為 target 模式 30 年）；執行 `node js/model.test.js`，目前 106 項全過。測試的 `runScenario()` 預設用 `LEGACY_HOLDINGS`（舊配置、holdings key 仍為 "KO"〔引擎自動對應 SPCX〕、80000 USD、股價 91.05 `LEGACY_KO_PRICE`、2887 176,000 股）以維持 golden 值；新預設配置用 `runDef()` 以 `M.DEF` 測。結果摘要必須放在檔案最後。
- `css/styles.css`：iOS 風格、深淺色主題、`.cards` 兩欄（≤420px 一欄）。
- `Reference/`：`assumptions-check.md`（預設值與網路資料查證）、`withdrawal-strategy.md`（提領策略蒙地卡羅比較）、`withdrawal-montecarlo.js`（可重跑的模擬腳本）、`ref.html`（舊版三情境原型，僅參考）。

## 預設配置（DEF，2026-11-26 晚間更新）
0050 400、006208 400、2887 300.0（= 84,985 股 × 35.30，2026/11/26 股價，股數 = floor(300 萬 ÷ 股價)）、SPCX 96.21（固定 30,000 USD × 匯率 32.07；股價預設 127.47 = 2026/11/25 收盤（Finnhub），app 會即時抓）、SGOV 100、BND 300、備用金 100（萬），合計約 1,696.2 萬。KO、VT、美元定存已移除。程式內部仍以 `ko*`（koUsdAmount、koPriceUsd、scen.ko、row.ko/koWd）代表美股 covered call 部位，holdings key 為 "SPCX"。2887 平均年配息仍為 1.0 元/股（以 35.30 元計殖利率約 2.8%）。
月生活費目標 10 萬（`livingTarget` 以「年」存 120）、通膨 2%、30 年、SGOV 還貸每月 2.8999 萬共 10 年、備用金利率 1.8%（只計前 100 萬）。
2887：每年現金股利 1.0 元/股、股票股利 0.1 元/股（面額 10 元，零股折現金）。
情境：樂觀 {etf 11, tw 8, ko 3, bnd 4.5, bndYield 4.2, sgov 3.65, callPricePerShare 0.8}；中性 {etf 7, tw 3, ko 2, bnd 3.5, bndYield 3.5, sgov 3.0, callPricePerShare 0.6}。`tw` = 2887 含股利總報酬，`ko` = SPCX 淨漲（數值沿用 KO 時期，使用者尚未依 SPCX 調整），`bnd` = BND 含息總報酬，`bndYield` = 其中的配息率（價格漲跌 = bnd − bndYield，配息撥入生活費）；`sgov` = SGOV 配息率（價格視為持平）。稅：`usWithholding` 30、`sgovRefund` 100、`bndRefund` 90（%）。悲觀情境與股災設定已移除（引擎內 crash 機制僅供測試）。

## run() 每年流程（target 模式）
1. 當年目標 = livingTarget × (1+通膨)^(yr−1)；若啟用 GK（`params.gk = {upper, lower, adjust, protectYears}`，app 由 `S.gkEnabled/gkUpper/gkLower/gkAdjust/gkProtectYears` 傳入，DEF 開啟、20/20/10/15）則改由 GK 決定（在還貸之後計算）：
   - 可提領資產 P = 0050+006208+2887+SPCX+BND+備用金（還貸後、提領前；SGOV 不計）。第 1 年 S = livingTarget，初始提領率 IWR = S/P。
   - 之後每年：S×(1+通膨)，但前一年投資組合報酬 `portRet`（年初各池市值加權）< 0 且 S×(1+通膨)/P > IWR → 不調（`freeze`）；再看 S/P > IWR×(1+upper%) 且 yr ≤ years − protectYears → S×(1−adjust%)（`cut`／`freeze+cut`）；否則 S/P < IWR×(1−lower%) → S×(1+adjust%)（`raise`）。
   - rows 多 `gkRule`（""/freeze/cut/freeze+cut/raise）、`gkWr`、`gkIWR`、`portRet`；`shortfall` 以 GK 目標計。結果表 GK 開啟時多「GK 調整」「GK 提領率」兩欄。UI 在提領設定頁（iOS 開關 `.ios-switch`，CSS 在 styles.css 結尾）。
2. SGOV：**配息撥入生活費、不滾回專款**，還貸只扣本金（貸款年限內）；不足時依序 **BND（`bndLoan`）→ 備用金 → 賣 2887 → 0050/006208 → SPCX（`loanStock`）**，備用金不會變負。每列拆帳 `loanPay`（每年還貸合計）= `sgovLoan + bndLoan + resLoan + loanStock (+ loanUnpaid)`；結果表分欄顯示（2026-11-26：原「SGOV→還貸」欄其實顯示合計，SGOV 用完後仍顯示 34.8，看起來像重複扣款，已改正；實際金額從未重複扣）。備用金利息 `min(餘額,100)×利率` 全數撥入生活費（不複利）。
3. 提領瀑布（預設 `order = ["2887","etf","ko","bnd","res"]`，沒有部位的池會被跳過）：依序對各池用 `solveTargetRate` 求提領率，前一池到 100% 仍不足才動下一池；備用金（res）是最後手段，由年底「缺口 = 目標 − 生活費」補足。
   - **債券優先**（`params.bondFirstOnDown`，預設 true，app 固定開啟）：前一年 `etfRet < 0`（第 1 年用 `params.prevMarketReturn`%，未給視為非負）且 BND > 0 → 當年 order 把 "bnd" 移到最前（`row.bondFirst`，表格 📉）。0% 不算負。與 GK 是否啟用無關（GK 決定領多少，債券優先決定先賣誰；有測試鎖定）。200 條歷史路徑中，前一年大盤為負的年份約 63% 因 BND 已用完（多半被還貸用掉）而無法 BND 優先。
   - 熊市年把 "res" 移到最前；若同年也是債券優先，順序為 bnd → res → 股票。`row.order` 記錄當年實際順序（結果表「目標提領率」欄依此顯示最後動用的池）。
   - **SGOV/BND 配息**（2026-12-26，僅 target 模式）：`W.monthlyDistributions` 逐月以「月初賣出後的剩餘市值 × 配息率/12」計算稅前配息（`sgovDist/bndDist`）；當年入帳 = 稅前 × (1 − 預扣稅)（`sgovNet/bndNet`）；可退部分（`taxRefundDue`）隔年才以 `taxRefund` 計入生活費（待退稅不計入淨值）。年底 BND 市值只反映價格漲跌。不必賣任何部位、收入就超過目標時，多出的債券配息買回 BND（`distReinvest`）。fixed 模式無配息（golden 值不變）。歷史推演用 `HIST[].bndYield`（2008–2025 實際值，2004–2007 沿用 2008）。
   生活費 = ETF 提領 + 2887 提領 + SPCX 提領 + BND 提領 + 2887 現金股利 + SGOV/BND 稅後配息 + 前一年退稅 + SPCX covered call + 備用金利息 − 配息再投入；備用金是最後手段，補完仍不足即為 `shortfall`（美元定存已移除）。
3b. 年底債券比例檢視（`params.minBondPct`，DEF 20，app 由 `S.minBondPct` 傳入，0 = 關閉，僅 target 模式）：當年報酬與提領之後，若 BND ÷ (0050+006208+2887+SPCX+BND) < 下限，依賣股順序 2887 → 0050+006208 → SPCX 賣股票轉入 BND，剛好補到下限（股數/口數同比例縮減，淨值不變）。rows 多 `rebal`（轉入萬）、`bndPct`（年底比例），結果頁資產表顯示「BND 比例」「股→債 再平衡」。
4. 2887：提領後股數同比例減少，股利以提領後股數計；市值成長 = 總報酬 − 現金股利（配股留在部位）。
5. SPCX：股數 = USD ÷ 股價；口數 = floor(剩餘股數/100)；call 收入 = 口數×100×權利金×12×匯率/FXk。3 萬美元 ≈ 2 口。
6. 列欄位：yr, target, wr(ETF), wr2887, wrKo, wrBnd, etfWd, wd2887, koWd, bndWd, div2887, call, resInt, usedRes, living, shortfall, loanPay, bndLoan, loanStock, etf, s2887, ko, bnd, sgov, res, assets, net, bondFirst, prevMkt, order, shares2887Total, koShares, koContracts…
- 熊市規則 `params.bearRule = {drawdown, refill}`（僅 target 模式；app 由 `S.bearDrawdown`（DEF 20，0=關閉）傳入，refill 固定 true）：追蹤 ETF 報酬指數 `etfIdx`（不受提領影響）與高點；年初距高點跌 ≥ drawdown% → 當年備用金優先，用掉的累計在 `bearUsed`；指數創新高那年年初從 0050/006208 等比例賣出補回 `min(bearUsed, 原始備用金−目前, ETF)`。rows 多 `bear/drawdown/refill`。固定報酬情境永遠不觸發（債券優先同理）。
- 進階參數（UI 未使用）：`order`（陣列、`"prorata"` 或每年回傳陣列的函式）、`capMult`（每池先只領到「年報酬×倍數」再換下一池）、`pathReturns`（每年 {etf,tw,ko,bnd} 報酬%，供蒙地卡羅）、`prevMarketReturn`、`bondFirstOnDown:false`。`withdrawalMode:"fixed"` 為舊版固定提領率，只用於回歸測試（golden 值）。

## 已做過的分析結論
- 提領順序：「報酬低者先賣」最佳 → 2887 → 0050+006208 → KO → 備用金。固定報酬與 1,000 條隨機路徑（波動假設 ETF 20%、2887 25%、KO 18%）下，都優於三池同比例、再平衡、Guyton-Klinger、每池上限等動態策略。若 2887 報酬調到與 ETF 相同，各策略幾乎打平。
- 加入波動後成功率遠低於固定報酬推算（中性月 7 萬約 48%）；月生活費額度是影響最大的變數。
- 2887 移到 0050/006208：在 2887 報酬 < ETF 的假設下小幅改善（中性月 7 萬成功率 47% → 54%），若報酬相同則打平。移到 KO 的好結果來自權利金固定、未限制上漲空間的模型假設，不可靠。
- 2026-11-26 第一版配置（約 2,504 萬，含美元定存）歷史推演 200 條路徑：月 10 萬成功率 債券優先 95.5% vs 不啟用 91%。
- GK 動態提領（2026-11-26 加入，預設開啟）：新配置初始提領率約 7.52%（遠高於 GK 研究的 5.2–5.6%）。中性固定情境會連續減 7 次、月生活費降到約 6.2 萬，仍在第 28 年出現缺口；樂觀情境最後升到月 14.4 萬。歷史推演 200 條（中性、月 10 萬起）：「達到當年 GK 目標」成功率 99.5%（固定生活費 55.5%），但每條路徑最低一年月領（今日幣值）P10 5.0 萬、中位數 7.8 萬、P90 10.0 萬——成功率高是因為行情差時少花。
- 債券下限 20%（2026-11-26 加入）：歷史推演 200 條（中性、GK 開、月 10 萬起）中，「前一年大盤負卻因 BND 用完無法先賣 BND」的年數 820 → 2；但平均月領 13.7 → 11.5 萬、最差一年月領（今日幣值）P10 5.0 → 4.4、中位數 7.8 → 7.5，GK 目標達成率 99.5% → 99%。中性固定情境第 9、10 年各轉入約 12、17 萬。
- 2026-11-26 晚間新配置（約 1,696 萬）：固定情境月 10 萬中性第 16 年、樂觀第 24 年起出現缺口；月 6 萬 30 年達標。歷史推演 200 條（中性、熊市+債券優先）：月 8 萬 84.5%、月 10 萬 55.5%。下跌年賣 BND 會讓之後 SGOV 用完時還貸改由備用金/賣股支應。
- SGOV/BND 配息撥入生活費（2026-12-26；預設配置、GK 開、債券下限 20%）：第 1 年稅後配息約 9.05 萬（月 0.75 萬）；中性前 10 年賣股 1,034 → 952 萬，首次缺口仍為第 28 年，平均月領 7.08 → 7.17 萬；樂觀第 30 年淨值 382 → 728 萬。歷史推演 200 條：GK 達標率 99% → 99%；固定生活費 40% → 40.5%。配息本來就含在總報酬內，改變的是現金流來源與稅，並未增加報酬；SGOV 因配息不再滾回，約提早一年（第 3 年）用完、由 BND 接手。若券商不退稅，固定生活費達標率降至 35.5%。
- 上列較早（2026-11-26 以前）的結論以舊的利息滾入模型計算，未重跑。

## 工作注意事項
- 使用者偏好：純 HTML/CSS/JS、動畫、iOS 設計風格、介面只用中文、任何邏輯上線前要有測試。
- 修改後至少跑 `node js/model.test.js` 與 `node --check js/app.js`。
- 不要主動 commit/push，等使用者要求。commit 時作者用 `-c user.name="drakewu" -c user.email="jrmusa@wuguoquandeMac-mini.local"`。
- Cowork 遠端 VM 不能刪檔：git 會留下 `.git/*.lock`，需改名為 `.git/stale-*`（不要動 `.git/refs` 底下）。VM 沒有 GitHub 憑證，push 要請使用者在自己的終端機執行。
- 試算用的暫存腳本放在 VM 的 `~/mc/`，不要寫進專案。
