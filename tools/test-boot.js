#!/usr/bin/env node
/* 验收测试：启动完整性（boot smoke test）。
   零构建站点没有模块系统兜底——全部 <script> 靠加载顺序共享全局（数量直接从
   index.html 读取，不写死，避免新增文件后文档与断言一起悄悄过期）。任何一处
   **加载期抛错**（TDZ、引用了尚未声明的 const、缺依赖、顺序错）都会让某个功能静默坏掉，
   而浏览器里只有打开对应页面才看得见。

   本测试按 index.html 的**真实脚本顺序**在同一个 vm 上下文里逐个执行它们，
   然后核对 app.js 自己声明的启动校验清单（_need(...)）是否全部就绪。

   由来：js/phonemes.js 与 js/urgent.js 先后踩过同一个坑——把测试钩子 `_t` 写在
   文件开头，引用了后面才声明的 const，触发 TDZ 导致**整模块加载即抛错**。
   人工评审没能拦住第二次，所以把它变成机器检查。 */
"use strict";
const fs = require("fs");
const path = require("path");
const vm = require("vm");

const ROOT = path.join(__dirname, "..");
const html = fs.readFileSync(path.join(ROOT, "index.html"), "utf8");

let pass = true;
function check(name, cond, info) { console.log((cond ? "✅ " : "❌ ") + name + (info ? "  " + info : "")); if (!cond) pass = false; }

/* ---------------- 拼一个「够宽」的假 DOM ----------------
   目的不是模拟浏览器，而是让模块能在加载期跑完不炸。所以元素一律返回对象而非 null，
   集合一律返回 []，避免被测代码在 null 上取属性。 */
function fakeEl() {
  const el = {
    innerHTML: "", textContent: "", value: "", hidden: false, checked: false, disabled: false,
    style: {}, dataset: {}, children: [], childNodes: [], parentNode: null,
    offsetWidth: 0, offsetHeight: 0, width: 0, height: 0, tagName: "DIV",
    classList: { add: function () { }, remove: function () { }, toggle: function () { }, contains: function () { return false; } },
    setAttribute: function () { }, getAttribute: function () { return null; },
    removeAttribute: function () { }, hasAttribute: function () { return false; },
    addEventListener: function () { }, removeEventListener: function () { },
    appendChild: function (c) { return c; }, removeChild: function (c) { return c; },
    insertBefore: function (c) { return c; }, insertAdjacentHTML: function () { },
    insertAdjacentElement: function (p, c) { return c; },
    append: function () { }, prepend: function () { }, after: function () { }, before: function () { },
    replaceChildren: function () { }, replaceWith: function () { },
    setAttributeNS: function () { }, getAttributeNS: function () { return null; },
    querySelector: function () { return null; }, querySelectorAll: function () { return []; },
    closest: function () { return null; }, matches: function () { return false; },
    focus: function () { }, blur: function () { }, click: function () { }, scrollIntoView: function () { },
    getBoundingClientRect: function () { return { top: 0, left: 0, width: 0, height: 0, bottom: 0, right: 0 }; },
    getContext: function () { return null; }, toDataURL: function () { return ""; },
    play: function () { return Promise.resolve(); }, pause: function () { }, load: function () { },
    remove: function () { }, cloneNode: function () { return fakeEl(); }
  };
  return el;
}
const elCache = {};
function getEl(id) { if (!elCache[id]) elCache[id] = fakeEl(id); return elCache[id]; }
/* 捕获 window 级监听器，供启动后手动触发 hashchange 以渲染任意页面 */
const winListeners = {};
const documentStub = {
  /* 元素按 id 记忆化：各页都往 #app 里写 innerHTML，若每次 getElementById 都返回新对象，
     就抓不到渲染结果，也就无法对「真实渲染出的页面」做断言。 */
  getElementById: getEl,
  createElement: function () { return fakeEl(); },
  createElementNS: function () { return fakeEl(); },
  createDocumentFragment: function () { return fakeEl(); },
  querySelector: function () { return null; },
  querySelectorAll: function () { return []; },
  addEventListener: function () { }, removeEventListener: function () { },
  body: fakeEl(), head: fakeEl(), documentElement: fakeEl(),
  cookie: "", readyState: "complete", title: ""
};
const storageStub = {
  _d: {},
  getItem: function (k) { return Object.prototype.hasOwnProperty.call(this._d, k) ? this._d[k] : null; },
  setItem: function (k, v) { this._d[k] = String(v); },
  removeItem: function (k) { delete this._d[k]; },
  clear: function () { this._d = {}; },
  key: function () { return null; },
  get length() { return Object.keys(this._d).length; }
};

