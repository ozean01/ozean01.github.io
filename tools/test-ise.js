/* ============================================================================
   讯飞语音评测 ISE（第二评测引擎）门禁 · 2026-11-26
   ----------------------------------------------------------------------------
   为什么要有这个门禁：ISE 是「Azure 之外的第二套逐词/逐音素引擎」，它的输入是
   非结构化的 XML（base64 解出来的），分数口径与 Azure 完全不同（5 分制）。
   一旦解析写错，用户在设置页看到的是**假分数**——比不给分更糟。所以这里锁三件事：

   ① 解析口径：word@content / syll@syll_score / phone@content / dp_message
      - 音素分只能来自所在 syll 的 syll_score×20（phone 只有 gwpp 识别置信度，
        log 概率，冒充准确度就是造假）
      - dp_message≠0（漏读/增读/替换）必须判 0
      - 句级分 ×20 换百分制，且 reject（is_rejected=true）要能区分「无效录音」
   ② 安全：签名 URL 里绝不能出现 APISecret 原文（只发 HMAC 签名）
   ③ 接线：window.ISE 由 js/eval4.js 末尾导出（不再有独立 js/ise.js），
      eval4 的 iseFromPcm/hasXfyun 确实委托到它，且「没填凭据」时给的是可执行提示

   零依赖、无网络、无 Key：用 ~60 行最小 XML 桩替代 DOMParser（不装 jsdom）。
   ============================================================================ */
"use strict";
const fs = require("fs"), vm = require("vm"), path = require("path"), crypto = require("crypto");
const ROOT = path.join(__dirname, "..");

let pass = 0, fail = 0;
const ok = (m, c, extra) => { if (c) { pass++; console.log("✅ " + m); } else { fail++; console.log("❌ " + m + (extra ? "  ← " + extra : "")); } };

/* ---------- 最小 DOM 桩：只实现 parseXml 用到的三件事 ---------- */
function parseXML(xml) {
  const stack = [{ tag: "#root", attrs: {}, children: [], parent: null }];
  const re = /<(\/?)([A-Za-z_][\w.:-]*)((?:\s+[\w.:-]+\s*=\s*"[^"]*")*)\s*(\/?)>/g;
  let m;
  while ((m = re.exec(xml))) {
    const [, closing, tag, attrStr, selfClose] = m;
    if (closing) { if (stack.length > 1) stack.pop(); continue; }
    const attrs = {};
    (attrStr || "").replace(/([\w.:-]+)\s*=\s*"([^"]*)"/g, (_, k, v) => { attrs[k] = v.replace(/&amp;/g, "&").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"'); });
    const el = { tag, attrs, children: [], parent: stack[stack.length - 1] };
    el.getAttribute = (k) => (k in attrs ? attrs[k] : null);
    el.getElementsByTagName = function (t) {
      const out = [];
      (function walk(n) { n.children.forEach((c) => { if (c.tag === t) out.push(c); walk(c); }); })(el);
      return out;
    };
    stack[stack.length - 1].children.push(el);
    if (!selfClose) stack.push(el);
  }
  const root = stack[0];
  return {
    getElementsByTagName: function (t) {
      const out = [];
      (function walk(n) { n.children.forEach((c) => { if (c.tag === t) out.push(c); walk(c); }); })(root);
      return out;
    }
  };
}
function FakeDOMParser() {}
FakeDOMParser.prototype.parseFromString = function (s) {
  const doc = parseXML(String(s));
  /* parseXml 会检查 parsererror；桩里用真实 XML 解析，永远没有解析错误 */
  const orig = doc.getElementsByTagName;
  doc.getElementsByTagName = (t) => (t === "parsererror" ? [] : orig(t));
  return doc;
};

