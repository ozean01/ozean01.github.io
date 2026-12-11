#!/usr/bin/env node
/* 验收测试：🎯 今日 (js/today.js)。
   最有价值的一条是 ⑤「深链交叉校验」：把 buildSteps() 产出的每个 href 拿去和 app.js
   里真实注册的路由表比对——「今日」是整个站的主入口，它指向一个不存在的页面是最伤的故障，
   而且静态站点没有后端会报 404，只有用户点到才发现。 */
"use strict";
const fs = require("fs");
const path = require("path");

const ROOT = path.join(__dirname, "..");

let pass = true;
function check(name, cond, info) { console.log((cond ? "✅ " : "❌ ") + name + (info ? "  " + info : "")); if (!cond) pass = false; }

/* ---------------- 合成一个可控的 FTE_BOOT ---------------- */
const UNITS = [
  { id: 1, title: "外贸基础术语与贸易流程", icon: "🌐", dialogues: [{ lines: [] }, { lines: [] }], vocab: [
    /* 两个含 /θ/ 的词 + 一个不含高危音的词，供「发音提醒」的推导使用 */
    { w: "thickness", ipa: "/ˈθɪknəs/", cn: "厚度" },
    { w: "strength", ipa: "/streŋθ/", cn: "强度" },
    { w: "film", ipa: "/fɪlm/", cn: "薄膜" }
  ] },
  { id: 2, title: "开发新客户与展会英语", icon: "🏢", dialogues: [{ lines: [] }], vocab: [] },
  { id: 3, title: "询盘与报价", icon: "💰", dialogues: [], vocab: [] }
];
/* 当日日期串。**必须用全站唯一的补零实现**（tools/lib/clock.js 的 dateStr）：
   此前这里手写 `String(d.getDate())`，只给月份补零、日期没补 ——
   于是每月 1–9 日产出 "2026-10-5" 这种非法串，被 js/today.js:189-191 的
   dayGap 正则 ^(\d{4})-(\d{2})-(\d{2})$ 拒收，导致 todayStr 格式断言与两条
   中断回归断言在日历相关的日子**假红**（而生产端 js/app.js:3827 一直是补零的）。
   同一文件下方 ydStr() 也曾只补月份、已修 —— 两处现在共用同一个实现，不再各写一份。 */
const clock = require("./lib/clock.js")();
const TODAY = clock.today();
const DAY = 86400000;

function freshProgress() {
  return {
    learned: { "1-0": 1, "1-1": 1 },
    wrong: {},
    flash: {},
    coach: { streak: 3, today: 480, total: 7200, lastDate: TODAY }
  };
}
/* 3 张卡：2 张已到期、1 张未到期 */
function progressWithCards() {
  const p = freshProgress();
  p.flash = {
    "1-0": { due: Date.now() - DAY, reps: 2, stability: 1 },
    "1-1": { due: Date.now() - 5 * DAY, reps: 3, stability: 2 },
    "1-2": { due: Date.now() + 5 * DAY, reps: 1, stability: 9 }
  };
  p.wrong = { "1-0": 3, "2-1": 1 };
  return p;
}

/* 把 window/FTE_BOOT 装好后再 require 模块 */
const appEl = { innerHTML: "" };
global.document = {
  addEventListener: function () { },
  getElementById: function (id) { return id === "app" ? appEl : null; },
  querySelector: function () { return null; }
};
global.localStorage = {
  _d: {},
  getItem: function (k) { return Object.prototype.hasOwnProperty.call(this._d, k) ? this._d[k] : null; },
  setItem: function (k, v) { this._d[k] = String(v); },
  removeItem: function (k) { delete this._d[k]; }
};

let PROGRESS = freshProgress();
let GOAL = { patterns: { done: 0, target: 10 }, write: { done: 0, target: 1 } };
let PLACEMENT = null;          /* 水平自测推荐的起点单元 */
let GOAL_ID = "all";           /* 工作目标 id */
let LAST_DATE = TODAY;         /* 最后一次练习日期（中断回归用） */
let RETEST = null;             /* 复测排期状态（placement 提供） */
/* n 天前的日期字符串（构造「中断了几天」的场景）。月与日都要补零，且与 TODAY 同源——
   只补月份时，回看落在个位数日期上会产出 "2026-09-1" 这种非法串，被 dayGap 拒掉。
   （历史教训：本函数曾与 TODAY 各写一份补零逻辑，TODAY 那份漏了「日」，于是每月 1–9 日假红。） */
function ydStr(n) {
  return clock.daysAgo(n);
}
const CREDITED = [];
const pctOf = function (u) { return u.id === 1 ? 40 : 0; };