const sandbox = {
  console: console,
  /* 模块会直接调 window.addEventListener（如 eval4.js / app.js 绑定 hashchange），
     假 DOM 必须提供，否则会把"stub 缺方法"误报成"模块加载失败" */
  addEventListener: function (t, fn) { (winListeners[t] = winListeners[t] || []).push(fn); },
  removeEventListener: function () { },
  dispatchEvent: function (type) {
    (winListeners[type] = winListeners[type] || []).forEach(function (fn) { fn({ type: type }); });
    return true;
  },
  scrollTo: function () { }, scrollBy: function () { }, scroll: function () { },
  getComputedStyle: function () { return {}; },
  matchMedia: function () { return { matches: false, addEventListener: function () { } }; },
  document: documentStub,
  localStorage: storageStub,
  sessionStorage: Object.assign({}, storageStub, { _d: {} }),
  location: { hash: "", href: "http://localhost/", protocol: "http:", origin: "http://localhost", reload: function () { }, replace: function () { } },
  history: { replaceState: function () { }, pushState: function () { } },
  navigator: { userAgent: "node", clipboard: null, mediaDevices: null, serviceWorker: null, language: "zh-CN" },
  screen: { width: 1280, height: 800 },
  setTimeout: setTimeout, clearTimeout: clearTimeout,
  setInterval: setInterval, clearInterval: clearInterval,
  requestAnimationFrame: function (fn) { return setTimeout(fn, 0); },
  cancelAnimationFrame: clearTimeout,
  fetch: function () { return Promise.reject(new Error("no network in test")); },
  Image: function () { return fakeEl(); },
  Audio: function () { return fakeEl(); },
  AudioContext: function () { return { createAnalyser: function () { return {}; }, close: function () { } }; },
  SpeechSynthesisUtterance: function () { return {}; },
  speechSynthesis: { speak: function () { }, cancel: function () { }, getVoices: function () { return []; }, addEventListener: function () { } },
  alert: function () { }, confirm: function () { return false; }, prompt: function () { return null; },
  URL: URL, Blob: function () { }, FileReader: function () { return { readAsText: function () { } }; },
  XMLHttpRequest: function () { return { open: function () { }, send: function () { }, setRequestHeader: function () { } }; },
  getComputedStyle: function () { return {}; },
  matchMedia: function () { return { matches: false, addEventListener: function () { } }; }
};
sandbox.window = sandbox;
sandbox.globalThis = sandbox;
sandbox.self = sandbox;
const ctx = vm.createContext(sandbox);

/* ---------------- 按 index.html 的真实顺序执行 ---------------- */
const scripts = [];
const re = /<script\s+src="(js\/[^"]+)"/g;
let m;
while ((m = re.exec(html)) !== null) scripts.push(m[1]);
check("从 index.html 提取到脚本清单", scripts.length >= 30, "n=" + scripts.length);

const failures = [];
scripts.forEach(function (rel) {
  const file = path.join(ROOT, rel);
  if (!fs.existsSync(file)) { failures.push(rel + "（文件不存在）"); return; }
  try {
    vm.runInContext(fs.readFileSync(file, "utf8"), ctx, { filename: rel });
  } catch (e) {
    failures.push(rel + " → " + (e && e.message ? e.message : String(e)));
  }
});
check("全部脚本都能在加载期跑通（无 TDZ / 顺序错 / 缺失依赖）", failures.length === 0,
  failures.length ? "\n      " + failures.join("\n      ") : "");

