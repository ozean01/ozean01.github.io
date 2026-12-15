#!/usr/bin/env node
/* ============ 🎤 录音分片不丢 · 门禁（2026-12-15 用户反馈「还没修复彻底」）============
   由来：v1.44.6 改 stopRecording 时先 `chunks = []` 再 `rec.stop()`，而 ondataavailable
   回调写的是外层 `chunks` 变量 → 最后（也是唯一）一块分片推进被清空的新数组，
   recChunks 快照为空 → 录音 blob 恒 0 字节 → decodeMonoPcm 返回 null → 逐词诊断
   判「录音解码失败」，在线 Azure/讯飞评测因此永远没启动（配置其实没问题）。
   本门禁用假 MediaRecorder 加载真实 js/player.js，断言：
     ① startRecording→stopRecording 产出的 blob 包含停止时 dataavailable 的分片（非空）；
     ② 连续两次录音各自独立，第二段不混入第一段分片、第一段不丢。
   零依赖、无网络、无浏览器。 */
"use strict";
const fs = require("fs"), vm = require("vm"), path = require("path");
const ROOT = path.resolve(__dirname, "..");
const SRC = fs.readFileSync(path.join(ROOT, "js", "player.js"), "utf8");
let pass = 0, fail = 0;
function ok(msg, cond, extra) { if (cond) { pass++; console.log("✅ " + msg); } else { fail++; console.log("❌ " + msg + (extra ? " —— " + extra : "")); } }

function makeEnv() {
  const recs = [], blobs = [];
  function FakeMR(stream) {
    this.stream = stream; this.state = "inactive"; this.mimeType = "audio/webm;codecs=opus";
    recs.push(this);
  }
  FakeMR.prototype.start = function () { this.state = "recording"; };
  FakeMR.prototype.stop = function () {
    this.state = "inactive";
    if (this.ondataavailable) this.ondataavailable({ data: { size: 5, tag: this._tag || ("r" + recs.length) } });
    if (this.onstop) this.onstop();
  };
  function FakeBlob(parts, opts) { this.parts = parts || []; this.type = (opts && opts.type) || ""; this.size = this.parts.reduce(function (a, p) { return a + (p.size || 0); }, 0); blobs.push(this); }
  const stream = { getTracks: function () { return [{ stop: function () {} }]; } };
  const sandbox = {
    console, Promise: Promise, setTimeout: setTimeout, clearTimeout: clearTimeout, setInterval: setInterval, clearInterval: clearInterval,
    navigator: { mediaDevices: { getUserMedia: function () { return Promise.resolve(stream); } } },
    MediaRecorder: FakeMR, Blob: FakeBlob, URL: { createObjectURL: function (b) { return "blob:fake-" + blobs.indexOf(b); } },
    Audio: function () {}, AudioContext: undefined
  };
  sandbox.window = sandbox;
  sandbox.window.Player = {};
  vm.createContext(sandbox);
  vm.runInContext(SRC, sandbox, { filename: "js/player.js" });
  return { sandbox, Player: sandbox.window.Player, recs: recs, blobs: blobs };
}

(async function () {
  console.log("=== 录音分片与 stopRecording ===");
  const env = makeEnv();
  const P = env.Player;
  ok("Player.startRecording / stopRecording / canRecord 可用",
    typeof P.startRecording === "function" && typeof P.stopRecording === "function" && typeof P.canRecord === "function");

  await P.startRecording({});
  const url1 = await P.stopRecording();
  const b1 = env.blobs[env.blobs.length - 1];
  ok("① 第一次录音 blob 非空（停止时的 dataavailable 没被 chunks=[] 吞掉）",
    !!url1 && !!b1 && b1.size > 0 && b1.parts.length === 1, "size=" + (b1 && b1.size) + " parts=" + (b1 && b1.parts.length));

  await P.startRecording({});
  const url2 = await P.stopRecording();
  const b2 = env.blobs[env.blobs.length - 1];
  ok("② 第二次录音独立且非空，不混入第一段分片",
    !!url2 && url1 !== url2 && !!b2 && b2.size > 0 && b2.parts.length === 1 && b2.parts[0] !== b1.parts[0],
    "size=" + (b2 && b2.size) + " parts=" + (b2 && b2.parts.length));

  console.log("\n=== 结果：" + pass + " 通过 / " + fail + " 失败 ===");
  process.exit(fail ? 1 : 0);
})().catch(function (e) { console.error("HARNESS FAIL", e); process.exit(1); });
