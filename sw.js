/* ============ Service Worker · 离线可用（Cache First for shell）============
   策略（借鉴 workbox 的语义，但不引入依赖，避免离线站点反过来依赖 CDN）：
     - 站点外壳与数据文件：precache + cache-first（离线可用、秒开）
     - 同源其它 GET：stale-while-revalidate（先给缓存，后台更新）
     - 跨域（TTS / LLM / 汇率等外部 API）：一律不拦截，交给浏览器直连
   P1-D 新增「缓存写入闸」（S10 评审：缓存桶无上限增长）：三段策略不变，但**写入**收窄为
     ① 恰好命中 PRECACHE 的同源资源；② 无 query 的同源 GET 且 Content-Length ≤ MAX_EXTRA_BYTES；
     其余（大资产 js/vendor/** · models/**、带 query 的地址、非 http(s) scheme、体积未知）一律不写进外壳桶。
     依据实测：原实现把任何同源 200 basic 都 put，带 query 的一次请求即可让桶 59 → 60 条，
     且 js/vendor 下的大资产（phonemizer 1.26 MB）会与离线外壳抢同一桶；
     iOS 配额吃紧时外壳可能被连带淘汰。
   更新流程：改动文件后把 CACHE 版本号 +1；新 SW 安装完成会通知页面弹「有新版本」。 */