/* ---------------- 核对 app.js 自己声明的启动校验清单 ---------------- */
const appjs = fs.readFileSync(path.join(ROOT, "js", "app.js"), "utf8");
const needList = [];
const reNeed = /_need\("([^"]+)",\s*(?:typeof [^\n]*?!==\s*"undefined"[^)]*|!!window\.([A-Za-z_$][\w$]*)|([^)]*))\)/g;
let n;
while ((n = reNeed.exec(appjs)) !== null) {
  const g = n[2];
  if (g) needList.push({ label: n[1], global: g });
}
check("从 app.js 提取到启动校验清单", needList.length >= 15, "n=" + needList.length);

const missingGlobals = needList.filter(function (x) { return typeof ctx.window[x.global] === "undefined"; });
check("启动校验清单里的每个模块全局都已就绪",
  missingGlobals.length === 0,
  missingGlobals.map(function (x) { return x.label + "(" + x.global + ")"; }).join(", "));

console.log("\n  已就绪模块（" + (needList.length - missingGlobals.length) + "/" + needList.length + "）：" +
  needList.map(function (x) { return x.global; }).join(", "));

/* ---------------- 多页渲染：切换 hash 触发真实渲染，再对渲染结果做断言 ----------------
   app.js 把 renderRoute 绑在 window 的 hashchange 上（上面的 dispatchEvent 会转发），
   所以改 location.hash 再派发事件，就能让任意页面在沙箱里真实渲染一遍。 */
function renderPage(hash) {
  ctx.location.hash = hash;
  ctx.dispatchEvent("hashchange");
  return getEl("app").innerHTML || "";
}

const renderErrors = [];
["#/home", "#/coach", "#/speaking", "#/today", "#/units", "#/write", "#/speak", "#/placement"].forEach(function (h) {
  try {
    const html = renderPage(h);
    if (!html) renderErrors.push(h + "（渲染为空）");
    else if (html.indexOf("页面渲染出错") !== -1) renderErrors.push(h + "（抛错）");
  } catch (e) { renderErrors.push(h + " → " + (e && e.message ? e.message : e)); }
});
check("主要页面都能真实渲染且不报错", renderErrors.length === 0, renderErrors.join("；"));

/* ---------------- 📨 真实业务语料在**真实启动顺序**下确实挂上去了 ----------------
   单元测试（tools/test-mail.js）用的是自建的最小环境；这里用真实的 39 个脚本加载顺序
   渲染真实的 #/write，确认语料真的出现在了页面上——数据文件漏加 <script>、
   sw.js 漏预缓存、脚本顺序颠倒这三类问题只有在这里才暴露。 */
const writeHtml = renderPage("#/write");
const MAIL_THREADS = (ctx.window.FTE_MAIL && ctx.window.FTE_MAIL.threads) || [];
check("启动后 FTE_MAIL 已就绪", MAIL_THREADS.length >= 6, MAIL_THREADS.length + " 封");
check("#/write 页面出现「真实来信」区", writeHtml.indexOf("真实来信") !== -1);
let mailMissing = null;
MAIL_THREADS.forEach(function (t) { if (writeHtml.indexOf(t.title) === -1) mailMissing = t.title; });
check("#/write 页面列出了每一封真实来信", !mailMissing, mailMissing || "");
check("#/write 每封信都是可点入口",
  (writeHtml.match(/data-action="ws-mail"/g) || []).length === MAIL_THREADS.length,
  (writeHtml.match(/data-action="ws-mail"/g) || []).length + " / " + MAIL_THREADS.length);
/* 正文里的 > 引用层级必须已被转义——这条只有真渲染才测得出来 */
check("#/write 列表页没有未转义的英文正文残留", writeHtml.indexOf(">>>") === -1);