/* ---------- 载入 eval4.js（ISE 已并入其末尾） ---------- */
const store = {};
global.window = {
  addEventListener: function () {},
  crypto: {
    subtle: {
      importKey: (fmt, raw) => Promise.resolve({ raw: raw }),
      sign: (algo, key, data) => Promise.resolve(new Uint8Array(crypto.createHmac("sha256", key.raw).update(data).digest()))
    }
  },
  DOMParser: FakeDOMParser,
  localStorage: {
    getItem: (k) => (k in store ? store[k] : null),
    setItem: (k, v) => { store[k] = String(v); },
    removeItem: (k) => { delete store[k]; }
  },
  location: { hash: "", href: "http://localhost/", search: "", pathname: "/" },
  navigator: { userAgent: "node", mediaDevices: null, language: "zh-CN" },
  matchMedia: () => ({ matches: false, addEventListener: function () {}, addListener: function () {} }),
  getComputedStyle: () => ({ getPropertyValue: () => "" }),
  requestAnimationFrame: (f) => setTimeout(f, 0)
};
global.document = {
  addEventListener: function () {}, removeEventListener: function () {},
  getElementById: () => null, querySelector: () => null, querySelectorAll: () => [],
  createElement: () => ({ style: {}, classList: { add() {}, remove() {}, contains: () => false }, setAttribute: function () {}, appendChild: function () {} }),
  documentElement: { style: {}, setAttribute: function () {} },
  body: { appendChild: function () {}, classList: { add() {}, remove() {} } },
  head: { appendChild: function () {} }
};
global.DOMParser = FakeDOMParser;
/* node 的 global.navigator 在部分版本是只读 getter，用 defineProperty 覆盖 */
try {
  Object.defineProperty(global, "navigator", { value: global.window.navigator, configurable: true, writable: true });
} catch (e) { /* 已经是可写的就跳过 */ }
global.localStorage = global.window.localStorage;
global.location = global.window.location;

