#!/usr/bin/env node
/* 性能预算门禁（批次 A，2026-10-24）。
   由来：Lighthouse 基线（2026-10-24，线上）Performance 仅 50 分——
   52 个脚本 696KB 传输 + 未压缩 JS 143KiB 潜在节省 + CLS 0.824（骨架屏无样式）。
   本门禁把「体积与请求数」变成硬上限（棘轮式：只许降不许涨），防止性能随功能膨胀悄悄回退。

   口径（离线可算，CI ubuntu 无浏览器也能跑）：
     · subResources  = index.html 引用的 script src + stylesheet 数（≈ 真实请求数的子集）
     · gzTotal       = 上述文件 gzip 后的总字节（模拟传输体积；线上为 gzip/br，此处略保守）
     · biggestGz     = 最大单文件 gzip（当前 app.js）——单文件膨胀单独盯
   棘轮规则：上限 = 发布时实测值 + 2% 余量；要抬高上限必须改这里的常量并在 commit 里说明理由。
   CLS 修复（骨架屏撑满视口）由 CSS 与 test-ui-quality 的类名断言兜底，不在此重复。 */
"use strict";
const fs = require("fs");
const path = require("path");
const zlib = require("zlib");

const ROOT = path.join(__dirname, "..");
let pass = true;
function check(name, cond, info) { console.log((cond ? "✅ " : "❌ ") + name + (info ? "  " + info : "")); if (!cond) pass = false; }

const html = fs.readFileSync(path.join(ROOT, "index.html"), "utf8");
const scripts = [...html.matchAll(/<script src="([^"]+)"/g)].map(m => m[1]);
const styles = [...html.matchAll(/<link rel="stylesheet" href="([^"]+)"/g)].map(m => m[1]);