/* ---------------- 跟读评分：全站必须走同一条口径 ----------------
   SLA 专家指出评分曾有重复实现，且两份在大小写处理上不同。这里在**真实启动的环境**里
   验证：app.js 导出的 ASRUtil.evaluateSpeech 与 score.js 的 SpeechScore.evaluateSpeech
   对同一输入给出**逐字段相同**的结果——只要有人再塞一份实现进去，这条就会失败。 */
const SS = ctx.window.SpeechScore, AU = ctx.window.ASRUtil;
check("启动后 SpeechScore 与 ASRUtil 都在", !!SS && !!AU);
if (SS && AU) {
  const cases = [
    ["The film is 12 micron thick.", "The film is 12 micron thick."],
    ["The film is 12 micron thick.", "the film is 12 micron tick"],
    ["curing", "curring"],
    ["Please confirm the coating weight.", "please confirm coating wait"],
    ["", "anything"],
    ["hello world", ""]
  ];
  const diffs = cases.filter(function (c) {
    const a = SS.evaluateSpeech(c[0], c[1]), b = AU.evaluateSpeech(c[0], c[1]);
    return JSON.stringify(a) !== JSON.stringify(b);
  });
  check("ASRUtil 与 SpeechScore 的评分结果逐字段一致（" + cases.length + " 组）",
    diffs.length === 0, diffs.map(function (c) { return JSON.stringify(c); }).join("；"));

  /* 大小写/标点差异当年正是两份实现的分歧点，这里单独钉死 */
  const cv = SS.evaluateSpeech("CURING WEIGHT", "curing weight");
  check("大小写与标点不影响评分（当年两处实现的分歧点）", cv.acc === 100, "acc=" + cv.acc);

  check("ASRUtil.wordSimilar 也走同一实现",
    AU.wordSimilar("Curing", "curing") === SS.wordSimilar("Curing", "curing") &&
    AU.wordSimilar("curring", "curing") === SS.wordSimilar("curring", "curing"));
}

/* ---------------- SOP 英文 → 五阶段闯关：端到端闭环 ----------------
   这是「接入练习引擎」这条需求的真正验收点：光把句子塞进 State 不算数，
   要**渲染出来的 #/speak 页面里真的有那句话**。两个模块都在本沙箱里，所以能整条链验证。 */
const sopT = ctx.window.SOP && ctx.window.SOP._t;
check("沙箱里可用 SOP 的练习钩子", !!sopT && typeof sopT.sendToStage === "function");
if (sopT) {
  const SENT = "Please confirm the film structure before we start printing.";
  sopT.sendToStage("端到端测试", [{ en: SENT, cn: "开印前请确认膜结构。" }]);
  const speakHtml = renderPage("#/speak");
  /* ⚠️ 闯关的【第一阶段是盲听】，设计上【故意不显示文字】——所以不能断言句子此刻出现，
     只能断言 SOP 送来的单元确实被载入了（标题落在面包屑「闯关 · XXX」里）。 */
  check("#/speak 载入了 SOP 送来的单元", /端到端测试/.test(speakHtml) && /五阶段闯关/.test(speakHtml));
  check("盲听阶段不泄露原文（符合教学设计，不是 bug）", speakHtml.indexOf(SENT) === -1);

  /* 进入「② 精听跟读」后，原文才应出现 */
  ctx.window.FTE_BOOT.State.speak.stage = "shadow";
  const shadowHtml = renderPage("#/speak");
  check("进入精听跟读后，SOP 那句话出现在页面上", shadowHtml.indexOf(SENT) !== -1);

  /* 整阶段批量送练同样走通 */
  sopT.sendToStage("整阶段", sopT.STAGES[3].steps);
  ctx.window.FTE_BOOT.State.speak.stage = "shadow";
  const speakHtml2 = renderPage("#/speak");
  check("整阶段的句子也渲染进了 #/speak",
    speakHtml2.indexOf(sopT.STAGES[3].steps[0].en.slice(0, 40)) !== -1);

  /* 实词 → 单词卡同样走一遍 */
  sopT.sendToFlash("端到端测试", sopT.CHASE_LINES);
  const flashHtml = renderPage("#/flash");
  check("SOP 实词送卡后 #/flash 能渲染", flashHtml.length > 200 && flashHtml.indexOf("页面渲染出错") === -1);
}

