#!/usr/bin/env node
/* E-8 真人录音校准脚本（只读，不改任何源码；跑完给参数建议）。
   用法：node tools/calibrate-wordcheck.js
   流程：
     1) 扫描 docs/audio-calibration/ 下的 wav/m4a/mp3；
     2) 用 Python(soundfile+scipy) 解码成 16k mono Float32 PCM（临时文件，跑完删）；
     3) 加载 js/acoustic.js 的 wordCheck，对每条录音拿 measured 与 IPA 期望值对照；
     4) 在阈值网格上扫 18%/60ms：把源码里的 0.18 / 0.06 替换为候选值生成临时模块，
        找真人录音上「误报（读对却报错）最少、且不漏报」的组合。
   依赖：Python + soundfile + scipy（本机已具备）。没有录音时给出明确提示后退出。 */
"use strict";
const fs = require("fs");
const path = require("path");
const vm = require("vm");
const os = require("os");
const cp = require("child_process");

const ROOT = path.join(__dirname, "..");
const CAL_DIR = path.join(ROOT, "docs", "audio-calibration");
const ACOUSTIC = path.join(ROOT, "js", "acoustic.js");
/* Python 解析：优先固定路径，回退 PATH 里的 python / python3（换机器也能跑） */
function findPython() {
  const known = "C:\\Users\\Raymond\\AppData\\Local\\Programs\\Python\\Python314\\python.exe";
  if (fs.existsSync(known)) return known;
  for (const cmd of ["python", "python3"]) {
    try { const r = cp.spawnSync(cmd, ["--version"], { encoding: "utf8" }); if (r.status === 0) return cmd; } catch (e) {}
  }
  fail("找不到 Python（需 soundfile + scipy）。请先安装或用上面 known 路径。");
}
const PY = findPython();
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), "fte-cal-"));

/* 文件名 → { word, ipa }（与 README 表一致；IPA 为词库原值） */
const WORDS = {
  "thickness":      { word: "thickness",      ipa: "/ˈθɪknəs/" },
  "scale-up":       { word: "scale-up",       ipa: "/skeɪl ʌp/" },
  "lead-time":      { word: "lead time",      ipa: "/ˈliːd taɪm/" },
  "solvent-based":  { word: "solvent-based",  ipa: "/ˈsɑːlvənt beɪst/" },
  "lamination":     { word: "lamination",     ipa: "/ˌlæmɪˈneɪʃn/" },
  "delamination":   { word: "delamination",   ipa: "/diːˌlæmɪˈneɪʃn/" },
  "gusset":         { word: "gusset",         ipa: "/ˈɡʌsɪt/" },
  "micron":         { word: "micron",         ipa: "/ˈmaɪkrɑːn/" },
  "film":           { word: "film",           ipa: "/fɪlm/" },
  "adhesive":       { word: "adhesive",       ipa: "/ədˈhiːsɪv/" }
};
const SR = 16000;

function fail(msg) { console.error("❌ " + msg); process.exit(1); }

/* 解码音频 → 16k mono Float32，写进 TMP/<base>.raw（小端 float32）。返回 {raw, sr=16000} */
function decodeToRaw(file, base) {
  const py = [
    "import soundfile as sf, numpy as np, sys",
    "x, sr = sf.read(sys.argv[1], always_2d=True)",
    "x = x.mean(axis=1).astype('float32')",
    "if sr != 16000:",
    "    n = int(round(len(x)*16000.0/sr))",
    "    x = np.interp(np.linspace(0, len(x)-1, n), np.arange(len(x)), x).astype('float32')",
    "x.tofile(sys.argv[2])",
    "print(len(x))"
  ].join("\n");
  const script = path.join(TMP, "decode.py");
  fs.writeFileSync(script, py, "utf8");
  const raw = path.join(TMP, base + ".raw");
  const out = cp.execFileSync(PY, [script, file, raw], { encoding: "utf8" }).trim();
  return { raw: raw, n: parseInt(out, 10) };
}

/* 加载 acoustic.js（可替换阈值常量）。返回 window.Acoustic */
function loadAcoustic(ratioStr, gapMs) {
  let src = fs.readFileSync(ACOUSTIC, "utf8");
  src = src.replace(/peak \* 0\.18/g, "peak * " + ratioStr);
  src = src.replace(/const MERGE_GAP = 0\.06;/g, "const MERGE_GAP = " + (gapMs / 1000) + ";");
  const ctx = { window: {}, Float32Array, Array, Math, console };
  vm.createContext(ctx);
  vm.runInContext(src, ctx, { filename: "acoustic-tuned.js" });
  return ctx.window.Acoustic;
}