let gzTotal = 0, biggestGz = 0, biggestName = "";
scripts.concat(styles).forEach(function (f) {
  const buf = fs.readFileSync(path.join(ROOT, f.replace(/^\.\//, "")));
  const g = zlib.gzipSync(buf).length;
  gzTotal += g;
  if (/\.js$/.test(f) && g > biggestGz) { biggestGz = g; biggestName = f; }
});
const subResources = scripts.length + styles.length;
const kb = function (n) { return Math.round(n / 1024) + "KB"; };

/* 棘轮上限（2026-10-24 首次设定：基于当日实测 +2% 余量）
   P11（2026-10-26）唯一一次上调：subResources 55 → 56，理由如下（按本文件第 11 行的规矩）：
     · 段级复听调度器必须**独立于 app.js / today.js** 才能被 tools/test-seg-review.js 直接单测
       （推进/提前练/断点过期这些边界在页面里测不出来）；塞进 today.js 会让今日页在无 FTE_BOOT
       的测试环境里被调度逻辑绑死，塞进 app.js 则无法验证「只有一处实现」。
     · 代价只有一个请求：gzip 总量仍在上限内（749KB / 751KB，未动 gzTotalKB），
       最大单文件仍是 app.js（113KB / 114KB，未动 biggestGzKB）。
     · 其余两条上限**不放松**；若今后还要加脚本，须先给旧脚本减负或按同一格式写明理由。
   P14（2026-10-27）第二次上调 gzTotalKB 751 → 757（+6KB，约 +0.8%），理由如下：
     · 本批是**内容批**不是功能膨胀：新增 14 条真实听音源（每条含 desc + why 两段中文，
       全在 js/sources.js，约占 3.2KB gzip），以及 tutor.js 的「首响计时 + 先给半句」面板
       （含口径说明与三件套，约占 2.9KB gzip）；实测 756KB（本门禁口径），未新增任何脚本/请求。
     · 已先按同一纪律**减负**：tutor.js 的注释与面板文案压过一轮（比初稿少约 0.4KB gzip），
       且本批没有新增 PRECACHE 条目、没有新增外部依赖。
     · 余量只留 2KB（≈0.3%，与首次设定的 749→751 同比例）；其余两条上限**不动**，
       最大单文件仍是 app.js。今后若还要加体积，须先给旧脚本减负，或按同一格式写明理由。
   P20（2026-10-30）第三次上调 gzTotalKB 757 → 766（+9KB，约 +1.2%），理由如下：
     · 本批是**功能批**：js/quiz.js 新增 QuizAI（生成 → 延迟答案 → 逐题讲错，约 4.4KB gzip），
       app.js / material.js 各一个挂载点与入口文案（约 0.4KB），tutor.js 的 callChat 可选 opts（约 0.1KB）。
     · 已守两条硬约束：**不新增脚本、不新增请求**（subResources 仍 56，PRECACHE 清单仍 64 条），
       全站只新增 1 个 LLM 调用点（已进 AI 调用点基线，带 FACT_GUARD 与披露出口）；
       最大单文件仍是 app.js（未动 biggestGzKB）。
     · 余量只留 2KB（实测 764KB / 766KB），与 P11/P14 的比例一致；其余两条上限**不放松**。
   任务1（2026-10-31）第四次上调：subResources 56 → 57、gzTotalKB 766 → 772（+6KB，约 +0.8%），理由如下：
     · 本批**确实新增 1 个脚本** js/cheatsheet.js（一页纸速查小抄）：只做「来源 key → 原有整句」的
       重排渲染，约 5.6KB gzip；样式与打印（@media print）约 0.4KB，合计实测 770KB（本门禁口径）。
     · 为什么不能塞进 app.js：它要读 SOP._t / FTE_MAIL / 单元词条例句，塞进 app.js 会让「来源解析+
       打印版式」与 app.js 的渲染主循环耦合；独立文件也让 tools/test-cheatsheet.js 能在最小桩环境单独加载。
     · PRECACHE 64 → 65 条（+js/cheatsheet.js），请求数 +1；最大单文件仍是 app.js（114KB，未动 biggestGzKB）。
     · 余量 2KB（实测 770KB / 772KB）；其余两条上限不放松。
   任务3（2026-10-31）第五次上调：subResources 57 → 58、gzTotalKB 772 → 782（+10KB，约 +1.3%），理由如下：
     · 本批是**功能批**：新增 1 个脚本 js/lookup.js（投料口全文精读高亮 + 点词小卡 + #/lookup 查词页 +
       bookmarklet 落点，实测 raw 25,459B / gzip 9,325B ≈ 9.1KB），另有接线与样式约 1KB
       （css/style.css +566B、material.js +299B、app.js 挂载 +118B、storage-keys.js +142B、index.html +98B）。
       本门禁口径实测 **779KB**（797,988B），782KB 是 2KB 容差（约 0.26%）——**超过即红**；
       下一批若还要动这条上限，必须重新拍板。
     · 为什么不能塞进 app.js：高亮要复用 material.js 的抓取结果与词库命中，还要能被
       tools/test-reader-highlight.js 在最小桩环境单独加载（词边界/已学优先/esc 注入/批大小四条断言）；
       塞进 346KB 的 app.js 既加不动体积，也测不了。
     · **biggestGzKB 不升**：本批没往 app.js 加净体积，反而删掉了文件头那份已漂移约 2000 行的
       分区索引注释（审计 P2-3），app.js 实测 gzip 116,088B（113.37KB）回到 114KB 内；
       今后 app.js 再贴线，先减负（注释/死代码）再说，不要再抬这条。
     · 余量 2KB（实测 779KB / 782KB）；其余两条上限不放松。
   任务2（2026-10-31）第六次上调：subResources 58 → 59、gzTotalKB 782 → 789（+7KB，约 +0.9%），理由如下：
     · 本批是**功能批**：新增 1 个脚本 js/earplay.js（磨耳朵播放器：队列 / 三种循环 / 0.8–1.2 倍速 /
       15-30-60 睡眠定时 / Media Session 五类 action / 整包 CacheStorage 离线），实测 gzip 6,763B
       （raw 20,899B）；样式 .ep-* +433B、index.html 接线 +162B、app.js 路由与校验 +49B。
       本门禁口径实测 **787KB**（805,890B），789KB 是 2KB 容差（约 0.25%）——**超过即红**；
       下一批若还要动这条上限，必须重新拍板。
     · 为什么不能塞进 app.js：播放器要独持一个 audio 元素与一个独立缓存桶，且要能被
       tools/test-earplayer.js 在最小桩环境直测（fmtBytes/summaryLine/nextIndex/prevIndex）；
       塞进 345KB 的 app.js 会再次贴 114KB 线，也测不了纯函数。
     · **音频不算预算**：100 个 mp3（1.93MB）**不进 PRECACHE**，不进 subResources/gzTotal——
       本门禁只量"外壳"。音频由播放器写进独立桶 fte-earpack-v1，首访一个字节都不多下；
       sw.js 的 NO_CACHE_RE 同时把 audio/ 排除在外壳桶之外（防止播放时顺手写进外壳桶）。
     · **biggestGzKB 不升**：app.js 只加了路由与 _need 一行，实测 gzip 116,137B（113.42KB），仍在 114KB 内。
     · 余量 2KB（实测 787KB / 789KB）；其余两条上限不放松。
   内容批 A（2026-10-31）第八次上调：gzTotalKB 793 → 796（+3KB，约 +0.4%），理由如下：
     · 本批是**内容批 A**：U11 +67 条产业链词汇（首批 30 + 上游原料与化学 37；复核后删 3 条与站内近义
       重复 + 1 条依据不符，补 monomer / oligomer / hydrolysis stabilizer / antioxidant 4 条，仍为 67 条），
       六字段齐全、例句为商务/技术语境；js/data.js gzip **+6.4KB（53,020 → 59,489B）**。
       本门禁口径**实测 794.07KB（813,129B）**，796KB = 实测 + 约 2KB 容差（约 0.25%）——**超过即红**；
       下一批（B/C）若还要动这条上限，必须重新报实测、重新拍板。
     · **不新增脚本/请求**：subResources 仍 59、PRECACHE 仍 67 条；biggestGzKB 仍 114（app.js 113.68KB 未动）。
     · 为什么值得花：A 批补的是复膜胶配方/原料层最常被客户与供应商问到的术语（异氰酸酯体系、多元醇、
       单体/低聚物、结构参数、固化机理、助剂），内容类体积按站点纪律只能跟着涨，但只涨在 data.js 一个文件里。
     · 余量 2KB（实测 794.07KB / 796KB）；其余两条上限不放松。
   内容批 B（2026-10-31）第九次上调：gzTotalKB 796 → 803（+7KB，约 +0.9%），理由如下：
     · 本批是**内容批 B**：U11 +67 条复合工艺与设备词（干复设备部件 / 张力与收放卷 / 干燥与粘度 /
       涂布方式与制版 / 特种涂布与固化 / 挤出复合 / 分切与收卷），六字段齐全、例句为工艺语境；
       查重剔除 5 条与站内近义/重复的候选（smoothing roll、transfer roll、metering roll、
       enclosed doctor blade system、adhesive circulation system），另有 2 条依据不足未收。
       js/data.js gzip **+6.6KB（59,489 → 66,065B）**。
       本门禁口径**实测 800.49KiB（819,705B）**，803KB = 实测 + 约 2KB 容差（约 0.25%）——**超过即红**；
       下一批（C）若还要动这条上限，必须重新报实测、重新拍板。
     · **不新增脚本/请求**：subResources 仍 59、PRECACHE 仍 67 条；biggestGzKB 仍 114（app.js 113.68KB 未动）。
     · 为什么值得花：B 批补的是干式/无溶剂/挤出复合现场最常被问到的工艺与设备词（预热部/复合部/冷却部、
       背压辊/复合辊、磁粉制动器/浮动辊/锥度张力/三种收卷方式、热风冲击与对流干燥/恒降干燥段、
       光辊/逆向辊/气刀/幕帘/狭缝口模、气隙/缩幅/螺杆末压/锚固剂、EPC/分切刀/收卷硬度），
       体积只涨在 data.js 一个文件里。
     · 余量 2KB（实测 800.49KiB / 803KB）；其余两条上限不放松。
   内容批 C（2026-10-31）第十次上调：gzTotalKB 803 → 809（+6KB，约 +0.75%），理由如下：
     · 本批是**内容批 C**：U11 +68 条检测/缺陷/结构/法规词（检测方法与仪器 / 缺陷名与现象 /
       基材与结构 / 法规与认证），六字段齐全、例句为检测与合规语境；查重先剔除 22 条与站内同义/
       重复的候选（tensile strength、moisture content、Young's modulus、wrinkle、orange peel、
       bag swelling、FDA、REACH、MSDS、heat resistance、drop test、printability、stiffness、
       sterilization、base film、phthalate、transparency、slip agent、anti-blocking agent、
       adhesion strength、cellophane、SVHC），另有 14 条无讲义依据未收。
       js/data.js gzip **+6,015B（66,065 → 72,080B）**。
       本门禁口径**实测 806.37KiB（825,720B）**，809KB = 实测 + 约 2.5KB 容差（约 0.31%）——**超过即红**；
       本轮 1000 词收口，再动须重新拍板。
     · **不新增脚本/请求**：subResources 仍 59、PRECACHE 仍 67 条；biggestGzKB 仍 114（app.js 113.68KB 未动）。
     · 为什么值得花：C 批补的是验货与客诉现场最常被问到的检测方法（落镖/抗穿刺/爆破/撕裂强度/
       卡尔费休/气相色谱/DSC/来料检验/封口剥离/蒸煮与泄漏试验）、缺陷名（缩孔/晶点/弓形/梅花芯/
       纸芯压扁/断膜/反粘/封口污染）、结构层语义（芯层/涂层/外层/印刷层/阻隔层/吹膜/流延/离聚物/
       粘结树脂/对称与非对称结构/胶层/热封膜/不透明度/白度）与法规认证（EU 10/2011、食品接触合规、
       GMP、NIAS、重金属、EPR、1935/2004、再生料/再生含量、可堆肥、碳足迹、LCA、甲苯二胺、矿物油）。
     · 余量 2.5KB（实测 806.37KiB / 809KB）；其余两条上限不放松。
   内容批（播客导入第 1 批，2026-11-01）第十一次上调：subResources 59 → 60、gzTotalKB 809 → 819（+10KB），理由如下：
     · 本批是**功能批**：新增 js/podcast.js（RSS/Atom 列集 → 选集载入、单集页面尽力提取音频直链、
       音频直链、可选字幕），复用字幕页的 cues / 四档 / A-B / 逐句笔记；README/CHANGELOG/版本同步。
       构成：podcast.js gzip **8,379B** + subtitle.js 增长 **+319B** + index.html 等约 **1.5KB**。
       本门禁口径**实测 816.30KiB（835,892B）**，819KB = 实测 + 约 2.5KB 容差（约 0.30%）——**超过即红**。
     · **新增 1 个子资源**：subResources 59 → 60（index.html 新增 js/podcast.js）；PRECACHE 同步 67 → 68 条
       （含 ./js/podcast.js，**不含任何音频**）；biggestGzKB 仍 114（app.js 113.71KB 未动）。
     · 为什么值得花：把「听的东西」从本地拖文件升级成粘贴链接（RSS 列集 / 单集页面 / 音频直链 + 可选字幕），
       并复用既有字幕练习全链路；远程音频跨域时禁用波形并写明原因（解码需要 CORS），不静默失败。
     · 余量 2.5KB（实测 816.30KiB / 819KB）；其余两条上限不放松。
   内容批（AI 中文轨，2026-11-01）第十二次上调：subResources 60 → 61、gzTotalKB 819 → 826（+7KB），理由如下：
     · 本批是**功能批**：新增 js/subtranslate.js（字幕页「🌐 AI 中文轨」：缺中文的 cues 每批 18 句走
       Tutor.callChat → llm.js，system 无条件追加 FACT_GUARD，返回逐句对应 JSON 数组；按 cue 文本 hash
       缓存 localStorage（fte-sub-zh-v1，派生数据、backup:false）；无 Key 置灰 + 去设置入口；长集二次确认）。
       构成：subtranslate.js gzip **6,529B** + subtitle.js 增长 **+343B** + app/storage/index 等约 **1KB**。
       本门禁口径**实测 823.26KiB（843,018B）**，826KB = 实测 + 约 2.5KB 容差（约 0.30%）——**超过即红**。
     · **新增 1 个子资源**：subResources 60 → 61（index.html 新增 js/subtranslate.js）；PRECACHE 同步
       68 → 69 条（含 ./js/subtranslate.js，**不含任何音频**）；biggestGzKB 仍 114（app.js 113.75KB 未动）。
     · 为什么值得花：把「只能读英文」升级成「英中对照」，并复用既有四档字幕（全部/英语/隐藏/中文）；
       分批发送 + 术语原样 + 披露出口，避免把整集一次性发给第三方、也避免 AI 译文被当成范本。
     · 余量 2.5KB（实测 823.26KiB / 826KB）；其余两条上限不放松。
   内容批（对练对齐，2026-11-01）第十三次上调：gzTotalKB 826 → 838（+12KB），理由如下：
     · 本批是**功能批（现有 AI 对练的增量，不推倒重来）**：js/tutor.js 新增 18 个外贸角色扮演场景
       （10 类，每个带脚本化老师开场白、0 请求）、自动双语字幕（同一条回复内 `---ZH---` 分隔解析，
       0 额外请求，解析失败回退英文单语 + 保留「🌐 翻译」）、「💡 不会说」求助、`[[word]]` 生词高亮
       + 点词小卡 + 收进既有 FSRS 队列 + 场景生词汇总；css/style.css 同步加对应样式块。
       构成：**js/tutor.js gzip +11,380B（raw 134,398 → 166,550）+ css/style.css +267B**。
       本门禁口径**实测 834.63KiB（854,666B）**，838 = 实测 + 约 2.5KB 容差——**超过即红**。
     · **不新增脚本/请求**：subResources 仍 61、PRECACHE 仍 69 条（本批无新脚本文件）；
       biggestGzKB 仍 114（app.js 113.75KiB 未动）。
     · 为什么值得花：这四项是把桌面 GLM-Realtime 陪练客户端「卸载后只用本站」所缺的功能补齐
       （场景覆盖真实外贸流程 18 个环节、英中对照不用再手动点翻译、不会说时给可复述的说法、
       生词当场收卡进复习队列）；体积只涨在 tutor.js 一个文件里，没有新增请求。
    P15（2026-11-06）第十次上调：gzTotalKB 838 → 839（+1KB，约 +0.12%），理由如下：
     · 本批是**补库存 + 一个出口按钮**，不是功能膨胀：sources.js 新增 2 条「按句/按短语查读法」
       音源（SayNative / Forvo，各含 desc + why 两段中文，gzip 约 +0.7KB）并新增领域一格 query；
       listen-linkers.js 每张卡加「🔗 看这句真人怎么连」按钮 + 复制逻辑 + 页内一句说明（约 +0.9KB）。
       文案已先压缩一轮（初稿约 +1.2KB gzip，压到 +0.7KB，事实未变）。
     · **不新增脚本/请求**：subResources 仍 61、PRECACHE 仍 69 条；biggestGzKB 仍 114（app.js 未动）。
     · 为什么值得花：站内「连读弱读」25 张卡是固定语料、TTS 又按拼写读、念不出真连读——
       本批给的是「查自己那一句」的出口，补的是这一格，不是又一份目录。
     · 余量只留约 1.4KB；其余两条上限不放松。
    v1.30.0 递增批（2026-11-10）第十一次上调：gzTotalKB 839 → 841（+2KB，约 +0.24%），理由如下：
     · 本批是**内容/交互小批**（按用户转来的三篇外部参考文章筛选落地，不做功能膨胀）：
       js/phonemes.js 新增「🔀 同形异音」9 组（名词/动词两读音标 + 中文义 + 外贸例句，补「一条词条
       只能存一个 ipa」那一格）；js/sources.js 补 4 条站外外链音源（Breaking News English /
       每日英语听力 / Merriam-Webster / EnglishClub）；js/app.js coachTick 加「切后台/锁屏不计时」守卫；
       js/material.js 加一句「练自己的话」引导；css/style.css 加同形异音样式块。
     · **已先按纪律减负**：文案压过一轮（初稿实测 840.33KiB → 压到 840.04KiB，省 304B），
       仍差 1,062B；再压就只能删教学内容（同形异音减 3 组或音源减 2 条），故按流程报实测后
       经用户批准上调（**不是先改上限**）。
       本门禁口径**实测 840.04KiB（860,198B）**，841 = 实测 + 约 1KB 容差——**超过即红**。
     · **不新增脚本/请求**：subResources 仍 61、PRECACHE 仍 69 条（本批无新脚本）；
       biggestGzKB 仍 114（app.js 113.75KiB 未动）。
     · 余量只留约 1KB（本仓库历史上最紧的一档）；其余两条上限不放松。
    P21 通用地基批（2026-11-15）第十二次上调：gzTotalKB 841 → 846（+5KB，约 +0.59%），理由如下：
     · 本批做的是**需求方明确指出的地基缺口**（评估文档：站的形态是「地基薄 + 骨架强 + 塔尖极高」），
       三件都落在「通用英语是专业英语的基础」这条判断上，不是功能膨胀：
       ① js/player.js 新增 listenLevel（朗读期麦克风电平哨兵）+ js/tutor.js 朗读期挂哨兵、
         触发即 Player.stop() 掐掉朗读 —— 这是"能插话"的**唯一**非 Realtime 实现路径
         （不引入 WebSocket、不引入依赖、不换识别引擎）；同时把静音判停（1.2/2.5/4s）与
         识别语言（en-US / zh-CN）做成显式设置，补「允许卡壳」「中英切换」两格。
       ② js/lookup.js 词卡新增「词族 / 形近」提示：**按需现算、不落关系数据文件**。
         全量关系表要 +15~25KB gzip（README 口径推算），而本门禁余量只有 1KB，故刻意改成
         「打开某张词卡时对这一个词算」——复用 js/score.js 的 wordSimilar（单一实现），
         零新增数据文件、零新增请求。
       ③ index.html「🔍 数据去向」新增一行：把「插话打断开启时麦克风在朗读期保持开启、
         声音只在本机做音量判定、随后照常走浏览器在线识别」如实写清（隐私口径不靠口头承诺）。
     · **已先按纪律减负**：三处新文案都按最短可读写（设置项 title/说明、CSS 只用 4 条规则），
       仍未压进 841，故按流程报实测：本门禁口径**实测 843.24KiB（863,478B）**，
       846 = 实测 + 约 2.8KB 容差（与历史上 +2~2.6KB 容差同档）——**超过即红**。
     · **不新增脚本/请求**：subResources 仍 61、PRECACHE 仍 69 条（本批无新脚本、无新文件）；
       **biggestGzKB 不升**：app.js 一个字节没动（本批刻意把词关系放进 lookup.js，
       因为 app.js 距 114KB 上限只剩 65B 余量）；其余两条上限不放松。
    P22 到期词短文批（2026-11-15）第十三次上调：gzTotalKB 846 → 848（+2KB，约 +0.24%），理由如下：
     · 本批补的是「换个语境再用一次」这一格（FSRS 管什么时候再见，不管能不能在新句子里认出来）：
       js/today.js 新增到期词短文区块（约 110 行，含 p22DueWords/p22System/p22User/p22Run/
       p22Body/p22Block）、css/style.css 新增 .td-story 样式块、
       tools/test-ai-prompt-inventory.js 登记第 13 个 AI 调用点与第 17 个渲染点。
     · **词表零新增**：到期词从 progress.flash 现取（口径与 countDue 同源），不新增任何数据文件。
     · **不新增脚本/请求**：subResources 仍 61、PRECACHE 仍 69 条；**biggestGzKB 不升**（app.js 未动）。
     · 本门禁口径**实测 846.31KiB（866,617B）**，848 = 实测 + 约 1.7KB 容差——**超过即红**。
    P24 漏学积压显式化（2026-11-15）第十四次上调：gzTotalKB 848 → 851，理由如下：
     · 本批只改 js/today.js 一处文案：到期卡超过一轮上限（DUE_SESSION_CAP=30）时，第 1 步写明
       「本轮先做 30 张，还剩 N 张（会一直留着，不会跳过）」——把漏学后的暗账变成明账。
     · 不新增脚本/请求（subResources 仍 61、PRECACHE 仍 69 条）；app.js 未动（biggestGzKB 不升）。
     · 本门禁口径**实测 848.09KiB（868442B）**，851 = 实测 + 约 2KB 容差——**超过即红**。
    P30 音块级精听批（2026-11-19）第十五次上调：gzTotalKB 851 → 860（+9KB，约 +1.06%），理由如下：
     · 本批补的是「句子内部再往下切的音频粒度」——外部材料评估里唯一精确指出的站内空档：
       站内 A-B 只能整句循环，而丢单点在词缝里那 1~2 秒（thickness/sickness、连读弱读、吞音）。
       js/subtitle.js 新增波形打点（复用 abWindowOf 已存在但从未接 UI 的 markA/markB）、
       clampToCue、marksOf/abWindowNow、片段库（读盘净化 + 上限 200 + 只存时间点）与整块 UI；
       js/player.js 新增 waveTimeAt（waveSegRange 的逆映射，同一套口径）+ 波形画 A/B 竖线；
       css/style.css 加 .sub-clip 片段行；js/storage-keys.js 登记 fte-seg-clips-v1（进备份）。
     · **已先按纪律减负**：注释按最短可读写压过一轮，仍压不进 851（本批是**新增一层能力**，
       不是文案微调），故按流程报实测：本门禁口径**实测 856.66KiB（877,219B）**，
       860 = 实测 + 约 3.3KB 容差（与历史 +2~2.8KB 同档略宽，因本批改动面跨三个文件）——**超过即红**。
     · **不新增脚本/请求**：subResources 仍 61、PRECACHE 仍 69 条（本批无新文件）；
       **biggestGzKB 不升**：app.js 一个字节没动（js/subtitle.js 由 19,877B → 24,952B gzip，
       是最大单文件之外的第二档，budget 只盯最大单文件，故此项不触发）。
     · 已守单一数据源：`abTick` 调用点仍 1 处、`abWindowOf` 定义仍 1 处、绘制仍只有 drawWave 一份、
       subtitle.js 仍无 getContext；新增的只有“哪两个秒数”和“存不存下来”。
    内容批（U13 船务术语，2026-11-21）第十六次上调：gzTotalKB 860 → 862（+2KB，约 +0.23%），理由如下：
      · 本批是**内容批**：js/data-ocean.js（U13）追加 23 条船务术语——提单种类 10、箱型运输模式 2
        （MLB / A-W）、计费单位 3（W/T、M/T、W/M）、装运条款 8；每条含中英释义与外贸例句，
        UCP 600 第 3/20/27/31 条口径写进文案（immediate/prompt 银行不予理会，不换算天数）。
      · **已先按纪律减负**：data 文件本身无注释/死代码可删；压缩例句译文会伤教学内容，
        故按流程报实测。本门禁口径**实测 860.51KiB（881,158B）**，
        862 = 实测 + 约 1.5KB 容差——**超过即红**。
      · **不新增脚本/请求**：subResources 仍 61、PRECACHE 仍 69 条（新增的只是数据与门禁文件，
        不进 index.html 子资源、不进 PRECACHE）；biggestGzKB 仍 114（app.js 未动，实测 113.97KiB）。
      · 依据：tools/vocab-shipping-sources.json（23 条 100% 覆盖 + 11 条材料错误拒收）；
        新门禁 tools/test-shipping-terms.js。其余两条上限不放松。
     P0-2/P0-3 跟读逐词诊断批（2026-11-24）第十七次上调：gzTotalKB 862 → 874（+12KB，约 +1.39%），理由如下：
      · 本批是**功能批**（用户反馈：「音高曲线/语速对我用处不大，要的是哪个词读错、正确读法是什么」）：
        js/acoustic.js 新增单词级离线判定（音节数/重音位置/词尾擦音/长元音时长，+约 4KB gzip）；
        js/eval4.js 新增 shadowAssess 编排 + Azure 音素级解析到「逐音素」+ 逐词渲染（+约 7KB gzip）；
        js/phonemes.js 新增句子风险清单与语调方向（+约 1KB gzip）；css 新增诊断面板样式（+约 1KB）。
      · **已先按纪律减负**：app.js 删掉整段旧 fillAcoustic（-2,253B 源码，gzip 113.97 → **113.37KiB**），
        声学统计改为 eval4.js 里的 <details> 折叠项，不是新增一套平行的声学代码。
        本门禁口径**实测 871.75KiB（892,675B）**，874 = 实测 + 约 2.2KB 容差——**超过即红**。
      · **不新增脚本/请求**：subResources 仍 61、PRECACHE 仍 69 条（三个被改的文件都已在
        index.html 子资源与 PRECACHE 里；新文件只有门禁 tools/test-shadow-diag.js，不进站点包）；
        **biggestGzKB 不升**（app.js 反而降了 0.6KiB，仍 114）。
      · 依据：新门禁 tools/test-shadow-diag.js（35 条：判定方向 / 语调方向 / Azure 25 音素点名 /
         一份录音不复读 / 未配 Key 不给假分）。其余两条上限不放松。
      讯飞 ISE 第二评测引擎批（2026-11-26）第十八次上调：gzTotalKB 874 → 881（+7KB，约 +0.80%），理由如下：
       · 本批是**功能批**（用户要求：Azure 中国区账号走不通，要能拿「逐词/逐音素」判定）：
         把讯飞语音评测 ISE 流式版作为**可切换**的第二评测引擎，与 Azure 并存，浏览器直连
         （wss://ise-api.xfyun.cn/v2/open-ise，Web Crypto 算 HMAC-SHA256 签 URL、Secret 不进网络头）。
         新增代码集中在 js/eval4.js（ise.js 已并入、省 1 个子资源；+约 6.9KB gzip），
         另加设置页 UI（index.html +29 行）与门禁 tools/test-ise.js（23 条，锁解析口径/签名安全/
         拾取口径——sr 如实透传、wordCheck 任意 sr 可判、静音必拒）。
       · **已先按纪律减负**：本批**新增 0 个子资源**（原独立 js/ise.js 并入 eval4.js 末尾，
         子资源 62 → 61；PRECACHE 70 → 69 条）；app.js 压掉 12 处装饰横幅 + 几段历史叙述
         （117,711 → 116,559B gzip，114.95 → **113.83KiB**，biggestGzKB 不升）；eval4.js 与
         acoustic.js 压掉文件头与 4 段历史注释（eval4 41.0 → 40.7KB，acoustic 10.7 → 10.2KB）。
         本门禁口径**实测 879.81KiB（900,923B）**，881 = 实测 + 约 1.19KB 容差（约 0.14%）——**超过即红**。
       · **不新增脚本/请求**：subResources 仍 61（讯飞引擎并入 eval4.js、PRECACHE 69 条）；
         **biggestGzKB 不升**（app.js 113.83KiB 反而下降）。
       · 依据：新门禁 tools/test-ise.js（23 条：XML 解析口径/音素分取 syll_score 而非 gwpp/dp_message
         判错/无效录音/签名 URL 不含 Secret/拾取口径——sr 如实透传、wordCheck 任意 sr 可判、
         全静音必拒、0.1s too-short）。其余两条上限不放松。 */
/* 稳定性修复批（2026-12-09）第十九次上调：gzTotalKB 881 → 885（+4KB，约 +0.45%），理由如下：
   · 本批不是新功能，是**全面排错后的正确性修复**：修掉「测试连接」必抛 ReferenceError、
     坏进度数据导致的启动崩溃、重复点跟读遗留麦克风、免按键 400ms 无限重开、
     切页后旧识别器覆盖新页面、SW 升级清空离线音频、导入部分失败成半新半旧档、
     以及 6 处异步竞态（播放器/磨耳朵/字幕/四维/AI 批改）。覆盖 12 个既有脚本，
     实测本门禁口径 884.5KB（905,694B），885 留约 0.5KB 容差——超过即红。
   · **已先按纪律减负**：sw.js 的 370 行历史版本注释（fte-v168 及以前，内容全在 CHANGELOG.md）
     压成 2 行，原始 −27.6KB、gzip −6.7KB；真实首访下载是净下降的。
     本批**新增 0 个子资源**（subResources 仍 61、PRECACHE 仍 69），最大单文件仍是 app.js
     （biggestGzKB 不升）。后续再加体积必须先压掉真实冗余，不能靠这条余量。 */
const BUDGET = {
  subResources: 61,      // 实测 61（60 脚本 + 1 样式表；本批无新脚本）
  gzTotalKB: 885,        // 实测 884.5KiB（稳定性修复批 +约 3.7KB，已先减负 sw.js 6.7KB；19 次上调）
  biggestGzKB: 114       // 实测 app.js 113.83KiB（未升）
};

check("引用子资源数 ≤ " + BUDGET.subResources, subResources <= BUDGET.subResources,
  "实测 " + subResources + "（新增脚本必须给旧脚本减负或调高上限并说明理由）");
check("JS+CSS gzip 总量 ≤ " + BUDGET.gzTotalKB + "KB", gzTotal <= BUDGET.gzTotalKB * 1024,
  "实测 " + kb(gzTotal) + "（加功能前先减负：超限即失败，棘轮只紧不松）");
check("最大单文件 gzip ≤ " + BUDGET.biggestGzKB + "KB（当前最大：" + biggestName + "）",
  biggestGz <= BUDGET.biggestGzKB * 1024, "实测 " + kb(biggestGz));
check("index.html 含启动骨架占位块（CLS 修复的载体，不得移除）",
  /boot-skeleton[\s\S]*?sk-block/.test(html));
check("boot-skeleton 有 CSS（min-height 撑满视口，防首屏布局跳动）",
  /boot-skeleton\{min-height:calc\(100vh/.test(fs.readFileSync(path.join(ROOT, "css", "style.css"), "utf8")));

console.log(pass ? "\n=== 性能预算门禁全部通过 ===" : "\n=== 有断言失败 ===");
process.exit(pass ? 0 : 1);