/* ---------------- P4：「坚持」与「能力」必须分栏呈现 ----------------
   SLA 专家指出：两者混在一处会诱导用户拿"打卡 30 天"当"口语变好了"。
   故这里对**真实渲染出来的页面**做断言，而不只是检查源码字符串。 */
const homeHtml = renderPage("#/home");
check("首页统计区分「能力」与「坚持」两组",
  /prog-h-ability/.test(homeHtml) && /prog-h-behavior/.test(homeHtml));
check("首页两组各有明确标注",
  /能力/.test(homeHtml) && /说得怎么样/.test(homeHtml) && /坚持/.test(homeHtml) && /练了多少/.test(homeHtml));
check("首页解释了「练得多不等于说得好」并链到能力证据",
  /练得多不等于说得好/.test(homeHtml) && /href="#\/speaking"/.test(homeHtml));

const coachHtml = renderPage("#/coach");
check("教练手册页顶部声明本页记录的是「坚持」而非「能力」",
  /它记的是.*坚持/.test(coachHtml) && /它不代表能力/.test(coachHtml));
check("教练手册页给出能力证据的入口", /href="#\/speaking"/.test(coachHtml));
check("教练手册页的打卡统计带「坚持（练了多少）」前缀", /坚持<\/b>（练了多少）/.test(coachHtml));
check("成就徽章处注明「徽章证明你来了，不证明你说得好」",
  /徽章证明你来了，不证明你说得好/.test(coachHtml));
check("本周自测已拆成两栏", /prog-h-behavior/.test(coachHtml) && /prog-h-ability/.test(coachHtml));
check("本周自测附「过程 vs 结果」提示", /左边是<b>过程<\/b>，右边才是<b>结果<\/b>/.test(coachHtml));

const speakHtml = renderPage("#/speaking");
check("口语测评页声明自己是「能力证据」栏目，且带练习反馈口径（不夸大）", /能力证据/.test(speakHtml) && /练习反馈口径/.test(speakHtml));

/* 复制的自测文本同样分栏（纯文本，供粘贴到周报/聊天） */
const repText = (ctx.window.FTE_BOOT && ctx.window.FTE_BOOT.localReportText)
  ? ctx.window.FTE_BOOT.localReportText() : "";
check("自测文本含「坚持」与「能力」两个小节",
  /▍坚持/.test(repText) && /▍能力/.test(repText), repText.split("\n")[0] || "(空)");
check("自测文本明确提示坚持≠能力", /坚持是过程、能力是结果/.test(repText));

/* ---------------- 🧭 水平自测 v2 诊断层（P7）· 真加载顺序下的端到端 ----------------
   单元测试（tools/test-placement.js）用的是自建最小环境；这里在**真实的脚本加载顺序**下
   把整条链路跑一遍：placement.js 有没有真的挂上、app.js 的 #plCard 有没有真的接到它、
   「今日」在真实 boot 下会不会误报中断。漏加 <script> 或顺序颠倒只有这里才暴露。 */
const plHtml = renderPage("#/placement");
check("#/placement 能真实渲染", plHtml.length > 200 && plHtml.indexOf("页面渲染出错") === -1);
check("诊断层在真实启动顺序下已挂上 window.Placement",
  !!(ctx.window.Placement && typeof ctx.window.Placement.cardHtml === "function"));

/* 走真实写入路径（app.js 的 finishPlacementHtml 用的就是 P.recordQuiz + P.cardHtml） */
const PL = ctx.window.Placement;
const plRec = PL.recordQuiz(4, 6, 5);
check("recordQuiz 写出带日期的基线", !!plRec && /^\d{4}-\d{2}-\d{2}$/.test(plRec.baselineAt), plRec && plRec.baselineAt);
PL.setSkill("listen", "B1");
PL.setSkill("speak", "A2");
const plCard = PL.cardHtml();
check("诊断卡渲染出四项能力与基线锁定",
  plCard.indexOf("已锁定") !== -1 &&
  ["听", "说", "读", "写"].every(function (k) { return plCard.indexOf("<b>" + k + "</b>") !== -1; }));
