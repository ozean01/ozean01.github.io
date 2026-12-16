#!/usr/bin/env node
/* 统一测试 runner：把分散的审计/验收脚本串起来，作为「改动即校验」的入口。
   - 门禁类（断言 + exit 0/1）：audit-fsrs / test-fsrs / test-parser / test-subtitle
   - 报告生成类（只重算报告与打印，不设门禁）：audit-count / audit-ipa

   运行：node tools/test-all.js   （在 外贸英语/ 目录下）
   返回：全部通过 exit 0；任一断言脚本失败 exit 1。
*/
"use strict";
const { spawnSync } = require("child_process");
const path = require("path");
const fs = require("fs");

const ROOT = path.join(__dirname, "..");

/* ★ CI 修复（2026-10-11）：单一数据源门禁的环境自适配。
   小程序端是**兄弟目录** `../外贸英语小程序/`，不在本仓库里 ——
   所以 CI / 异地 clone 里永远没有 `utils/data.js`，而该门禁默认 strict（测不了 = 失败），
   直接导致 `node tools/test-all.js` 在 CI 里 100% 常红（本次推送就是这么红的）。
   这里按"数据在不在"决定参数：本机严格；CI 显式 `--allow-missing`，
   并把这件事**写进 job 标签**（不是静默跳过，输出可见）。 */
const HAS_MINIPROGRAM = fs.existsSync(path.join(ROOT, "..", "外贸英语小程序", "utils", "data.js"));

