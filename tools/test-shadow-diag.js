/* ============ 🎯 跟读逐词诊断 · 门禁（P0-2/P0-3，2026-11-24）============
   管什么（全部可判、无网络、无浏览器、无 Key）：
     ① acoustic.wordCheck 的判定方向：重音对/错、词尾擦音吞没、长元音过短、
        以及「不够一个词就不断言」的拒绝行为；
     ② phonemes.sentenceTips 的语调方向（一般疑问句升、特殊疑问句降、陈述句降）
        与句子风险清单（用音标，不靠猜拼写）；
     ③ eval4.shadowAssess 的**科学口径**：
        · 同一份录音复用——不再调 Player.recognize 让用户读第二遍；
        · Azure 25 个音素里第 6 个 /θ/ 读错 → 必须点名该词、该音素、带正确音标与口型；
        · 未配 Azure Key → 不许出现任何音素分（不给假分），必须给出「怎么才能拿到」的路径；
        · 声学统计只在 <details> 里（用户明确说音高曲线没用，但功能不能删）。
   写法遵循仓库风格：Node 直接跑、最小桩、断言行为与口径。 */
"use strict";

const fs = require("fs");
const vm = require("vm");
const path = require("path");

const ROOT = path.resolve(__dirname, "..");
let pass = 0, fail = 0;
function ok(msg, cond, extra) {
  if (cond) { pass++; console.log("✅ " + msg); }
  else { fail++; console.log("❌ " + msg + (extra ? " —— " + extra : "")); }
}

/* ---------------- 音频合成（纯数学，无外部依赖） ---------------- */
const SR = 16000;
function syllable(durSec, amp, f0) {
  const n = Math.round(durSec * SR), out = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const t = i / SR;
    const env = Math.min(1, t / 0.03) * Math.min(1, (durSec - t) / 0.03);
    let v = 0;
    for (let h = 1; h <= 6; h++) v += Math.sin(2 * Math.PI * f0 * h * t) / h;
    out[i] = amp * Math.max(0, env) * v * 0.25;
  }
  return out;
}
function silence(d) { return new Float32Array(Math.round(d * SR)); }
function noise(durSec, amp) {
  const n = Math.round(durSec * SR), out = new Float32Array(n);
  let seed = 12345;
  for (let i = 0; i < n; i++) { seed = (seed * 1103515245 + 12345) & 0x7fffffff; out[i] = ((seed / 0x7fffffff) * 2 - 1) * amp; }
  return out;
}
function concat(parts) {
  const n = parts.reduce((a, p) => a + p.length, 0), out = new Float32Array(n);
  let o = 0; parts.forEach((p) => { out.set(p, o); o += p.length; });
  return out;
}

/* ---------------- 载入被检查的三个真实文件（不复制实现） ---------------- */
global.window = { addEventListener: function () {} };
const load = (rel) => vm.runInThisContext(fs.readFileSync(path.join(ROOT, rel), "utf8"), { filename: path.join(ROOT, rel) });
vm.runInThisContext("var navigator={mediaDevices:null,userAgent:'node'};var document={addEventListener:function(){},querySelector:function(){return null},querySelectorAll:function(){return []},createElement:function(){return {style:{},setAttribute:function(){}}}};var location={hash:'',href:'http://localhost/'};var localStorage={getItem:function(){return null},setItem:function(){},removeItem:function(){}};var Audio=function(){this.play=function(){return Promise.resolve()};this.pause=function(){}};");
load("js/data.js");
["data-ocean.js", "data-ops.js", "data-incoterms.js", "data-settle.js", "data-mistakes.js", "data-risk.js",
  "data-deep.js", "data-meeting.js", "data-dialogues2.js", "data-mnemonic.js", "data-cando.js", "data-glossary.js"]
  .forEach((f) => { try { load("js/" + f); } catch (e) { /* 数据文件之间有加载顺序，缺一个不影响本门禁 */ } });
load("js/score.js");
load("js/storage-keys.js");
load("js/acoustic.js");
load("js/phonemes.js");