check("诊断卡给出第 7/30/90 天复测排期",
  plCard.indexOf("第 7 天") !== -1 && plCard.indexOf("第 30 天") !== -1 && plCard.indexOf("第 90 天") !== -1);

/* 今日：真实 boot 下不应误报中断（storage 里没有练习记录） */
const todayHtml2 = renderPage("#/today");
check("没有练习记录时不误报中断", todayHtml2.indexOf("欢迎回来") === -1);
check("没有复测排期时不显示复测横幅", todayHtml2.indexOf("复测到期") === -1);

/* 造一个「停了 9 天」的真实进度，再渲染今日 → 中断面板必须出现 */
const prog = ctx.window.FTE_BOOT.progress;
if (!prog.coach) prog.coach = { lastDate: "", today: 0, total: 0, streak: 0 };
(function () {
  const d = new Date(Date.now() - 9 * 86400000);
  prog.coach.lastDate = d.getFullYear() + "-" + String(d.getMonth() + 1).padStart(2, "0") + "-" + String(d.getDate()).padStart(2, "0");
})();
const comebackHtml = renderPage("#/today");
check("★ 停了 9 天 → 今日真渲染出中断回归面板", comebackHtml.indexOf("欢迎回来") !== -1);
check("中断面板给出最小回归动作入口", comebackHtml.indexOf("td-comeback-min") !== -1);
check("中断面板写明不补作业 / 不熬夜还债",
  comebackHtml.indexOf("不熬夜还债") !== -1 && comebackHtml.indexOf("不补做") !== -1);
check("中断面板写明进度不会倒退", comebackHtml.indexOf("不会清零") !== -1);

/* 复测到期：把基线推到 10 天前，今日必须提示 */
(function () {
  const r = PL.load();
  const d = new Date(Date.now() - 10 * 86400000);
  r.baselineAt = d.getFullYear() + "-" + String(d.getMonth() + 1).padStart(2, "0") + "-" + String(d.getDate()).padStart(2, "0");
  r.history = [{ at: r.baselineAt, kind: "baseline", score: 4, total: 6, unitId: 5, skills: {} }];
  PL.save(r);
})();
const retestHtml = renderPage("#/today");
check("★ 复测逾期 → 今日真渲染出复测提醒", retestHtml.indexOf("复测到期") !== -1);
check("复测提醒指向 #/placement 且要求换主题换听众",
  retestHtml.indexOf('href="#/placement"') !== -1 && retestHtml.indexOf("换主题、换听众") !== -1);

/* ---------------- 为什么不另做「_t 位置」静态检查 ----------------
   曾试过一条静态断言：要求 `window.X._t = ...` 出现在本文件最后一个顶层 const/let 之后。
   它被废弃，因为两头都不可靠：
     · 假阴性：正则写的是 ^(?:const|let)，只匹配【顶格】声明；而真实模块的 const 全部
       缩进在 IIFE 里 —— 这条断言从未真正生效过（它通过不是因为代码对，是因为检测不到）。
     · 假阳性：js/mysay.js 的 _t 确实写在文件开头，但它只引用【函数声明】（会提升），
       没有任何 TDZ 风险，静态规则无从判断。
   结论：与其猜，不如跑。上面「按 index.html 真实顺序执行全部脚本」这一步会真正执行代码，
   任何加载期抛错（TDZ / 顺序 / 缺依赖）都会当场暴露。已实测验证：把 js/urgent.js 的 _t
   挪到 const SCENES 之前，本测试即报 "Cannot access 'SCENES' before initialization"。 */

/* ---------------- 🎤 免按键通话（VAD 静音自动断句 · P7 借鉴 HiKid） ----------------
   状态机是纯函数，必须锁死：太早停会吃掉半句，太晚停就不像打电话。 */