const CACHE = "fte-v169";   /* ★ v1.44.5 口袋复盘卡（借鉴 Gemini Live 20 分钟练法）：
                              AI 陪练「今日错题」卡新增「📋 口袋复盘卡」——一次 AI 调用生成
                              3 处修改 / 3 个可复用搭配 / 3 个明天开场，纯文本可复制进备忘录；
                              开场配纯前端「隐藏/揭晓」无提示抽查，不新增导航、不新增存储键、
                              不发第二次请求，结果只存内存、不进备份。FACT_GUARD 与披露出口照接。
                              减负：tutor.js 压缩 15 段已入 CHANGELOG 的历史注释，gzTotal
                              回落 903991→902135B（余 9B），未抬任何上限。
                              PRECACHE 清单与指纹不变（69 条），CACHE fte-v168 → fte-v169。

                              —— 上一批：v1.44.4 跟读后自动保存录音开关（E-8 真人校准）：
                              设置弹窗加「💾 跟读后自动保存录音」勾选（id=setAutoSaveRec，默认关），偏好写进 progress.autoSaveRec
                              （已登记键 fte-progress-v1，进备份，不新增键）；report() 诊断跑完后若开关开且 State.shadowUrl
                              存在则自动 Player.saveWav 下载 WAV，失败静默（浏览器可能拦自动下载，结果区手动「💾 保存」兜底）。
                              减负：app.js 再压 4 段已归档历史注释（P1-5 快照/P3 对话台词入池/单元完成口径/P28 搜索/P1-3），
                              gzTotal 回落 902431→902076、app.js 回落 114.14→113.23KiB，未抬上限。
                              PRECACHE 清单与指纹不变（69 条），CACHE fte-v167 → fte-v168。

                              —— 上一批：v1.44.3 跟读录音保存（E-8 真人校准工具）：js/player.js 加 Player.saveWav
                              （把跟读录音导出 16-bit WAV 下载，文件名带词），js/app.js 跟读流程加「💾 保存这份录音」
                              按钮 + shadowSaveRec 处理器 + data-action="shadow-save-rec" 委托。E-8 真人校准的前置
                              工具：用户用站点跟读 10+ 条高危词（thickness/scale-up/solvent-based/lead/film 等），
                              每条点「保存」落到下载目录，再放进 docs/audio-calibration/，我据此校准 18%/60ms 切分参数。
                              减负：app.js 压 5 段历史注释（合并页容器/词级跟读/活跃日台账/迁移标记/队列空两种），
                              gzTotal 回落 902999→902144 内、app.js 回落 114.13→113.2KiB，未抬上限。
                              PRECACHE 清单与指纹不变（仍 69 条），按纪律升 CACHE fte-v166 → fte-v167。

                              —— 上一批：v1.44.2 句风险词连字符归一批（2026-12-03，评估 E-5）：
                              phonemes.js 的 sentenceRisks 匹配前把连字符归一为空格，
                              句子里 `scale up` / `solvent based` 也能命中词库的 `scale-up` /
                              `solvent-based`；同时给 phonemes.js 减负（删一段历史注释）保预算。
                              PRECACHE 清单与指纹不变（仍 69 条），按纪律升 CACHE fte-v165 → fte-v166。
                              （下行起为历史批注）
                              ★ v1.44.1 评测结局与出题质量批（2026-11-28，评估 P2 独立发现 E-9/E-10）：
                              恢复此前叫停的评估任务，从 P2 清单落两项（E-11 关掉、E-8 待真人录音数据）：
                              · E-9 js/eval4.js：shadowAssess 返回值加 engineAttempted / engineUsed，
                                与既有 engine / error 合起来才能区分「没配 Key 走离线」与「配了 Key 但在线失败」
                                （单看 engine 都是 offline）。调用方 app.js 忽略返回值 → 纯字段扩展，安全。
                                门禁 test-shadow-diag 补 4 条（在线成功 / 没配 Key / 在线失败带 error + 披露出口），35→39。
                              · E-10 js/quiz.js：加同根词互斥——stemOf/sameStem（保守词干：只剥常见派生后缀、
                                词干≥4，避免 film/filing 误并）；pickDistractors 与 AI 周测 aiqParse 都过滤同根选项，
                                aiqSystem prompt 加「选项不得同根」规则。门禁 test-p20 补 6 条，纯函数正负例 + 解析丢弃。
                              减负：压缩本批新增注释 + 后缀数组改单正则，gzTotal 回落到 902106B（余 38B），未抬上限。
                              门禁：test-shadow-diag 39/39、test-p20 全绿、test-all exit 0。
                              PRECACHE 清单与指纹不变（仍 69 条），按纪律升 CACHE fte-v164 → fte-v165。

                              —— 上一批：v1.44.0 提示词科学化批（2026-11-28，check-prompt-v2.md 驱动）：
                              按「先完善提示词 → 再执行检查」口径，把面向用户的措辞逐条打分
                              （可验证 / 不夸大 / 接披露出口），落 14 条优化（C-1~C-14）。
                              · js/radar.js：「能力证据」栏目保留（test-boot 锚点），但补「练习反馈口径」
                                不夸大；「站内相对水平」→「站内练习反馈，非官方量表、非能力证明」（L173/L219/L334）；
                                overall 样本门文案写明「需有效测评 ≥3 条且已测维度 ≥3 个」（SCORE-INTERPRETATION #1 硬门槛）。
                              · js/eval4.js：在线引擎失败（Azure/讯飞）sop-warn 追加 disclosureHtml()（C-2/C-10），
                                失败提示写明「仅声学参考，音素级需在线」。
                              · js/acoustic.js：findings 加判据文案（音节「能量隆起计数+可能吞音/多读」、
                                擦音「最后 120ms 高频比 < 1.25×」、长元音「参考 ≥ 90ms」、整体时长「参考 = 音素数×75ms+50ms」）。
                              · js/phonemes.js：句语调方向加「只给方向，没测你的实际音高；测音高看声学统计折叠项」。
                              · js/tutor.js：10 分制标「未落盘、不可核验」，system prompt + 复选框 + 预设 toast 三处同步。
                              门禁：test-boot 加严（能力证据 + 练习反馈口径同现）；test-shadow-diag / test-ai-prompt-inventory /
                              test-honesty 全绿。PRECACHE 清单与指纹不变（仍 69 条），按纪律升 CACHE fte-v163 → fte-v164。

                              —— 上一批：v1.43.1 讯飞 ISE 并入 eval4（2026-11-26）：
                              接入讯飞语音评测（ISE 流式版）作为**可切换**的第二评测引擎，与 Azure 并存；
                              前提是 Azure 中国区走不通（站点 TTS/评测终结点硬编码全球域
                              *.speech.microsoft.com，填中国区 Key+Region 必然域名不匹配），所以换国内引擎。
                              · 讯飞引擎：wss://ise-api.xfyun.cn/v2/open-ise 浏览器直连——
                                Web Crypto HMAC-SHA256 签 URL（Secret 不进 URL，只发签名）、
                                首帧 ssb（read_sentence / ise / en_vip，英文文本前置 \uFEFF）、
                                1280 字节/帧裸 PCM 分帧（aus 首 1 中 2 末 4）、末帧 status=2 收流、
                                base64 XML → 与 Azure 同构的 {score,acc,flu,comp,words[]}。
                                音素分取值有依据：phone 节点**没有分数字段**（gwpp 只是识别置信度 log 概率），
                                故用所在 syll 的 syll_score×20；dp_message≠0 判读错（0 分）；
                                ARPAbet（dh/ax/…）→ IPA 映射后复用站内 HIGH_RISK 提示。
                              · js/eval4.js：新增 evalEngine/engineLabel/hasXfyun/paReady/iseFromPcm，
                                shadowAssess 按所选引擎分流（同一份录音），结果渲染与 azResultHtml 共用一套
                                az-word/音素 chip；保存时 src 记 azure / xfyun，两台引擎的分**不混算**。
                              · js/app.js：设置页新增 #setPaEngine 引擎下拉 + 讯飞 APPID/APIKey/APISecret
                                三输入（password）+ 「测试讯飞」自检（1 秒合成音走完签名→WS→分帧→解析，
                                被判无效也算链路通）+ open/save 回填与落库。
                              · js/radar.js：az* 三格只聚合**当前所选引擎**的记录，轴名随引擎显示（讯飞 ISE / Azure）。
                              · index.html：设置面板字段。
                              CSP 无需改动：无跨域 fetch，WebSocket 不受 connect-src 白名单影响且已是 *。

                              —— 上一批：v1.42.0 跟读逐词诊断批（P0-2/P0-3 · 2026-11-24，用户反馈直接驱动）：
                              用户原话：「输出一堆音高曲线/语速对我用处不大，需要的是告诉我哪个单词读的不对、
                              正确读法是什么，或者句子中哪个地方需要改进。」
                              · js/eval4.js：新增 shadowAssess（一份录音多路判定）+ Azure 音素级逐音素解析
                                （Words[].Phonemes[]，PhonemeLevel）+ 逐词渲染（最弱音素 → 正确音标 + 口型）；
                                声学统计从主输出降级为 <details> 折叠项。
                              · js/acoustic.js：新增 wordCheck（音节数 / 重音位置 / 词尾擦音高频比 / 长元音时长），
                                纯离线、Node 可测；只对单词录音生效（句子无法对齐，不猜）。
                              · js/phonemes.js：新增 sentenceRisks / sentenceTips（句子风险清单 + 语调方向），
                                风险词来自站内 HIGH_RISK 与词库音标，不靠拼写猜。
                              · js/app.js：跟读面板 report() 改为 fillDiagnosis()；语音识别参考分改成按钮
                                （它只能听实时麦克风、要再读一遍，不再作为流程默认一步）；删除旧 fillAcoustic。
                              · css/style.css：.shadow-diag / .az-row / .az-p 等诊断样式（红/黄/绿音素 chip）。
                              本批无新脚本、无新路由、无新导航项；PRECACHE 清单与指纹不变（仍 69 条），
                              按纪律升 CACHE 并刷新基线。

                              —— 上一批：v1.41.0 船务术语补丁批（2026-11-21）——
                              · js/data-ocean.js（U13）末尾追加 23 条船务术语：提单种类 10（正本/副本/已装船/
                                待运/联运/直达/多式联运/班轮/清洁/不清洁）、箱型运输模式 2（MLB / A-W）、
                                计费单位 3（W/T、M/T、W/M）、装运条款 8（partial / immediate / prompt /
                                optional port / optional charges / shipment not later than / in two equal lots /
                                monthly shipments）；每条字段齐全、GA 音标、去重后实收。
                              · 依据文件 tools/vocab-shipping-sources.json（23 条 100% 覆盖 + 11 条材料错误拒收）；
                                新增门禁 tools/test-shipping-terms.js。第三方二手清单未被用作事实来源。
                              · 本批无新脚本、无新路由、无新导航项；PRECACHE 清单与指纹不变（仍 69 条），
                                按纪律升 CACHE 并刷新基线。

                              —— 上一批：v1.40.0 音块级精听（P30 · 2026-11-19）——
                              · js/subtitle.js：波形上点 A/B 打点（复用 abWindowOf 的 markA/markB）
                                + ✂️ 片段库（键 fte-seg-clips-v1，按 文件名+起始秒，最多 200 条）；
                              · js/player.js：新增 waveTimeAt（waveSegRange 的逆映射）+ 波形画 A/B 竖线；
                              · css/style.css：.sub-clip 片段行样式；js/storage-keys.js 登记新键。
                              本批无新脚本、无新路由、无新导航项；PRECACHE 清单与指纹不变（仍 69 条）。
                              ── 上一批：v1.39.0 导航直观/美观/条理改造（P29 · 2026-11-15）：
                              · index.html：每个分组加一句面板说明（nav-cap）、每个入口拆成
                                图标 + 标题（nav-t）+ 一句副标题（nav-d），说·写组内用 nav-sec 分「说/写」两段；
                                链接数仍是 15、层级仍是 6、data-nav / href 一个没动。
                              · css/style.css：面板改卡片式（324px、缺口 8px、圆角 14px、超高可滚）、
                                入口两行 grid、靠右两组面板右对齐（不出屏）、焦点环覆盖键盘可达；
                                面板入口选择器带 .main-nav 提高特异性，防止手机端 `.main-nav a{display:flex}` 压回单行。
                              · js/app.js：点面板外部 / 按 Esc 收起分组；搜索「页面」类目改取 .nav-t 标题。
                              本批无新脚本、无新路由；PRECACHE 清单不变（69 条），按纪律升 CACHE 并刷新基线。

                              —— 上一批：v1.38.1 组名直白化（2026-11-15，用户试用反馈）——
                              · 只改 index.html 的四个 `<span class="ng-name">` 文案：
                                输入 → 听 · 读｜输出 → 说 · 写｜巩固 · 纠错 → 记 · 测 · 纠错｜实战 → 实操。
                              · `data-group`、全部 href / data-nav 与分组归属一律未动；
                                搜索「页面」类目读的是 #mainNav，故搜索里的「导航 · X」标签自动跟随。
                              · 起因：用户反馈「和之前没啥变化」——结构确实变了（17 → 15、9 个入口换组），
                                但抽象组名 + 一级仍 6 项 + 下拉默认收起 ⇒ 第一眼无感；组名改字面版解决可读性。
                              本批只改 index.html（预缓存内），无新脚本、无新路由；PRECACHE 清单不变（69 条），
                              按纪律升 CACHE 并刷新基线。

                              —— 上一批：v1.38.0 导航重排批（P28 · 2026-11-15）——
                              · index.html 导航重组：4 组按学习闭环重排并改名
                                （练 / 背与测 / 写 · 用 / 地图 · 进度 → 输入 / 输出 / 巩固 · 纠错 / 实战），
                                `data-group` 依次为 input/output/memory/practice；href 与 data-nav 一律未动；
                              · 「🗺 全站地图」「📅 计划与打卡」移出一级导航，降为今日页顶部/底部页内入口
                                （v1.37.0 先建出口，本批才摘；入口 17 → 15、一级项仍 6）。

                              —— 更早批次（历史记录，仍有效）——
                              v1.30.0 递增批（2026-11-10）：
                              · 音素页新增「🔀 同形异音」区块（js/phonemes.js + css/style.css）：9 组名词/动词
                                重音对照（contract / import / export / record / project / permit / produce /
                                laminate / compound），补「一条词条只能存一个 ipa」那一格；TTS 念不出两种重音，已写明；
                              · 计时诚实化（js/app.js coachTick）：页面切后台/锁屏时不计学习时长、不推进倒计时；
                              · 听音源目录 +4 条（js/sources.js：Breaking News English / 每日英语听力 / Merriam-Webster /
                                EnglishClub），全部站外外链、不搬运内容；
                              · 素材投料口加一句「练自己的话」引导（js/material.js）。
                              PRECACHE 清单不变（69 条；本批无新脚本），按纪律升 CACHE 并刷新基线。

                              —— 上一批：AI 对练功能对齐批（A 层 · 替代桌面 realtime_client，2026-11-01）：
                              · 场景库 18 个（10 类：开发客户/询盘报价/谈判/订单单证/生产催货/出货物流/收款售后/
                                客诉与质量/展会与验厂/技术答疑），每个带老师开场白；入口只在 AI 对练页，不新增路由；
                                现有快速开始与深度操练话题库扩而不删；
                              · 自动双语字幕：教练回复约定「英文 + ---ZH--- + 中文对照（+ ---USER-ZH--- + 学生句中文）」，
                                同一次回复里解析，不额外请求；解析失败回退英文单语（保留「🌐 翻译」）；
                              · 「💡 不会说」：中文求助 → 1–2 个自然英文说法 + 复述，选项带 🔊 跟读（复用 TTS/跟读）；
                              · 生词高亮：[[word]] → 可点小卡（词库查不到时 AI 释义兜底并披露）→ 加入单词卡（FSRS）；
                                场景结束可按「本场景生词」一键全收。
                              PRECACHE 清单不变（69 条；只改 js/tutor.js 与 css），按纪律升 CACHE 并刷新基线。

                              —— 更早批次（历史记录，仍有效）——
                              fte-v143 · AI 双语字幕第 2 批（2026-11-01）：新增 js/subtranslate.js（AI 中文轨，
                              分批 18 句 / 按句缓存 / 无 Key 降级 / 披露）；PRECACHE 68 → 69 条。
                              fte-v142 · 播客导入第 1 批（2026-11-01）：新增 js/podcast.js（RSS/Atom 列集 → 选集载入、
                              单集页面提取音频直链、音频直链、可选字幕）；远程音频跨域禁用波形并写明原因；
                              PRECACHE 67 → 68 条。
                              fte-v141 · 内容批 C（2026-10-31）：U11 +68 条检测/缺陷/结构/法规词，全站 1000 条；
                              词条 932 → 1000、U11 335 → 403、骨架 1105 → 1173；PRECACHE 清单不变（67 条）。
                             fte-v138 · P1 体验修正批（2026-10-31）：四项审计收口（不新增功能）：
                             · SW 更新原子性：install 改 addAll 全有或全无（v107 已做），本批补「失败时删掉本次空桶」；
                               预缓存请求 cache:"no-cache"（v107 已做，本批补门禁）；不自动 skipWaiting；
                             · 首访不重复下载：no-cache 走 304 校验（v107 已做，本批补门禁）；
                             · 缺脚本不静默：app.js 写 FTE_BOOT_FAILED，pwa-init 挂非白屏横幅点名（v113 已做，本批补门禁）；
                             · hero 可读性：引导句白系 92%（对比度 1.60:1 → 7.66:1）；装饰层 ≤1023px 隐藏、
                               ≥1024px 留 260px 走廊，与 hero-tags/hero-cta 矩形相交 0（CDP 四宽度实测）。
                             PRECACHE 清单不变（67 条，只改内容），按纪律升版并刷新基线。

                             —— 更早批次（历史记录，仍有效）——
                             fte-v137 · 任务2（2026-10-31）：磨耳朵播放器（#/earplay）：
                             · 新增 js/earplay.js：播放队列 / 单句循环 / 整包循环 / 0.8–1.2 倍速 /
                               睡眠定时（15-30-60 分钟）/ Media Session（锁屏播放/暂停/上一句/下一句/停止/快进快退）；
                             · 整包离线：100 个预生成 mp3 下载进**独立缓存桶** fte-earpack-v1，
                               播放时优先从该桶取 blob（断网、锁屏都能放），可一键清除；
                             · **音频不进 PRECACHE**：NO_CACHE_RE 已把 audio/ 排除在外壳桶之外
                               （mp3 单条 8.6–52.9KB、合计 1.93MB，塞进外壳桶会拖垮首访、抢占 iOS 配额），
                               外壳桶与音频桶各管一段；
                             · 入口在「🎧 真实商务听音源」页内，不新增导航；无新增 localStorage 学习键（缓存桶 fte-earpack-v1 按 media/不进备份登记）。
                             PRECACHE 清单 66 → 67 条（+js/earplay.js），先升 CACHE 再刷新基线。

                             —— 更早批次（历史记录，仍有效）——
                             fte-v136 · 任务3（2026-10-31）：查词 / 阅读高亮 / bookmarklet：
                             · 新增 js/lookup.js：投料口全文精读（已学词 / 词库命中未学两种高亮，
                               点词出小卡：朗读 / 复制 / 加入单词卡 / 标记已会 / 无需再提示）；
                               正文按段分批渲染（每批 40 段），长文不卡主线程；
                             · 新增 #/lookup 查词页（bookmarklet 从任意网页带 ?w= 跳入；未命中给复制 +
                               AI 解释，走既有 Tutor.callChat + FACT_GUARD + AIDisclosure）；
                             · 新增 2 个存储键：fte-lookup-pref-v1（进备份）/ fte-lookup-miss-v1（不进备份）；
                             · material.js 挂载阅读区与「查词」入口；css 增 .rd-* 与词卡样式。
                             PRECACHE 清单 65 → 66 条（+js/lookup.js），先升 CACHE 再刷新基线。

                             —— 更早批次（历史记录，仍有效）——
                             fte-v135 · 任务1（2026-10-31）：一页纸速查小抄（#/cheatsheet）：
                             · 新增 js/cheatsheet.js（只重排既有语料的「来源 key → 整句」，不新造内容）：
                               SOP 客户动作句 / 催款话术、真实来信的正确回信范句、单元词条例句，
                               按 7 阶段编排，可筛选/朗读/复制/打印（A4 黑白、按阶段分页）；
                             · index.html 挂在 app.js 之前；入口在「实操 SOP」页顶部按钮（一级导航不变，仍 6 项）；
                             · css/style.css：.cs-* 版式 + @media print；无新增存储键、无新增 AI 调用点。
                             PRECACHE 清单 64 → 65 条（+js/cheatsheet.js）。

                             —— 更早批次（历史记录，仍有效）——
                             fte-v134 · P20（2026-10-30）：外部素材评估的落地批（AI 周测 + 投料口 AI 理解题 + AGENTS.md）：
                             · js/quiz.js：新增 QuizAI——按「本周学过的单元 + 常错词 + 易错点」出 10 题，
                               投料口材料出 5 题；作答时不显示对错、交卷后逐题讲错；不写盘/不计成绩/不作能力证据；
                             · js/app.js / js/material.js：各挂一个挂载点（不新增导航、不新增存储键、不新增脚本）；
                             · js/tutor.js：callChat 加可选 opts（默认 0.7/600 不变），本批用 0.35/1800；
                             · css/style.css：.option.selected 选中态（AI 题作答用）。
                             PRECACHE 清单不变（64 条），按纪律先升 CACHE 再刷新 tools/precache-baseline.json 的 cache/minVersion。

                             —— 更早批次（历史记录，仍有效）——
                             fte-v133 · P14（2026-10-27）：外部材料评估的落地批（Hy-SimulMT + 英语学习导航站）：
                             · tutor.js：新增「⏱ 首响计时 + 先给半句」——量「轮到你说话 → 识别出第一个词」，
                               会话内内存态（不落盘/不计入打卡/不作为能力证据），超 6s 给可执行提示；
                             · sources.js：真实听音源目录补库存（商务/外贸/制造/多国口音向），全部站外外链；
                             · 不接 Hy-SimulMT 本体（30B、需 Linux+NVIDIA、本站无后端），只借「延迟度量」思路。
                             改的是 js/tutor.js / js/sources.js 内容，PRECACHE 清单不变（64 条），
                             按纪律先升 CACHE 再刷新 tools/precache-baseline.json 的 cache/minVersion。

                             —— 更早批次（历史记录，仍有效）——
                             fte-v132 · P13（2026-10-26）：导航一级收敛 9 → 6 + 「首页」改名「全站地图」：
                             · 一级项 = 2 直链（今日/课程）+ 4 任务分组（练 / 背与测 / 写·用 / 地图·进度）；
                               入口总数仍 18（棘轮门禁只许降不许升）；
                             · 原「🏠 首页」→「🗺 全站地图」，收进「地图 · 进度」组；9 处 breadcrumb 同步；
                             · 改的是 index.html / js/*.js（面包屑文案）/ css（无新增文件）内容，PRECACHE 清单不变（64 条），
                             按纪律先升 CACHE 再刷新 tools/precache-baseline.json 的 cache/minVersion。

                             —— 更早批次（历史记录，仍有效）——
                             fte-v131 · P12（2026-10-26）：首次引导收敛 + 首屏顺序（外部反馈「菜单很多、找不到重点」）：
                             · 首访横幅从「2 个并列起点」收成「1 个主行动（今天第 1 步）+ 1 条测起点文字链」；
                             · 今日页「岗位任务画像」从五步清单**之前**挪到清单之后（首屏少一个决策点）；
                             · 点横幅主行动会滚到第 1 步并高亮（.ob-flash），给出可感知的「从这里开始」。
                             PRECACHE 清单不变（64 条，无新增文件）；改的是 app.js / today.js / css/style.css 内容，
                             按纪律先升 CACHE 再刷新 tools/precache-baseline.json 的 cache/minVersion。

                             —— 更早批次（历史记录，仍有效）——
                             fte-v130 · P11（2026-10-26）：段级间隔复听 + 阶段内断点续学（Echo Loop 评估的落地批）：
                             · 新增 ./js/seg-review.js（段=有到期日/完成态/学习对象；7 轮 6h→28d 阶梯）；
                             · PRECACHE 63 → 64 条（新增 ./js/seg-review.js；./js/data-cando.js 随本批一并入库）；
                             · app.js（闯关完成打点 + 断点续学）、today.js（第 3 步到期段优先）内容也变了。
                             按纪律**先升 CACHE，再刷新 tools/precache-baseline.json**。

                             —— 更早批次（历史记录，仍有效）——
                             fte-v129 · P1-6/P1-8（2026-10-24）：PRECACHE 清单不变（58 条），改的是听力训练质量：
                             · 盲听新增「🎲 变异听」——每句随机 口音×语速（0.85/1.0/1.15），
                               非 native 引擎诚实降级为只变速（accentVoiceName 覆盖不到 azure/google）；
                             · 连听完毕自动出「听后测」：从刚播过的句子里抽 3 句「听句选意」，
                               题目全部本地生成（站内已核对语料），结果进 progress.listenCheck 作能力参考，不计打卡。
                             清单内文件（js/app.js · js/today.js）内容变了，按纪律 +1。

                             —— 更早批次（历史记录，仍有效）——
                             fte-v112 · P0-3/P0-4（2026-10-24）：PRECACHE 清单不变（58 条），改的是「练完不丢」：
                             · AI 陪练对话持久化（fte-tutor-chat-v1，最近 40 条，刷新/跨天恢复，可随备份迁移）；
                             · 自由表达分析录音留档（IndexedDB fte-speech-audio，最近 30 条）+ 本次/历史回听，
                               语速/流利度计时改用真实音频时长（不再被尾部长静音污染）；
                             · 录音只存本机、blob 不进导出备份（storage-keys.js 已登记两条新键）。
                             清单内文件（js/tutor.js · js/speech.js · js/storage-keys.js）内容变了，按纪律 +1。

                             —— 更早批次（历史记录，仍有效）——
                             fte-v111 · P0-1 声学反馈（2026-10-24）：PRECACHE 57 → 58 条（新增 ./js/acoustic.js）：
                             · 跟读五步闭环⑤「对比与评分」新增「🎙 你的音高曲线（声学实测）」——
                               录音 blob 解码出 PCM，自相关测基频 + 停顿统计（js/acoustic.js 纯函数）；
                             · js/player.js 新增 Player.decodeMonoPcm（复用波形解码缓存，不改录音管线）；
                             · 诚实边界：只测用户自己的录音，不做假的「原声对照曲线」（TTS 无音频流）。
                             清单内文件（js/app.js · js/player.js）内容变了 + 清单本身变了，按纪律 +1。
                             fte-v110 · P0 修正批（2026-10-24）：PRECACHE 清单不变（57 条），改的是内容修正与录音上限：
                             · U1「首次询盘」对话从 LED 灯具改写为软包装复合袋场景（句数不变，仍是 12 句）；
                             · 音素诊断录音兜底从固定 2.5s/3s 改为按参考句长度自适应（4–15s），
                               整句还没读完就被硬切的问题修正；
                             · tutor 追问上限文案 off-by-one、coachWeekly 周口径改 ISO 周（与 weekly.js 同算法）、
                               speech.js 填充词死代码清理、app.js 两处 PCM 过期注释更正。
                             清单内文件（js/data.js · js/tutor.js · js/speech.js · js/app.js · js/eval4.js）内容变了，按纪律 +1。

                             fte-v109 · 长列表分批渲染（2026-10-21 第三轮）：PRECACHE 清单不变（57 条），改的是长列表首屏成本：
                             · 术语库 324 条与 SOP 27 步改「首屏先画一批 + rAF 逐批追加」；
                             · 术语卡从「每条绑一次 click」改成文档级事件委托（324 次绑定 → 1 次）；
                             · Node 门禁 / 无 rAF 环境仍一次性全渲染，DOM 与旧行为等价。
                             清单内文件（js/glossary.js · js/sop.js）内容变了，按纪律 +1。
                             fte-v108 · 性能与触控收口（2026-10-21 第二轮）：PRECACHE 清单不变（57 条），改的是首屏成本与命中区：
                             · 首页「我的进度数据」「全站地图」两个默认折叠面板改为**展开才渲染**
                               （原来折叠也全量算趋势/周回顾/掌握度/保持率/四维/6 大区/功能卡；
                               4× CPU 节流实测首页切页 2.1s → 约 0.3s）；
                             · 触控目标：页头控件 / 跟读朗读 / SOP 行内按钮 / 术语卡朗读等高频控件
                               补 44×44 透明命中区（视觉尺寸不变）；密集行内小图标按已知取舍保留；
                             · README 增「已知取舍（诚实清单）」。
                             清单内文件（js/app.js 与 css/style.css）内容变了，按纪律 +1。

                             fte-v107 · 投用前收口批次（2026-10-21）：PRECACHE 清单不变（57 条），改的是 SW 行为与首屏可读性：
                             · install 改 addAll 全有或全无（旧实现逐条吞失败 → 弱网可能装出缺文件外壳，
                               activate 再删旧桶 = 从「能离线」变「不能离线」）；
                             · 去掉自动 skipWaiting：新外壳停在 waiting，由页脚提示条「立即刷新」触发；
                             · 预缓存请求 cache:"reload" → "no-cache"（304 校验，首访不再把同一批资源下两遍）；
                             · 首页 hero 引导句对比度 1.05–1.90:1 → 白系 92%（≤720px 隐藏 hero 装饰层）。
                             清单内文件（index.html / css / js）内容变了，按纪律 +1。

                             —— 更早批次（历史记录，仍有效）——
                             fte-v106 · 术语/格式一致性小批（2026-10-20）：
                             · 术语速查两条例句句首小写 → 大写，且用词更书面（corrosion / transfer 例）；
                             · 胶水涂布克重单位 gsm → g/m²（纸板仍保留 gsm），与全站 g/m² 口径一致；
                             · 剥离/封口强度单位统一为 N/15mm（原 data-risk 一处 N/15 mm）；
                             · 音标 proforma invoice 统一为 GA /proʊˈfɔːrmə ˈɪnvɔɪs/（原 data-ops 漏 r）；
                             · 摄氏度统一写法：℃ → °C（含空格），与站内 23 °C / 50 % RH 一致。
                             清单内文件内容变了，按纪律 +1。

                             fte-v105 · 全站 UI 规范与提升批次（2026-10-12 后一轮）：PRECACHE 清单集合与指纹不变（57 条），
                             但清单内文件**内容**改了（js/app.js · js/sop.js · js/tutor.js · js/mysay.js ·
                             js/material.js · js/listen.js · js/patterns.js · js/phonemes.js · js/radar.js ·
                             js/today.js · js/urgent.js · js/weekly.js · js/write.js · js/pwa-init.js ·
                             css/style.css · index.html 等），
                             按本站纪律「清单内文件内容变了也必须 +1」，否则老用户会一直吃到旧外壳。
                             本批修的是用户直接投诉的两类问题：
                               · 单词卡/语块卡背面被裁：`.flash-inner` 由固定 height 改为 grid 单元，
                                 两面都参与高度计算（背面曾静默裁掉 196px 的内容与 3 个牌面按钮）；
                               · 按钮文字与含义不符：TTS 朗读统一 🔊（原 ▶ 混用 12 处）、诊断 🧪、
                                 🎯 只留给评测、牌型/产出档按钮改写「动作」而非「状态」、
                                 mistake-reveal 由「全局翻转却说单卡」改为逐条揭晓、
                                 评分按钮防重复提交（键盘 keydown+keyup 曾双触发，一次按键跳两张卡）。
                               · 另含：空态不再把「没有内容」说成「已全部掌握」、44px 触控目标补齐、
                                 `.ob-bar` 白字对比 3.68→5.17、`.btn-ghost` 误用导致的 1:1 不可见文字修复。
                             更早几轮的版本说明见下（严格 CSP / 图标修复等，均仍有效）：

                             ★ 移除本地离线识别（2026-10-12）——那一轮**PRECACHE 清单真的变了**（58 → 57 条）：
                              · js/asr-local.js —— 删除（整个本地识别客户端）。
                              · js/vendor/vosk-worker.js / vosk-worker.meta.json —— 删除（4.13 MB 引擎）。
                              · tools/build-vosk-worker.js / tools/fetch-vosk-model.ps1 —— 删除。
                              · index.html —— 去掉 <script src="js/asr-local.js">、去掉「优先本地识别」开关
                                与其说明，CSP 注释改为记录这段历史；数据去向里移除"本地识别不出网"一条。
                              · js/player.js —— 删除 recognizeLocal / localASROn / localASRBroken /
                                resampleTo16k / lastRecordingPcm / capturePcm（电平表保留）。
                              · js/app.js —— 删除 checkLocalASR / 启动期探测 / 评分里的本地优先分支 /
                                shadow-online 改道按钮 / progress.localASR 与 localASROff。
                              · js/eval4.js —— 参考句评测与「近似诊断」都不再走本地识别。
                              · js/storage-keys.js —— 注销 fte-local-asr-v1。
                              · 用户机器上的 models/ 也已删除（106.9 MB；该目录本就不随仓库分发）。
                              原因：实测小模型在行业术语上错得太多（isocyanate → "isis i and eight"），
                              给出的分会误导人；详情与实测数据见 README §6-8。
                              跟读闭环修复（第三轮真实使用反馈「跟读按钮放出的仍是系统声音，不是让我录音，
                              也没有我的语音与标准语音之间的评测」）仍全部有效：
                              · js/player.js —— Player.repeat 的跟读窗口改为从**读完**（onend）算起（老实现从"开始朗读"算起，
                                导致录音在系统朗读尚未结束时开录、把扬声器里的标准音录了进去）；录音带实时电平表。
                              · js/app.js —— shadowRun 是可见的五步闭环（听→录→回放你的→标准音→对比评分），
                                开录前硬停 TTS，有 shadow-stop / shadow-retry；课程单元【对话】每一句补 🎙/🎯 入口。
                              更早几轮的版本说明见下（严格 CSP / 图标修复等，均仍有效）：
                              图标修复：icons/icon-192.png 与 apple-touch-icon.png 原为退化的纯渐变图（无地球图案），已由 icon-512.png 重建为正确设计；
                              icons/icon-maskable-512.png 原与 icon-512.png 字节完全相同（内容贴边，会被安卓自适应遮罩裁掉），已按 maskable 规范
                              把内容缩入中心 80% 安全圆（内容最远像素距中心 163.4 px < 安全半径 204.8 px）并保持满幅不透明背景。
                              PRECACHE 清单集合与指纹不变，升版本只为让老用户不吃到缓存里的旧图标。
                              第一阶段（P0'/P1/P2/P3）+ 第二阶段（P4 口径 / P5 段位措辞 / P6 明日起点 / P7 单单一致字段）
                              + P8 字幕精听三件套 + P9 全英模式·本周新料·进度搬运 + P10 词级跟读（复读次数与间隔）
                              + 术语库（🔍 专业术语速查：新增 js/data-glossary.js · js/glossary.js，并改 index.html · js/app.js）
                              + 术语库音标全量校订（324 条补音标，改 js/data-glossary.js · js/glossary.js）
                              + 术语库双语例句全量补齐（324 条配例句与中译，同上改两个文件）
                              + 听音源新增 A 档「教材/点读」来源（新概念英语点读，仅外链引用、不搬运内容；改 js/sources.js · README.md）
                              + P0 批次（第二期评审落地）：术语/法规勘误 · GA 卷舌音标 · AI 批改结果渲染 · 音素诊断 ESM 加载
                                · 移动端溢出 · 零埋点措辞与 fte-trace 退出备份（改 js/data*.js · js/write.js · js/eval4.js · css/style.css · index.html · js/storage-keys.js）
                              + P0 第三批：AI 事实边界与固定披露 · AI 质量门禁 · 门禁加固 · 暗色语义 token（改 js/tutor.js 等 AI 链路 · css/style.css · tools/*）
                              + P0 第四批 γ 组（P0-14 首访体量）：把**页面永不渲染**的分享图 og-image.png（403,271 B raw / 384,303 B gzip）
                                 从 PRECACHE 摘出去。依据：它只被 index.html 的 og:image 元标记引用，社交抓取由爬虫直连网络取图，
                                 真机页面会话实测对该文件 0 次请求（CDP Network 日志，Script/Document/Stylesheet 之外无 PNG 请求）。
                                 文件本体保留在仓库（删文件会让分享预览彻底坏掉），只是不进离线预缓存。
                                 同字节重复的两份 512 图标（icon-512.png / icon-maskable-512.png，SHA256 同为 6A4E066AB045336D…）
                                 **保守保留**：无法真机证明移除 maskable 那份不影响离线安装与自适应图标，按批次纪律不动。
                              + P1-D（发布链与工程化）：新增「缓存写入闸」——只改 fetch 的**写入条件**与版本号，
                                PRECACHE 清单本身不动（清单指纹不变）；仍按本站纪律升版 fte-v97 → fte-v98，
                                并同批刷新 tools/precache-baseline.json（见文件末尾的 cacheGate）。
                              都改了 PRECACHE 内的文件（含 js/app.js · js/player.js · js/phonemes.js · js/storage-keys.js · css/style.css），
                              按本站纪律必须 +1，否则老用户会一直吃到旧缓存 */

