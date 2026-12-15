#!/usr/bin/env node
/* ============ 🎙 在线评测配置可读性 · 门禁（2026-12-15 用户反馈「已经设置了」）============
   由来：用户说 Azure/讯飞音素级评测已经设置，但逐词诊断仍显示“去设置里配”。
   查到的真问题：
     ① 设置里把「在线评测引擎」选成 Azure 时，Azure Key/Region 输入框只在“朗读引擎=Azure”
        时才显示 → 用浏览器语音的用户根本填不了 Azure 评测凭据；
     ② 配置不完整时页面只说“去设置配”，不指出缺的是 Key / Region / 勾选 / 讯飞哪一项；
     ③ 讯飞 APIKey/APISecret 未列入 secretFields —— 导出备份会把讯飞凭据明文带出去。
   本门禁盯住：字段可见性规则、缺项提示（行为）、备份剔除凭据。零依赖无网络。 */
"use strict";
const fs = require("fs"), vm = require("vm"), path = require("path");
const ROOT = path.resolve(__dirname, "..");
let pass = 0, fail = 0;
function ok(msg, cond, extra) { if (cond) { pass++; console.log("✅ " + msg); } else { fail++; console.log("❌ " + msg + (extra ? " —— " + extra : "")); } }

const appSrc = fs.readFileSync(path.join(ROOT, "js", "app.js"), "utf8");
const eval4Src = fs.readFileSync(path.join(ROOT, "js", "eval4.js"), "utf8");
const html = fs.readFileSync(path.join(ROOT, "index.html"), "utf8");

console.log("=== ① 设置页：评测引擎与凭据字段可见性 ===");
ok("设置页有 paStatusNote 配置状态行", /<p[^>]*id="paStatusNote"/.test(html));
ok("Azure 凭据字段在「评测引擎选 Azure」时也显示（不再只跟朗读引擎绑定）",
  /function syncAzureField[\s\S]{0,400}paEngineSel[\s\S]{0,80}=== "azure"/.test(appSrc));
ok("切换评测引擎会同时同步讯飞字段、Azure 字段与状态提示",
  /paEngineSel\.addEventListener\("change", function \(\) \{ syncXfyunField\(\); syncAzureField\(\); \}\)/.test(appSrc));
ok("配置不完整时设置页会写明缺哪一项（paintPaStatus）",
  /function paintPaStatus[\s\S]{0,1200}配置不完整，还缺/.test(appSrc) &&
  /function paintPaStatus[\s\S]{0,1200}讯飞配置不完整/.test(appSrc));
ok("保存时会警告 Azure 评测缺 Key/Region 或未勾选音素级",
  /progress\.paEngine === "azure" && \(!progress\.azureKey \|\| !progress\.azureRegion \|\| progress\.azurePA === false\)/.test(appSrc));

console.log("\n=== ② 逐词诊断：在线未启动要给出具体原因（行为验证）===");
function extractFn(text, name) {
  const marker = "function " + name + "(";
  const i = text.indexOf(marker);
  if (i === -1) return null;
  const brace = text.indexOf("{", i);
  let d = 0;
  for (let k = brace; k < text.length; k++) {
    if (text[k] === "{") d++;
    else if (text[k] === "}") { d--; if (d === 0) return text.slice(i, k + 1); }
  }
  return null;
}
const paIssueSrc = extractFn(eval4Src, "paIssue");
ok("eval4.js 有 paIssue()", !!paIssueSrc);
ok("shadowAssess 未就绪分支会输出「在线评测未启动」+ 原因",
  /const why = !d \? .* : paIssue\(\)/.test(eval4Src) && /在线评测未启动/.test(eval4Src));

function issueFor(engine, progress, hasISE) {
  if (!paIssueSrc) return null;
  const ctx = vm.createContext({
    getProgress: function () { return progress; },
    evalEngine: function () { return engine; },
    window: { ISE: hasISE ? { assess: function () {} } : undefined }
  });
  return vm.runInContext("(" + paIssueSrc + ")", ctx)( );
}
ok("Azure 缺 Key → 提示缺 Key", /缺：Key/.test(issueFor("azure", { azureKey: "", azureRegion: "eastasia", azurePA: true }, true) || ""));
ok("Azure 缺 Region → 提示缺 Region", /Region/.test(issueFor("azure", { azureKey: "k", azureRegion: "", azurePA: true }, true) || ""));
ok("Azure 未勾选音素级 → 提示勾选「音素级发音评测」", /音素级发音评测/.test(issueFor("azure", { azureKey: "k", azureRegion: "eastasia", azurePA: false }, true) || ""));
ok("讯飞缺字段 → 提示具体缺 APIKey/APISecret", /APIKey/.test(issueFor("xfyun", { xfyunAppId: "a" }, true) || "") && /APISecret/.test(issueFor("xfyun", { xfyunAppId: "a" }, true) || ""));
ok("讯飞模块未加载 → 提示 ISE 模块未加载", /ISE 模块未加载/.test(issueFor("xfyun", { xfyunAppId: "a", xfyunApiKey: "k", xfyunApiSecret: "s" }, false) || ""));
ok("引擎设为关闭在线评测 → 提示关闭在线评测", /关闭在线评测/.test(issueFor("offline", {}, true) || ""));
ok("Azure 配齐 → 无缺项提示（空串）", issueFor("azure", { azureKey: "k", azureRegion: "eastasia", azurePA: true }, true) === "");
ok("讯飞配齐 → 无缺项提示（空串）", issueFor("xfyun", { xfyunAppId: "a", xfyunApiKey: "k", xfyunApiSecret: "s" }, true) === "");

console.log("\n=== ③ 备份不泄露讯飞凭据 ===");
const skCtx = vm.createContext({ window: {} });
vm.runInContext(fs.readFileSync(path.join(ROOT, "js", "storage-keys.js"), "utf8"), skCtx);
const SF = skCtx.window.FTE_STORAGE.secretFields["fte-progress-v1"] || [];
ok("secretFields 含 azureKey 与讯飞 APPID/APIKey/APISecret",
  SF.indexOf("azureKey") !== -1 && SF.indexOf("xfyunAppId") !== -1 && SF.indexOf("xfyunApiKey") !== -1 && SF.indexOf("xfyunApiSecret") !== -1,
  JSON.stringify(SF));

console.log("\n=== 结果：" + pass + " 通过 / " + fail + " 失败 ===");
process.exit(fail ? 1 : 0);
