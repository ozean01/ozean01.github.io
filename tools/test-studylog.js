#!/usr/bin/env node
/* 验收测试：📝 学习记录（每次时长 · 内容 · 客观评价）。
   守四件事：
     ① 记录口径：时长只认站内记账秒数；内容只记可核验动作；空闲 >10 分钟自动分成两次；上限 200 条；
     ② 客观评价：按本次数字生成（单词卡记住率 / 测验正确率 / 跟读均分 / 动作清单），
        没有结果指标就直说没有、不下能力结论；
     ③ 存储键 fte-sessions-v1 已注册且 backup:true（随备份迁移）；
     ④ 接线：coachAddSecs→credit、单词卡/测验/跟读/写作/句型/今日打勾/其它模块都打点；
        今日页与计划与打卡页都渲染 StudyLog.html()。 */
"use strict";
const fs = require("fs");
const path = require("path");
const ROOT = path.join(__dirname, "..");

let pass = true;
function check(name, cond, info) { console.log((cond ? "✅ " : "❌ ") + name + (info ? "  " + info : "")); if (!cond) pass = false; }
function read(rel) { return fs.readFileSync(path.join(ROOT, rel), "utf8"); }

global.window = { addEventListener: function () { } };
global.localStorage = {
  _d: {},
  getItem: function (k) { return Object.prototype.hasOwnProperty.call(this._d, k) ? this._d[k] : null; },
  setItem: function (k, v) { this._d[k] = String(v); },
  removeItem: function (k) { delete this._d[k]; }
};
require(path.join(ROOT, "js", "today.js"));
const SL = global.window.StudyLog;

/* ---------- ① 模块加载 ---------- */
check("StudyLog 导出 credit / item / finish / list / evalOf / html",
  !!SL && ["credit", "item", "finish", "list", "evalOf", "html"].every(function (k) { return typeof SL[k] === "function"; }));

/* ---------- ② 记录行为 ---------- */
const realNow = Date.now;
let T0 = 1767000000000;
Date.now = function () { return T0; };

SL.credit(60);
SL.item("单词卡", 1, { known: 1 });
SL.item("单词卡", 1, { known: 0 });
SL.item("智能测验", 4, { right: 3 });
SL.item("跟读评测", 1, { acc: 70 });
SL.item("跟读评测", 1, { acc: 70 });
const rec = SL.finish();
check("credit + item 合并成 1 条记录，sec 只认记账秒数（60）", !!rec && rec.sec === 60, JSON.stringify(rec && rec.sec));
check("评价按本次数字生成：单词卡 2 张 50% 记住 / 测验 4 题 3 对 75% / 跟读 2 次均分 70%",
  rec.eval.lines.some(function (x) { return x.indexOf("单词卡 2 张：认识/秒答 1 张（50%）") !== -1; }) &&
  rec.eval.lines.some(function (x) { return x.indexOf("智能测验 4 题：答对 3 题（75%）") !== -1; }) &&
  rec.eval.lines.some(function (x) { return x.indexOf("跟读评测 2 次：词形命中均分 70%") !== -1; }),
  JSON.stringify(rec.eval.lines));
check("评价口径诚实：写明「不代表能力等级」且不是能力打分",
  rec.eval.verdict.indexOf("不代表能力等级") !== -1 && /分|等级/.test(rec.eval.verdict));

/* 只有动作、没有结果指标 → 直说没有 */
T0 += 1000;
SL.credit(120); SL.item("写作", 1);
const rec2 = SL.finish();
check("只记到动作时评价明说「没有可核验的结果指标」、不作能力判断",
  rec2.eval.lines.join("").indexOf("写作") !== -1 && rec2.eval.verdict.indexOf("没有可核验的结果指标") !== -1);

/* 什么都没做 → 不写盘 */
T0 += 1000;
SL.credit(0);
check("零时长零动作不产生记录", SL.finish() === null);

/* 空闲 > 10 分钟自动分两次 */
T0 += 1000;
SL.credit(30); SL.item("单词卡", 1, { known: 1 });
T0 += 11 * 60 * 1000;
SL.credit(40); SL.item("单词卡", 1, { known: 0 });
const rec3 = SL.finish();
const listAfter = SL.list();
check("空闲 11 分钟 → 自动切成两条记录（第 1 条 30s / 第 2 条 40s）",
  listAfter.length === 4 && listAfter[2].sec === 30 && listAfter[3].sec === 40,
  JSON.stringify(listAfter.slice(2).map(function (r) { return r.sec; })));