/* 需要离线可用的全部静态资源（本站文件数量固定，手写清单比引运行时更划算）
   ▲ P0-14：og-image.png 已移出本清单 —— 它只服务社交抓取（爬虫直连网络），页面渲染路径从不加载；
     文件仍在仓库里，分享预览在线时照常可用，只是不再占用每个首访用户的离线预缓存带宽与配额。
     icons/icon-512.png 与 icons/icon-maskable-512.png 逐字节相同（同一张图被下载两遍），
     但移除任一份都可能影响 PWA 安装图标选择，未取得真机证据前不动。 */
const PRECACHE = [
  "./",
  "./index.html",
  "./css/style.css",
  "./icon.svg",
  "./apple-touch-icon.png",
  "./icons/icon-192.png",
  "./icons/icon-512.png",
  "./icons/icon-maskable-512.png",
  "./manifest.webmanifest",
  "./js/pwa-init.js",
  "./js/storage-keys.js",
  "./js/seg-review.js",
  "./js/data.js",
  "./js/data-ops.js",
  "./js/data-ocean.js",
  "./js/data-incoterms.js",
  "./js/data-settle.js",
  "./js/data-mistakes.js",
  "./js/data-risk.js",
  "./js/data-deep.js",
  "./js/data-meeting.js",
  "./js/data-mnemonic.js",
  "./js/data-cando.js",
  "./js/data-dialogues2.js",
  "./js/data-glossary.js",
  "./js/data-ports.js",
  "./js/lvl-map.js",
  "./js/difficulty-map.js",
  "./js/unit-guide.js",
  "./js/schema.js",
  "./js/player.js",
  "./js/parser.js",
  "./js/score.js",
  "./js/acoustic.js",
  "./js/flashcards.js",
  "./js/quiz.js",
  "./js/llm.js",
  "./js/tutor.js",
  "./js/eval4.js",
  "./js/mistakes-page.js",
  "./js/listen.js",
  "./js/listen-linkers.js",
  "./js/sop.js",
  "./js/export.js",
  "./js/sources.js",
  "./js/glossary.js",
  "./js/subtitle.js",
  "./js/podcast.js",
  "./js/subtranslate.js",
  "./js/material.js",
  "./js/immerse.js",
  "./js/weekly.js",
  "./js/mysay.js",
  "./js/today.js",
  "./js/urgent.js",
  "./js/phonemes.js",
  "./js/data-mail.js",
  "./js/write.js",
  "./js/patterns.js",
  "./js/speech.js",
  "./js/board.js",
  "./js/radar.js",
  "./js/placement.js",
  "./js/outcomes.js",
  "./js/entry-trace.js",
  "./js/cheatsheet.js",
  "./js/lookup.js",
  "./js/earplay.js",
  "./js/app.js"
];

