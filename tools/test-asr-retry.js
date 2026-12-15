#!/usr/bin/env node
/* ============ 语音识别重试回调 · 门禁（2026-12-15 跟读评分回归修复）============
   由来：v1.44.6 给 player.js 的 recognize 加了 no-speech/network 自动重试，
   但把 retrying=true 放进 try 里。rec.start() 在 error 回调里重启实例常抛
   InvalidStateError（Chrome），标志因此没置位、错误被吞，紧随其后的 onend
   带着空文本出分 → 调用方只看到「没有识别到语音」，跟读 🎯 评分像坏了一样。

   本门禁用最小 SpeechRecognition 桩加载真实 js/player.js，断言：
     ① 重试 start() 抛错 → 必须走 onError（告知原因），且不得用空文本误出分；
     ② 重试成功 → error 那次的 onend 被吞、重试那次的结果正常出分；
     ③ 不可重试的错误（如 not-allowed）直接 onError，不误吞。
   零依赖、无网络、无浏览器。 */
"use strict";
const fs = require("fs"), vm = require("vm"), path = require("path");
const ROOT = path.resolve(__dirname, "..");
let pass = 0, fail = 0;
function ok(msg, cond, extra) { if (cond) { pass++; console.log("✅ " + msg); } else { fail++; console.log("❌ " + msg + (extra ? " —— " + extra : "")); } }

const SRC = fs.readFileSync(path.join(ROOT, "js/player.js"), "utf8");
function run(secondStartThrows, errCode) {
  let startCount = 0, rec = null;
  const SR = function () {
    const s = { lang: "", interimResults: false, maxAlternatives: 1, continuous: false };
    s.start = function () { startCount++; if (secondStartThrows && startCount === 2) throw new Error("InvalidStateError"); };
    rec = s; return s;
  };
  const sandbox = { window: { SpeechRecognition: SR }, setTimeout: setTimeout, clearTimeout: clearTimeout };
  sandbox.window.window = sandbox.window;
  vm.createContext(sandbox);
  vm.runInContext(SRC, sandbox, { filename: "js/player.js" });
  const ended = [], errors = [];
  sandbox.window.Player.recognize({ lang: "en-US", onEnd: function (t) { ended.push(t); }, onError: function (e) { errors.push(String(e && e.message || e)); } });
  rec.onerror({ error: errCode });
  rec.onend();  // error 后浏览器必发的 end
  return { startCount, ended, errors, rec };
}

console.log("=== 语音识别重试回调行为 ===");
const a = run(true, "no-speech");
ok("① 重试 start() 抛错 → 报 onError，不用空文本出分",
  a.errors.length === 1 && /InvalidStateError/.test(a.errors[0]) && a.ended.length === 0,
  JSON.stringify({ errors: a.errors, ended: a.ended }));

const b = run(false, "no-speech");
b.rec.onresult({ results: [{ "0": { transcript: "hello world" }, isFinal: true }] });
b.rec.onend();
ok("② 重试成功 → error 的 end 被吞、重试结果正常出分",
  b.errors.length === 0 && b.ended.length === 1 && b.ended[0] === "hello world",
  JSON.stringify({ errors: b.errors, ended: b.ended }));

const c = run(false, "not-allowed");
ok("③ 不可重试错误直接 onError、不误出分",
  c.startCount === 1 && c.errors.length === 1 && /not-allowed/.test(c.errors[0]) && c.ended.length === 0,
  JSON.stringify({ startCount: c.startCount, errors: c.errors, ended: c.ended }));

console.log("\n=== 结果：" + pass + " 通过 / " + fail + " 失败 ===");
process.exit(fail ? 1 : 0);
