#!/usr/bin/env node
/* 真机浏览器烟测（可选门禁，2026-12-09 v1.44.6 引入）。
   由来：静态门禁全绿时，真机仍抓到 testConn 的 catch 分支残留未定义变量（点了没反应）。
        本工具启动本机 Chrome/Edge 的无头实例，跑真实 DOM 与真实事件，补上静态检查的盲区。
   跑法：node tools/browser-smoke.js          （项目根目录，默认优先 Edge——本站真实用户用的浏览器）
        node tools/browser-smoke.js --edge    （强制 Edge）
        node tools/browser-smoke.js --chrome  （强制 Chrome）
        可用 CHROME_PATH 指定浏览器可执行文件（优先级最高）。
   启动时会打印实际使用的浏览器路径，避免「以为测了 Edge、其实跑的是 Chrome」。
   不进 npm test / test-all.js：CI（ubuntu 无 Chrome）不该因缺少浏览器而红；本机发布前手工跑。
   需要 Node ≥22（用内置 WebSocket）；未找到浏览器时 SKIP 并返回 0。
   口径：任一路发生 console.error / 未捕获异常 / 未处理拒绝 / 断言失败即 exit 1。 */
"use strict";
const http = require("http");
const fs = require("fs");
const path = require("path");
const cp = require("child_process");
const os = require("os");

const ROOT = path.join(__dirname, "..");
const PROFILE = path.join(os.tmpdir(), "fte-browser-smoke-" + Date.now());
const ROUTES = [
  "", "home", "today", "units", "unit/1", "unit/13", "placement", "units/placement",
  "phonemes", "phonemes/listen", "listen", "speak", "speak/1-1", "speaking", "speaking/eval4",
  "speaking/speech", "eval4", "speech", "tutor", "coach", "write", "write/patterns", "patterns",
  "mysay", "material", "material/subtitle", "subtitle", "sop", "mistakes", "glossary",
  "cheatsheet", "earplay", "quiz", "flash", "sources", "lookup?w=thickness", "search/test", "board"
];
const MIME = {
  ".html":"text/html; charset=utf-8", ".js":"text/javascript; charset=utf-8", ".css":"text/css; charset=utf-8",
  ".json":"application/json", ".png":"image/png", ".svg":"image/svg+xml", ".woff2":"font/woff2",
  ".mp3":"audio/mpeg", ".wav":"audio/wav", ".webmanifest":"application/manifest+json"
};
const sleep = ms => new Promise(r => setTimeout(r, ms));
function browserPath() {
  const edge = ["C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe",
    "C:\\Program Files\\Microsoft\\Edge\\Application\\msedge.exe",
    "/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge"];
  const chrome = ["C:\\Program Files\\Google\\Chrome\\Application\\chrome.exe",
    "C:\\Program Files (x86)\\Google\\Chrome\\Application\\chrome.exe",
    "/usr/bin/google-chrome", "/usr/bin/chromium",
    "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"];
  const argv = process.argv.slice(2);
  /* CHROME_PATH 显式指定优先；--chrome 才用 Chrome，其余情况（含默认）一律 Edge 优先 */
  if (process.env.CHROME_PATH) return fs.existsSync(process.env.CHROME_PATH) ? process.env.CHROME_PATH : null;
  if (argv.indexOf("--chrome") !== -1) return chrome.find(p => fs.existsSync(p)) || null;
  return edge.find(p => fs.existsSync(p)) || chrome.find(p => fs.existsSync(p)) || null;
}
function getJson(port, p) {
  return new Promise((res, rej) => {
    const req = http.get("http://127.0.0.1:" + port + p, r => {
      let d = ""; r.on("data", c => d += c); r.on("end", () => { try { res(JSON.parse(d)); } catch (e) { rej(e); } });
    });
    req.on("error", rej); req.setTimeout(3000, () => req.destroy(new Error("timeout")));
  });
}
function readPort() {
  const f = path.join(PROFILE, "DevToolsActivePort");
  if (!fs.existsSync(f)) return 0;
  try { return parseInt(fs.readFileSync(f, "utf8").toString().split("\n")[0], 10) || 0; } catch (e) { return 0; }
}

