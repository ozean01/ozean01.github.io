/* ============ 存储键注册表（P0-3）============
   为什么需要它：全站的 localStorage 键原先散落在 20 多个文件里，靠各自手写的常量。
   导出备份只覆盖了其中 4 个（progress / pref / listen / sop），于是「导出备份 → 换电脑 → 导入」
   会静默丢掉：SOP 勾选、90 天学习走势、口语雷达原始分、自述语料库、写作作品、单证草稿、
   看板、水平自测基线……而页面明确承诺「导入即可续学」，承诺与实现不一致。

   本文件是**唯一权威清单**，只做一件事：给每个键声明归属、用途、是否可备份、是否含敏感信息。
   `js/export.js` 从它生成备份清单；`tools/test-security.js` 用它做对账门禁
   （注册表必须覆盖代码里出现的每个存储键字面量，新增键忘了登记就直接失败）。

   约定：
     · backup: false 的键不写进备份文件；secretKeys 里的键**绝不导出**。
     · secretFields 用于「键本身可备份、但里面某个字段是凭据」的情况（如 progress.azureKey）。
     · kind 只是给人和门禁看的分类，不参与运行时逻辑。 */
(function () {
  "use strict";
  window.FTE_STORAGE = {
    version: 1,

    /* 绝不写入备份文件的键（凭据 / 隐私） */
    secretKeys: ["fte-tutor-cfg"],

    /* 键可备份，但导出前必须删掉这些字段 */
    secretFields: {
      "fte-progress-v1": ["azureKey", "xfyunAppId", "xfyunApiKey", "xfyunApiSecret"]
    },

    keys: [
      { key: "fte-progress-v1", kind: "progress", owner: "app.js", backup: true, note: "掌握词、单词卡状态、错题、打卡、能力证据（含 azureKey 字段，导出时剔除）" },
      { key: "fte-pref-v2", kind: "pref", owner: "app.js", backup: true, note: "发音引擎/发音人/语速/口音等偏好" },
      { key: "fte-mig-google-default", kind: "pref", owner: "app.js", backup: true, note: "一次性迁移标记（默认音源已从 Google 切换）" },
      { key: "fte-history-v1", kind: "progress", owner: "app.js", backup: true, note: "每日学习效果快照（学习走势曲线）" },
      { key: "fte-home-favs", kind: "pref", owner: "app.js", backup: true, note: "首页收藏到常用" },
      { key: "fte-home-goal", kind: "pref", owner: "app.js", backup: true, note: "工作目标（只影响今日③④步文案与地图高亮；单元推荐看 taskProfile）" },
      { key: "fte-onboarded", kind: "pref", owner: "app.js", backup: true, note: "顶部提示横幅已处理：逗号分隔的标记集合，ob=导流、wx=微信内提示；旧值 \"1\" 读作 ob（P0-13 向后兼容）" },
      { key: "fte-placement", kind: "progress", owner: "app.js", backup: true, note: "水平自测起点单元" },
      { key: "fte-placement-bank", kind: "progress", owner: "app.js", backup: true, note: "水平自测的固定题库（同一用户复测用同一套题，分数才可比）" },
      { key: "fte-placement-v2", kind: "progress", owner: "placement.js", backup: true, note: "水平自测 v2 基线（分项定级 + 复测排期）" },
      { key: "fte-board-v1", kind: "progress", owner: "board.js", backup: true, note: "本周学习看板三列任务" },
      { key: "fte-eval4-v1", kind: "progress", owner: "eval4.js", backup: true, note: "四维口语实战成绩" },
      { key: "fte-speech-v1", kind: "progress", owner: "speech.js / radar.js", backup: true, note: "自由表达分析历史（雷达图数据源）" },
      { key: "fte-listen-v1", kind: "progress", owner: "listen.js", backup: true, note: "辨音训练最好成绩" },
      { key: "fte-mysay-v1", kind: "progress", owner: "mysay.js", backup: true, note: "我的自述语料库（中文自述 → 地道英文）" },
      { key: "fte-writes-v1", kind: "progress", owner: "write.js", backup: true, note: "写作作品集（一稿/二稿/独立稿 + AI 留痕）" },
      { key: "fte-write-state", kind: "draft", owner: "write.js", backup: true, note: "写作专区未完成的草稿状态" },
      { key: "fte-sop-v1", kind: "progress", owner: "sop.js", backup: true, note: "外贸实操 SOP 勾选进度" },
      { key: "fte-docgen-v1", kind: "draft", owner: "sop.js", backup: true, note: "单证生成器表单与明细行草稿" },
      { key: "fte-ports", kind: "pref", owner: "sop.js / data-ports.js", backup: true, note: "常用港口选择" },
      { key: "fte-rates-v1", kind: "cache", owner: "sop.js", backup: true, note: "汇率缓存（带日期，离线时用最近一次）" },
      { key: "fte-source-drill-v1", kind: "progress", owner: "sources.js", backup: true, note: "真实听音源的精听闭环进度（P1-9：每音源四步勾选 + 听懂自评五档；不计入打卡）" },
      { key: "fte-today-v1", kind: "progress", owner: "today.js", backup: true, note: "今日五步清单完成状态（跨天重置）" },
      { key: "fte-urgent-v1", kind: "progress", owner: "urgent.js", backup: true, note: "场景急救最近使用记录" },
      { key: "fte-accent", kind: "pref", owner: "player.js", backup: true, note: "听力口音（us/uk，仅影响人声）" },
      { key: "fte-rep", kind: "pref", owner: "player.js / phonemes.js", backup: true, note: "词级跟读的复读次数与间隔（{n:1-5, gap:0.5-5 秒}，供 Player.repeat 使用）" },
      { key: "fte-immerse", kind: "pref", owner: "immerse.js", backup: true, note: "全英模式（隐藏与英文并排的译文；不含答案面与判分依据）" },
      { key: "fte-weekly-v1", kind: "progress", owner: "weekly.js", backup: true, note: "「本周新料」的已投料标记（按 ISO 周，跨周自动归零）" },
      { key: "fte-subtitle-mode", kind: "pref", owner: "subtitle.js", backup: true, note: "字幕四档位选择" },
      { key: "fte-sub-notes-v1", kind: "progress", owner: "subtitle.js", backup: true, note: "字幕逐句笔记（按 文件名+起始秒 定位，换字幕不串位）" },
      { key: "fte-seg-clips-v1", kind: "progress", owner: "subtitle.js", backup: true, note: "✂️ 音块片段库（P30：按 文件名+起始秒 → {a,b,plays}，最多 200 条；与逐句笔记同一套定位口径，只存时间点不存句子）" },
      { key: "fte-seg-review-v1", kind: "progress", owner: "seg-review.js", backup: true, note: "段级间隔复听调度（P11：每段对话 6h→28d 七轮 + 阶段内句子断点；只按真正走完五阶段推进，不计入打卡）" },
      { key: "fte-tts-nudge", kind: "pref", owner: "app.js", backup: false, note: "无神经人声的一次性升级提示已展示（只弹一次；纯 UI 状态，不进备份）" },
      { key: "fte-tutor-fill", kind: "pref", owner: "tutor.js", backup: true, note: "AI 陪练场景预填/临时输入" },
      { key: "fte-tutor-chat-v1", kind: "progress", owner: "tutor.js", backup: true, note: "AI 陪练对话记录（P0-3：最近 40 条，跨刷新/跨天恢复；清空对话即删除）" },
      { key: "fte-tutor-rp-v1", kind: "pref", owner: "tutor.js", backup: true, note: "实战关卡状态（P2-10：场景 id + 当前阶段；对话内容本体在 fte-tutor-chat-v1）" },
      { key: "fte-speech-audio", kind: "media", owner: "speech.js", backup: false, note: "IndexedDB 数据库名（P0-4：自由表达录音 take，最近 30 条）——blob 体积大不进备份；清空历史时一并删除" },
      { key: "fte-earpack-v1", kind: "media", owner: "earplay.js", backup: false, note: "CacheStorage 桶名（任务2：磨耳朵音频包 100 个 mp3，约 1.93MB）——与录音库同口径：体积大、不进备份；播放器页「清除离线包」整桶删除" },
      { key: "fte-trace-v1", kind: "progress", owner: "entry-trace.js", backup: false, note: "入口离开/主线进入的只读行为记录" },
      { key: "fte-sessions-v1", kind: "progress", owner: "today.js", backup: true, note: "学习记录：每次练习的时长、内容与客观评价（最多 200 次，随备份迁移）" },
      { key: "fte-trace-off", kind: "pref", owner: "entry-trace.js", backup: true, note: "行为记录开关（关闭标记）" },
      { key: "fte-backup-hint-v1", kind: "pref", owner: "pwa-init.js", backup: false, note: "备份提醒的下次出现时间（「以后再说」推迟 14 天；纯 UI 状态，不进备份）" },
      { key: "fte-lookup-pref-v1", kind: "pref", owner: "lookup.js", backup: true, note: "查词/阅读高亮偏好：只看已学开关、无需再提示的词（偏好类，进备份）" },
            { key: "fte-sub-zh-v1", kind: "derived", owner: "subtranslate.js", backup: false, note: "AI 生成的字幕中文轨缓存（按 cue 文本 hash，最多 800 条）——派生数据，可重新生成，不进导出备份" },
{ key: "fte-lookup-miss-v1", kind: "cache", owner: "lookup.js", backup: false, note: "未命中词的本地痕迹（最多 50 条，可清空）；临时查词痕迹不是学习资产，不进备份" },
      { key: "fte-tutor-cfg", kind: "secret", owner: "tutor.js / eval4.js / speech.js", backup: false, note: "AI 陪练服务商配置，含 API Key —— 绝不导出" }
    ]
  };
})();
