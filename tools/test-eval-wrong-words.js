#!/usr/bin/env node
/* ============ ❌ 跟读评分的「需要练的词」+ 逐词重练 · 门禁（2026-12-15）============
   需求（用户原话）：「实现可以评分及识别哪个单词发音不标准，并对应练习错误单词」。
   本门禁盯住三件事，缺一件就会退回「只给分、看不出哪个词错、也没法练」：
     ① evalResultHtml 接入 wrongWordsHtml：只列 matched 里 errType !== "ok" 的词（去重），
        ok 词不进清单；无识别文本不硬列（不能全标成错词）；带音标与误识别（≈said）。
     ② 每个错词有 data-action="drill-word"（单独听音+跟读重测）与 drill-say（听标准音），
        且不得使用 play-text（那个动作会 closeShadowForPlayback 清空结果面板）。
     ③ 事件委托接上 drill-word/drill-say；drillWord 走站内五步跟读闭环（shadowRunAt：
        听标准音→录音→回放→逐词诊断），保留「再读一遍给词形命中分」；四维口语实战的 refEvalHtml 也挂同一清单。
   零依赖、无网络、无浏览器。 */
"use strict";
const fs = require("fs"), vm = require("vm"), path = require("path");
const ROOT = path.resolve(__dirname, "..");
let pass = 0, fail = 0;
function ok(msg, cond, extra) { if (cond) { pass++; console.log("✅ " + msg); } else { fail++; console.log("❌ " + msg + (extra ? " —— " + extra : "")); } }

const appSrc = fs.readFileSync(path.join(ROOT, "js", "app.js"), "utf8");
const eval4Src = fs.readFileSync(path.join(ROOT, "js", "eval4.js"), "utf8");

function extractFn(text, name) {
  const marker = "function " + name + "(";
  const i = text.indexOf(marker);
  if (i === -1) return null;
  const brace = text.indexOf("{", i);
  let depth = 0;
  for (let k = brace; k < text.length; k++) {
    if (text[k] === "{") depth++;
    else if (text[k] === "}") { depth--; if (depth === 0) return text.slice(i, k + 1); }
  }
  return null;
}

console.log("=== ① wrongWordsHtml 行为（真实函数）===");
const fnSrc = extractFn(appSrc, "wrongWordsHtml");
ok("能从 app.js 抽到 wrongWordsHtml", !!fnSrc);
let fn = null;
if (fnSrc) {
  const ctx = vm.createContext({
    esc: function (s) { return String(s == null ? "" : s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;"); },
    window: { Phonemes: { findWord: function (w) { return w === "incoterms" ? { ipa: "/ˈɪnkəʊtɜːmz/" } : null; } } }
  });
  fn = vm.runInContext("(" + fnSrc + ")", ctx, { filename: "wrongWordsHtml" });
}
const evFixture = {
  transcript: "incoterms define responsibilities",
  matched: [
    { w: "incoterms", errType: "near", said: "in terms" },
    { w: "define", errType: "ok" },
    { w: "responsibilities", errType: "miss" },
    { w: "responsibilities", errType: "miss" }
  ]
};
const html = fn ? fn(evFixture) : "";
ok("空 transcript 不列错词（没识别到 ≠ 全读错）", fn ? fn({ transcript: "", matched: evFixture.matched }) === "" : false);
ok("只列非 ok 词且去重：标题写「需要练的词（2 个）」", html.indexOf("需要练的词（2 个）") !== -1, html.slice(0, 120));
ok("近音词保留「≈said」与音标 IPA", html.indexOf("≈in terms") !== -1 && html.indexOf("/ˈɪnkəʊtɜːmz/") !== -1);
ok("漏读词也列出（responsibilities）", html.indexOf("responsibilities") !== -1);
ok("ok 词不进错词清单（define）", html.indexOf(">define<") === -1);
ok("每个错词都有 drill-word 与 drill-say（2 个错词 → 各 2 个按钮）",
  (html.match(/data-action="drill-word"/g) || []).length === 2 && (html.match(/data-action="drill-say"/g) || []).length === 2);
ok("错词清单不得使用 play-text（会清空结果面板）", fnSrc ? fnSrc.indexOf("play-text") === -1 : false);

console.log("\n=== ② 接线与口径（源码守卫）===");
ok("evalResultHtml 末尾接入 wrongWordsHtml(ev)", /wrongWordsHtml\(ev\)/.test(appSrc));
ok("ASRUtil 导出 wrongWordsHtml（供四维/其他模块复用）", /wrongWordsHtml: wrongWordsHtml/.test(appSrc));
ok("事件委托：drill-word → drillWord、drill-say → drillSay",
  /case "drill-word": drillWord\(el\); break;/.test(appSrc) && /case "drill-say": drillSay\(el\); break;/.test(appSrc));
ok("drillWord 走五步跟读闭环 shadowRunAt（听标准音→录音→回放→逐词诊断），并给结果框加 shadow-out 类",
  /function drillWord\(el\)/.test(appSrc) &&
  /function drillWord[\s\S]{0,700}shadowRunAt\(box, word, \{ rate: 0\.9 \}\)/.test(appSrc) &&
  /function drillWord[\s\S]{0,500}shadow-out/.test(appSrc));
ok("闭环真的会录音 + 回放 + 同一份录音喂逐词诊断（startRecording→③回放你的→shadowAssess）",
  /function shadowRunAt[\s\S]{0,6000}startRecording\(\{/.test(appSrc) &&
  appSrc.indexOf("③ 回放你的") !== -1 &&
  /shadowAssess\(\{/.test(appSrc));
ok("单词级判定：离线 wordCheck（单词+IPA）+ 在线音素级（eval4.shadowAssess）",
  /wordCheck\(d\.pcm, d\.sr, ipa\)/.test(eval4Src) && /function shadowAssess/.test(eval4Src));
ok("仍保留「再读一遍给词形命中分」：shadowAsrEval → evaluateSpeech（词形命中，识别≠发音）",
  /function shadowAsrEval[\s\S]{0,900}evaluateSpeech\(txt, t\)/.test(appSrc));
ok("闭环里有「再读一次 / 慢速再来」重试按钮（shadowRetryBtns → shadow-retry）",
  /function shadowRetryBtns[\s\S]{0,300}data-action="shadow-retry"/.test(appSrc));
ok("drill-say 只播标准音（不触发识别）", /function drillSay\(el\)[\s\S]{0,200}Player\.speak\(w, \{ rate: 0\.9 \}\)/.test(appSrc));
ok("四维口语实战 refEvalHtml 也挂 wrongWordsHtml（同口径练习入口）",
  /function refEvalHtml[\s\S]{0,2600}wrongWordsHtml/.test(eval4Src));

console.log("\n=== 结果：" + pass + " 通过 / " + fail + " 失败 ===");
process.exit(fail ? 1 : 0);