global.window = {
  scrollTo: function () { },
  FTE_BOOT: {
    DATA: { units: UNITS },
    get progress() { return PROGRESS; },
    esc: function (s) { return String(s == null ? "" : s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;"); },
    toast: function () { },
    coachToday: function () { return TODAY; },
    coachStats: function () {
      const c = PROGRESS.coach;
      return { streak: c.streak, today: Math.floor(c.today / 60), totalMin: Math.floor(c.total / 60) };
    },
    unitWords: function (u) { return u.vocab || []; },
    unitLearned: function () { return 2; },
    unitPct: pctOf,
    /* P2：完成判定改为「掌握 ≥80% 或手动标记」，不再要求 100% */
    unitDone: function (u) { return !!((PROGRESS.done || {})[u.id]) || pctOf(u) >= 80; },
    unitStageDone: function () { return 0; },
    UNIT_DONE_PCT: 80,
    /* P2 个人化：工作目标 + 水平自测起点 */
    homeGoalLoad: function () { return GOAL_ID; },
    /* 中断回归 / 复测到期（P7）：两个新数据源 */
    coachLastDate: function () { return LAST_DATE; },
    placementRetest: function () { return RETEST; },
    placementUnit: function () { return PLACEMENT; },
    totalLearned: function () { return Object.keys(PROGRESS.learned).length; },
    getUnit: function (id) { return UNITS.filter(function (u) { return u.id === id; })[0]; },
    pathStagesData: function () {
      return [
        { name: "第一阶段 · 商务基础", emoji: "🟢", desc: "搭起外贸的地基", ids: [1, 2] },
        { name: "第二阶段 · 通用外贸", emoji: "🔵", desc: "覆盖常见场景", ids: [3] }
      ];
    }
  },
  CoachBridge: {
    goal: function () { return GOAL; },
    credit: function (s) { CREDITED.push(s); },
    done: function () { }
  }
};

/* 发音提醒要从「错过的词」反查高危音，需要 phonemes.js 提供分词器与高危音表 */
require(path.join(ROOT, "js", "phonemes.js"));
require(path.join(ROOT, "js", "today.js"));
const T = global.window.Today;
const H = T._t;

/* ---------------- ⓪ 发音提醒（行为设计） ----------------
   一线教师：「学员分不清 /θ/ /s/ 不是不懂口型，而是不练」——所以要让它在日常里出现。
   这里验证推导逻辑与「无证据就不打扰」两条。 */
check("导出 pronFocus", typeof H.pronFocus === "function");
PROGRESS = { learned: {}, wrong: {}, flash: {}, coach: { streak: 0, today: 0, total: 0 } };
check("没有错词时返回 null（不打扰）", H.pronFocus() === null);

PROGRESS.wrong = { "1-0": 3 };          /* 只错 1 个含 /θ/ 的词 */
check("只错一个词时不提示（不足以说明问题）", H.pronFocus() === null);

PROGRESS.wrong = { "1-0": 3, "1-1": 2 }; /* thickness + strength 都含 /θ/ */
const pf = H.pronFocus();
check("错词里出现 2 个含 /θ/ 的词即提示", !!pf && pf.key === "th", pf ? pf.key : "null");
check("提示带音标与组名", !!pf && pf.sym === "θ" && /齿间/.test(pf.name), pf ? pf.sym + " " + pf.name : "");
check("提示给出证据数量", !!pf && pf.n === 2 && pf.scanned === 2, pf ? pf.n + "/" + pf.scanned : "");

PROGRESS.wrong = { "1-2": 5 };  /* 只有 film（/fɪlm/，含词尾暗 /l/）——1 个不够 2 个 */
check("含高危音但只错 1 个词时仍不提示", H.pronFocus() === null);

PROGRESS.wrong = { "bad-id": 1, "9-99": 2 };
check("非法/越界词 id 不抛错", (function () { try { return H.pronFocus() === null; } catch (e) { return false; } })());

/* 提示必须真的渲染到「今日」页上，并带能点进去的链接 */
PROGRESS.wrong = { "1-0": 3, "1-1": 2 };
T.render();
const phtml = appEl.innerHTML;
check("「今日」页渲染出发音提醒", phtml.indexOf('class="td-pron"') !== -1);
check("提醒里给出证据数字", /你错过 <b>2<\/b> 个词/.test(phtml) && /其中 <b>2<\/b> 个含/.test(phtml));
check("提醒链到音素与辨音", /class="td-pron"[\s\S]{0,400}href="#\/phonemes"/.test(phtml));

/* ---------------- 🎧 连听本单元（P7 · 借鉴 ENGSENCE「连听所有例句」） ----------------
   清单构建是纯函数，决定"连听到底读什么"：只吃当前单元、英文轨必须纯英文。 */
const luDemo = {
  id: 1,
  vocab: [
    { w: "film", ex: "The adhesive bonds two layers of film.", exCn: "胶粘剂把两层薄膜复合在一起。" },
    { w: "empty", cn: "这个词没有例句，必须被跳过" }
  ],
  phrases: [{ p: "place an order", ex: "We would like to place an order for 500 units.", exCn: "我们想下 500 台的订单。" }],
  dialogues: [{ title: "首次询盘（电话）", lines: [{ sp: "A", en: "Good morning! I am calling about your quotation.", cn: "早上好！我打电话是想问你们的报价。" }] }]
};
const lAll = H.listenItems(luDemo, "all");
check("连听：跳过没有例句的词条（3 句）", lAll.length === 3, "n=" + lAll.length);
check("连听：英文轨不含中文", lAll.every(function (x) { return !/[\u4e00-\u9fff]/.test(x.en); }));
check("连听：每句都带中文对照（供英中交替）", lAll.every(function (x) { return !!x.cn; }));
check("连听：范围=词条例句", H.listenItems(luDemo, "ex").length === 1);
check("连听：范围=短语例句", H.listenItems(luDemo, "ph").length === 1);
check("连听：范围=对话且标签带标题",
  H.listenItems(luDemo, "dlg").length === 1 && /对话/.test(H.listenItems(luDemo, "dlg")[0].tag));
check("连听：三个分范围之和 = 全部（不漏不重）",
  H.listenItems(luDemo, "ex").length + H.listenItems(luDemo, "ph").length + H.listenItems(luDemo, "dlg").length === lAll.length);
check("连听：空单元/缺字段不抛错", (function () {
  try { return H.listenItems({}, "all").length === 0 && H.listenItems({ vocab: [null] }, "all").length === 0; } catch (e) { return false; }
})());
check("连听范围选项齐全（全部/词条例句/短语例句/对话）",
  H.LISTEN_SCOPES.map(function (s) { return s.key; }).join(">") === "all>ex>ph>dlg");
check("「今日」页渲染出连听区块", phtml.indexOf('class="td-listen"') !== -1);
check("连听区块声明「不计入打卡」（坚持口径不被泛听污染）", /不计入打卡/.test(phtml));
check("连听区块没被塞进五步清单（仍是 5 步 + 独立区块）", H.buildSteps().length === 5 && /class="td-listen"/.test(phtml));

PROGRESS.wrong = {};
T.render();
check("无证据时不渲染发音提醒（不是永远挂着的装饰）", appEl.innerHTML.indexOf('class="td-pron"') === -1);

/* ---------------- ① 模块形态 ---------------- */
check("导出 Today.render", T && typeof T.render === "function");
check("导出测试钩子 _t", !!H && typeof H.buildSteps === "function" && typeof H.countDue === "function");

/* ---------------- ② 五步的顺序与字段（顺序本身就是教学法，锁死它） ---------------- */
const steps = H.buildSteps();
check("产出 5 个步骤", steps.length === 5, "n=" + steps.length);
check("顺序为 复习→学→说→写→复盘",
  steps.map(function (s) { return s.key; }).join(",") === "flash,unit,speak,write,review",
  steps.map(function (s) { return s.key; }).join(","));
check("每步都有标题/时长/依据/深链",
  steps.every(function (s) { return s.title && s.min > 0 && s.why && /^#\//.test(s.href); }));
check("时长合计 20 分钟（复用站内 20 分钟模板）",
  steps.reduce(function (a, s) { return a + s.min; }, 0) === 20,
  steps.reduce(function (a, s) { return a + s.min; }, 0) + " 分钟");
check("第 2 步指向当前（未完成）单元 U1", steps[1].href === "#/unit/1", steps[1].href);
/* P4 改口径：进度语境不再说"掌握"（它是自评标记，与 FSRS 零耦合） */
check("P4：第 2 步依据里带自评标记百分比与完成阈值", /40%/.test(steps[1].why) && /80%/.test(steps[1].why), steps[1].why);
check("P4：第 2 步依据不再把自评标记叫「已掌握」", !/已掌握/.test(steps[1].why), steps[1].why);

/* ---------------- ③′ P2 个人化：工作目标 + 水平自测起点 ---------------- */
check("未设目标时第 3 步依据用单元对话数", /段对话可以跟/.test(steps[2].why), steps[2].why);
check("未设目标时第 4 步依据为自动记账", /自动记账/.test(steps[3].why), steps[3].why);

GOAL_ID = "claim";
const sg = H.buildSteps();
check("设了「客诉索赔」目标后第 3 步指向对应场景",
  /客诉索赔/.test(sg[2].why) && /质量客诉 \/ 索赔与补货/.test(sg[2].why), sg[2].why);
check("设了目标后第 4 步推荐对应写作场景",
  /售后客诉 · 复合膜脱层/.test(sg[3].why), sg[3].why);
check("goalPlan 对未知目标返回 null", (function () { GOAL_ID = "nope"; return H.goalPlan(); })() === null);
GOAL_ID = "all";
check("goals 为 all 时不做场景改写", H.goalPlan() === null);
check("GOAL_PLAN 覆盖首页全部 6 个工作目标",
  Object.keys(H.GOAL_PLAN).length === 6, Object.keys(H.GOAL_PLAN).join(","));

/* ---------------- ③″ P21-C：目标的建议必须能在站内找到 ---------------- */
/* 来历见 docs/P21-C-业务目标四技能审计-2026-12-11.md 的两条发现：
   ① 「谈判签约」的写作建议原来写「商务谈判」，而写作专区 6 个场景里没有它——用户按建议
      点进去找不到。给一条指向空气的建议，比不给更伤，故逐条断言「建议可落地」。
   ② GOAL_PLAN 里曾有 unit 字段（2/3/5/12/9/2），但全仓从未读过它（死数据）。断言它不许回来：
      真要驱动单元，请先接上 pickUnitByProfile 并在注释里写明，再改这条门禁。 */
const writeSrc = fs.readFileSync(path.join(ROOT, "js", "write.js"), "utf8");
const mailSrc = fs.readFileSync(path.join(ROOT, "js", "data-mail.js"), "utf8");
const scenBlock = (writeSrc.match(/const SCENARIOS = \[([\s\S]*?)\n  \];/) || [])[1] || "";
const scenTitles = (scenBlock.match(/title: "([^"]+)"/g) || []).map(function (s) { return s.slice(8, -1); });
const letterTitles = (mailSrc.match(/title: "([^"]+)"/g) || []).map(function (s) { return s.slice(8, -1); });
const landable = scenTitles.concat(letterTitles);
check("能取到写作场景与真实来信标题（为「建议可落地」提供依据）",
  scenTitles.length >= 6 && letterTitles.length >= 6,
  "场景 " + scenTitles.length + " / 来信 " + letterTitles.length);
Object.keys(H.GOAL_PLAN).forEach(function (k) {
  const hint = (H.GOAL_PLAN[k] && H.GOAL_PLAN[k].write) || "";
  const ok = !!hint && landable.some(function (t) { return t.indexOf(hint) !== -1 || hint.indexOf(t) !== -1; });
  check("P21-C：「" + k + "」的写作建议在站内真实存在 —— 「" + hint + "」", ok);
});
/* 注意：本文件下方的 todaySrc 在这里还没初始化（它定义在 280 行附近），故此处单独读一次，
   不要复用那个变量——否则是 TDZ ReferenceError。 */
const todaySrcP21C = fs.readFileSync(path.join(ROOT, "js", "today.js"), "utf8");
const goalBlock = (todaySrcP21C.match(/const GOAL_PLAN = \{([\s\S]*?)\n  \};/) || [])[1] || "";
check("能定位到 GOAL_PLAN 定义（P21-C 死字段断言的依据）", !!goalBlock);
check("P21-C：GOAL_PLAN 不得再出现 unit 字段（死字段；目标目前不驱动单元推荐）",
  !/\bunit:/.test(goalBlock));

/* ---------------- ③‴ P21-D：目标 → 画像预置（两条链并一条） ---------------- */
/* 目标与画像原本各设一次、互不感知：目标只改这两行文案，画像才真的驱动单元与关卡推荐。
   现在选目标会预置画像（不新增存储键），但手改过画像就不覆盖；下面连映射与接线一起守。 */
check("P21-D：导出 seedGoalProfile 与 GOAL_TASKS",
  typeof H.seedGoalProfile === "function" && !!H.GOAL_TASKS);
const taskKeys = H.PROFILE_TASKS.map(function (t) { return t.k; });
const GT = H.GOAL_TASKS || {};
check("P21-D：映射覆盖 6 个目标且任务键合法（否则预置了无效画像）",
  Object.keys(GT).length === 6 && Object.keys(GT).every(function (g) {
    return Array.isArray(GT[g]) && GT[g].length > 0 && GT[g].every(function (k) { return taskKeys.indexOf(k) !== -1; });
  }), JSON.stringify(GT));
/* 同 P21-C 的「建议可落地」纪律：第③步的场景文案也必须能在 tutor.js 找到。
   原来「商务谈判」「售后客诉处理」都是站内不存在的说法，已改为真实场景名。 */
/* 只认 RP_SCENARIOS / RP_CATS 的 cn 名（用户真能点到的场景芯片），不认任意文案里的字：
   「商务谈判」只出现在预设提示词 label 里，点不到；这正是本断言要挡的情形。 */
const p21dTutorSrc = fs.readFileSync(path.join(ROOT, "js", "tutor.js"), "utf8");
const sceneChips = (p21dTutorSrc.match(/\bcn: "([^"]+)"/g) || []).map(function (s) { return s.slice(5, -1); });
check("能取到 tutor 的可点场景名（P21-D 断言的依据）", sceneChips.length >= 20, "n=" + sceneChips.length);
Object.keys(H.GOAL_PLAN).forEach(function (k) {
  const hint = (H.GOAL_PLAN[k] && H.GOAL_PLAN[k].scene) || "";
  const parts = hint.split(/\s*\/\s*/).filter(Boolean);
  check("P21-D：「" + k + "」的口语建议能点到 —— 「" + hint + "」",
    parts.length > 0 && parts.every(function (p) {
      return sceneChips.some(function (name) { return name === p || name.indexOf(p) !== -1; });
    }));
});
const p21dAppSrc = fs.readFileSync(path.join(ROOT, "js", "app.js"), "utf8");
check("P21-D：首页选目标确实调用了 seedGoalProfile（防接线腐化）",
  /function homeGoalSave/.test(p21dAppSrc) && /seedGoalProfile\(g\)/.test(p21dAppSrc));
const savedProf = PROGRESS.taskProfile, savedSeeded = PROGRESS.goalSeeded;
check("P21-D：选「谈判签约」预置报价 + 账期（两条链真的并上了）", (function () {
  PROGRESS.taskProfile = undefined; PROGRESS.goalSeeded = undefined;
  return H.seedGoalProfile("negot") === 2 &&
    PROGRESS.taskProfile.join(",") === "quote,payment" && PROGRESS.goalSeeded === true;
})(), JSON.stringify(PROGRESS.taskProfile));
check("P21-D：手改过画像后换目标不覆盖（用户的选择优先）", (function () {
  PROGRESS.taskProfile = ["claim", "tech"]; PROGRESS.goalSeeded = false;
  return H.seedGoalProfile("fair") === 0 && PROGRESS.taskProfile.join(",") === "claim,tech";
})());
check("P21-D：「全部」目标不预置", (function () {
  PROGRESS.taskProfile = []; PROGRESS.goalSeeded = true;
  return H.seedGoalProfile("all") === 0;
})());
PROGRESS.taskProfile = savedProf;
if (savedSeeded === undefined) delete PROGRESS.goalSeeded; else PROGRESS.goalSeeded = savedSeeded;

/* 起点：全新用户 + 做过水平自测 → 不默认从 U1 开始 */
PROGRESS = { learned: {}, wrong: {}, flash: {}, coach: { streak: 0, today: 0, total: 0 } };
PLACEMENT = 3;
const sp = H.buildSteps();
check("全新用户 + 自测推荐 U3 → 第 2 步指向 U3", sp[1].href === "#/unit/3", sp[1].href);
check("第 2 步依据说明来自水平自测", /水平自测/.test(sp[1].why), sp[1].why);
PLACEMENT = null;
const sp2 = H.buildSteps();
check("没有自测结果时回落到 U1", sp2[1].href === "#/unit/1", sp2[1].href);
/* 已有进度的用户不受自测结果影响（进度优先） */
PROGRESS = progressWithCards();
PLACEMENT = 3;
const sp3 = H.buildSteps();
check("已有进度时忽略自测起点（进度优先）", sp3[1].href === "#/unit/1", sp3[1].href);
PLACEMENT = null;
PROGRESS = freshProgress();

/* isNewbie 判定 */
check("isNewbie 全空为 true", H.isNewbie({ learned: {}, flash: {}, done: {} }) === true);
check("isNewbie 有词即 false", H.isNewbie({ learned: { "1-0": 1 } }) === false);
check("isNewbie 有卡即 false", H.isNewbie({ flash: { a: {} } }) === false);
check("isNewbie 容忍 null", H.isNewbie(null) === true);

/* ---------------- ③ 依据随数据变化 ---------------- */
PROGRESS = progressWithCards();
const s2 = H.buildSteps();
check("到期词数从 FSRS 的 due 算出（3 张卡里 2 张到期）",
  /到期 2 词/.test(s2[0].why), s2[0].why);
check("错词数进第 5 步依据", /累计错词 2 条/.test(s2[4].why), s2[4].why);
check("当前单元有 2 段对话时依据正确", /2 段对话/.test(s2[2].why), s2[2].why);

GOAL = { patterns: { done: 0, target: 10 }, write: { done: 1, target: 1 } };
const s3 = H.buildSteps();
check("写作完成时第 4 步标记为自动完成（auto + done）",
  s3[3].auto === true && s3[3].done === true);
check("写作未完成时不标记", s2[3].done === false);

/* ---------------- ④ 边界：全新用户（无任何进度） ---------------- */
PROGRESS = { learned: {}, wrong: {}, flash: {}, coach: { streak: 0, today: 0, total: 0 } };
GOAL = { patterns: { done: 0, target: 10 }, write: { done: 0, target: 1 } };
const s0 = H.buildSteps();
check("全新用户不报错且仍给 5 步", s0.length === 5);
check("全新用户第 2 步指向 U1", s0[1].href === "#/unit/1", s0[1].href);
check("全新用户到期词依据为「还没建卡」", /还没建卡/.test(s0[0].why), s0[0].why);
check("全新用户错题为「还没有错题」", /还没有错题/.test(s0[4].why), s0[4].why);

/* ---------------- ⑤ 深链交叉校验：每个 href 都必须是 app.js 里真实注册的路由 ---------------- */
const appjs = fs.readFileSync(path.join(ROOT, "js", "app.js"), "utf8");
const todaySrc = fs.readFileSync(path.join(ROOT, "js", "today.js"), "utf8");
const routeBlob = (appjs.match(/if \(\[([\s\S]*?)\]\.indexOf\(parts\[0\]\)/) || [])[1] || "";
/* [a-z0-9]+：路由含 eval4 这类带数字的标识，用 [a-z]+ 会静默漏掉 */
const ROUTES = (routeBlob.match(/"([a-z0-9]+)"/g) || []).map(function (s) { return s.replace(/"/g, ""); });
/* 另有一批路由走单独分支（parts[0] === "unit" / "search"），不在数组里，必须一并收集，
   否则会把合法的 #/unit/N 误判成坏链。 */
(appjs.match(/parts\[0\] === "([a-z]+)"/g) || []).forEach(function (s) {
  const r = s.replace(/.*"([a-z]+)"/, "$1");
  if (ROUTES.indexOf(r) === -1) ROUTES.push(r);
});
check("成功提取 app.js 路由表（含单独分支）", ROUTES.length > 18 && ROUTES.indexOf("unit") !== -1, "n=" + ROUTES.length);

PROGRESS = progressWithCards();
const allSteps = H.buildSteps();
const badRoutes = allSteps.map(function (s) { return s.href.split("/")[1]; })
  .filter(function (v) { return ROUTES.indexOf(v) === -1; });
check("今日的每个深链都指向真实注册的路由", badRoutes.length === 0, badRoutes.join(", "));
check("路由表里含 today", ROUTES.indexOf("today") !== -1);

/* ---------------- ⑥ countDue / stageOf / todayStr / totalMin ---------------- */
const d = H.countDue(progressWithCards());
check("countDue 数出 2 个到期 / 共 3 张", d.due === 2 && d.total === 3, JSON.stringify(d));
check("countDue 忽略缺 due 字段的脏数据",
  H.countDue({ flash: { a: { reps: 1 }, b: { due: Date.now() - 1 } } }).due === 1);
check("countDue 容忍空进度", H.countDue(null).due === 0 && H.countDue({}).total === 0);

check("stageOf 把 U1 归到第一阶段", (H.stageOf(1) || {}).idx === 1);
check("stageOf 把 U3 归到第二阶段", (H.stageOf(3) || {}).idx === 2);
check("stageOf 对未知单元返回 null", H.stageOf(999) === null);
check("todayStr 形如 YYYY-MM-DD", /^\d{4}-\d{2}-\d{2}$/.test(H.todayStr()), H.todayStr());

/* ---------------- 🌙 明日锚点（P6） ----------------
   守两件容易被改坏的事：
     ① 判据必须来自**真实数据**（到期词优先、否则继续当前单元），且不承诺效果、不催作业；
     ② .ics 必须用 UTC 基础格式 YYYYMMDDTHHMMSSZ —— 写成带本地偏移的格式会被部分客户端拒绝。 */
(function () {
  const DAY = 86400000;
  const t0 = new Date(); t0.setHours(0, 0, 0, 0);
  const tomorrow3 = t0.getTime() + DAY + 3 * 3600000;
  PROGRESS.flash = { "1-0": { due: tomorrow3, reps: 1, stability: 1 } };
  PROGRESS.learned = {}; PROGRESS.done = {};
  const p1 = H.planTomorrow();
  check("P6：明天有到期词时，第一件事是清到期词", /清掉 1 个到期词/.test(p1.first), p1.first);
  /* 日界是**左闭右开** [明天00:00, 后天00:00)：独立验证抓到过右闭版本把"后天 00:00 整"
     算进明天（到期数虚高 1）。 */
  (function () {
    const ds = H.planTomorrow().at.getTime();
    const probe = function (t) { return H.dueWithin({ flash: { x: { due: t } } }, ds, ds + DAY); };
    check("P6：明天 00:00:00.000 计入（左闭）", probe(ds) === 1);
    check("P6：今天 23:59:59.999 不计入", probe(ds - 1) === 0);
    check("P6：后天 00:00:00.000 不计入（右开）", probe(ds + DAY) === 0);
    check("P6：明天 23:59:59.999 计入", probe(ds + DAY - 1) === 1);
  })();
  PROGRESS.flash = {}; PROGRESS.learned = {}; PROGRESS.done = {};
  const p2 = H.planTomorrow();
  check("P6：明天无到期词时，第一件事指向具体单元（不是空话）", /开始|继续/.test(p2.first) && p2.first.length > 6, p2.first);
  check("P6：第一件事里带「约 N 分钟」的诚实估计", /约 \d+ 分钟/.test(p1.first + p2.first), p1.first + " / " + p2.first);

  const ics = H.icsText({ at: new Date(t0.getTime() + DAY), first: p1.first });
  check("P6：.ics 含 VCALENDAR/VEVENT 与 30 分钟前提醒",
    /BEGIN:VCALENDAR/.test(ics) && /BEGIN:VEVENT/.test(ics) && /TRIGGER:-PT30M/.test(ics) && /END:VCALENDAR/.test(ics));
  check("P6：.ics 的 DTSTART/DTEND 是 UTC 基础格式 YYYYMMDDTHHMMSSZ",
    /DTSTART:\d{8}T\d{6}Z/.test(ics) && /DTEND:\d{8}T\d{6}Z/.test(ics),
    (ics.match(/DTSTART:[^\r\n]*/) || [])[0]);
  check("P6：.ics 用 CRLF 分隔行（RFC 5545 要求）", ics.indexOf("\r\n") !== -1 && ics.indexOf("\n\n") === -1);
  check("P6：.ics 不承诺效果、不催作业（只陈述要做什么）",
    !/坚持|变流利|不要放弃|必须|打卡/.test(ics), (ics.match(/DESCRIPTION:[^\r\n]*/) || [])[0]);
  check("P6：icsStamp 把本地时间转成 UTC 戳且长度为 16",
    /^\d{8}T\d{6}Z$/.test(H.icsStamp(Date.now())), H.icsStamp(Date.now()));
})();

/* ---------------- 🌙 明日锚点（P6） ----------------
   守的是两件容易被改坏的东西：
     ① 判据：明天第一件事必须来自**真实数据**（到期词优先、否则继续当前单元），
        不是一句空话；而且**不承诺效果、不催作业**（日历里不得出现"坚持/变流利"这类话）。
     ② 格式：.ics 必须用 UTC 的 YYYYMMDDTHHMMSSZ，带 BEGIN/END 与 30 分钟前提醒；
        写成带本地偏移的格式会被部分日历客户端直接拒绝。 */
(function () {
  const DAY = 86400000;
  /* 明天 03:00 到期一张词 → 必须走"清到期词"分支 */
  const t0 = new Date(); t0.setHours(0, 0, 0, 0);
  const tomorrow3 = t0.getTime() + DAY + 3 * 3600000;
  PROGRESS.flash = { "1-0": { due: tomorrow3, reps: 1, stability: 1 } };
  PROGRESS.learned = {}; PROGRESS.done = {};
  const p1 = H.planTomorrow();
  check("P6：明天有到期词时，第一件事是清到期词", /清掉 1 个到期词/.test(p1.first), p1.first);
  check("P6：due 计数只算「明天」窗口（今天已到期不计入）",
    H.dueWithin({ flash: { a: { due: Date.now() - DAY }, b: { due: tomorrow3 } } },
      H.planTomorrow().at.getTime(), H.planTomorrow().at.getTime() + DAY) === 1);
  /* 边界：日界是**左闭右开** [明天00:00, 后天00:00)
     —— 独立验证抓到过右闭版本把"后天 00:00 整"算进明天（明天到期数虚高 1）。 */
  (function () {
    const ds = H.planTomorrow().at.getTime();
    const probe = function (t) { return H.dueWithin({ flash: { x: { due: t } } }, ds, ds + DAY); };
    check("P6：明天 00:00:00.000 计入（左闭）", probe(ds) === 1);
    check("P6：今天 23:59:59.999 不计入", probe(ds - 1) === 0);
    check("P6：后天 00:00:00.000 不计入（右开）", probe(ds + DAY) === 0);
    check("P6：明天 23:59:59.999 计入", probe(ds + DAY - 1) === 1);
  })();
  /* 明天没有到期词且全新用户 → 走"从第 N 单元开始"分支，且必须指向真实单元标题 */
  PROGRESS.flash = {}; PROGRESS.learned = {}; PROGRESS.done = {};
  const p2 = H.planTomorrow();
  check("P6：明天无到期词时，第一件事指向具体单元（不是空话）", /开始|继续/.test(p2.first) && p2.first.length > 6, p2.first);
  check("P6：第一件事里带「约 N 分钟」的诚实估计", /约 \d+ 分钟/.test(p1.first + p2.first), p1.first + " / " + p2.first);

  const ics = H.icsText({ at: new Date(t0.getTime() + DAY), first: p1.first });
  check("P6：.ics 含 VCALENDAR/VEVENT 与 30 分钟前提醒",
    /BEGIN:VCALENDAR/.test(ics) && /BEGIN:VEVENT/.test(ics) && /TRIGGER:-PT30M/.test(ics) && /END:VCALENDAR/.test(ics));
  check("P6：.ics 的 DTSTART/DTEND 是 UTC 基础格式 YYYYMMDDTHHMMSSZ",
    /DTSTART:\d{8}T\d{6}Z/.test(ics) && /DTEND:\d{8}T\d{6}Z/.test(ics),
    (ics.match(/DTSTART:[^\r\n]*/) || [])[0]);
  check("P6：.ics 用 CRLF 分隔行（RFC 5545 要求）", ics.indexOf("\r\n") !== -1 && ics.indexOf("\n\n") === -1);
  check("P6：.ics 不承诺效果、不催作业（只陈述要做什么）",
    !/坚持|变流利|不要放弃|必须|打卡/.test(ics), (ics.match(/DESCRIPTION:[^\r\n]*/) || [])[0]);
  check("P6：icsStamp 把本地时间转成 UTC 戳且长度为 16",
    /^\d{8}T\d{6}Z$/.test(H.icsStamp(Date.now())), H.icsStamp(Date.now()));
})();
check("totalMin 完整模式为 20", H.totalMin(allSteps, false) === 20);
check("totalMin 精简模式只算前 2 步（9 分钟）", H.totalMin(allSteps, true) === 9, H.totalMin(allSteps, true) + "");

/* ---------------- ⑦ 渲染冒烟 ---------------- */
PROGRESS = progressWithCards();
let renderErr = null;
try { T.render(); } catch (e) { renderErr = e; }
const html = appEl.innerHTML;
check("render() 不抛错", !renderErr, renderErr && renderErr.message);
check("渲染出 5 个步骤行", (html.match(/class="td-step/g) || []).length === 5,
  "n=" + (html.match(/class="td-step/g) || []).length);
check("渲染出「我在哪」区块与阶段信息",
  html.indexOf("第 1 / 2 阶段") !== -1 && html.indexOf("商务基础") !== -1 && html.indexOf("连续") !== -1);
check("渲染出完成计数 0/5", /0 \/ 5 完成/.test(html));
check("渲染出「今天只有 5 分钟」快捷开关", html.indexOf('data-action="td-short"') !== -1);
check("渲染出「为什么是这五步」说明", html.indexOf("为什么是这五步") !== -1);
check("未全完成时不显示完成庆祝", html.indexOf("td-finish") === -1);

/* 精简模式只渲染前 2 步 */
T._state.short = true;
T.render();
check("精简模式只渲染 2 步", (appEl.innerHTML.match(/class="td-step/g) || []).length === 2,
  "n=" + (appEl.innerHTML.match(/class="td-step/g) || []).length);
check("精简模式时间显示为 9 分钟", /约 9 分钟/.test(appEl.innerHTML));
T._state.short = false;

/* 全部完成（含自动判定项）→ 显示庆祝 */
GOAL = { patterns: { done: 0, target: 10 }, write: { done: 1, target: 1 } };
localStorage.setItem("fte-today-v1", JSON.stringify({
  day: H.todayStr(), done: { flash: true, unit: true, speak: true, review: true }
}));
T.render();
check("全部完成时渲染庆祝块", appEl.innerHTML.indexOf("td-finish") !== -1);
check("全部完成时计数为 5/5", /5 \/ 5 完成/.test(appEl.innerHTML));

/* 跨天自动重置 */
localStorage.setItem("fte-today-v1", JSON.stringify({ day: "2000-01-01", done: { flash: true } }));
GOAL = { patterns: { done: 0, target: 10 }, write: { done: 0, target: 1 } };
T.render();
check("昨天的勾不带到今天（跨天重置）", /0 \/ 5 完成/.test(appEl.innerHTML));

/* ---------------- ⑧ 接线门禁 ---------------- */
const htmlSrc = fs.readFileSync(path.join(ROOT, "index.html"), "utf8");
const sw = fs.readFileSync(path.join(ROOT, "sw.js"), "utf8");
const style = fs.readFileSync(path.join(ROOT, "css", "style.css"), "utf8");
const manifest = JSON.parse(fs.readFileSync(path.join(ROOT, "manifest.webmanifest"), "utf8"));

check("index.html 已引入 js/today.js", /<script\s+src="js\/today\.js"[^>]*><\/script>/.test(htmlSrc));
check("today.js 在 app.js 之前加载", htmlSrc.indexOf("js/today.js") < htmlSrc.indexOf("js/app.js"));
check("index.html 导航含 #/today 且带 data-nav", /href="#\/today" data-nav="today"/.test(htmlSrc));
check("品牌 logo 指向今日", /<a class="brand" href="#\/today">/.test(htmlSrc));
check("app.js 路由表含 today", /"phonemes",\s*"today"/.test(appjs));
check("app.js renderRoute 分派 Today.render", /route\.view === "today"\)\s*window\.Today\.render\(\)/.test(appjs));
check("app.js 启动校验注册了 Today", /_need\("今日 today\.js", !!window\.Today\)/.test(appjs));
check("默认落地页是 #/today", /if \(!location\.hash\) location\.hash = "#\/today";/.test(appjs));
check("PWA start_url 指向 #/today", /#\/today$/.test(manifest.start_url), manifest.start_url);
check("sw.js 预缓存含 ./js/today.js", /"\.\/js\/today\.js"/.test(sw));
check("今日页样式已定义", /\.td-step\{/.test(style) && /\.td-list\{/.test(style));

/* FTE_BOOT 必须暴露「今日」要用到的既有计算，否则页面上会是空数字 */
["coachStats", "unitPct", "totalLearned", "pathStagesData", "coachToday"].forEach(function (k) {
  check("FTE_BOOT 暴露 " + k, new RegExp("\\b" + k + ":\\s*" + k + "\\b").test(appjs));
});

/* ---------------- ⑨ 🔄 中断回归 + 🧭 复测到期 ----------------
   两块新机制共用一条原则：**有证据才出现，没证据不打扰**。
   中断用「上次练习日期」判定；复测用 placement 的排期锚点判定。两者都是可算的，
   所以必须有测试盯着——否则「停了两周」和「昨天练过」在页面上会长得一模一样。 */

/* ⑨-1 中断回归：必须真停了 ≥2 天才提示 */
LAST_DATE = TODAY;
check("昨天/今天练过 → 不打扰（不算中断）", H.comeback() === null);

LAST_DATE = ydStr(1);
check("昨天练过 → 仍不算中断（只隔一天是正常节律）", H.comeback() === null);

LAST_DATE = ydStr(2);
let cb = H.comeback();
check("★ 停了 2 天 → 触发中断回归", !!cb && cb.gapDays === 2, cb ? "gap=" + cb.gapDays : "null");

LAST_DATE = ydStr(14);
cb = H.comeback();
check("★ 停了 14 天 → gap 算得准", !!cb && cb.gapDays === 14, cb ? "gap=" + cb.gapDays : "null");
check("★ 中断面板带「最小回归动作」入口", /td-comeback-min/.test(todaySrc));
check("★ 中断面板带「明确不补做什么」（防补作业 / 熬夜还债）",
  /不补做/.test(todaySrc) && /不熬夜还债/.test(todaySrc));
check("★ 中断面板写明连续打卡会重算但进度不倒退",
  /重新算/.test(todaySrc) && /不会清零/.test(todaySrc));
check("★ 中断面板写明「连续三次同一阻力就改条件」", /连续出现三次/.test(todaySrc));
check("中断不做人格判断（只记事实）", /只记事实/.test(todaySrc) && /不作人格判断/.test(todaySrc));

LAST_DATE = "";                       /* 从没练过（新用户） */
check("从没练过 → 不算中断（走正常清单，不吓唬新人）", H.comeback() === null);

/* ⑨-2 复测到期：future 不打扰，due 才提示 */
LAST_DATE = TODAY;
RETEST = { day: 7, dueAt: "2026-01-08", overdueDays: -3, overdue: false, future: true };
check("复测还没到日子 → 不打扰", H.retestDue() === null);

RETEST = { day: 7, dueAt: "2026-01-01", overdueDays: 0, overdue: false };
let rt = H.retestDue();
check("★ 复测到期当天 → 提示", !!rt && rt.day === 7);

RETEST = { day: 30, dueAt: "2026-01-01", overdueDays: 9, overdue: true };
rt = H.retestDue();
check("★ 复测逾期 → 提示且带逾期天数", !!rt && rt.overdue === true && rt.overdueDays === 9);

RETEST = null;
check("没有自测记录 → 不提示（不干扰没测过的人）", H.retestDue() === null);
check("today.js 复测提示指向既有 #/placement（未新造页面）", /href="#\/placement"/.test(todaySrc));
check("复测提示写明要「换主题、换听众」（否则测的是记忆不是能力）",
  /换主题、换听众/.test(todaySrc));

/* ⑨-3 dayGap 边界 */
check("dayGap 同日为 0", H.dayGap("2026-03-01", "2026-03-01") === 0);
check("dayGap 跨月正确", H.dayGap("2026-01-31", "2026-02-01") === 1, H.dayGap("2026-01-31", "2026-02-01"));
check("dayGap 跨年正确", H.dayGap("2026-12-31", "2027-01-01") === 1);
check("dayGap 拒绝非法输入（返回 null 而非 NaN）",
  H.dayGap("", "2026-01-01") === null && H.dayGap("2026-1-1", "2026-01-01") === null);

/* ⑨-4 接线：两个新数据源必须由 app.js 暴露 */
check("FTE_BOOT 暴露 coachLastDate", /coachLastDate:\s*function/.test(appjs));
check("FTE_BOOT 暴露 placementRetest / placementRecord",
  /placementRetest:\s*function/.test(appjs) && /placementRecord:\s*function/.test(appjs));
check("两块新面板的样式已定义", /\.td-comeback\{/.test(style) && /\.td-retest\{/.test(style));
check("中断面板可切到已有的精简模式（未新造机制）",
  /act === "td-comeback-min"\)\s*\{\s*S\.short = true/.test(todaySrc));

console.log("\n-- 今日清单（合成数据） --");
allSteps.forEach(function (s, i) {
  console.log("  " + (i + 1) + ". " + s.icon + " " + s.title + "  (" + s.min + "min)  → " + s.href + "   [" + s.why + "]");
});

console.log(pass ? "\n=== ALL PASS ===" : "\n=== SOME FAILED ===");
process.exit(pass ? 0 : 1);