/* 撤销（负数）→ 不出现负数时长；item 计数归零即删 */
SL.credit(30);
SL.item("今日清单 · 写 1 篇", 1);
SL.item("今日清单 · 写 1 篇", -1);
SL.credit(-100);
const rec4 = SL.finish();
check("撤销：item 计数归零后消掉该项、时长不会变负（撤到零且无内容 → 不产生记录）",
  rec4 === null);

/* 上限 200 */
for (let i = 0; i < 210; i++) { T0 += 1000; SL.credit(60); SL.item("写作", 1); SL.finish(); }
check("最多保留 200 条", SL.list().length === 200, String(SL.list().length));

/* html 渲染：含标题与最近一条的时间/时长 */
T0 += 1000; SL.credit(120); SL.item("单词卡", 2, { known: 2 }); SL.finish();
const html = SL.html();
check("html() 渲染学习记录（标题 + 时长 + 评价 + 口径说明）",
  html.indexOf("📝 学习记录 · 每次时长与客观评价") !== -1 &&
  html.indexOf("⏱ 2 分钟") !== -1 &&
  html.indexOf("单词卡 2 张：认识/秒答 2 张（100%）") !== -1 &&
  html.indexOf("不代表能力等级") !== -1 &&
  html.indexOf("中途停超过 10 分钟") !== -1);

/* 清空后显示空态提示 */
localStorage.setItem("fte-sessions-v1", "[]");
check("无记录时显示空态提示而不是空白", SL.html().indexOf("还没有逐次记录") !== -1);
Date.now = realNow;

/* ---------- ③ 存储键登记 ---------- */
const keysSrc = read("js/storage-keys.js");
check("fte-sessions-v1 已登记且 backup:true（随备份迁移）",
  /key: "fte-sessions-v1"[^\n]*backup: true/.test(keysSrc));

/* ---------- ④ 接线（源码断言） ---------- */
const appSrc = read("js/app.js");
const todaySrc = read("js/today.js");
check("时长唯一入口 coachAddSecs → StudyLog.credit",
  /function coachAddSecs[\s\S]{0,600}StudyLog\.credit\(n \|\| 1\)/.test(appSrc));
check("内容打点：单词卡（带认识/不认识）、智能测验（题数/答对）、跟读评测（均分 acc）",
  appSrc.indexOf('window.StudyLog.item("单词卡", 1, { known: known ? 1 : 0 })') !== -1 &&
  appSrc.indexOf('window.StudyLog.item("智能测验", s.questions.length, { right: s.correct })') !== -1 &&
  appSrc.indexOf('window.StudyLog.item("跟读评测", 1, { acc: ev.acc })') !== -1);
check("内容打点：写作 / 句型（studioDone）+ 今日清单打勾（带步骤名 + 撤销 n=-1）",
  appSrc.indexOf('window.StudyLog.item(kind === "write" ? "写作" : "句型", 1)') !== -1 &&
  todaySrc.indexOf('creditMin(step.min, slLabel)') !== -1 &&
  todaySrc.indexOf('creditMin(-step.min, slLabel)') !== -1 &&
  todaySrc.indexOf('const slLabel = "今日清单 · " + step.title;') !== -1);
check("CoachBridge.credit 支持 label（其它模块按标签入账：看板/说我想说/音素专项）",
  /credit: function \(secs, label\) \{[\s\S]{0,200}StudyLog\.item\(label, 1\)/.test(appSrc) &&
  read("js/board.js").indexOf('"本周看板"') !== -1 &&
  read("js/mysay.js").indexOf('"说我想说"') !== -1 &&
  read("js/phonemes.js").indexOf('"音素专项"') !== -1);
check("今日页与计划与打卡页都渲染 StudyLog.html()（旧打卡页也看得到逐次记录）",
  todaySrc.indexOf("window.StudyLog ? window.StudyLog.html() : \"\"") !== -1 &&
  appSrc.indexOf("window.StudyLog ? window.StudyLog.html() : \"\"") !== -1);
check("跟读评测只记有转写的结果（没识别到语音不记 0 分）",
  appSrc.indexOf('if (ev.transcript && window.StudyLog) window.StudyLog.item("跟读评测"') !== -1);

console.log(pass ? "\n=== 学习记录门禁全部通过 ===" : "\n=== 有断言失败 ===");
process.exit(pass ? 0 : 1);