self.addEventListener("install", function (e) {
  e.waitUntil(
    caches.open(CACHE).then(function (c) {
      /* 全有或全无（P1-1）：addAll 任一条失败 → install 失败 → **旧版本 SW 继续服务**。
         旧实现逐条 add 且把失败吞掉，于是弱网更新可能装出一个「缺文件的半成品外壳」，
         再被 activate 删掉旧桶 —— 结果是从「能离线」变成「不能离线」。
         cache:"no-cache"（P1-2）：让每条资源走 304 条件请求，内容没变就不重下字节；
         旧实现 cache:"reload" 会绕过 HTTP 缓存，首访把同一批资源下两遍（实测 110 请求 ≈4.19MB）。 */
      return c.addAll(PRECACHE.map(function (url) {
        return new Request(url, { cache: "no-cache" });
      }));
    }).catch(function (err) {
      /* P1-1 补强（2026-10-31 体验修正批）：addAll 失败时本次 CACHE 桶可能已经被 caches.open 创建
         （空桶或半桶），这里显式删掉再抛出，确保「旧 SW + 旧缓存桶」原样保留，
         不给下一次排查留下一个空的新版本桶（也少吃一份存储配额）。 */
      return caches.delete(CACHE).then(function () { throw err; });
    })
    /* 不再自动 skipWaiting（P1-1）：新外壳装好后停在 waiting，由页面提示条
       「🔄 已下载新版本 · 立即刷新」触发（postMessage "skip-waiting"）。
       自动接管会让页面停在「旧文档 + 新脚本」的错位状态，用户也看不出更新何时生效。 */
  );
});