/* app.js / player.js 太重，这里给 eval4 需要的最小桩：ASRUtil + Player + LLM */
const A = global.window.Acoustic;
const P = global.window.Phonemes;

/* ---------------- ① wordCheck：判定方向 ---------------- */
console.log("=== ① 单词级离线判定（acoustic.wordCheck）===");

ok("工具：IPA 音节数 /kəmˈpaʊnd/=2、/ˌlæmɪˈneɪʃn/=3",
  A.countVowels("/kəmˈpaʊnd/") === 2 && A.countVowels("/ˌlæmɪˈneɪʃn/") === 3);
ok("工具：重音位置 /ˈkɑːntrækt/=0、/kənˈtrækt/=1、/ˌlæmɪˈneɪʃn/=2",
  A.stressIndex("/ˈkɑːntrækt/") === 0 && A.stressIndex("/kənˈtrækt/") === 1 && A.stressIndex("/ˌlæmɪˈneɪʃn/") === 2);
ok("工具：无重音标记不猜（/fɪlm/ → null）", A.stressIndex("/fɪlm/") === null);
ok("工具：/fɪlm/ 以辅音收尾、/ˈvaɪtəmɪn/ 也是", A.endsWithConsonant("/fɪlm/") && A.endsWithConsonant("/ˈvaɪtəmɪn/"));

const correctStress = concat([silence(0.15), syllable(0.18, 0.25, 130), silence(0.09), syllable(0.26, 0.85, 150), silence(0.2)]);
const wrongStress = concat([silence(0.15), syllable(0.26, 0.9, 155), silence(0.09), syllable(0.18, 0.22, 120), silence(0.2)]);
const r1 = A.wordCheck(correctStress, SR, "/kəmˈpaʊnd/");
const r2 = A.wordCheck(wrongStress, SR, "/kəmˈpaʊnd/");
ok("重音读对 → 不报重音错，且音节数 2",
  !r1.findings.some((f) => f.kind === "stress") && r1.measured.syllables === 2 && r1.expected.syllables === 2);
ok("重音读错 → 报 stress，且指出「应在第 2 音节」",
  r2.findings.some((f) => f.kind === "stress" && /第 2 个音节/.test(f.msg)),
  JSON.stringify(r2.findings.map((f) => f.msg)));

const swallowZ = concat([silence(0.12), syllable(0.16, 0.7, 120), silence(0.06), syllable(0.16, 0.6, 118), silence(0.2)]);
const sayZ = concat([silence(0.12), syllable(0.16, 0.7, 120), silence(0.06), syllable(0.14, 0.6, 118), noise(0.12, 0.18), silence(0.2)]);
const r3 = A.wordCheck(swallowZ, SR, "/ˈkʌstəmz/");
const r4 = A.wordCheck(sayZ, SR, "/ˈkʌstəmz/");
ok("词尾 /z/ 没发出来 → 报 tail，且点名 /z/",
  r3.findings.some((f) => f.kind === "tail" && f.sym === "/z/"), JSON.stringify(r3.findings));
ok("词尾 /z/ 发出 → 不报 tail", !r4.findings.some((f) => f.kind === "tail"));

/* 长元音太短：/liːd/ 读成 60ms 的短段 */
const shortVowel = concat([silence(0.12), syllable(0.06, 0.6, 120), silence(0.06), syllable(0.06, 0.5, 120), silence(0.2)]);
const r5 = A.wordCheck(shortVowel, SR, "/liːd/");
ok("长元音段 <90ms → 报 vowel（别读成短音）", r5.findings.some((f) => f.kind === "vowel"));

const quiet = concat([silence(0.2)]);
const r6 = A.wordCheck(quiet, SR, "/fɪlm/");
ok("整段几乎无声 → 拒绝判定（ok:false，不编结论）", r6.ok === false);
ok("太短的音频 → 拒绝判定", A.wordCheck(new Float32Array(100), SR, "/fɪlm/").ok === false);
ok("判定文案带「参考」口径，不给百分制分数",
  r2.conf.indexOf("参考") >= 0 && !/\d+\s*分/.test(JSON.stringify(r2.findings)));

