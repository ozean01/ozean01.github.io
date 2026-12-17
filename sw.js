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

const CACHE = "fte-v186";   /* ★ v1.44.22 错词「🎯 练这个词」改走五步跟读闭环（用户反馈：错词要有跟读录音及评测对错，比句子更针对）：
                               drillWord 不再只做 ASR 词形分，而是复用 shadowRunAt：听标准音 → 录音（电平/自动收尾）→ 回放你的 → 标准音 → 逐词诊断（离线 wordCheck 音节/重音/词尾擦音/长元音 + 在线评测引擎音素级；同一份录音），并保留「再读一遍给词形命中分」与「保存这份录音」；错词按钮标题/清单文案注明四步。test-eval-wrong-words 断言同步更新；真机 headless 实测点错词进入①听标准音→②录音→⑤逐词诊断（含在线未启动原因）全链路 0 报错。PRECACHE 清单与指纹不变（69 条），CACHE fte-v185 → fte-v186。

                               —— 上一批：★ v1.44.21 新增「📝 学习记录 · 每次时长与客观评价」（用户要求：记录每次学习时长/内容并客观评价）：
                              ① today.js 新增 window.StudyLog：credit(秒) 只认 coachAddSecs 记账秒数，item(标签,n,meta) 记可核验动作；空闲 >10 分钟自动分成两次；最多 200 条；存 fte-sessions-v1（storage-keys.js 登记 backup:true）。
                              ② 客观评价 slEvalOf：单词卡记住率 / 测验正确率 / 跟读词形命中均分（识别参考分）/ 动作清单；没有结果指标就直说没有，写明「不代表能力等级、各量表不互相换算」。
                              ③ 接线：coachAddSecs→credit；gradeFlash（单词卡 known 1/0）、nextQuiz（测验 题数/答对）、evalResultHtml（跟读评测 acc）、studioDone（写作/句型）、今日清单打勾（带步骤名，撤销 n=-1）、CoachBridge.credit(secs,label) → 看板/说我想说/音素专项。
                              ④ UI：今日页 + 计划与打卡页都渲染 StudyLog.html()（最近 8 次）。
                              新增门禁 tools/test-studylog.js（并登记 test-all）；压 app.js/today.js/player.js/eval4.js 历史注释减负守住体积预算。PRECACHE 清单与指纹不变（69 条），CACHE fte-v184 → fte-v185。

                               —— 上一批：★ v1.44.20 在线人声降级体验收尾（用户反馈「已经选了 但问题没解决」）：
                               ① 查了用户 Edge 的 localStorage：其发音人存的是「Microsoft Ava Online (Natural)」——⭐ 在线人声，不是本地 Zira/Mark/David；旧版本缓存页（v1.44.18 及以前）仍会 2.5s 误报 → 需强刷到新版本。② player.js：cold 降级 9s→10s、判死 12s→13s（实测 Ava Online 冷启动 5.4s、Multilingual 7.7s）。③ 新增 slowVoices：降级过一次后本页后续朗读直接选本机人声（零等待、不再重复提示，pickVoice 里替换在线人声）。④ 降级提示改成中性「🔊 在线人声这次没出声，已自动改用本机人声…」，不再 ⚠️。⑤ 发音人标签加「选好点弹窗底部「保存」」（用户可能选完没保存：本地存的是 Ava 不是 Zira）。test-tts-batch2 补 slowVoices 断言与行为步骤（降级后再读零等待）。PRECACHE 清单与指纹不变（69 条），CACHE fte-v183 → fte-v184。

                               —— 上一批：★ v1.44.19 在线人声冷启动不再 2.5 秒误判降级（用户截图：装好本地英语人声后每次弹「在线人声 2.5 秒没出声」）：
                               真机实测 Edge Online (Natural) 冷启动首次 start 约 5–8 秒（2026-12-16 复测 7.7s）、预热后约 0.4 秒。v1.44.16 只在「无本地人声可降级」时放宽，装了英语语音包后 hasLocalFallback=true 又回到 2.5s。现按「该人声本会话是否出过声」分档：冷启动 9s 才降级 / 12s 判死，预热后 2.5s 降级 / 7s 判死（warmedVoices 记在模块级，onstart 时置位）；降级提示不再写死「2.5 秒」。test-tts-batch2 行为测试重写（冷启动 6s 出声不误降级 + 预热后静默 2.5s 才降级）。PRECACHE 清单与指纹不变（69 条），CACHE fte-v182 → fte-v183。

                               —— 上一批：★ v1.44.18 设置页说明彻底校对（逐条对源码，修掉 9 处不准确/过时）：
                               ① 页脚数据清单补 讯飞 ISE（Google / 微软 Azure / 讯飞 ISE）；② 数据去向补「音素级评测（讯飞 ISE）→ ise-api.xfyun.cn」上行（录音 + APPID/APIKey/HMAC 签名，APISecret 不发出）；③ 讯飞凭据说明改准确（随请求走 APPID/APIKey/HMAC 签名，不再说「只有 HMAC 签名」）；④ 数据去向 jsDelivr 行补 导出 xlsx（ExcelJS）/ Azure 语音 SDK，并新增 wav2vec2 音素模型下载（本机识别不上传录音）；⑤ 在线评测引擎说明补四维口语实战「音素级评测」调用点；⑥ 备份说明补 讯飞 APPID/APIKey/APISecret 排除 + 「等全部可备份项」；⑦ 词表 CSV 列补「难度」；⑧ 离线清单补音素级评测；⑨ 三天上手路线改成真实入口（课程页「🎯 测起点 · 该从哪学」、写作专区「📨 真实来信」）与真实今日五步；另把 `isocyanate` 反引号改 <code>、⭐ 缺失时不再断言「系统没装英语语音」而改为「多为 Edge 还没拿到在线人声」。test-tts-p0p1 补 11 条断言。PRECACHE 清单与指纹不变（69 条），CACHE fte-v181 → fte-v182。

                               —— 上一批：★ v1.44.17 设置页发音人列表随 voiceschanged 刷新 + 设置说明校对（用户实测：徽章叫选 ⭐ 但下拉没有 ⭐）：
                               setupSettings 监听 speechSynthesis voiceschanged，设置框开着时重填「发音人」下拉（保留当前选中）并重画音源质量徽章；人声异步到达（Edge 先给本地人声、在线 Natural 稍后）时不再出现「徽章让你选 ⭐、下拉里没有 ⭐」的错位。徽章文案改回实话：「浏览器已提供在线神经人声（⭐ 标记，需联网，首次出声可能等约 5 秒）」，不再说「本机已装有神经人声」。设置说明校对：删掉不存在的「Edge 设置 → 语音 → 首选发音」，改为站内「发音人选 ⭐ / 自动选择」+ Windows 装英语语音步骤；音素级指引同时提 Azure 与讯飞 ISE；「发音人」标签标明 ⭐ 需联网；本地人声例子补英文 Zira/David/Mark；Azure 音素级勾选说明覆盖「跟读逐词诊断 / 四维口语实战」。test-tts-quality 补 7 条断言、test-tts-p0p1 同步示例；两者登记进 test-all。PRECACHE 清单与指纹不变（69 条），CACHE fte-v180 → fte-v181。

                               —— 上一批：★ v1.44.16 Edge 在线人声等待放宽（实测首次出声约 5s）：
                               有本地人声可降级时仍 2.5s 降级 / 7s 判死；没有本地人声时（Edge 只暴露 Online Natural、且本机无 OneCore 英语语音）放宽到 9s 才提示 no-local-voice、12s 才判死，不再 2.5s 误报/打断播放；onnEngineIssue no-start 文案改为不误导（不提本地人声）。test-tts-batch2 补断言。PRECACHE 清单与指纹不变（69 条），CACHE fte-v179 → fte-v180。

                               —— 上一批：★ v1.44.15 语音提示纠正（用户截图「我使用的EDGE浏览器」）：
                               noLocalVoiceToast 按 UA 区分 Edge/Chrome/其他：不再对 Edge 用户说「请用 Edge/Chrome 打开」；Edge 提示「你已在 Edge；在线神经网络人声依赖网络…可检查网络后重试 / 安装英语（美国）语音包」；Chrome 提示可换 Edge 打开；保留 2.5s 降级与语音包指引。test-tts-batch2 补 3 条断言。PRECACHE 清单与指纹不变（69 条），CACHE fte-v178 → fte-v179。

                               —— 上一批：★ v1.44.14 录音 0 字节修复（用户反馈「还没修复彻底」）：
                               真机实测录音 blob 为 0 字节 → decodeMonoPcm 返回 null → 逐词诊断报「录音解码失败」，在线 Azure/讯飞评测永远启动不了。根因：v1.44.6 stopRecording 先 chunks=[] 再 rec.stop()，而 ondataavailable 写外层 chunks，最后一块分片推进被清空的新数组。修复：startRecording 用局部 recChunks 捕获 ondataavailable。新增 test-rec-chunks 门禁 3 条 + 真机实测（blob 11686B / decode sr=48000 1.2s）。player.js 小改，未抬体积上限。PRECACHE 清单与指纹不变（69 条），CACHE fte-v177 → fte-v178。

                               —— 上一批：★ v1.44.13 评测配置自检（用户反馈「Azure/讯飞已经设置了」）：
                               设置里「在线评测引擎」选 Azure 时 Azure Key/Region 字段也被显示（原来只在朗读引擎选 Azure 时显示，浏览器语音用户填不了）；设置页新增配置状态行 paintPaStatus（缺哪项直接写明）；保存时对 Azure 未填全/未勾选也警告；逐词诊断在线未启动时 paIssue() 指出具体缺项；讯飞 APPID/APIKey/APISecret 列入 secretFields 不进备份。新增 test-pa-config 门禁 16 条；压缩 app.js 历史注释减负，未抬体积上限。PRECACHE 清单与指纹不变（69 条），CACHE fte-v176 → fte-v177。

                               —— 上一批：★ v1.44.12 评分错词练习（用户反馈「实现评分及识别哪个单词发音不标准，并对应练习错误单词」）：
                               跟读评分结果（evalResultHtml 及四维 refEvalHtml）新增「需要练的词」清单：列出
                               matched 里 near/miss 词（去重、带音标、显示 ≈误识别），每词有 🔊 听标准音与
                               🎯 练这个词（Player.speak→Player.recognize→evaluateSpeech 单词级重测，可重试）。
                               新增 test-eval-wrong-words 门禁 15 条；app.js 压 6 段历史注释减负，未抬体积上限。
                               PRECACHE 清单与指纹不变（69 条），CACHE fte-v175 → fte-v176。

                               —— 上一批：★ v1.44.11 跟读评测评分修复（用户反馈「🎯 跟读评测没有评分」）：
                               根因 v1.44.6 给 recognize 加的 no-speech/network 重试——在 error 回调里
                               rec.start() 常抛 InvalidStateError（实例未回 idle），标志 retrying 没置位、
                               错误被吞，紧随的 onend 带空文本出分 → 评分出不来。修复：error 后无条件置
                               retrying 吞掉出错会话的 onend；重试 start 抛错补 onError；不可重试错误也吞
                               onend（不再空分盖掉错误）。新增 test-asr-retry 门禁 3 条 + 真机端到端验证
                               （no-speech 重试后正常出「术语词形命中 %」）。player.js 压 1 段历史注释减负，
                               gzTotal 余量 218B，未抬上限。PRECACHE 清单与指纹不变（69 条），CACHE fte-v174 → fte-v175。

                               —— 上一批：★ v1.44.10 四维评分按钮解禁（评分回归修复）：
                               真机复现「评分不能用了」——应答输入框打字或语音填入后，「✨ AI 评分」按钮始终 disabled、点了没反应（grade() 读 DOM 值，所以回车能评分、点按钮不行）。根因：按钮解禁条件看 state.answer，但输入从不写它。修复：eval4.js 加 syncGradeBtn()，从 DOM 回写 state 并即时切 disabled，绑 input 事件、语音回调同调；不整页重渲染避免失焦。新增 test-eval4-grade 门禁 8 条；eval4.js 压 2 段已归档历史注释减负，未抬体积上限。PRECACHE 清单与指纹不变（69 条），CACHE fte-v173 → fte-v174。

                               —— 上一批：★ v1.44.9 P21-D（目标与画像并链）：选工作目标即预置岗位画像（写进已有 progress.taskProfile，零新增存储键）；手改过画像则不再覆盖。第③④步的场景文案改为 tutor 里可点的真实场景名；test-today 加 12 条断言并做变异测试。PRECACHE 清单与指纹不变（69 条），CACHE fte-v172 → fte-v173。
   ★ v1.44.8 P21-C（机制自洽）：目标「谈判签约」的写作建议原本指向不存在的「商务谈判」场景，改为站内真实存在的来信「土耳其客户压价」；删掉 GOAL_PLAN 里 6 个从未被读的 unit 死字段，storage-keys 注释改准；test-today 新增「建议可落地」与「死字段不许回来」两类断言（含变异测试）。PRECACHE 清单与指纹不变（69 条），CACHE fte-v171 → fte-v172。
   ★ v1.44.7 P21-B（信息架构修正）：今日第③步标题承认"听"、连听块加辨音/连读页内链接、地图「开口说」落点 #/speech → #/speak；PRECACHE 清单与指纹不变（69 条），CACHE fte-v170 → fte-v171。
   ★ v1.44.6 稳定性修复批：全面排错后修掉 20 处间歇性错误——
                              「测试连接」未定义变量、坏进度数据导致的启动崩溃、重复跟读遗留麦克风、
                              免按键 400ms 无限重开、切页后旧识别器覆盖新页、SW 升级清空离线音频、
                              导入部分失败成半新半旧档、6 处异步竞态与 4 处未捕获异常。
                              activate 的清理改为白名单保留 fte-earpack-v1（用户下载的离线音源）。
                              减负：本文件 370 行历史注释压成 2 行（gzip −6.7KB），PRECACHE
                              清单与指纹不变（69 条），CACHE fte-v169 → fte-v170。
                              更早的版本沿革（fte-v169 及以前）见 CHANGELOG.md。 */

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
      /* ★ 修复：旧逻辑把 CACHE 之外的**所有**桶都删掉，包含磨耳朵播放器下载的离线音频
         （fte-earpack-v1，见 js/earplay.js）。每次站点升级都会让用户已下载的音频静默消失。
         外壳桶照旧只留当前版本；独立的媒资桶按白名单保留。 */
      const KEEP = ["fte-earpack-v1"];
      return Promise.all(keys.filter(function (k) { return k !== CACHE && KEEP.indexOf(k) === -1; })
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