self.addEventListener("activate", function (e) {
  e.waitUntil(
    caches.keys().then(function (keys) {
      return Promise.all(keys.filter(function (k) { return k !== CACHE; })
        .map(function (k) { return caches.delete(k); }));
    }).then(function () { return self.clients.claim(); })
  );
});

self.addEventListener("message", function (e) {
  if (e.data === "skip-waiting") self.skipWaiting();
});

/* ============ P1-D · 缓存写入闸（cacheGate）============
   守的是什么：**缓存桶无上限增长**（S10 评审实测：带 query 的一次请求让桶 59 → 60 条）。
   原实现只要 `status === 200 && type === "basic"` 就 `put` 进外壳桶 CACHE，于是
   `js/vendor/phonemizer.js`（1.26 MB）、
   `models/**`（本地 ASR 模型，可选放置，最大约 66 MB）、
   以及任何带 query 的地址都会和外离线外壳抢同一个桶。iOS 对单个 origin 的存储配额很紧，
   一旦超限，浏览器淘汰的是**整个桶里的条目**（含离线外壳）——离线能力可能连带失效。

   写入白名单（只放行这两类，其余响应照常返回浏览器，只是不进桶）：
     ① path+href 恰好等于 PRECACHE 里的某一条 —— 离线外壳本体，永远可缓存；
     ② 其它同源 GET，但必须同时满足：无 query（`?…` 会让同一文件产生无穷多缓存键）、
        非大资产（NO_CACHE_RE：js/vendor/** 与 models/**）、
        Content-Length 存在且 ≤ MAX_EXTRA_BYTES（体积未知 = 不缓存，宁可少缓存也不放开上限）。
   另：只处理 http(s)（blob:/data: 给 Cache.put 会抛 TypeError，且把 blob 持久化本身没有意义）。
   ⚠️ 大资产如将来确实要离线，请**单独开桶**（例如 fte-assets-vN）并写明淘汰策略，
      不要重新塞回这个桶 —— 那正是本次要修的问题。 */