(async () => {
  const CHROME = browserPath();
  if (!CHROME) { console.log("SKIP 未找到 Chrome/Edge；设置 CHROME_PATH 后重跑。"); process.exit(0); }
  console.log("BROWSER " + CHROME + (/msedge/i.test(CHROME) ? "  (Microsoft Edge)" : "  (Chrome/Chromium)"));
  const server = http.createServer((req, res) => {
    const u = decodeURIComponent(req.url.split("?")[0]);
    const p = path.join(ROOT, u === "/" ? "index.html" : u);
    fs.readFile(p, (e, buf) => {
      if (e) { res.writeHead(404); res.end("404"); return; }
      res.writeHead(200, { "Content-Type": MIME[path.extname(p).toLowerCase()] || "application/octet-stream" });
      res.end(buf);
    });
  });
  await new Promise(r => server.listen(0, "127.0.0.1", r));
  const PORT = server.address().port;

  const chrome = cp.spawn(CHROME, [
    "--headless=new", "--disable-gpu", "--no-first-run", "--no-default-browser-check", "--disable-extensions",
    "--disable-background-networking", "--autoplay-policy=no-user-gesture-required",
    "--use-fake-device-for-media-stream", "--use-fake-ui-for-media-stream",
    "--remote-debugging-port=0", "--user-data-dir=" + PROFILE, "about:blank"
  ], { stdio: "ignore" });
  let dp = 0;
  for (let i = 0; i < 80; i++) { dp = readPort(); if (dp) break; await sleep(250); }
  if (!dp) { console.log("FAIL 浏览器未启动"); chrome.kill(); server.close(); process.exit(1); }
  let tabs = null;
  for (let i = 0; i < 40; i++) { try { tabs = await getJson(dp, "/json/list"); if (tabs && tabs.length) break; } catch (e) {} await sleep(250); }
  const ws = new WebSocket(tabs.find(t => t.type === "page").webSocketDebuggerUrl);
  await new Promise((res, rej) => {
    if (ws.readyState === 1) return res();
    ws.addEventListener("open", res, { once: true });
    setTimeout(() => rej(new Error("ws timeout")), 8000);
  });
  let seq = 0, events = [];
  const pending = new Map();
  ws.onmessage = ev => {
    const m = JSON.parse(ev.data);
    if (m.id && pending.has(m.id)) { pending.get(m.id)(m); pending.delete(m.id); return; }
    if (m.method === "Runtime.consoleAPICalled" && m.params.type === "error")
      events.push("console.error: " + m.params.args.map(a => a.value || a.description).join(" "));
    if (m.method === "Runtime.exceptionThrown") {
      const d = m.params.exceptionDetails;
      events.push("EXCEPTION: " + ((d.exception && d.exception.description) || d.text));
    }
    if (m.method === "Log.entryAdded" && m.params.entry.level === "error") events.push("LOG.ERROR: " + m.params.entry.text);
  };
  const send = (method, params) => new Promise(res => { const id = ++seq; pending.set(id, res); ws.send(JSON.stringify({ id, method, params: params || {} })); });
  const ev = async expr => {
    const r = await send("Runtime.evaluate", { expression: expr, awaitPromise: true, returnByValue: true });
    if (r.result && r.result.exceptionDetails) return { err: r.result.exceptionDetails.text + ": " + ((r.result.exceptionDetails.exception && r.result.exceptionDetails.exception.description) || "") };
    return { val: r.result && r.result.result ? r.result.result.value : undefined };
  };
  const nav = async route => {
    await send("Page.navigate", { url: "http://127.0.0.1:" + PORT + "/#/" + route });
    /* 首次是整页加载（60 个 defer 脚本），固定 sleep 会撞上尚未渲染的窗口 */
    for (let i = 0; i < 60; i++) {
      await sleep(150);
      const r = await ev("!!(window.FTE_BOOTED && document.getElementById('app') && document.getElementById('app').innerHTML.length>500)");
      if (r.val) break;
    }
    await sleep(350);
  };
  await send("Page.enable"); await send("Runtime.enable"); await send("Log.enable");

  const results = [];
  const check = (name, cond, info) => { results.push({ name, ok: !!cond, info }); console.log((cond ? "PASS " : "FAIL ") + name + (info ? "  → " + info : "")); };
  function cleanEvents() { return [...new Set(events)].filter(x => !/favicon|sw\.js|DevTools/.test(x)); }
  async function test(name, fn) {
    events = [];
    try { await fn(); } catch (e) { check(name, false, "harness: " + e.message); return; }
    const uniq = cleanEvents();
    check(name + " · 无运行时错误", uniq.length === 0, uniq.slice(0, 3).join(" | "));
  }

  /* ① 全路由：首屏渲染不得抛错 */
  for (const r of ROUTES) {
    await test("路由 #/" + r, async () => {
      await nav(r);
      const len = await ev("document.getElementById('app').innerHTML.length");
      check("路由 #/" + r + " · 已渲染", (len.val || 0) > 200, "len=" + len.val);
    });
  }

  /* ② 真实浏览器能力：Edge 才是本站主力浏览器，确认它提供的 API 与站点假设一致
        （只查能力与注册状态，不发起真实语音/网络请求，避免烟测依赖外网） */
  await test("Edge 平台能力", async () => {
    const r = await ev("(async function(){ var r = await navigator.serviceWorker.getRegistration(); return {" +
      "sr: !!(window.SpeechRecognition || window.webkitSpeechRecognition)," +
      "mr: !!(window.MediaRecorder && window.MediaRecorder.isTypeSupported && MediaRecorder.isTypeSupported('audio/webm;codecs=opus'))," +
      "mic: !!(navigator.mediaDevices && navigator.mediaDevices.getUserMedia)," +
      "canRecord: !!(window.Player && window.Player.canRecord && window.Player.canRecord())," +
      "secure: window.isSecureContext," +
      "sw: !!(r && r.active), swState: r && r.active ? r.active.state : 'none'}; })()");
    const v = r.val || {};
    check("Edge 提供 Web Speech 识别构造器", !!v.sr, "sr=" + v.sr);
    check("Edge 支持 audio/webm;opus 录音", !!v.mr && !!v.mic, "MediaRecorder=" + v.mr + ", getUserMedia=" + v.mic);
    check("本站录音能力判定为真（127.0.0.1 安全上下文）", !!v.secure && !!v.canRecord, "secure=" + v.secure + ", canRecord=" + v.canRecord);
    check("Service Worker 已激活", !!v.sw && v.swState === "activated", "state=" + v.swState);
  });

  /* ③ 交互：v1.44.6 修复的真实点击路径 */
  await nav("tutor");
  /* 默认未配 Key 时 chat 区（含免按键按钮）不渲染；按真实用户操作先保存一个测试 Key */
  await ev("document.getElementById('tKey').value='sk-browser-smoke'; document.querySelector('[data-action=\"tutor-save\"]').click(); true");
  await sleep(600);
  await test("测试连接·成功分支", async () => {
    await ev("window.LLM.probe = function(){ return Promise.resolve({ok:true,status:200,body:'{}'}); }; document.querySelector('[data-action=\"tutor-test\"]').click(); true");
    await sleep(400);
    const t = await ev("document.getElementById('toast').textContent");
    check("测试连接·成功提示可见", /连接成功|本地模型连通/.test(t.val || ""), t.val);
  });
  await test("测试连接·网络失败分支（原 isLocal 崩溃点）", async () => {
    await ev("window.LLM.probe = function(){ return Promise.reject(new Error('Failed to fetch')); }; document.querySelector('[data-action=\"tutor-test\"]').click(); true");
    await sleep(400);
    const t = await ev("document.getElementById('toast').textContent");
    check("测试连接·失败提示可见", /连接失败（网络\/跨域）/.test(t.val || ""), t.val);
  });
  await test("测试连接·401 分支", async () => {
    await ev("window.LLM.probe = function(){ return Promise.resolve({ok:false,status:401,body:JSON.stringify({error:{message:'bad key'}})}); }; document.querySelector('[data-action=\"tutor-test\"]').click(); true");
    await sleep(400);
    const t = await ev("document.getElementById('toast').textContent");
    check("测试连接·401 提示可见", /API 401/.test(t.val || ""), t.val);
  });
  await test("坏进度数据不崩启动", async () => {
    await ev("localStorage.setItem('fte-progress-v1', JSON.stringify({learned:null,flash:null,done:null,quizBest:null,dict:null,flashProd:null,flashChunk:null,cando:null})); localStorage.setItem('fte-history-v1','{}'); true");
    await send("Page.navigate", { url: "http://127.0.0.1:" + PORT + "/#/today" });
    await sleep(3200);   /* 超过 pwa-init 的 2.5s 误报窗口 */
    const r = await ev("({boot:!!window.FTE_BOOTED, html:document.getElementById('app').innerHTML.slice(0,400)})");
    check("启动完成且未误报失败", !!(r.val && r.val.boot) && !/没能正常启动/.test((r.val && r.val.html) || ""), "boot=" + JSON.stringify(r.val && r.val.boot));
    await ev("localStorage.removeItem('fte-progress-v1'); localStorage.removeItem('fte-history-v1'); true");
  });
  await nav("unit/1");
  await test("重复开始/停止录音不抛错", async () => {
    const r = await ev("(async function(){ try{ await window.Player.startRecording(); await window.Player.startRecording(); const a=window.Player.stopRecording(); const b=window.Player.stopRecording(); await Promise.all([a,b]); return {rec:window.Player.isRecording(), ok:true}; }catch(e){ return {ok:false,err:String(e)}; } })()");
    check("两次录音可正常收尾", !!(r.val && r.val.ok && !r.val.rec), JSON.stringify(r.val));
  });
  await nav("tutor");
  await test("免按键连续空结果自动退出", async () => {
    await ev("window.Player.vadSupported=function(){return true;}; window.Player.recognizeAuto=function(o){ setTimeout(function(){ if(o.onEnd) o.onEnd(''); },120); return {stop:function(){}}; }; true");
    await ev("document.querySelector('[data-action=\"tutor-mic-auto\"]').click(); true");
    await sleep(2200);
    const r = await ev("({btn:document.querySelector('[data-action=\"tutor-mic-auto\"]').textContent, toast:document.getElementById('toast').textContent})");
    check("三次空结果后退出免按键", !!(r.val && r.val.btn.indexOf("🔁") >= 0), JSON.stringify(r.val));
  });
  await nav("speech");
  await test("权限等待期间切页不再覆盖当前页", async () => {
    await ev("window.Player.micRequest=function(){ return new Promise(function(res){ setTimeout(res,1200); }); }; document.querySelector('[data-sp=\"mic\"]').click(); true");
    await sleep(200);
    await nav("today");
    await sleep(1500);
    const r = await ev("document.getElementById('app').innerText.slice(0,120)");
    check("当前页仍是今日", /今日|学习/.test(r.val || ""), (r.val || "").slice(0, 40));
  });

  const bad = results.filter(r => !r.ok);
  console.log("\n========================================");
  console.log(bad.length ? "❌ 真机烟测失败 " + bad.length + " / " + results.length : "✅ 真机烟测全部通过（" + results.length + " 项）");
  bad.forEach(r => console.log("  FAIL " + r.name + "  " + (r.info || "")));
  try { ws.close(); } catch (e) {}
  try { chrome.kill(); } catch (e) {}
  server.close();
  process.exit(bad.length ? 1 : 0);
})().catch(e => { console.error("HARNESS FAIL", e); process.exit(2); });