/* 收集录音文件 */
if (!fs.existsSync(CAL_DIR)) fail("找不到目录 " + CAL_DIR + "，请先建目录并放录音");
const files = fs.readdirSync(CAL_DIR).filter(function (f) { return /\.(wav|m4a|mp3|flac|ogg)$/i.test(f); });
if (!files.length) {
  console.log("ℹ️ docs/audio-calibration/ 里还没有录音文件（wav/m4a/mp3/flac/ogg）。");
  console.log("   按 README.md 的清单录 10 个词放进来，再跑本脚本即可校准。");
  process.exit(0);
}

/* 解码所有录音 */
const samples = [];
files.forEach(function (f) {
  const base = f.replace(/\.[^.]+$/, "");
  const meta = WORDS[base] || WORDS[base.replace(/-\d+$/, "")];
  if (!meta) { console.log("⚠️ 跳过未登记文件：" + f + "（文件名不在 README 清单里）"); return; }
  try {
    const d = decodeToRaw(path.join(CAL_DIR, f), base);
    const pcm = new Float32Array(fs.readFileSync(d.raw).buffer, 0, d.n);
    samples.push({ file: f, meta: meta, pcm: pcm });
    console.log("✓ " + f + " → " + meta.word + " (" + d.n + " 样本)");
  } catch (e) { console.log("⚠️ 解码失败 " + f + "：" + String(e.message || e).slice(0, 120)); }
});
if (!samples.length) fail("没有可用录音（解码全部失败）");

/* 单组阈值：统计误报/漏报 */
function evaluate(ratioStr, gapMs) {
  const A = loadAcoustic(ratioStr, gapMs);
  let fp = 0, fn = 0, ok = 0;
  const detail = [];
  samples.forEach(function (s) {
    const r = A.wordCheck(s.pcm, SR, s.meta.ipa);
    if (!r.ok) { detail.push({ file: s.file, note: "too-short/silence" }); return; }
    const expSyl = r.expected.syllables, gotSyl = r.measured.syllables;
    const sylOK = expSyl === gotSyl;
    const stressOK = r.expected.stress == null || r.measured.stress == null || r.expected.stress === r.measured.stress;
    /* 真人按标准读法录：音节数或重音位置不符都算「误报」（读对了却报错）。
       音节数是这次要校准的核心；重音只作参考，权重单列，不掩盖音节结论。 */
    if (sylOK) ok++; else fp++;
    detail.push({ file: s.file, expSyl: expSyl, gotSyl: gotSyl, expStress: r.expected.stress, gotStress: r.measured.stress, sylOK: sylOK, stressOK: stressOK });
  });
  return { ratio: ratioStr, gap: gapMs, ok: ok, fp: fp, fn: fn, n: samples.length, detail: detail };
}

/* 网格扫描 */
const RATIOS = ["0.10", "0.14", "0.18", "0.22", "0.26"];
const GAPS = [40, 60, 80, 100];
const results = [];
RATIOS.forEach(function (r) { GAPS.forEach(function (g) { results.push(evaluate(r, g)); }); });
results.sort(function (a, b) { return (b.ok - a.ok) || (a.fp - b.fp) || (a.gap - b.gap); });

console.log("\n=== 阈值网格扫描（按吻合数降序）===");
console.log("ratio | gap(ms) | 吻合 | 音节误报 | 样本");
results.forEach(function (r) {
  console.log("  " + r.ratio + " |   " + String(r.gap).padStart(3) + "    |  " + r.ok + "/" + r.n + "  |    " + r.fp + "     | " + (r.ratio === "0.18" && r.gap === 60 ? "← 当前" : ""));
});

const best = results[0];
console.log("\n=== 逐条明细（当前 0.18 / 60ms）===");
evaluate("0.18", 60).detail.forEach(function (d) {
  console.log("  " + d.file.padEnd(24) + " 音节 " + d.expSyl + "→" + (d.gotSyl == null ? "?" : d.gotSyl) +
    "  重音 " + d.expStress + "→" + d.gotStress + (d.sylOK ? "  ✓" : "  ✗"));
});

console.log("\n=== 建议 ===");
console.log("真人录音 " + samples.length + " 条，最佳组合：ratio=" + best.ratio + " / gap=" + best.gap + "ms（吻合 " + best.ok + "/" + best.n + "）。");
console.log("若最佳与当前 0.18/60ms 一致或差距在 1 条以内，维持现值不动；差距明显再改 acoustic.js 并加门禁断言。");

/* 清理临时文件 */
try { fs.rmSync(TMP, { recursive: true, force: true }); } catch (e) {}