const PLR = ctx.window.Player;
check("Player 暴露 vadNext（纯状态机）与 recognizeAuto", typeof PLR.vadNext === "function" && typeof PLR.recognizeAuto === "function");
check("VAD：一直安静 → 不触发（没人说话就不该判定为说完）",
  PLR.vadNext({ speechSeen: false, silentMs: 0 }, 0.001, { tickMs: 100 }).stop !== true);
check("VAD：说话前的大段静音不计入停顿时长",
  (function () {
    let st = { speechSeen: false, silentMs: 0 };
    for (let i = 0; i < 30; i++) st = PLR.vadNext(st, 0.001, { tickMs: 100, silenceMs: 1200 });
    return st.speechSeen === false && st.stop !== true;
  })());
check("VAD：说过话后静音不足 1.2 秒 → 不结束",
  (function () {
    let st = PLR.vadNext({ speechSeen: false, silentMs: 0 }, 0.2, { tickMs: 100 });   // 说了一句
    for (let i = 0; i < 11; i++) st = PLR.vadNext(st, 0.001, { tickMs: 100, silenceMs: 1200 });
    return st.speechSeen === true && st.stop === false;
  })());
check("VAD：说过话后静音满 1.2 秒 → 自动结束",
  (function () {
    let st = PLR.vadNext({ speechSeen: false, silentMs: 0 }, 0.2, { tickMs: 100 });
    for (let i = 0; i < 12; i++) st = PLR.vadNext(st, 0.001, { tickMs: 100, silenceMs: 1200 });
    return st.stop === true;
  })());
check("VAD：中途再说话会重置静音计时（不把长句截断）",
  (function () {
    let st = PLR.vadNext({ speechSeen: false, silentMs: 0 }, 0.2, { tickMs: 100 });
    for (let i = 0; i < 8; i++) st = PLR.vadNext(st, 0.001, { tickMs: 100, silenceMs: 1200 });
    st = PLR.vadNext(st, 0.3, { tickMs: 100, silenceMs: 1200 });   // 又说了一句
    return st.silentMs === 0 && st.stop === false;
  })());
check("VAD：阈值可调（环境嘈杂时不必改代码）",
  (function () {
    let st = PLR.vadNext({ speechSeen: true, silentMs: 0 }, 0.03, { threshold: 0.05, tickMs: 100, silenceMs: 200 });
    for (let i = 0; i < 2; i++) st = PLR.vadNext(st, 0.03, { threshold: 0.05, tickMs: 100, silenceMs: 200 });
    return st.stop === true;   // 0.03 低于 0.05 的阈值 → 视为静音
  })());
const tutorSrcForVad = fs.readFileSync(path.join(ROOT, "js", "tutor.js"), "utf8");
check("免按键接线到 AI 陪练：有开关动作与自动发送",
  /tutor-mic-auto/.test(tutorSrcForVad) && /function autoMicToggle/.test(tutorSrcForVad) && /autoMicHandle = P\.recognizeAuto/.test(tutorSrcForVad));
/* 对练对齐批（v1.28.0）：双语回复后朗读的是英文正文（变量由 reply 改名为 content），
   故第一个参数用「标识符」通配，同时**多要求**两条：自动朗读路径把 afterReply 当完成回调、
   非朗读路径也直接走 afterReply 收尾——比只匹配写死变量名更严，防「只接线了一条路径」。 */
check("免按键：AI 朗读完才重新开麦（不把自己的声音录进去）",
  /speakReply\([A-Za-z_$][\w$]*,\s*afterReply\)/.test(tutorSrcForVad) && /else afterReply\(\);/.test(tutorSrcForVad) && /function afterReply/.test(tutorSrcForVad));
check("免按键与普通 🎤 互斥", /if \(autoMic\) \{ stopAutoMic\(\); render\(\); \}/.test(tutorSrcForVad));

console.log(pass ? "\n=== ALL PASS ===" : "\n=== SOME FAILED ===");
process.exit(pass ? 0 : 1);