function load(rel) {
  const p = path.join(ROOT, rel);
  if (!fs.existsSync(p)) return false;
  try { vm.runInThisContext(fs.readFileSync(p, "utf8"), { filename: rel }); } catch (e) { /* 依赖缺失不算失败项 */ }
  return true;
}
load("js/acoustic.js");
load("js/phonemes.js");
load("js/parser.js");
load("js/score.js");
/* eval4 的 getProgress 走 ASRUtil；桩件给空进度（= 没配任何凭据，正是本门禁要测的分支） */
global.window.ASRUtil = global.window.ASRUtil || {
  esc: (s) => String(s == null ? "" : s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;"),
  toast: function () {},
  getProgress: function () { return { azureKey: "", azureRegion: "", xfyunAppId: "", xfyunApiKey: "", xfyunApiSecret: "", paEngine: "azure" }; },
  saveProgress: function () {},
  Player: null
};
load("js/eval4.js");

const I = global.window.ISE;
const E = global.window.Eval4;

/* ============ ① 独立脚本真的没有了 / 导出仍在 eval4.js ============ */
ok("js/ise.js 已并入 eval4.js（不再有独立脚本，省 1 个子资源）", !fs.existsSync(path.join(ROOT, "js", "ise.js")));
ok("window.ISE 由 eval4.js 导出（version/host/assess/signUrl/parseXml/toIpa/_t）",
  !!I && typeof I.assess === "function" && typeof I.signUrl === "function" && typeof I.parseXml === "function" &&
  typeof I.toIpa === "function" && !!I._t && !!I.version, I ? Object.keys(I).join(",") : "window.ISE 未导出");

/* ============ ② 解析口径：分只能来自 syll_score，不允许拿 gwpp 冒充 ============ */
const XML_OK = [
  "<xml_result><read_sentence><rec_paper><read_chapter total_score=\"4\" accuracy_score=\"3.5\" fluency_score=\"4.2\" integrity_score=\"5\">",
  "<sentence content=\"The thickness is 12 micron.\" seq=\"0\" begin=\"0\" end=\"4860\">",
  "<word content=\"The\" dp_message=\"0\"><syll syll_score=\"5\"><phone content=\"DH\" gwpp=\"-0.01\"/><phone content=\"IH\" gwpp=\"-0.02\"/></syll></word>",
  "<word content=\"thickness\" dp_message=\"0\"><syll syll_score=\"3\"><phone content=\"TH\" gwpp=\"-0.42\"/></syll>",
  "<syll syll_score=\"4\"><phone content=\"K\" gwpp=\"-0.10\"/></syll>",
  "<syll syll_score=\"4\"><phone content=\"N\" gwpp=\"-0.05\"/><phone content=\"EH\" gwpp=\"-0.06\"/><phone content=\"S\" gwpp=\"-0.03\"/></syll></word>",
  "<word content=\"is\" dp_message=\"0\"><syll syll_score=\"5\"><phone content=\"IH\" gwpp=\"-0.01\"/></syll></word>",
  "<word content=\"micron\" dp_message=\"0\"><syll syll_score=\"5\"><phone content=\"M\" gwpp=\"-0.02\"/></syll></word>",
  "</sentence></read_chapter></rec_paper></read_sentence></xml_result>"
].join("");

let R = null, RERR = null;
try { R = I.parseXml(XML_OK, "The thickness is 12 micron.", false); } catch (e) { RERR = e.message; }
ok("parseXml 能解析真实层级（xml_result>read_sentence>rec_paper>read_chapter>sentence>word>syll>phone）", !!R, RERR || "");
const thick = R && R.words && R.words.filter((w) => w.word === "thickness")[0];
ok("逐词：拿到 thickness 与它的 5 个音素（θ k n e s）",
  !!thick && thick.phonemes.length === 5, thick ? thick.phonemes.map((p) => p.sym).join("") : "无");
ok("ARPAbet → IPA：TH→θ / DH→ð / IH→ɪ / EH→e（与站内 HIGH_RISK 符号同一套）",
  !!thick && thick.phonemes[0].sym === "θ" && I.toIpa("DH") === "ð" && I.toIpa("IH") === "ɪ" && I.toIpa("EH") === "e",
  thick ? thick.phonemes.map((p) => p.sym).join("") : "");
ok("音素分 = 所在 syll 的 syll_score×20（3/5 → 60），**不是** gwpp 置信度换算",
  !!thick && thick.phonemes[0].acc === 60 && thick.phonemes[1].acc === 80,
  thick ? thick.phonemes.map((p) => p.sym + ":" + p.acc).join(" ") : "");
ok("句级分 ×20 换百分制（total 4/5 → 80，accuracy 3.5 → 70）", R && R.score === 80 && R.acc === 70,
  R ? "score=" + R.score + " acc=" + R.acc : "");
ok("口播句文本取 sentence@content（没有就用参考文本）", R && /thickness/.test(R.text), R ? R.text : "");
ok("引擎标记 xfyun + 与 Azure 同构的字段齐全（score/acc/flu/comp/words）",
  R && R.engine === "xfyun" && "score" in R && "acc" in R && "flu" in R && "comp" in R && Array.isArray(R.words));

/* dp_message≠0（读错/漏读）必须判 0 分 */
const XML_DP = '<rec_paper><read_chapter><sentence content="pouch"><word content="pouch" dp_message="2"><syll syll_score="5"><phone content="P" dp_message="1"/><phone content="AW" dp_message="0"/></syll></word></sentence></read_chapter></rec_paper>';
let RDP = null;
try { RDP = I.parseXml(XML_DP, "pouch", false); } catch (e) {}
ok("dp_message≠0 判读错：该音素 0 分、词标 Mispronunciation",
  !!RDP && RDP.words[0].phonemes[0].acc === 0 && RDP.words[0].err === "Mispronunciation",
  RDP ? JSON.stringify(RDP.words[0]) : "解析失败");

/* 被判无效（is_rejected） */
const XML_REJ = '<rec_paper><read_chapter is_rejected="true" reject_type="1"><sentence content="x"><word content="x" dp_message="0"><syll syll_score="5"><phone content="K" gwpp="-0.1"/></syll></word></sentence></read_chapter></rec_paper>';
let rejThrew = false, rejRes = null;
try { I.parseXml(XML_REJ, "x", false); } catch (e) { rejThrew = true; }
try { rejRes = I.parseXml(XML_REJ, "x", true); } catch (e) {}
ok("无效录音：默认抛「被判无效」提示（不当作 0 分结果展示）", rejThrew);
ok("设置页自检（allowReject）：不抛错，回 rejected:true 表示链路已通",
  !!rejRes && rejRes.rejected === true && rejRes.engine === "xfyun", rejRes ? JSON.stringify(rejRes) : "未返回");


/* ============ ⑤ 拾取口径（评测链关键）：sr 如实透传、wordCheck 任意 sr 可判、静音必拒 ============ */
(function () {
  /* 用正弦合成 + 线性上采（模拟 decodeAudioData 把 16k 源上采到设备率） */
  function sine16(d, f, amp) {
    var n = Math.round(d * 16000), out = new Float32Array(n);
    for (var i = 0; i < n; i++) out[i] = amp * Math.min(1, (d - i / 16000) / 0.02, i / 16000 / 0.02) * Math.sin(2 * Math.PI * f * (i / 16000));
    return out;
  }
  function upTo(x, sr) {
    var n = Math.round(x.length * sr / 16000), out = new Float32Array(n);
    for (var i = 0; i < n; i++) { var p = i * 16000 / sr, i0 = Math.floor(p), f = p - i0; out[i] = x[i0] * (1 - f) + x[Math.min(i0 + 1, x.length - 1)] * f; }
    return out;
  }
  ok("44100Hz 麦克风形态：wordCheck 直接判（内部自动 16k 化，不必外部先转）",
    !!window.Acoustic && window.Acoustic.wordCheck(upTo(sine16(0.5, 220, 0.5), 44100), 44100, "/\u02c8k\u028cn\u0251z/").ok === true);
  ok("48000Hz 麦克风形态：wordCheck 直接判",
    !!window.Acoustic && window.Acoustic.wordCheck(upTo(sine16(0.5, 220, 0.5), 48000), 48000, "/\u02c8k\u028cn\u0251z/").ok === true);
  ok("全静音（任意 sr）必须被拒（ok=false），不返回假判定",
    !!window.Acoustic && window.Acoustic.wordCheck(new Float32Array(44100), 44100, "/\u02c8k\u028cn\u0251z/").ok === false);
  ok("短于 0.15s 录音 → too-short（录音刚开就按的场景）",
    !!window.Acoustic && window.Acoustic.wordCheck(new Float32Array(1600), 16000, "/\u02c8k\u028cn\u0251z/").reason === "too-short");
  ok("sr 字段如实透传：44.1k 解码 → resample16k 后长度 = 原长 × 16000/44100（不假装 16k）",
    !!window.Acoustic && (function () {
      var p = upTo(sine16(0.3, 200, 0.4), 44100);
      var r = window.Acoustic.resample16k(p, 44100);
      return r.pcm.length === Math.round(p.length * 16000 / 44100);
    })());
})();
/* ============ ③ 安全：签名 URL 不带 Secret ============ */
I.signUrl("APPKEY-001", "SECRET-XYZ-123").then(function (u) {
  const url = String(u);
  ok("签名 URL 不含 APISecret 原文（只发 HMAC 签名）", url.indexOf("SECRET-XYZ-123") < 0);
  ok("签名 URL 三个参数齐全：authorization / date / host",
    /authorization=/.test(url) && /date=/.test(url) && /host=/.test(url));
  ok("端点是 wss://ise-api.xfyun.cn/v2/open-ise", url.indexOf("wss://ise-api.xfyun.cn/v2/open-ise") === 0, url.slice(0, 60));

  /* ============ ④ 接线：eval4 的委托确实落到 ISE ============ */
  ok("eval4._diag 暴露 evalEngine / hasXfyun / iseFromPcm（便于门禁与排错）",
    !!E && !!E._diag && typeof E._diag.evalEngine === "function" && typeof E._diag.hasXfyun === "function" && typeof E._diag.iseFromPcm === "function");
  ok("没填讯飞凭据时 hasXfyun() = false（不会假装能评测）", E && E._diag.hasXfyun() === false);
  const p = E._diag.iseFromPcm(new Float32Array(16000), 16000, "test");
  return p.then(function () { ok("没凭据时 iseFromPcm 必须 reject（不能返回假结果）", false); },
    function (e) {
      ok("没凭据时 iseFromPcm reject 且提示指向 ⚙ 设置", /设置/.test(String(e && e.message)), String(e && e.message));
    });
}).then(function () {
  console.log("\n=== 讯飞评测门禁：" + pass + " 通过 / " + fail + " 失败 ===");
  process.exit(fail ? 1 : 0);
}).catch(function (e) {
  console.log("❌ 未预期异常：" + (e && e.stack || e));
  process.exit(1);
});