/* ---------------- ② 句子级：风险清单 + 语调方向 ---------------- */
console.log("\n=== ② 句子级清单（phonemes.sentenceTips）===");
const tip1 = P.sentenceTips("Could you confirm the customs terms?");
const tip2 = P.sentenceTips("What is your best price?");
const tip3 = P.sentenceTips("We need to check the film thickness and the peel strength before shipment.");
ok("一般疑问句（Could you…）→ 句尾上升", tip1.tone.dir === "rise", tip1.tone.dir);
ok("特殊疑问句（What…）→ 句尾下降", tip2.tone.dir === "fall", tip2.tone.dir);
ok("陈述句 → 句尾下降", tip3.tone.dir === "fall", tip3.tone.dir);
const riskWords = tip3.risks.map((r) => r.word.toLowerCase());
ok("供应链句子命中 thickness / peel strength / film", ["thickness", "peel strength", "film"].every((w) => riskWords.indexOf(w) >= 0), riskWords.join(","));
ok("风险项带「正确读法」（音标 + 口型要点 + 会出什么事）",
  tip3.risks.every((r) => r.tip && r.risk) && tip3.risks.some((r) => /^\/.*\/$/.test(r.ipa)));
ok("风险项来自站内词库（音标不是猜拼写出来的）", tip3.risks.some((r) => r.word === "thickness" && r.ipa.indexOf("θ") >= 0));
/* E-5 连字符归一：句子里无连字符写法（scale up / solvent based）也要命中词库的连字符词（scale-up / solvent-based） */
const tipHy = P.sentenceTips("We will plan the scale up and check the solvent based adhesive spec.");
ok("无连字符 scale up 命中词库 scale-up（连字符归一）",
  tipHy.risks.some((r) => r.word === "scale-up"), tipHy.risks.map((r) => r.word).join(","));
ok("无连字符 solvent based adhesive 命中词库 solvent-based adhesive（连字符归一）",
  tipHy.risks.some((r) => r.word === "solvent-based adhesive"), tipHy.risks.map((r) => r.word).join(","));

/* ---------------- ③ shadowAssess：同一份录音 + Azure 音素级 + 不给假分 ---------------- */
console.log("\n=== ③ shadowAssess 编排（eval4.js）===");

/* 最小 ASRUtil / Player 桩：这里只验证「不去调 recognize / 不需要用户重读」 */
const progress = { azureKey: "", azureRegion: "", azurePA: true };
global.window.ASRUtil = {
  esc: (s) => String(s == null ? "" : s).replace(/[&<>"]/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;" }[c])),
  toast: function () {},
  getProgress: function () { return progress; },
  saveProgress: function () {}
};
let recognizeCalls = 0;
/* eval4.js 通过 U().Player 取 Player，所以桩必须挂在 ASRUtil.Player 上 */
global.window.ASRUtil.Player = {
  decodeMonoPcm: function () {
    return Promise.resolve({ pcm: concat([silence(0.12), syllable(0.2, 0.7, 140), silence(0.06), syllable(0.18, 0.5, 120), silence(0.2)]), sr: SR, duration: 0.78 });
  },
  recognize: function () { recognizeCalls++; return null; },
  speak: function () {},
  micRequest: function () { return Promise.resolve(); },
  recognitionSupported: function () { return false; },
  estimateSpeechMs: function () { return 1000; }
};
/* document 只需要 getElementById / querySelector 给容器与 canvas */
const boxes = {};
global.document.getElementById = function (id) { return boxes[id] || null; };
global.document.querySelector = function () { return null; };
global.window.AudioContext = function () {};

load("js/eval4.js");
const E = global.window.Eval4;
ok("window.Eval4.shadowAssess 已导出", typeof E.shadowAssess === "function");