const MAX_EXTRA_BYTES = 256 * 1024;                       /* 单条非预缓存资源的体积上限 */
const NO_CACHE_RE = /^\/(?:js\/vendor\/|models\/|audio\/)/; /* 大资产：不进任何外壳桶。audio/ 是磨耳朵音频包：
                                                              它由播放器写进独立桶 fte-earpack-v1（任务2），
                                                              外壳桶一条都不收（否则首访多下 1.93MB、抢 iOS 配额） */

/* 把 PRECACHE 解析成"绝对 URL 全集"（含 scope 前缀），供 fetch 期做 O(1) 精确判定。
   SW 与站点同源，self.location.href 即 SW 自身地址，相对路径按它解析。 */
const PRECACHE_URL = (function () {
  const map = {};
  PRECACHE.forEach(function (u) {
    try { map[new URL(u, self.location.href).href] = true; } catch (err) { /* 忽略解析不了的条目 */ }
  });
  return map;
})();

function cacheGate(req, res) {
  if (!res || res.status !== 200 || res.type !== "basic") return false;
  const url = new URL(req.url);
  if (url.protocol !== "http:" && url.protocol !== "https:") return false;
  if (PRECACHE_URL[url.href]) return true;               /* ① 离线外壳本体 */
  if (url.search) return false;                          /* ② 带 query 一律不写（防桶被键空间撑爆） */
  if (NO_CACHE_RE.test(url.pathname)) return false;      /* ② 大资产不进桶 */
  const len = Number(res.headers.get("content-length"));
  return Number.isFinite(len) && len > 0 && len <= MAX_EXTRA_BYTES;
}

self.addEventListener("fetch", function (e) {
  const req = e.request;
  if (req.method !== "GET") return;

  const url = new URL(req.url);
  /* 跨域请求（Azure/Google TTS、LLM API、汇率接口）不介入，避免把在线服务缓存坏 —— 一律不拦截 */
  if (url.origin !== location.origin) return;

  e.respondWith(
    caches.match(req).then(function (hit) {
      /* 三段策略不变：命中即 cache-first 返回（precache + cache-first），
         未命中则联网并把新鲜响应按 cacheGate 写入（stale-while-revalidate 的"后台更新"部分）。 */
      const fetching = fetch(req).then(function (res) {
        if (cacheGate(req, res)) {
          const copy = res.clone();
          caches.open(CACHE).then(function (c) { return c.put(req, copy); })
            .catch(function () { /* 配额满/不可缓存 scheme：静默降级为"这次不写"，不影响页面 */ });
        }
        return res;
      }).catch(function () {
        /* 离线且未命中缓存：导航请求回退到首页外壳（hash 路由靠前端解析） */
        return hit || (req.mode === "navigate" ? caches.match("./index.html") : Promise.reject(new Error("offline")));
      });
      return hit || fetching;
    })
  );
});
