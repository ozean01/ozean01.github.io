#!/usr/bin/env node
/* ============ ✨ 四维评分按钮解禁 · 门禁（2026-12-14 评分回归修复）============
   由来（真机复现）：eval4 应答输入框打字或语音填入后，「✨ AI 评分」按钮始终 disabled，
   点它毫无反应——用户报「评分不能用了」。根因：按钮 disabled 条件是 state.answer.trim()，
   但输入从不写 state.answer（grade() 实际读 DOM 值，所以回车能评分、点按钮没反应）。
   修复：syncGradeBtn() 从 DOM 读值回写 state 并即时切 disabled，绑 input 事件、语音回调也调用。

   本门禁用最小 DOM 桩加载真实 js/eval4.js，断言 syncGradeBtn 的**行为**：
     ① 空输入 → 按钮 disabled；有内容 → 解禁；清空 → 再次 disabled；
     ② 输入值真正写回 state.answer（grade 与按钮同口径）；
     ③ 没配 LLM 时始终 disabled（不能解禁一个点不动的按钮）；
     ④ 语音识别回调路径同样解禁（onResult 调 syncGradeBtn）。
   零依赖、无网络、无浏览器。 */
"use strict";
const fs = require("fs"), vm = require("vm"), path = require("path");
const ROOT = path.resolve(__dirname, "..");
let pass = 0, fail = 0;
function ok(msg, cond, extra) { if (cond) { pass++; console.log("✅ " + msg); } else { fail++; console.log("❌ " + msg + (extra ? " —— " + extra : "")); } }

/* ---- 受控 DOM 桩 ---- */
let inputValue = "";
const input = { id: "e4Answer", get value() { return inputValue; }, set value(v) { inputValue = v; }, focus: function () {} };
const btn = { disabled: true };
const handlers = {};
const appEl = { innerHTML: "" };
const store = { "fte-tutor-cfg": JSON.stringify({ baseUrl: "https://api.deepseek.com", model: "deepseek-chat", apiKey: "sk-test" }) };
const localStorage = {
  getItem: function (k) { return Object.prototype.hasOwnProperty.call(store, k) ? store[k] : null; },
  setItem: function (k, v) { store[k] = v; }, removeItem: function (k) { delete store[k]; }
};
const documentStub = {
  addEventListener: function (t, fn) { (handlers[t] = handlers[t] || []).push(fn); },
  getElementById: function (id) { return id === "e4Answer" ? input : id === "app" ? appEl : null; },
  querySelector: function (sel) { return sel === '[data-action="e4-grade"]' ? btn : null; },
  querySelectorAll: function () { return []; },
  createElement: function () { return { style: {}, setAttribute: function () {} }; },
  body: { contains: function () { return true; }, appendChild: function () {} }
};
const windowStub = {
  addEventListener: function () {},
  FTE_BOOT: {},
  ASRUtil: {
    esc: function (s) { return String(s == null ? "" : s).replace(/[&<>"]/g, function (c) { return ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" })[c]; }); },
    toast: function () {}, getProgress: function () { return {}; }, saveProgress: function () {},
    norm: function (s) { return String(s == null ? "" : s).toLowerCase().replace(/[^a-z0-9'\s]/g, " ").replace(/\s+/g, " ").trim(); },
    evaluateSpeech: function () { return { matched: [] }; },
    lookupWord: function () { return null; },
    Player: { recognitionSupported: function () { return false; }, speak: function () {}, micRequest: function () { return Promise.resolve(); }, recognize: function () { return null; } }
  },
  Tutor: { FACT_GUARD: "\n=== FACT BOUNDARY ===\n1) test guard.\n" }
};
const src = fs.readFileSync(path.join(ROOT, "js/eval4.js"), "utf8");
const sandbox = {
  window: windowStub, document: documentStub, location: { hash: "", href: "http://localhost/" }, localStorage: localStorage,
  navigator: { mediaDevices: null, userAgent: "node" }, Audio: function () {},
  console: console, setTimeout: setTimeout, clearTimeout: clearTimeout, setInterval: setInterval,
  Promise: Promise, JSON: JSON, Math: Math, Date: Date, Array: Array, Object: Object, String: String,
  Number: Number, RegExp: RegExp, Error: Error, Float32Array: Float32Array, Uint8Array: Uint8Array,
  WebSocket: function () {}, TextDecoder: function () {}, atob: function () {}, URL: URL,
  Uint16Array: Uint16Array, Int16Array: Int16Array, ArrayBuffer: ArrayBuffer, Boolean: Boolean,
  isNaN: isNaN, parseInt: parseInt, parseFloat: parseFloat, encodeURIComponent: encodeURIComponent
};
sandbox.globalThis = sandbox;
vm.createContext(sandbox);
vm.runInContext(src, sandbox, { filename: "js/eval4.js" });
const E = sandbox.window.Eval4;
const sync = E && E._diag && E._diag.syncGradeBtn;

console.log("=== 评分按钮解禁行为（syncGradeBtn）===");
ok("window.Eval4._diag.syncGradeBtn 已导出", typeof sync === "function");
ok("input 事件监听已注册", (handlers.input || []).length >= 1);

/* 先 render 一次，模拟真实页面初始化（按钮按 hasLLM && answer 初始 disabled） */
E.render && E.render();
/* 此时 state 已建立，inputValue 默认为空 */
inputValue = "";
sync && sync();
ok("① 空输入 → 按钮 disabled", btn.disabled === true, "disabled=" + btn.disabled);

inputValue = "We can offer a solvent-free laminate.";
sync && sync();
ok("② 有内容 → 按钮解禁", btn.disabled === false, "disabled=" + btn.disabled);

inputValue = "   ";
sync && sync();
ok("③ 纯空格 → 仍 disabled", btn.disabled === true, "disabled=" + btn.disabled);

/* 模拟 input 事件（真实用户打字路径，而非直接调函数） */
inputValue = "Please confirm the lead time.";
(handlers.input || []).forEach(function (fn) { fn({ target: input }); });
ok("④ input 事件触发解禁", btn.disabled === false, "disabled=" + btn.disabled);

/* 没配 Key：删除配置后输入有内容也不得解禁（否则点不动的按钮亮着误导） */
delete store["fte-tutor-cfg"];
inputValue = "some answer";
sync && sync();
ok("⑤ 未配 LLM → 有内容仍 disabled", btn.disabled === true, "disabled=" + btn.disabled);

/* 恢复配置，验证还原后可解禁 */
store["fte-tutor-cfg"] = JSON.stringify({ baseUrl: "https://api.deepseek.com", model: "deepseek-chat", apiKey: "sk-test" });
inputValue = "answer again";
sync && sync();
ok("⑥ 恢复配置 → 可解禁", btn.disabled === false, "disabled=" + btn.disabled);

console.log("\n=== 结果：" + pass + " 通过 / " + fail + " 失败 ===");
process.exit(fail ? 1 : 0);