/* 桩 Azure SDK：返回带 25 个音素、第 6 个 /θ/ 只得 20 分的响应 */
const THETA_JSON = {
  NBest: [{
    Words: [{
      Word: "thickness",
      PronunciationAssessment: { AccuracyScore: 62, ErrorType: "Mispronunciation" },
      Phonemes: [
        { Phoneme: "θ", PronunciationAssessment: { AccuracyScore: 20 } },
        { Phoneme: "ɪ", PronunciationAssessment: { AccuracyScore: 95 } },
        { Phoneme: "k", PronunciationAssessment: { AccuracyScore: 90 } },
        { Phoneme: "n", PronunciationAssessment: { AccuracyScore: 88 } },
        { Phoneme: "ə", PronunciationAssessment: { AccuracyScore: 85 } },
        { Phoneme: "s", PronunciationAssessment: { AccuracyScore: 93 } }
      ]
    }],
    PronunciationAssessment: { PronScore: 62, AccuracyScore: 58, FluencyScore: 80, CompletenessScore: 100 }
  }]
};
const fakeSDK = {
  SpeechConfig: { fromSubscription: () => ({ speechRecognitionLanguage: "" }) },
  AudioStreamFormat: { getWaveFormatPCM: () => ({}) },
  AudioInputStream: { createPushStream: () => ({ write: function () {}, close: function () {} }) },
  AudioConfig: { fromStreamInput: () => ({}) },
  PronunciationAssessmentConfig: function () { this.applyTo = function () {}; },
  PronunciationAssessmentGradingSystem: { HundredMark: 100 },
  PronunciationAssessmentGranularity: { PhonemeLevel: 1 },
  SpeechRecognizer: function () {
    this.recognizeOnceAsync = function (onOk) {
      onOk({ properties: { getProperty: () => JSON.stringify(THETA_JSON) } });
    };
    this.close = function () {};
  },
  PropertyId: { SpeechServiceResponse_JsonResult: "json" }
};

function runShadow(text, azureOn) {
  progress.azureKey = azureOn ? "fake-key" : "";
  progress.azureRegion = azureOn ? "eastasia" : "";
  E._diag._reset();
  global.window.SpeechSDK = fakeSDK;
  const box = { hidden: true, innerHTML: "" };
  boxes.shadowDiag = box;
  return E.shadowAssess({ text: text, url: "blob:fake", container: box }).then((r) => ({ r: r, html: box.innerHTML }));
}