/* gate: true → 必须 exit 0；false → 仅重算报告，失败不阻塞（打印即可） */
const JOBS = [
  { cmd: "node", args: ["tools/audit-fsrs.js"],   gate: true,  label: "FSRS 参数/公式对齐官方 ts-fsrs" },
  { cmd: "node", args: ["tools/test-boot.js"],    gate: true,  label: "启动完整性：全部脚本按序执行 / 模块全局就绪" },
  { cmd: "node", args: ["tools/test-score.js"],   gate: true,  label: "跟读评分全站唯一实现（算法等价 / 无重复实现）" },
  { cmd: "node", args: ["tools/test-acoustic.js"],gate: true,  label: "声学反馈 P0-1：F0 检出/八度防护/停顿边界/诚实边界/接线" },
  { cmd: "node", args: ["tools/test-shadow-diag.js"], gate: true, label: "跟读逐词诊断 P0-2/P0-3：单词判定方向/句子风险与语调/Azure 音素级点名/一份录音复用/不给假分" },
  { cmd: "node", args: ["tools/test-eval4-grade.js"], gate: true, label: "四维评分按钮解禁：打字/语音填入后 AI 评分按钮即时可用（空/空格/无 Key 仍禁用）" },
  { cmd: "node", args: ["tools/test-asr-retry.js"], gate: true, label: "语音识别重试回调：start 抛错/不可重试错误报 onError 不空分出分，重试成功正常出分" },
  { cmd: "node", args: ["tools/test-eval-wrong-words.js"], gate: true, label: "跟读评分错词：列出非达标词（去重/音标/≈said）、逐词跟读重测与四维同口径练习入口" },
  { cmd: "node", args: ["tools/test-pa-config.js"], gate: true, label: "在线评测配置：设置页凭据字段可见性/缺项提示、逐词诊断在线未启动原因、讯飞凭据不进备份" },
  { cmd: "node", args: ["tools/test-rec-chunks.js"], gate: true, label: "录音分片不丢：stopRecording 后 blob 非空、连续录音分隔片（解码失败/在线评测被跳过的根因）" },
  { cmd: "node", args: ["tools/test-tts-quality.js"], gate: true, label: "音源质量感知：设置页徽章/发音人 ⭐ 标注/voiceschanged 刷新/试听接线" },
  { cmd: "node", args: ["tools/test-tts-batch2.js"], gate: true, label: "语音可靠性：在线人声回退/提示按 UA 分档/Edge 在线等待放宽" },
  { cmd: "node", args: ["tools/test-tts-p0p1.js"], gate: true, label: "设置页诚实性：数据去向区分本地/在线人声、口音口径、说明与实现一致" },
  { cmd: "node", args: ["tools/test-studylog.js"], gate: true, label: "学习记录：每次时长/内容/客观评价（记账口径·空闲分次·上限·诚实评价·接线）" },
 { cmd: "node", args: ["tools/test-ise.js"], gate: true, label: "讯飞 ISE 第二评测引擎：XML 解析口径（音素分取 syll_score 而非 gwpp）/ dp_message 判错 / 无效录音 / 签名不外泄 Secret / 已并入 eval4" },
  { cmd: "node", args: ["tools/test-batch-b.js"],  gate: true,  label: "批次 B：可用性测试脚本 + 无后端反馈通道" },
  { cmd: "node", args: ["tools/test-budget.js"],  gate: true,  label: "性能预算：子资源数/JS gzip 总量/最大单文件（棘轮上限）+ CLS 骨架载体" },
  { cmd: "node", args: ["tools/test-p034.js"],    gate: true,  label: "P0-3/P0-4：AI 对练会话持久化 + 自由表达录音留档回听" },
  { cmd: "node", args: ["tools/test-fsrs.js"],    gate: true,  label: "FSRS 四档评分行为" },
  { cmd: "node", args: ["tools/test-flashprod.js"],gate: true, label: "产出性调度：接受/产出两条线互不影响" },
  { cmd: "node", args: ["tools/test-parser.js"],  gate: true,  label: "句块切分器" },
  { cmd: "node", args: ["tools/test-subtitle.js"],gate: true,  label: "字幕解析 + 分级着色" },
  { cmd: "node", args: ["tools/test-subtitle-ab.js"],gate: true, label: "字幕练习 P8：A-B 复读 / 原声波形映射 / 逐句笔记定位与登记" },
  { cmd: "node", args: ["tools/test-schema.js"],  gate: true,  label: "进度 schema 迁移框架" },
  { cmd: "node", args: ["tools/test-quiz-write.js"],gate: true,  label: "测验写作产出（write）题型" },
  { cmd: "node", args: ["tools/test-patterns.js"], gate: true,  label: "句型克隆库 frame 生成" },
  { cmd: "node", args: ["tools/test-write.js"],   gate: true,  label: "写作二稿闭环：对比算法 / 教学守卫 / 渲染时机" },
  { cmd: "node", args: ["tools/test-mail.js"],    gate: true,  label: "真实业务语料：结构 / 真实性守卫 / 转义与接线" },
  { cmd: "node", args: ["tools/test-mysay.js"],   gate: true,  label: "说我想说：拆句/实词/接线" },
  { cmd: "node", args: ["tools/test-immerse-weekly.js"], gate: true, label: "全英模式 + 本周新料：清单↔CSS 对账 / 越界守卫 / 接线 / ISO 周轮换" },
  { cmd: "node", args: ["tools/test-phonemes.js"],gate: true,  label: "音素课：分词器覆盖全语料/索引/接线" },
  { cmd: "node", args: ["tools/test-shadow.js"],  gate: true,  label: "词级跟读 P10：复读次数/间隔夹取 + onDone 只一次 + 接线" },
  { cmd: "node", args: ["tools/test-today.js"],   gate: true,  label: "今日：日循环五步 / 深链交叉校验 / 接线" },
  { cmd: "node", args: ["tools/test-seg-review.js"], gate: true, label: "段级复听 P11：七轮阶梯 / 提前练不推进 / 断点 3 天 / 唯一实现与资产接线" },
  /* P1（门禁时钟解耦）+ P3（活跃日台账）+ P0′（注入复现）——第一阶段补的三道门禁 */
  { cmd: "node", args: ["tools/test-activedays.js"], gate: true, label: "活跃日台账 P3：旗舰路径记账 / 撤销删键 / 历史迁移 / 受控时钟" },
  { cmd: "node", args: ["tools/x-repro-injection.js"], gate: true, label: "注入复现 P0′：5 个历史未转义出口现在必须全部挡住" },
  { cmd: "node", args: ["tools/test-placement.js"],gate: true, label: "水平自测 v2：基线落日期并锁定 / 分项定级 / 复测排期" },
  { cmd: "node", args: ["tools/test-home.js"],    gate: true,  label: "首页 P1：导航↔路由双向对账 / 旧机制未复活" },
  { cmd: "node", args: ["tools/test-ia-firstscreen.js"], gate: true, label: "首访首屏 P12：导航入口棘轮 / 横幅只有一个主行动 / 清单前无画像块" },
  { cmd: "node", args: ["tools/test-urgent.js"],  gate: true,  label: "场景急救：每个场景都能给出话 / 架构冻结守卫" },
  { cmd: "node", args: ["tools/test-sop.js"],     gate: true,  label: "SOP 英文接入练习引擎：每句都有练习路径" },
  { cmd: "node", args: ["tools/test-assets.js"],  gate: true,  label: "静态资源接线：引用存在 + 预缓存完整" },
  { cmd: "node", args: ["tools/test-glossary.js"],gate: true,  label: "术语速查 P11：数据完整 / 音标口径 / 不与课程词库重复 / 接线与渲染" },
  { cmd: "node", args: ["tools/test-security.js"], gate: true, label: "安全与数据可信：转义 / CSP / 备份全覆盖无凭据" },
  { cmd: "node", args: ["tools/test-term-score.js"], gate: true, label: "术语发音分口径：大小写 / 多词术语 / near / 不适用" },
  { cmd: "node", args: ["tools/test-honesty.js"], gate: true, label: "诚实性不变量：能力栏 / 快照 / 复测可比 / 样本门" },
  { cmd: "node", args: ["tools/test-ui-quality.js"], gate: true, label: "UI 质量：播放回退 / 离线识别诚实 / 移动导航 / 键盘 ARIA / 对比度现场计算" },
  { cmd: "node", args: ["tools/test-outcomes.js"],gate: true,  label: "出口能力断言：锚点存在 / 口径守卫 / 加载顺序" },
  { cmd: "node", args: ["tools/test-difficulty.js"], gate: true, label: "难度标定 P3-4：CEFR 命中数门限 / 条目量项 / 同形异义排除 / dom 收窄" },
  { cmd: "node", args: ["tools/check-single-source.js"].concat(HAS_MINIPROGRAM ? [] : ["--allow-missing"]), gate: true, label: "单一数据源：小程序数据可由网页版重生成" + (HAS_MINIPROGRAM ? "（严格模式：本机检测到小程序数据）" : "（⚠️ 本环境没有 ../外贸英语小程序/utils/data.js → 传 --allow-missing：漂移检查只在有该目录的机器上生效）") },
  { cmd: "node", args: ["tools/test-doc-numbers.js"], gate: true, label: "文档数字对账：README 的数量宣称必须与实测数据一致" },
  { cmd: "node", args: ["tools/test-cheatsheet.js"], gate: true, label: "任务1 一页纸速查小抄：7 阶段/每阶段≥6/总数≥50 · 来源 key 真实存在 · 打印样式 · 不新增导航" },
  /* 任务3 的门禁在提交时**漏登记**到这里（只单独跑过，没进 test-all），任务2 一并补上——
     教训：新增 tools/test-<批次>.js 必须同一提交登记进本清单，否则 CI 不会守它。 */
  { cmd: "node", args: ["tools/test-reader-highlight.js"], gate: true, label: "任务3 投料口全文精读：已学/词库两色高亮 · 词边界 · 点词收卡 · #/lookup 查词 + bookmarklet · 音频无关" },
  { cmd: "node", args: ["tools/test-earplayer.js"], gate: true, label: "任务2 磨耳朵播放器：音频包完整性/来源逐字一致 · Media Session · 循环/倍速/睡眠 · 独立缓存桶 · 音频不进 PRECACHE" },
  { cmd: "node", args: ["tools/test-p1-hardening.js"], gate: true, label: "P1 体验修正批：SW install 全有或全无 · no-cache 首访 · 缺脚本横幅 · hero 对比度/装饰层走廊" },
  { cmd: "node", args: ["tools/test-podcast.js"], gate: true, label: "播客导入第 1 批：RSS/Atom 解析 · URL 分类 · 无字幕提示 · 跨域波形禁用文案 · 无内联 · 音频不进 PRECACHE" },
  { cmd: "node", args: ["tools/test-subtranslate.js"], gate: true, label: "AI 双语字幕第 2 批：分批≤20 · 缓存键/命中不重复请求 · 无 Key 降级 · 披露 · FACT_GUARD · 长集成本确认" },
  { cmd: "node", args: ["tools/test-tutor-parity.js"], gate: true, label: "AI 对练功能对齐批：18 场景唯一 · 双语分隔解析/回退 · 求助接线 · 生词解析收卡 · 请求数上限 · 无内联" },
  { cmd: "node", args: ["tools/test-p0-content.js"], gate: true, label: "P0 内容不变量：术语/法规禁用串 · GA 卷舌 · #wsAi 渲染 · ESM 加载 · 冒烟页口径 · 零埋点措辞" },
  { cmd: "node", args: ["tools/test-ai-prompt-inventory.js"], gate: true, label: "AI 调用点清单：FACT_GUARD 覆盖 / AIDisclosure 披露 / termCheck 默认 / 调用点与渲染点漂移" },
  { cmd: "node", args: ["tools/test-ai-eval-cases.js"], gate: true, label: "AI 红队用例：83 条 anchor 引用 / 11 条链路提示词漂移 / 16 个判分器正反例（零依赖无网络）" },
  { cmd: "node", args: ["tools/audit-input.js"],  gate: true,  env: { FTE_NO_WRITE: "1" }, label: "可理解输入量：总量下限 / 每词复现次数分布 / 每单元输入密度（只读：不写 report-input.json）" },
  { cmd: "node", args: ["tools/export-roundtrip.js"], gate: true, label: "导出/导入往返 P0′：7 类数组记录保型 / 合法数据不误伤 / 注入被净化 / 迁移落盘" },
  { cmd: "node", args: ["tools/check-tracked.js"], gate: true, label: "版本库一致性：index.html 的脚本必须已被 git 跟踪（P0-08：已从 gate:false 升为硬门禁）" },
  { cmd: "node", args: ["tools/audit-count.js"],  gate: false, env: { FTE_NO_WRITE: "1" }, label: "全站数字统计（P1-D：只读模式，不写 report-count.json）" },
  { cmd: "node", args: ["tools/audit-ipa.js"],    gate: false, env: { FTE_NO_WRITE: "1" }, label: "IPA / 难度审计（P1-D：只读模式，不写 report-ipa.csv）" },
  { cmd: "node", args: ["tools/test-p14.js"], gate: true, label: "P14 落地批：首响计时口径/内存态/挂点/诚实边界 + 听音源目录结构与版权纪律" },
  { cmd: "node", args: ["tools/smoke-p14-render.js"], gate: true, label: "P14 渲染冒烟：AI 对练首响面板/统计/慢轮提示真实渲染（最小 DOM 桩）" },
  { cmd: "node", args: ["tools/test-p1-invariants.js"], gate: true, label: "P1 不变量：口音真话 · 分数构念分桶 · 记账口径 · 投料口校验 · .ics RRULE · 发布链 · 只读审计" },
  { cmd: "node", args: ["tools/test-p20.js"], gate: true, label: "P20 落地批：AI 周测/材料理解题（延迟答案·只作练习·FACT_GUARD·披露·挂点·CACHE 同步）" },
  { cmd: "node", args: ["tools/test-v130-increment.js"], gate: true, label: "v1.30.0 递增批：同形异音 9 组（GA 音标/例句含词/两读不同）· 计时切后台不计 · 音源 +4 条（https/口径诚实）· 投料口引导 · PRECACHE 69" },
  { cmd: "node", args: ["tools/test-p21.js"], gate: true, label: "P21 通用地基批：插话打断（哨兵默认关·触发先掐朗读）· 卡壳容忍/中英切换透传 · 数据去向隐私口径 · 词族形近按需算（零数据文件/零请求）" },
  { cmd: "node", args: ["tools/test-shipping-terms.js"], gate: true, label: "船务术语补丁批：U13 +23 条（提单种类/集装箱/计费/装运条款）· GA 音标 · 去重 · 材料错误拒收 · 依据文件 100% · 无金额" },
];

let failed = 0;
console.log("======== 测试/审计 ========\n");

for (const job of JOBS) {
  const r = spawnSync(job.cmd, job.args, {
    cwd: ROOT,
    encoding: "utf8",
    env: Object.assign({}, process.env, { FORCE_COLOR: "0" }, job.env || {}),
  });
  const ok = r.status === 0;
  const banner = (ok ? "✅ " : "❌ ") + job.label + (job.gate ? "（门禁）" : "（报告）");
  console.log("\n───── " + banner + " ─────");
  if (r.stdout) console.log(r.stdout.trimEnd());
  if (r.stderr) console.log(String(r.stderr).trimEnd());
  if (job.gate && !ok) {
    failed++;
    console.log("  ↑ 门禁失败，exit " + r.status);
  }
}

console.log("\n========================================");
if (failed > 0) {
  console.log("❌ 失败门禁数：" + failed);
  process.exit(1);
} else {
  console.log("✅ 全部门禁通过。");
  process.exit(0);
}