(async function () {
  /* ③-a 配了 Azure：必须点名 /θ/，并给正确音标与口型 */
  const azRun = await runShadow("thickness", true);
  ok("配了 Azure → 引擎走 azure", azRun.r.engine === "azure", azRun.r.engine);
  ok("逐词结果里点名读错的词 thickness 与最弱音素 /θ/",
    azRun.html.indexOf("thickness") >= 0 && azRun.html.indexOf("θ") >= 0);
  ok("给出「正确读法」：带站内音标 /ˈθɪknəs/ 与口型要点（舌尖…齿）",
    /ˈθɪknəs|θɪknəs/.test(azRun.html) && /齿/.test(azRun.html));
  ok("音素分与词分渲染出来（20 分那个音素被标红）",
    azRun.html.indexOf("20") >= 0 && /az-p bad/.test(azRun.html));
  ok("同一份录音：整个过程没有调用 Player.recognize（不用读第二遍）", recognizeCalls === 0, "recognize 调用 " + recognizeCalls + " 次");

  /* E-9：结局字段区分「没配 Key」与「配了 Key 但在线失败」——单看 engine 都是 offline */
  ok("E-9 在线成功：attempted=azure / used=azure / 无 error",
    azRun.r.engineAttempted === "azure" && azRun.r.engineUsed === "azure" && !azRun.r.error,
    JSON.stringify({ a: azRun.r.engineAttempted, u: azRun.r.engineUsed, e: azRun.r.error }));

  /* ③-b 没配 Azure：不许出现音素分，必须给可行路径 */
  const offRun = await runShadow("thickness", false);
  ok("没配 Azure → 引擎走 offline", offRun.r.engine === "offline", offRun.r.engine);
  ok("E-9 没配 Key：attempted=null / used=offline（根本没打算走在线）",
    offRun.r.engineAttempted === null && offRun.r.engineUsed === "offline" && !offRun.r.error,
    JSON.stringify({ a: offRun.r.engineAttempted, u: offRun.r.engineUsed, e: offRun.r.error }));

  /* ③-b2 配了 Azure 但在线解析失败：engine 仍=offline，但 attempted=azure 且带 error */
  await (function () {
    progress.azureKey = "fake-key"; progress.azureRegion = "eastasia";
    E._diag._reset();
    const badSDK = Object.assign({}, fakeSDK, {
      SpeechRecognizer: function () {
        this.recognizeOnceAsync = function (onOk) {
          onOk({ properties: { getProperty: () => "{bad json" } });  /* 触发 azureFromPcm 的解析失败 → reject */
        };
        this.close = function () {};
      }
    });
    global.window.SpeechSDK = badSDK;
    const box = { hidden: true, innerHTML: "" };
    boxes.shadowDiag = box;
    return E.shadowAssess({ text: "thickness", url: "blob:fake", container: box }).then((r) => {
      ok("E-9 在线失败：engine=offline 但 attempted=azure / used=offline / 带 error（区别于没配 Key）",
        r.engine === "offline" && r.engineAttempted === "azure" && r.engineUsed === "offline" && !!r.error,
        JSON.stringify({ e: r.engine, a: r.engineAttempted, u: r.engineUsed, err: r.error }));
      ok("E-9 在线失败：结果页接披露出口（data-ai-disclosure）",
        /data-ai-disclosure/.test(box.innerHTML));
      /* 还原 SDK 供后续纯函数测试 */
      global.window.SpeechSDK = fakeSDK;
    });
  })();
  ok("没配 Azure → 不出现 Azure 音素分表（不给假分）", offRun.html.indexOf("az-scores") < 0);
  ok("没配 Azure → 明确给出开启路径（在线评测引擎 / wav2vec2）",
    /在线评测引擎|Azure|讯飞/.test(offRun.html) && /wav2vec2|音素级深度诊断/.test(offRun.html));
  ok("离线模式仍给单词判定（thickness 的音节/重音项）", /这个词的判定/.test(offRun.html));

  /* ③-c 声学统计被折叠，不是主输出 */
  ok("音高统计收进 <details>（用户说没用，但功能不删）",
    /<details class="sd-more">/.test(offRun.html) && /声学统计/.test(offRun.html));
  ok("主标题是「哪里读得不对」而不是「音高曲线」",
    /这个词哪里读得不对/.test(offRun.html) && offRun.html.indexOf("你的音高曲线") < 0);

  /* ③-d 纯函数：解析 / 口型映射 */
  const parsed = E._diag.parseAzFull("thickness", THETA_JSON);
  ok("parseAzFull 解析出逐词 + 逐音素 + 错误类型",
    parsed.words[0].word === "thickness" && parsed.words[0].phonemes.length === 6 &&
    parsed.words[0].phonemes[0].sym === "θ" && parsed.words[0].phonemes[0].acc === 20 &&
    parsed.words[0].err === "Mispronunciation");
  ok("parseAzFull 句级分：总分/音素准确率/流利度/完整度",
    parsed.score === 62 && parsed.acc === 58 && parsed.flu === 80 && parsed.comp === 100);
  const tip = E._diag.tipForPhoneme("θ");
  ok("音素 → 站内高危音口型要点（/θ/ 有 tip 与 risk）", !!tip && /齿/.test(tip.tip) && !!tip.risk);
  ok("未知音素不编要点（返回 null）", E._diag.tipForPhoneme("ʐ") === null);
  const p16 = E._diag.pcm16k(new Float32Array([1, -1, 0.5, -0.5]), 16000);
  ok("PCM 转换：-1 → -32768、1 → 32767（Azure 推流要 16bit）",
    p16[0] === 32767 && p16[1] === -32768 && p16[2] === 16383);

  console.log("\n=== 结果：" + pass + " 通过 / " + fail + " 失败 ===");
  process.exit(fail ? 1 : 0);
})();
