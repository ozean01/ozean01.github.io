/* ============ 软包装外贸英语 · 📺 字幕逐句点读（P2） ============
   借鉴 SubTap 的"点读式"交互（逐句主动点击才播放、句间留思考时间），
   但在本站约束内重做：
     1. 支持载入字幕（SRT / VTT / ASS / SSA / SMI）+ 音/视频媒资；
     2. 点任意一句 → 跳到对应片段播放到句末自动暂停（逐句主动点读，避免连听走神）；
     3. 内置分级生词着色（复用本站 FTE_DIFF 的 CEFR 难度 + 行业术语"专"角标）；
     4. 无媒资时降级为「浏览器 TTS 逐句朗读」；点词查意（课程词库+难度兜底）；
     5. 【P7 借鉴 ENGSENCE】四档字幕：全部 / 英语 / 隐藏 / 中文，并按
        全部 → 英语 → 隐藏 → 中文 的推荐顺序引导（中文放最后做【回译检查】：
        看着中文把英文说出来，再点 👁 对照 —— 一上来就看中文最容易骗自己"听懂了"）。
        中英双语字幕（国内最常见的 SRT 形态：英文行 + 中文行）自动分行识别；
        TTS / 发音只读英文轨，不会再中英混读。

   纯前端、无网络依赖；媒资用 FileReader/URL.createObjectURL 本地载入，不上传。
   渲染：window.Subtitle.render()（自包含）。 */
(function () {
  "use strict";

  /* ---------------- 四档字幕（P7）常量（须在 _t 暴露之前定义，避免 TDZ） ---------------- */
  const MODE_KEY = "fte-subtitle-mode";
  const MODE_ORDER = ["all", "en", "hidden", "zh"];
  const MODES = {
    all:    { label: "全部", icon: "🈶", hint: "英中都有 —— 第一次接触一集时用，先把意思弄明白" },
    en:     { label: "英语", icon: "🅰️", hint: "只留英文 —— 意思懂了之后练视读，顺带确认拼写" },
    hidden: { label: "隐藏", icon: "🙈", hint: "没有字幕 —— 纯听，练听力的主战场" },
    zh:     { label: "中文", icon: "🀄", hint: "只留中文 —— 看着中文把英文说出来，再点 👁 对照检查" }
  };

  /* ---------------- 🔂 A-B 段循环复读（P8 · 借鉴 English Anchor 的复读机） ----------------
     为什么补它：站内原有「点读」是「播到句末自动停」，要重复听同一句只能再点一次；
     而外贸材料里的报价、交期、异议处理都是**节奏性表达**——听一遍抓不住节奏，必须反复听同一段。
     本功能只补"到 B 自动回到 A"这一段最小能力，不改点读主链路。

     设计约束（与全站工程规范一致）：
       · 回绕判定**只有 abTick 一处**：播放侧与 UI 侧不得各写一份条件；
       · 循环窗口**一律由 abWindowOf 从 cue 派生**，手动标记只是可选覆盖参数；
       · 与「自动连播」互斥 —— 两者都要推进 timeupdate，同时开必然互相打断。 */
  const AB_MIN = 0.05;       // 窗口下限（秒）：小于它的片段会退化成"哒"一声
  const AB_SLOW_RATE = 0.75; // 复读慢速（听不清时先降速听顺，再回原速）

  /* 纯函数：由 cue 算出循环窗口。markA / markB 为可选手动标记（秒），未给则用整句。
     打点一律**夹进本句区间**：波形上点到隔壁句子也不得把窗口挪出这句，否则循环会
     悄悄变成"上一句尾巴 + 这一句头"。返回 { a, b }（已夹取到合法区间）；cue 无效返回 null。 */
  function clampToCue(v, cue) { return Math.max(cue.start, Math.min(cue.end, v)); }
  function abWindowOf(cue, markA, markB) {
    if (!cue || typeof cue.start !== "number" || typeof cue.end !== "number") return null;
    let a = (typeof markA === "number" && isFinite(markA)) ? clampToCue(markA, cue) : cue.start;
    let b = (typeof markB === "number" && isFinite(markB)) ? clampToCue(markB, cue) : cue.end;
    if (a < 0) a = 0;
    if (b < a + AB_MIN) b = a + AB_MIN;
    return { a: a, b: b };
  }

  /* 纯函数：到达 B 是否需要回绕。返回回绕目标（秒）；不需要回绕返回 null。
     这是全站**唯一**的 A-B 回绕判定 —— 加第二处条件判断即视为破坏单一数据源。 */
  function abTick(ab, t) {
    if (!ab || typeof ab.b !== "number" || typeof t !== "number") return null;
    return t >= ab.b ? ab.a : null;
  }

  /* ---------------- 📝 逐句笔记（P8 · 借鉴 English Anchor 的逐句笔记） ----------------
     为什么补它：站内 data-mistakes.js 记的是「表达错误」（我说错了什么），
     而「这句我没听懂 / 这里连读没抓住 / 这个短语我要换个说法」是另一类信息，此前无处安放 ——
     外贸精听里最该回看的恰恰是这些卡点。
     存储口径（改这段前务必读懂）：
       · 键 fte-sub-notes-v1 的值形如 { [cueKey]: string }；
       · cueKey 用「文件名 + 起始秒」而不是句子下标 —— 下标会随换字幕/重排串位，
         串位意味着"笔记跑到别的句子下面"，那比不记还糟；
       · 文件名缺失时退化为 "@起始秒"（单字幕场景仍可用，且不与其他文件串）。
     工程口径：localStorage 读写一律 try/catch —— 装载环境（tools/test-subtitle-ab.js）
     根本没有 localStorage，模块加载期裸调会直接炸。 */
  const NOTES_KEY = "fte-sub-notes-v1";
  const NOTE_MAX = 500;     // 上限：笔记是"回看卡点"，不是写作文

  function cueKeyOf(fileName, cue) {
    if (!cue || typeof cue.start !== "number") return "";
    return String(fileName || "") + "@" + cue.start.toFixed(2);
  }
  function noteOf(notes, fileName, cue) {
    const k = cueKeyOf(fileName, cue);
    return (k && notes && typeof notes[k] === "string") ? notes[k] : "";
  }
  function loadNotes() {
    try {
      const raw = localStorage.getItem(NOTES_KEY);
      const o = raw ? JSON.parse(raw) : null;
      return (o && typeof o === "object" && !Array.isArray(o)) ? o : {};
    } catch (e) { return {}; }
  }
  /* 返回是否真的写成功：隐私模式 / 配额满时**必须**让用户知道，不能假装存上了 */
  function saveNotes() {
    try { localStorage.setItem(NOTES_KEY, JSON.stringify(state.notes || {})); return true; }
    catch (e) { return false; }
  }

  /* ---------------- ✂️ 音块片段库（P30 · 波形上点 A/B + 存下"我卡的那 1–2 秒"） ----------------
     为什么补它：站内 A-B 原本只能整句循环，而外贸听力的丢单点常在「词缝里那一小段」
     （thickness/sickness、连读弱读、数字与交期的吞音）；整句 3–5 秒一起磨，听了前面忘后面。
     三条约束（与 📝 逐句笔记同一套口径，别各写一份）：
       · 身份键**复用 cueKeyOf**（文件名 + 起始秒）：下标会在换字幕/重排后串位，串位比不存更糟；
       · 打点只是 abWindowOf 的可选覆盖参数（markA/markB），**不新写第二份窗口算法与回绕判定**；
       · 只存时间点与命中次数，**不存句子文本**（文本永远从 cues 取，避免两份真相）。
     ⚠️ 学理边界：音块只在**真实媒资**上成立。TTS 按拼写读、念不出真连读，把合成音慢放
     只是"更假的朗读"——所以没有媒资时打点直接说明不可用，不假装能抠。 */
  const CLIPS_KEY = "fte-seg-clips-v1";
  const CLIP_MAX = 200;      // 上限：片段库是"回看卡点"，不是素材仓库
  const CLIP_MAX_LEN = 30;   // 单段上限（秒）：超过 30 秒就不是音块了，该用整句 A-B

  function clipOk(a, b) {
    return typeof a === "number" && typeof b === "number" && isFinite(a) && isFinite(b) &&
      a >= 0 && b > a && (b - a) <= CLIP_MAX_LEN;
  }
  /* 读盘一律净化：备份文件是**外部输入**，脏值绝不能变成 currentTime（同 export.js 的字段级校验口径） */
  function loadClips() {
    try {
      const raw = localStorage.getItem(CLIPS_KEY);
      const o = raw ? JSON.parse(raw) : null;
      if (!o || typeof o !== "object" || Array.isArray(o)) return {};
      const out = {};
      let n = 0;
      Object.keys(o).forEach(function (k) {
        const v = o[k];
        if (n >= CLIP_MAX || !v || typeof v !== "object") return;
        const a = Number(v.a), b = Number(v.b);
        if (!clipOk(a, b)) return;
        out[k] = { a: a, b: b, plays: Math.max(0, Math.min(9999, Number(v.plays) || 0)), at: Number(v.at) || 0 };
        n++;
      });
      return out;
    } catch (e) { return {}; }
  }
  function saveClips() {
    try { localStorage.setItem(CLIPS_KEY, JSON.stringify(state.clips || {})); return true; }
    catch (e) { return false; }
  }
  /* 存一段（同一句再存即覆盖）；超上限按"最久没碰过的先丢"，不静默丢新的 */
  function clipPut(key, a, b) {
    const s = state;
    const old = s.clips[key];
    s.clips[key] = { a: a, b: b, plays: (old && old.plays) || 0, at: Date.now() };
    const keys = Object.keys(s.clips);
    if (keys.length > CLIP_MAX) {
      keys.sort(function (x, y) { return (s.clips[x].at || 0) - (s.clips[y].at || 0); });
      keys.slice(0, keys.length - CLIP_MAX).forEach(function (k) { delete s.clips[k]; });
    }
  }
  /* 只列"本集"的片段：跨集混在一起会让人点开才发现句子不在当前字幕里 */
  function clipsOfFile(fileName) {
    const s = state, pre = String(fileName || "") + "@";
    const out = [];
    Object.keys(s.clips).forEach(function (k) {
      if (k.indexOf(pre) !== 0) return;
      const v = s.clips[k];
      if (!v || !clipOk(v.a, v.b)) return;
      out.push({ key: k, a: v.a, b: v.b, plays: v.plays || 0 });
    });
    out.sort(function (x, y) { return x.a - y.a; });
    return out;
  }
  function cueIdxOfKey(key) {
    const s = state;
    for (let i = 0; i < s.cues.length; i++) if (cueKeyOf(s.fileName, s.cues[i]) === key) return i;
    return -1;
  }
  /* 手动打点只对"这一句"有效：句身份变了，那两个秒数就不再对应同一段话 */
  function marksOf(idx) {
    const m = state.marks;
    return (m && m.idx === idx) ? m : null;
  }
  function abWindowNow(idx) {
    const cue = state.cues[idx];
    if (!cue) return null;
    const m = marksOf(idx);
    return abWindowOf(cue, m && m.a, m && m.b);
  }

  /* loadRemote: 播客导入（js/podcast.js）把「远程音频 URL + 字幕文本」交给本页同一套渲染/播放逻辑。
     toast: 供其它模块复用本页提示样式（避免各写一套）。 */
  window.Subtitle = {
    render: render, loadRemote: loadRemote, toast: toastMsg,
    getCues: function () { return state.cues; }, applyZh: applyZh,
    DATA: null
  };
  /* 供自动化测试/诊断使用的解析钩子（不影响运行时） */
  window.Subtitle._t = {
    toSec: toSec, parseSubtitle: parseSubtitle, diff: diff, coloredText: coloredText, guessFormat: guessFormat,
    hasCJK: hasCJK, splitBilingual: splitBilingual, buildCue: buildCue,
    modeOrder: MODE_ORDER, modeHint: modeHint, effModeOf: effModeOf,
    abWindowOf: abWindowOf, abTick: abTick, AB_MIN: AB_MIN, AB_SLOW_RATE: AB_SLOW_RATE,
    clampToCue: clampToCue, marksOf: marksOf, abWindowNow: abWindowNow,
    clipOk: clipOk, loadClips: loadClips, clipsOfFile: clipsOfFile, clipPut: clipPut,
    cueIdxOfKey: cueIdxOfKey, CLIPS_KEY: CLIPS_KEY, CLIP_MAX: CLIP_MAX, CLIP_MAX_LEN: CLIP_MAX_LEN,
    cueKeyOf: cueKeyOf, noteOf: noteOf, NOTE_MAX: NOTE_MAX, noteActionOf: noteActionOf
  };
  const state = window.Subtitle.state = {
    cues: [], mediaUrl: null, mediaEl: null, current: -1, fileName: "",
    mediaRemote: false,      // 媒资来自远程 URL（播客导入）→ 波形/解码禁用；本地文件为 false
    remoteNotice: "",        // 远程载入后的提示（如「本集没有公开字幕」），空 = 不显示
    mode: loadMode(),        // "" = 自动（有中文轨→全部，否则→英语）
    revealed: {},            // 中文档下「已对照英文」的句子下标（本次载入内有效）
    ab: null,                // 🔂 A-B 复读状态：{ a, b, idx, slow, seq }；null = 关闭
    marks: null,             // ✂️ 当前句的手动打点：{ idx, a, b }；null = 未打点（窗口退回整句）
    clips: loadClips(),      // ✂️ 片段库：{ [cueKey]: { a, b, plays, at } }，跨字幕载入保留
    notes: loadNotes(),      // 📝 逐句笔记：{ [cueKey]: 文本 }，跨字幕载入保留
    noteOpen: -1             // 正在编辑笔记的句子下标（-1 = 没有）
  };

  /* ---------------- 四档字幕（P7） ---------------- */
  function modeHint(m) { return (MODES[m] || MODES.en).hint; }
  function loadMode() {
    try { const m = localStorage.getItem(MODE_KEY); if (MODE_ORDER.indexOf(m) >= 0) return m; } catch (e) { /* ignore */ }
    return "";
  }
  function saveMode(m) { try { localStorage.setItem(MODE_KEY, m); } catch (e) { /* ignore */ } }

  const LANGS = { srt: "SRT", vtt: "VTT", ass: "ASS", ssa: "SSA", sub: "SUB", smi: "SMI" };

  function esc(s) {
    return String(s == null ? "" : s)
      .replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
  }

  /* ---------------- 双语字幕分行（P7） ----------------
     国内最常见的 SRT 是「英文一行 + 中文一行」的双语文件。此前解析把它 join(" ") 成一句，
     导致：① 没法只显示英文/只显示中文；② TTS 会把中文也念出来。
     这里按行判定：含中日韩汉字的行 → 中文轨；其余 → 英文轨。单语字幕原样进英文轨。 */
  const CJK_RE = /[\u3400-\u4DBF\u4E00-\u9FFF\uF900-\uFAFF\u3000-\u303F]/;
  function hasCJK(s) { return CJK_RE.test(String(s == null ? "" : s)); }
  function splitBilingual(lines) {
    const en = [], zh = [];
    (Array.isArray(lines) ? lines : [lines]).forEach(function (l) {
      const s = String(l == null ? "" : l).trim();
      if (!s) return;
      if (hasCJK(s)) zh.push(s); else en.push(s);
    });
    return { en: en.join(" ").trim(), zh: zh.join(" ").trim() };
  }
  /* ASS/SSA 用 \N 断行、SMI/网页字幕可能用 <br>：统一成真实换行后再分行 */
  function normBreaks(s) {
    return String(s == null ? "" : s).replace(/\\[Nn]/g, "\n").replace(/<br\s*\/?>/gi, "\n");
  }
  function buildCue(start, end, lines) {
    /* 数组（SRT 的多行）用换行拼接，避免 String([a,b]) 退化成 "a,b" */
    const raw = Array.isArray(lines) ? lines.join("\n") : lines;
    const b = splitBilingual(normBreaks(raw).split("\n"));
    /* text 保留"英文优先"口径：TTS 与外部读取文本都只拿英文，绝不中英混读 */
    return { start: start, end: end, en: b.en, zh: b.zh, text: b.en || b.zh };
  }

  /* ---------------- 时间解析：统一为秒 ---------------- */
  function toSec(str) {
    if (str == null) return 0;
    const s = String(str).replace(/,/g, ".").trim();
    const parts = s.split(":");
    let t = 0;
    if (parts.length >= 3) t = (+parts[parts.length - 3]) * 3600 + (+parts[parts.length - 2]) * 60 + parseFloat(parts[parts.length - 1]);
    else if (parts.length === 2) t = (+parts[0]) * 60 + parseFloat(parts[1]);
    else t = parseFloat(s);
    return isFinite(t) ? t : 0;
  }
  function fmtSec(s) {
    s = Math.max(0, s);
    const h = Math.floor(s / 3600), m = Math.floor((s % 3600) / 60), sec = s % 60;
    return (h ? h + ":" : "") + String(m).padStart(2, "0") + ":" + sec.toFixed(2).padStart(5, "0");
  }

  /* ---------------- 字幕解析 ---------------- */
  function parseSRTVTT(text) {
    const lines = text.replace(/\r/g, "").split("\n");
    const cues = [];
    let i = 0;
    while (i < lines.length) {
      const l = lines[i].trim();
      if (!l) { i++; continue; }
      if (l.indexOf("-->") === -1) {
        /* 可能是序号/标识行，向后最多 2 行找时间行 */
        let k = i + 1;
        while (k < lines.length && k <= i + 2 && lines[k].trim() && lines[k].indexOf("-->") === -1) k++;
        if (k < lines.length && lines[k].indexOf("-->") !== -1) { i = k; }
        else { i++; continue; }
      }
      const parts = lines[i].split("-->");
      const start = toSec(parts[0].trim());
      const end = toSec(parts[1].trim().split(/\s+/)[0]);
      let body = [];
      i++;
      while (i < lines.length && lines[i].trim() !== "") { body.push(stripTags(lines[i].trim())); i++; }
      cues.push(buildCue(start, end, body));
    }
    return cues;
  }
  function stripTags(s) {
    return String(s).replace(/<\/?[^>]+>/g, "").replace(/\{[^}]*\}/g, "").trim();
  }
  function parseASS(text) {
    const cues = [];
    let inEvents = false, names = [];
    text.replace(/\r/g, "").split("\n").forEach(function (line) {
      const s = line.trim();
      if (s.indexOf("[Events]") === 0) { inEvents = true; return; }
      if (/^\[/.test(s)) { inEvents = false; return; }
      if (!inEvents) return;
      if (s.indexOf("Format:") === 0) { names = s.slice(7).split(",").map(function (x) { return x.trim(); }); return; }
      if (s.indexOf("Dialogue:") === 0) {
        const arr = s.slice(9).split(",");
        const n = names.length || 10;
        const f = [];
        for (let k = 0; k < n; k++) f[k] = (k === n - 1) ? arr.slice(n - 1).join(",") : arr[k];
        const start = toSec(f[names.indexOf("Start") >= 0 ? names.indexOf("Start") : 1]);
        const end = toSec(f[names.indexOf("End") >= 0 ? names.indexOf("End") : 2]);
        const ti = names.indexOf("Text");
        const text = stripTags(ti >= 0 ? f[ti] : f[f.length - 1]);
        if (text) cues.push(buildCue(start, end, text));
      }
    });
    return cues;
  }
  function parseSMI(text) {
    // <SYNC Start=1000><P Class=ENCC>text...
    const cues = [];
    const re = /<SYNC\s+Start\s*=\s*(\d+)[^>]*>([\s\S]*?)(?=<\s*\/?SYNC|<\s*\/?P|$)/gi;
    let m;
    while ((m = re.exec(text)) !== null) {
      const t = +m[1] / 1000;
      const body = stripTags(normBreaks(m[2])).trim();
      if (body) cues.push(buildCue(t, t, body));
    }
    // 补 end（下一句 start）
    for (let i = 0; i < cues.length; i++) cues[i].end = (i + 1 < cues.length) ? cues[i + 1].start : cues[i].start + 3;
    return cues;
  }

  function guessFormat(filename) {
    const n = String(filename || "").toLowerCase().split(".").pop();
    return LANGS[n] ? n : "";
  }
  function parseSubtitle(text, format) {
    if (format === "ass" || format === "ssa") return parseASS(text);
    if (format === "smi") return parseSMI(text);
    return parseSRTVTT(text);
  }

  /* ---------------- 分级生词着色 ---------------- */
  function syll(w) {
    const s = String(w).toLowerCase().replace(/[^a-z]/g, "");
    if (!s) return 1;
    const m = s.match(/[aeiouy]+/g);
    return (m ? m.length : 1) || 1;
  }
  function diff(word) {
    const clean = String(word).toLowerCase().replace(/[^a-z'-]/g, "");
    const D = window.FTE_DIFF;
    const rec = D && D.words && D.words[clean];
    if (rec) {
      if (rec.dom) return { cls: "tech", label: "行业术语" };
      if (rec.dif === "easy") return { cls: "easy", label: "易" };
      if (rec.dif === "mid") return { cls: "mid", label: "中" };
      return { cls: "hard", label: "难" };
    }
    if (clean.length <= 5 && syll(clean) <= 2) return { cls: "easy", label: "易" };
    if (clean.length <= 8) return { cls: "mid", label: "中" };
    return { cls: "hard", label: "难" };
  }
  function lookupWord(word) {
    const q = String(word).toLowerCase();
    const D = (typeof FTE_DATA !== "undefined") ? FTE_DATA : null;
    if (D && D.units) {
      for (let ui = 0; ui < D.units.length; ui++) {
        const u = D.units[ui];
        for (let vi = 0; vi < u.vocab.length; vi++) {
          const v = u.vocab[vi];
          if (String(v.w).toLowerCase() === q) return { cn: v.cn, ipa: v.ipa, pos: v.pos, ex: v.ex, exCn: v.exCn, unit: u.title };
        }
      }
    }
    return null;
  }

  /* 把一句字幕按分词着色为 HTML（保留原句可点击词） */
  function coloredText(text) {
    const tokens = String(text).split(/\s+/).filter(Boolean);
    return tokens.map(function (tok) {
      const word = tok.replace(/[^a-zA-Z'-]/g, "");
      if (!word) return esc(tok);
      const d = diff(word);
      return '<span class="sub-word ' + d.cls + '" data-w="' + esc(word) + '" title="' + d.label + '">' + esc(tok) + '</span>';
    }).join(" ");
  }

  /* ---------------- 四档字幕：当前生效档位 ---------------- */
  function hasZhTrack(cues) { return (cues || state.cues).some(function (c) { return !!(c && c.zh); }); }
  /* 纯函数版（供测试）：给定 cues 与用户选的档位，算出真正生效的档位。
     单语字幕（无中文轨）时：中文/全部 自动落到「英语」，隐藏 保持「隐藏」。 */
  function effModeOf(m, cues) {
    if (!hasZhTrack(cues)) return (m === "hidden") ? "hidden" : "en";
    return MODE_ORDER.indexOf(m) >= 0 ? m : "all";
  }
  function effMode() { return effModeOf(state.mode, state.cues); }
  function modeHintText() {
    if (state.cues.length && !hasZhTrack()) {
      return "本字幕无中文轨（单语）——「全部 / 中文」档会自动落到英语档。" + modeHint(effMode());
    }
    return modeHint(effMode());
  }

  /* 单行渲染：按当前档位决定露什么、藏什么 */
  function rowHtml(c, i) {
    const m = effMode();
    const isCur = i === state.current;
    const enText = c.en || c.text || "";
    const zhText = c.zh || "";
    let body;
    if (m === "hidden") {
      body = '<span class="sub-mask">🙈 字幕已隐藏（纯听）· 点这一行重播这句</span>';
    } else if (m === "zh") {
      body = '<span class="sub-zh">' + esc(zhText || "（本句无中文）") + "</span>" +
        (state.revealed[i]
          ? '<div class="sub-reveal-en">' + coloredText(enText) + "</div>"
          : ' <button class="btn btn-outline btn-sm sub-reveal" data-reveal="' + i + '">👁 显示英文对照</button>');
    } else if (m === "all") {
      body = '<span class="sub-en">' + coloredText(enText) + "</span>" +
        (zhText ? '<div class="sub-zh">' + esc(zhText) + "</div>" : "");
    } else {
      body = '<span class="sub-en">' + coloredText(enText) + "</span>";
    }
    /* 📝 逐句笔记：按钮常驻，编辑器按需展开。
       放在 .sub-text 内部（而不是当第三列）：.sub-row 是 64px + 1fr 的两列 grid，
       加第三个子元素会触发隐式列、把整行挤歪。 */
    const note = noteOf(state.notes, state.fileName, c);
    const noteOpen = state.noteOpen === i;
    body += '<button class="sub-note-btn' + (note ? " has" : "") + '" data-note="' + i + '"' +
      ' title="' + (note ? "查看/编辑这句的笔记" : "给这句加一条笔记：记的是卡点（哪个音没听清、哪个短语要换说法），不是生词") + '">📝</button>';
    if (noteOpen) {
      body += '<div class="sub-note-edit">' +
        '<textarea class="sub-note-input" data-note-input="' + i + '" rows="2" maxlength="' + NOTE_MAX + '"' +
        ' placeholder="记卡点：哪个音没听清 / 哪处连读没抓住 / 这句我想换成自己的说法…（最多 ' + NOTE_MAX + ' 字）">' +
        esc(note) + "</textarea>" +
        '<div class="sub-note-acts">' +
        '<button class="btn btn-primary btn-sm" data-note-save="' + i + '">保存</button>' +
        '<button class="btn btn-outline btn-sm" data-note-cancel="' + i + '">取消</button>' +
        (note ? '<button class="btn btn-outline btn-sm" data-note-del="' + i + '">删除</button>' : "") +
        "</div></div>";
    }
    /* P2-4（WCAG 2.1.1 键盘可达）：整行可点读，就必须能被键盘触达。
       此前这里是纯 <div data-idx> + 事件委托 click，全文件 0 tabindex / 0 role / 0 keydown，
       键盘与读屏用户完全用不了「字幕逐句点读」。 */
    const rowLabel = "播放第 " + (i + 1) + " 句" + (isCur ? "（当前句）" : "");
    return '<div class="sub-row ' + (isCur ? "cur" : "") + '" data-idx="' + i + '"' +
      ' role="button" tabindex="0" aria-label="' + esc(rowLabel) + '">' +
      '<span class="sub-time">' + fmtSec(c.start) + "</span>" +
      '<span class="sub-text">' + body + "</span></div>";
  }

  /* 只换行内容与档位高亮，不整页 render()——避免重建 <video> 丢掉播放进度 */
  function setMode(m) {
    if (MODE_ORDER.indexOf(m) < 0) return;
    state.mode = m;
    saveMode(m);
    state.revealed = {};
    applyModeDom();
  }
  function applyModeDom() {
    const m = effMode();
    document.querySelectorAll("#app [data-mode]").forEach(function (b) {
      b.classList.toggle("cur", b.getAttribute("data-mode") === m);
    });
    document.querySelectorAll("#app .sub-step").forEach(function (el) {
      el.classList.toggle("cur", el.getAttribute("data-step") === m);
    });
    const a = (window.Player && window.Player.accent) || "us";
    document.querySelectorAll("#app [data-accent]").forEach(function (b) {
      b.classList.toggle("cur", b.getAttribute("data-accent") === a);
    });
    const hint = document.getElementById("subModeHint");
    if (hint) hint.textContent = modeHintText();
    const list = document.querySelector("#app .sub-list");
    if (list) list.innerHTML = state.cues.map(rowHtml).join("");
  }
  function revealCue(i) {
    const cue = state.cues[i];
    if (!cue) return;
    state.revealed[i] = true;
    refreshRows();   // 复用唯一列表重排出口：中文档「已对照」与 📝 按钮会一起正确重画
  }

  /* ---------------- 📝 逐句笔记：动作解析与执行 ----------------
     click 与 keydown 两条路径共用 noteActionOf，保证键盘用户与鼠标用户
     走完全相同的动作集合（不允许有差别）。 */
  function noteActionOf(target) {
    if (!target || !target.closest) return null;
    const hit = target.closest("[data-note],[data-note-save],[data-note-cancel],[data-note-del],[data-note-input]");
    if (!hit) return null;
    const keys = ["data-note", "data-note-save", "data-note-cancel", "data-note-del", "data-note-input"];
    for (let i = 0; i < keys.length; i++) {
      const v = hit.getAttribute(keys[i]);
      if (v != null) return { act: keys[i], idx: parseInt(v, 10) };
    }
    return null;
  }

  function handleNoteAction(a) {
    if (!a || isNaN(a.idx)) return;
    const s = state;
    if (a.act === "data-note") { s.noteOpen = (s.noteOpen === a.idx) ? -1 : a.idx; refreshRows(); return; }
    if (a.act === "data-note-cancel") { s.noteOpen = -1; refreshRows(); return; }
    if (a.act === "data-note-save") { saveNoteFor(a.idx); return; }
    if (a.act === "data-note-del") { delNoteFor(a.idx); return; }
    /* data-note-input：点在输入框上不做任何事 —— 尤其不能顺带触发"播放这一句" */
  }

  function saveNoteFor(idx) {
    const s = state;
    const cue = s.cues[idx];
    if (!cue) return;
    const key = cueKeyOf(s.fileName, cue);
    if (!key) return;
    const box = document.querySelector('#app .sub-note-input[data-note-input="' + idx + '"]');
    const val = String((box && box.value) || "").trim().slice(0, NOTE_MAX);
    if (val) s.notes[key] = val; else delete s.notes[key];
    /* 写不进去必须说出来：隐私模式/配额满时"已保存"是假承诺 */
    if (!saveNotes()) { toastMsg("⚠️ 笔记没能写入本机存储（可能是隐私模式或空间已满）—— 请先导出备份，删掉一些旧笔记后重试。"); return; }
    s.noteOpen = -1;
    refreshRows();
    toastMsg(val ? "📝 已保存这句的笔记（会随「导出备份」一起换设备）" : "已清除这句的笔记");
  }

  function delNoteFor(idx) {
    const s = state;
    const cue = s.cues[idx];
    if (!cue) return;
    const key = cueKeyOf(s.fileName, cue);
    if (key) delete s.notes[key];
    saveNotes();
    s.noteOpen = -1;
    refreshRows();
    toastMsg("已删除这句的笔记");
  }

  /* 唯一列表重排出口：档位切换、中文档「已对照」、笔记增删都走它。
     刻意不新写第二个 renderList —— 三处各自渲染必然漂移。
     也刻意不整页 render()：重排字幕列表不该重建 <video>、不该打断正在播放的媒资。 */
  function refreshRows() { applyModeDom(); }
  function modeBarHtml() {
    const m = effMode();
    return `
    <div class="sub-modes">
      <div class="sub-modes-row">
        <span class="sub-modes-label">字幕档</span>
        ${MODE_ORDER.map(function (k) {
          return '<button class="sub-mode' + (k === m ? " cur" : "") + '" data-mode="' + k + '" title="' +
            esc(MODES[k].hint) + '">' + MODES[k].icon + " " + MODES[k].label + "</button>";
        }).join("")}
        <span class="field-note" id="subModeHint">${esc(modeHintText())}</span>
      </div>
      <div class="sub-order">
        <b>推荐顺序</b>
        ${MODE_ORDER.map(function (k, i) {
          return '<span class="sub-step' + (k === m ? " cur" : "") + '" data-step="' + k + '">' + (i + 1) + ". " + MODES[k].label + "</span>";
        }).join('<span class="sub-arrow">→</span>')}
        <span class="sub-order-note">中文放<b>最后</b>：读懂了中文最容易骗自己"听懂了"。拿它做<b>回译检查</b> —— 看着中文把英文说出来，再点 👁 对照。</span>
      </div>
      ${accentRowHtml()}
    </div>`;
  }
  /* 听力口音（P7）：只换朗读人声，音标与词库仍是全站统一的美式 GA */
  function accentRowHtml() {
    const a = (window.Player && window.Player.accent) || "us";
    return `
      <div class="sub-modes-row" style="margin-top:8px">
        <span class="sub-modes-label">听力口音</span>
        <button class="sub-mode${a === "us" ? " cur" : ""}" data-accent="us" title="站内标准口音（General American）">🇺🇸 美音</button>
        <button class="sub-mode${a === "uk" ? " cur" : ""}" data-accent="uk" title="英音：同一段材料两种口音各过一遍，适应不同买家发音">🇬🇧 英音</button>
        <span class="field-note">只换「听」的人声；<b>音标与词库不变</b>（全站统一美式 GA）。建议同一句用两种口音各听一遍。</span>
      </div>`;
  }

  /* ---------------- 渲染 ---------------- */
  function render() {
    const app = document.getElementById("app");
    const s = state;
    const showMedia = s.mediaUrl ? "" : "hidden";
    const noMedia = s.mediaUrl ? "hidden" : "";
    const cueList = s.cues.length
      ? s.cues.map(rowHtml).join("")
      : '<div class="empty"><div class="e-icon">📺</div>载入一套字幕和一份音/视频，它就是你的"点读机"。上面先选文件。</div>';

    app.innerHTML = `
    <div class="page-head">
      <div class="crumbs"><a href="#/home">全站地图</a> / 字幕点读</div>
      <h2>📺 字幕逐句点读</h2>
      <div class="en">点一句 → 播这一句 → 自动停 · 生词按难度自动着色（CEFR + 行业术语）· 四档字幕（全部/英语/隐藏/中文）</div>
      <p style="margin-top:8px;max-width:760px;color:var(--muted)">把美剧、演讲、YouTube 视频的<b>字幕</b>和<b>音/视频</b>载入进来，一句一句主动点读：点击任意句子即播放对应片段，读完自动暂停，句与句之间留出思考时间，避免连听走神。生词按 <b>易/中/难/专</b> 自动着色，点击词看解释。<b>中英双语字幕自动分轨</b>，可按 <b>全部 → 英语 → 隐藏 → 中文</b> 逐步加难度；中文档留到最后做<b>回译检查</b>。本地文件全程不上传；也可以从下面的<b>播客链接</b>导入（在线听，网址会发给 r.jina.ai，见设置页「数据去向」）。</p>
    </div>

    <div id="podcastEntry" style="margin-top:8px"></div>
    ${s.remoteNotice ? '<div class="card" style="margin-top:8px;padding:12px 14px;border-left:3px solid var(--warn,#b45309)"><b>⚠️ 提示</b><div class="field-note" style="margin-top:4px">' + esc(s.remoteNotice) + "</div></div>" : ""}

    <div class="card" style="margin-top:6px;padding:16px 18px">
      <div class="sub-load">
        <div class="sub-load-item">
          <label class="btn btn-outline btn-sm">📄 载入字幕（SRT/VTT/ASS/SSA/SMI）<input type="file" id="subFile" accept=".srt,.vtt,.ass,.ssa,.sub,.smi,text/plain" hidden></label>
          <span class="sub-fn" id="subName">${s.fileName ? esc(s.fileName) : "未选择字幕"}</span>
        </div>
        <div class="sub-load-item">
          <label class="btn btn-outline btn-sm">🎞 载入音频 / 视频<input type="file" id="mediaFile" accept="audio/*,video/*" hidden></label>
          <span class="sub-fn" id="mediaName">${s.mediaUrl ? "已载入媒资" : "未选择（可选，并用 TTS 点读）"}</span>
        </div>
        <div class="sub-load-item">
          <span class="badge badge-muted">◀ ▶ 上一句/下一句</span>
          <span class="badge badge-muted">⇦ 重读当前句</span>
          <span class="badge badge-muted">⏯ 自动连播</span>
        </div>
      </div>
      <div class="sub-legend">
        <span class="sub-word easy">易 A1-A2</span>
        <span class="sub-word mid">中 B1</span>
        <span class="sub-word hard">难 B2-C2</span>
        <span class="sub-word tech">专 行业术语</span>
      </div>
    </div>

    <div id="diMediaBox" style="margin-top:12px" ${showMedia}>
      <div class="card" style="padding:12px"><video id="diMedia" controls playsinline preload="metadata" style="width:100%;max-height:320px;background:#000"></video></div>
      <div class="card" style="padding:12px 14px;margin-top:8px">
        <div class="sub-modes-row">
          <b style="font-size:13px">🌊 原声波形</b>
          <span class="field-note">${s.mediaRemote ? "远程音频跨域，解码需要 CORS —— 本项已禁用，不是加载失败" : "灰色高亮 = 当前句；与跟读界面里「我的录音」波形上下对照，练的是报价/交期/异议处理的节奏"}</span>
        </div>
        ${s.mediaRemote
          ? '<div class="field-note" id="diWaveNote">' + esc(window.Podcast ? window.Podcast.XO_WAVE_NOTICE : "远程音频跨域，波形不可用。") + "</div>"
          : '<canvas id="diWave" class="sub-wave" width="960" height="46" role="img" aria-label="原声波形图：灰色高亮段表示当前句"></canvas><div class="field-note" id="diWaveNote"></div>'}
      </div>
    </div>

    <div class="card" id="diClipCard" style="margin-top:8px;padding:12px 14px" ${s.cues.length ? "" : "hidden"}>
      <div class="sub-modes-row">
        <b style="font-size:13px">✂️ 音块精听</b>
        <button class="btn btn-outline btn-sm" data-clip="markA" title="把 A 点设在当前播放位置（先在波形上点一下定位）">⏱ 设 A</button>
        <button class="btn btn-outline btn-sm" data-clip="markB" title="把 B 点设在气口处；A→B 之间就是循环窗口">⏱ 设 B</button>
        <button class="btn btn-primary btn-sm" data-clip="save" disabled title="把 A→B 这一段存进片段库，下次点它直接回到这里">💾 存片段</button>
        <button class="btn btn-outline btn-sm" data-clip="reset" title="清掉打点，A-B 回到整句">↺ 复位整句</button>
        <span class="field-note" id="diClipNote"></span>
      </div>
      <div class="sub-modes-row" style="margin-top:10px">
        <b style="font-size:13px" id="diClipSum">✂️ 我的片段</b>
        <button class="btn btn-outline btn-sm" data-clip="clear">🗑 清空本集</button>
        <span class="field-note">存的是「哪一秒到哪一秒」，不存句子：换字幕不串位，句子对不上时会明说。</span>
      </div>
      <div id="diClipList"></div>
    </div>

    <div class="card" style="margin-top:12px;padding:12px">
      <button class="btn btn-soft btn-sm" id="diPlay" data-pl="play">▶ 播放当前句</button>
      <button class="btn btn-soft btn-sm" id="diPrev" data-pl="prev">⏮ 上一句</button>
      <button class="btn btn-soft btn-sm" id="diNext" data-pl="next">⏭ 下一句</button>
      <button class="btn btn-soft btn-sm" id="diAuto" data-pl="auto">🔁 自动连播</button>
      <button class="sub-mode" id="diAb" data-pl="ab" title="同一句循环复读：播到句末自动回到句首，适合抠报价/交期/异议处理的节奏">🔂 A-B 复读本句</button>
      <button class="sub-mode" id="diAbSlow" data-pl="ab-slow" title="以 0.75 倍速循环复读同一句 —— 听不清时先降速听顺，再回原速">🐢 慢速 0.75x</button>
      <span class="badge badge-muted" id="diCounter">${s.cues.length ? (s.current >= 0 ? (s.current + 1) + " / " + s.cues.length : "0 / " + s.cues.length) : "0 / 0"}</span>
      <span class="field-note" style="margin-left:8px" id="diNote">点任意一句开始点读；无媒资时用 TTS 朗读当前句。</span>
    </div>

    <div class="card sub-modes-card" style="margin-top:12px;padding:12px 14px">${modeBarHtml()}</div>
    <div id="subTranslate" style="margin-top:12px"></div>
    <div class="sub-list">${cueList}</div>
    <div class="card" style="margin-top:14px;padding:14px 18px;font-size:13px;color:var(--muted)">
      <b>它适合什么场景：</b>① 载入一份<b>外贸/商务</b>字幕（展会、谈判、会议录像）逐句啃；② 载入<b>美剧/演讲</b>字幕磨地道表达；③ 颜色帮你快速分清"这个生词难不难、是不是行业术语"。<b>生词点一下</b>看课程词库解释，没有的会标难度并提示你查词。相关工具：<a href="#/sources">🎧 真实听音源</a> · <a href="#/speak">🎤 听说训练</a> · <a href="#/flash">🃏 单词卡</a>。
    </div>`;

    bind();
  }

  function bind() {
    const s = state;
    const subInput = document.getElementById("subFile");
    const mediaInput = document.getElementById("mediaFile");
    const video = document.getElementById("diMedia");
    if (subInput) subInput.addEventListener("change", onSub);
    if (mediaInput) mediaInput.addEventListener("change", onMedia);
    if (video) {
      s.mediaEl = video;
      if (s.mediaUrl) {
        video.src = s.mediaUrl;   /* 每次渲染重建 <video> 后恢复媒资 src */
        try { video.load(); } catch (_) { /* ignore */ }   /* 远程媒资显式发起加载：否则 play() 在部分浏览器里等不到 metadata */
      }
      /* 远程音频加载失败不静默：说清可能是 https/登录/失效，而不是「点不动」 */
      video.addEventListener("error", function () {
        if (!s.mediaUrl) return;
        toastMsg("⚠️ 音频加载失败：该链接可能不提供 https、需要登录或已失效。可换一集、换直链，或只练字幕（TTS 朗读）。");
      });
    }

    /* 点读：事件委托到列表容器 —— 切档位会重排行 HTML，逐行绑定会失效 */
    const listBox = document.querySelector("#app .sub-list");
    if (listBox) listBox.addEventListener("click", function (e) {
      /* 📝 笔记控件必须先于 .sub-row 命中：否则点「保存/删除」会顺带触发"播放这一句" */
      const nAct = noteActionOf(e.target);
      if (nAct) { handleNoteAction(nAct); return; }
      const rv = e.target.closest("[data-reveal]");
      if (rv) { revealCue(parseInt(rv.getAttribute("data-reveal"), 10)); return; }
      const w = e.target.closest(".sub-word");
      if (w) { onWordClick(w.getAttribute("data-w")); return; }
      const row = e.target.closest(".sub-row");
      if (row) playCue(parseInt(row.getAttribute("data-idx"), 10));
    });
    /* P2-4：同一套动作给键盘（Enter / Space）——与 click 委托同源，不新增第二条播放路径 */
    if (listBox) listBox.addEventListener("keydown", function (e) {
      if (e.key !== "Enter" && e.key !== " " && e.key !== "Spacebar") return;
      const target = e.target;
      if (!target || !target.closest) return;
      if (target.closest("[data-reveal]") || target.closest(".sub-word")) return;   /* 让链接/按钮自己处理 */
      /* 📝 笔记控件：Enter / Space 必须留给输入框自己（否则笔记里打不出空格、换不了行） */
      if (noteActionOf(target)) return;
      const row = target.closest(".sub-row");
      if (!row) return;
      e.preventDefault();
      playCue(parseInt(row.getAttribute("data-idx"), 10));
    });
    /* 四档字幕切换 */
    document.querySelectorAll("#app [data-mode]").forEach(function (b) {
      b.addEventListener("click", function () { setMode(b.getAttribute("data-mode")); });
    });
    /* 听力口音：只换朗读人声（音标/词库不动） */
    document.querySelectorAll("#app [data-accent]").forEach(function (b) {
      b.addEventListener("click", function () {
        const a = b.getAttribute("data-accent");
        if (window.Player && window.Player.setAccent) window.Player.setAccent(a);
        applyModeDom();
        /* P1-B 接线：不再只用 hasAccent()（它只看本机原生人声，Azure/Google 下会假报「已切到英音」）。
           改用 Player.accentCapability()：supported=false 报原因；verified=false 只说"已按英音请求"。 */
        const cap = (window.Player && window.Player.accentCapability) ? window.Player.accentCapability(a) : null;
        if (cap) {
          if (!cap.supported) toastMsg("⚠️ " + (cap.reason || "当前引擎切不到该口音，已保持默认发音"));
          else if (!cap.verified) toastMsg(a === "uk" ? "🇬🇧 已按英音请求（服务端音色不保证，请以实际听到的为准）" : "🇺🇸 已按美音请求（服务端音色不保证）");
          else toastMsg(a === "uk" ? "🇬🇧 已切到英音 —— 建议同一句再切回美音对照一遍" : "🇺🇸 已切到美音（站内标准口音）");
        } else {
          const has = !window.Player || !window.Player.hasAccent || window.Player.hasAccent(a);
          if (!has) toastMsg(a === "uk" ? "⚠️ 本机未找到英音人声，已回退默认发音人（可在设置里装英音语音包）" : "⚠️ 本机未找到美音人声，已回退默认发音人");
          else toastMsg(a === "uk" ? "🇬🇧 已切到英音 —— 建议同一句再切回美音对照一遍" : "🇺🇸 已切到美音（站内标准口音）");
        }
      });
    });
    document.querySelectorAll("#app [data-pl]").forEach(function (b) {
      b.addEventListener("click", function () {
        const k = b.getAttribute("data-pl");
        if (k === "play") { s.auto = false; s.playGen = (s.playGen || 0) + 1; playCue(s.current >= 0 ? s.current : nextCueIdx(0)); }
        else if (k === "prev") { s.auto = false; s.playGen = (s.playGen || 0) + 1; playCue(prevCueIdx(s.current)); }
        else if (k === "next") { s.auto = false; s.playGen = (s.playGen || 0) + 1; playCue(nextCueIdx(s.current)); }
        else if (k === "auto") autoPlay();
        else if (k === "ab") toggleAb(false);
        else if (k === "ab-slow") toggleAb(true);
      });
    });

    if (s.mediaEl) {
      s.mediaEl.addEventListener("timeupdate", onTime);
      s.mediaEl.addEventListener("ended", function () { if (s.auto) autoPlay(); });
      /* 重新渲染会重建 <video>：A-B 复读若仍在进行，把倍速恢复回去（否则慢速复读静默变原速） */
      if (s.ab) { try { s.mediaEl.playbackRate = s.ab.slow ? AB_SLOW_RATE : 1; } catch (_) { /* ignore */ } }
    }
    /* ✂️ 音块：波形点击定位 + 打点/片段。列表是动态重画的（innerHTML 整块替换），
       所以走「容器上的事件委托」而不是逐行绑定——否则重画一次就全失效。
       打点/复位复用 A-B 的同一窗口函数，不新写循环、不新写第二条播放路径。 */
    const wave = document.getElementById("diWave");
    if (wave) wave.addEventListener("click", onWaveSeek);
    const clipCard = document.getElementById("diClipCard");
    if (clipCard) clipCard.addEventListener("click", function (e) {
      const hit = e.target && e.target.closest ? e.target.closest("[data-clip]") : null;
      if (!hit) return;
      const k = hit.getAttribute("data-clip"), key = hit.getAttribute("data-key");
      if (k === "markA") setMark("a");
      else if (k === "markB") setMark("b");
      else if (k === "save") saveClip();
      else if (k === "reset") { s.marks = null; applyAbDom(); renderClipBar(); toastMsg("↺ 已复位：A-B 回到整句"); }
      else if (k === "play") playClip(key);
      else if (k === "del") delClip(key);
      else if (k === "clear") clearClips();
    });
    applyAbDom();
    if (s.mediaUrl && !s.mediaRemote) drawSrcWave();   // 重建后补画原声波形（本地媒资才解码；远程跨域已禁用，见 drawSrcWave）
    renderClipNote();
    renderClipList();

    /* 🎙 播客导入（第 1 批）：入口挂在字幕页顶部，不新增导航/路由。
       模块只负责「链接 → 音频 URL + 字幕文本」，渲染与播放复用本页。 */
    if (window.Podcast && typeof window.Podcast.mount === "function") {
      window.Podcast.mount(document.getElementById("podcastEntry"));
    }
    /* 🌐 AI 中文轨（播客第 2 批）：模块只管「哪些句缺中文 → 分批生成 → 写回 cues」，
       渲染/四档/笔记仍走本页唯一实现；这里只提供读取与写回的窄接口。 */
    if (window.SubTranslate && typeof window.SubTranslate.mount === "function") {
      window.SubTranslate.mount(document.getElementById("subTranslate"), {
        cues: function () { return state.cues; },
        applyZh: applyZh,
        toast: toastMsg
      });
    }
  }

  /* AI 中文轨写回：只改 cues[i].zh，然后复用唯一重排出口 applyModeDom()。
     （不整页 render()——否则会重建 <video> 丢掉播放位置） */
  function applyZh(map) {
    if (!map || typeof map !== "object") return;
    Object.keys(map).forEach(function (k) {
      var i = parseInt(k, 10);
      if (isFinite(i) && state.cues[i] && map[k]) state.cues[i].zh = String(map[k]);
    });
    state.revealed = {};
    applyModeDom();
  }

  /* 单个 timeupdate 处理器：既高亮当前句，又到句末自动暂停（点读/自动连播共用） */
  function onTime() {
    const s = state;
    const t = s.mediaEl ? s.mediaEl.currentTime : 0;
    renderClipNote();   // 只改一行文字，不重画波形（波形在换句/打点时才重画）
    /* 🔂 A-B 复读优先于句末暂停：到 B 立即回到 A，不参与点读/连播推进。
       判定只有 abTick 一处；这里只负责执行回绕。 */
    if (s.ab && s.mediaEl) {
      const jump = abTick(s.ab, t);
      if (jump != null) {
        try { s.mediaEl.currentTime = jump; } catch (_) { /* ignore */ }
        return;
      }
    }
    /* 句末暂停：非自动模式下停在句尾；自动模式下由此推进下一句 */
    if (s._stopAt != null && t >= s._stopAt) {
      try { s.mediaEl.pause(); } catch (_) { /* ignore */ }
      s._stopAt = null;
      if (s.auto) {
        s.current = nextCueIdx(s.current);
        if (s.current !== 0 || s.cues.length === 1) { setTimeout(function () { if (s.auto) playCue(s.current); }, 350); }
        else { s.auto = false; }
      }
      return;
    }
    /* 高亮当前句（仅当未处于暂停对齐状态时，避免拖动时误跳动） */
    if (!s.auto && s._stopAt == null) {
      let best = -1;
      for (let i = 0; i < s.cues.length; i++) if (t >= s.cues[i].start && t < s.cues[i].end) { best = i; break; }
      if (best !== s.current && best >= 0) { s.current = best; highlightCue(best); updateCounter(); }
    }
  }

  /* ---------------- 文件载入 ---------------- */
  function onSub(e) {
    const file = e.target.files && e.target.files[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = function () {
      const format = guessFormat(file.name);
      const cues = parseSubtitle(String(reader.result || ""), format);
      if (!cues.length) { toastMsg("⚠️ 未解析到字幕，请确认是 SRT/VTT/ASS/SSA/SMI 格式。" + (format ? "（识别为 " + format + "）" : "")); return; }
      /* 去掉空句、按开始时间排序 */
      cues.sort(function (a, b) { return a.start - b.start; });
      state.cues = cues;
      state.current = 0;
      state.fileName = file.name;
      state.revealed = {};   /* 换字幕即清空「已对照」标记 */
      state.noteOpen = -1;   /* 收起笔记编辑器（笔记本身按 文件名+起始秒 存，换字幕必须在） */
      stopAb(true);          /* 换字幕 = 换句身份，旧的 A-B 窗口不再成立，静默关闭 */
      state.marks = null;    /* 同上：打点属于旧字幕的句身份 */
      toastMsg("✓ 已载入 " + cues.length + " 句字幕：" + file.name +
        (cues.some(function (c) { return c.zh; }) ? "（识别到中英双语轨）" : ""));
      render();
    };
    reader.readAsText(file, "utf-8");
  }
  function onMedia(e) {
    const file = e.target.files && e.target.files[0];
    if (!file) return;
    if (state.mediaUrl) { try { URL.revokeObjectURL(state.mediaUrl); } catch (_) { /* ignore */ } }
    /* 换媒资即清波形缓存：旧音频缓冲再也不会被重画，留着只占内存 */
    if (window.Player && window.Player.waveClearCache) window.Player.waveClearCache();
    state.mediaUrl = URL.createObjectURL(file);
    state.mediaRemote = false;      /* 本地文件：波形可用 */
    state.remoteNotice = "";
    if (state.mediaEl) { state.mediaEl.src = state.mediaUrl; }
    toastMsg("✓ 已载入媒资（本地，不上传）");
    render();
  }

  /* 🎙 播客/远程媒资载入（供 js/podcast.js 调用）：
       opts = { audioUrl, title, subtitleText, subtitleName }
     · 远程音频只设置 <video src>（跨域媒体元素可播），不下载、不缓存、不承诺离线；
     · 字幕文本交给本页同一套 parseSubtitle / cues / 四档 / A-B / 逐句笔记；
     · 没有字幕时设置 remoteNotice（明确告知，不假装有字幕）。 */
  function loadRemote(opts) {
    const o = opts || {};
    if (state.mediaUrl && /^blob:/.test(state.mediaUrl)) { try { URL.revokeObjectURL(state.mediaUrl); } catch (_) { /* ignore */ } }
    if (window.Player && window.Player.waveClearCache) window.Player.waveClearCache();
    const title = String(o.title || "").trim() || "播客音频";
    const rawSub = String(o.subtitleText || "");
    let cues = [];
    if (rawSub.trim()) {
      const format = guessFormat(o.subtitleName || "");
      cues = parseSubtitle(rawSub, format);
      cues = cues.filter(function (c) { return c && c.text; });
      cues.sort(function (a, b) { return a.start - b.start; });
    }
    state.cues = cues;
    state.current = cues.length ? 0 : 0;
    state.fileName = title;
    state.revealed = {};
    state.noteOpen = -1;
    stopAb(true);
    state.marks = null;
    state.mediaUrl = String(o.audioUrl || "").trim() || null;
    state.mediaRemote = !!state.mediaUrl;
    state.remoteNotice = cues.length ? "" :
      ((window.Podcast && window.Podcast.NO_SUB_NOTICE) ||
        "本集没有公开字幕：只能整集在线听（不占本机空间，但没法逐句点读）。想逐句练，可在上面「字幕（可选）」里粘贴字幕文本，或填入 .srt/.vtt 字幕链接；纯文本没有时间轴时只会整段朗读，不会假装逐句同步。");
    render();
    if (!cues.length) toastMsg("⚠️ 已载入音频，但没有字幕：" + title);
    else toastMsg("✓ 已载入 " + cues.length + " 句字幕：" + title + (state.mediaRemote ? "（在线音频，不占本机空间）" : ""));
  }

  /* ---------------- 播放控制 ---------------- */
  function nextCueIdx(i) {
    if (!state.cues.length) return -1;
    return (i + 1) % state.cues.length;
  }
  function prevCueIdx(i) {
    if (!state.cues.length) return -1;
    return (i - 1 + state.cues.length) % state.cues.length;
  }

  function playCue(idx) {
    const s = state;
    /* 无字幕但有媒资（播客无字幕集）：▶ 直接整集播放，不让按钮空转 */
    if (!s.cues.length) {
      if (s.mediaEl && s.mediaUrl) {
        try { s.mediaEl.play(); s.auto = false; s._stopAt = null; toastMsg("▶ 整集播放（本集没有字幕，不逐句）"); } catch (_) { /* ignore */ }
      } else {
        toastMsg("先载入字幕或音频，再点播放。");
      }
      return;
    }
    if (idx < 0 || !s.cues.length) return;
    const cue = s.cues[idx];
    s.current = idx;
    /* 换句即失效：打点属于上一句，带过去就变成"两句拼一段" */
    if (s.marks && s.marks.idx !== idx) s.marks = null;
    /* A-B 复读进行中：换句即换窗口（窗口始终由 cue + 本句打点派生，不另做一套定位逻辑） */
    if (s.ab) { const w = abWindowNow(idx); if (w) { s.ab.a = w.a; s.ab.b = w.b; s.ab.idx = idx; } }
    highlightCue(idx);
    updateCounter();
    if (s.mediaEl && s.mediaUrl && typeof s.mediaEl.currentTime === "number") {
      try {
        s.mediaEl.currentTime = cue.start;
        s.mediaEl.play();
        s._stopAt = cue.end;
        return;
      } catch (_) { /* fall through to TTS */ }
    }
    /* 无媒资或播放失败：TTS 点读这一句（A-B 进行中则退化为重复朗读） */
    if (s.ab) { speakAbLoop(cue); return; }
    if (window.Player) window.Player.speak(cue.text, { rate: 1 });
  }

  function autoPlay() {
    const s = state;
    if (!s.cues.length) return;
    s.auto = true;
    const gen = (s.playGen = (s.playGen || 0) + 1);   /* ★ 旧连播链的 400ms 定时器不得复活 */
    if (s.mediaEl && s.mediaUrl) {
      /* 有媒资：借助 timeupdate 已把当前句高亮 + 到句末暂停；逐句推进 */
      playCue(s.current >= 0 && s.current < s.cues.length ? s.current : 0);
      return;
    }
    /* 无媒资：用 TTS 逐句连播（onend 链式推进） */
    const seq = function (i) {
      if (gen !== s.playGen || !s.auto || i >= s.cues.length) { s.auto = false; return; }
      s.current = i; highlightCue(i); updateCounter();
      window.Player.speak(s.cues[i].text, { rate: 1, onend: function () {
        setTimeout(function () { if (gen === s.playGen) seq(i + 1); }, 400);
      } });
    };
    seq(s.current >= 0 && s.current < s.cues.length ? s.current : 0);
  }

  /* ---------------- 🔂 A-B 复读：状态开关与 DOM 同步 ---------------- */

  /* 无媒资时的 A-B 退化路径：重复 TTS 朗读同一句。
     seq 令牌保证同时只有一条朗读链（换句 / 关开关都会让旧链自然失效），
     不会出现两条链各读一句的重音。 */
  function speakAbLoop(cue) {
    const s = state;
    if (!s.ab || !window.Player) return;
    s.ab.seq = (s.ab.seq || 0) + 1;
    const mySeq = s.ab.seq;
    const rate = s.ab.slow ? AB_SLOW_RATE : 1;
    const once = function () {
      if (!s.ab || s.ab.seq !== mySeq) return;
      window.Player.speak(cue.text, {
        rate: rate,
        onend: function () { setTimeout(function () { if (s.ab && s.ab.seq === mySeq) once(); }, 300); }
      });
    };
    once();
  }

  /* 开 / 关 A-B 复读。slow=true 时以 0.75 倍速复读。
     与「自动连播」互斥：两者都要推进 timeupdate，同时开必然互相打断。 */
  function toggleAb(slow) {
    const s = state;
    if (s.ab) { stopAb(false); return; }
    const cue = s.cues[s.current];
    if (!cue) { toastMsg("先点一句开始点读，再开 A-B 复读"); return; }
    const w = abWindowNow(s.current);
    if (!w) return;
    s.ab = { a: w.a, b: w.b, idx: s.current, slow: !!slow, seq: 0 };
    s.auto = false;          // 互斥：关掉连播，避免两套推进逻辑抢同一个 timeupdate
    if (s.mediaEl && s.mediaUrl) {
      try {
        s.mediaEl.currentTime = w.a;
        s.mediaEl.playbackRate = slow ? AB_SLOW_RATE : 1;
        s.mediaEl.play();
      } catch (_) { /* ignore */ }
    } else {
      speakAbLoop(cue);
    }
    applyAbDom();
    toastMsg(slow ? "🔂 慢速复读中（0.75x）· 再点一次关闭" : "🔂 A-B 复读中：本句循环 · 再点一次关闭");
  }

  /* silent=true 用于换字幕等场景：静默清理，不弹提示 */
  function stopAb(silent) {
    const s = state;
    if (!s.ab) return;
    s.ab = null;
    try { if (s.mediaEl) s.mediaEl.playbackRate = 1; } catch (_) { /* ignore */ }
    try { if (window.Player && window.Player.stop) window.Player.stop(); } catch (_) { /* ignore */ }
    applyAbDom();
    if (!silent) toastMsg("已关闭 A-B 复读");
  }

  /* 只改 A-B 两个按钮的激活态与文案，不重排字幕列表（重排会打断正在播放的媒资） */
  function applyAbDom() {
    const s = state;
    const ab = document.querySelector('#app [data-pl="ab"]');
    if (ab) {
      ab.classList.toggle("cur", !!s.ab);
      const marked = !!(marksOf(s.current));
      ab.textContent = s.ab ? "🔂 A-B 复读中（点此关闭）" : (marked ? "🔂 复读这一小段（A→B）" : "🔂 A-B 复读本句");
      ab.title = marked
        ? "按你打的 A/B 循环这一小段；点「↺ 复位整句」可退回整句"
        : "同一句循环复读：播到句末自动回到句首，适合抠报价/交期/异议处理的节奏";
    }
    const slow = document.querySelector('#app [data-pl="ab-slow"]');
    if (slow) {
      slow.classList.toggle("cur", !!(s.ab && s.ab.slow));
      slow.textContent = (s.ab && s.ab.slow) ? "🐢 慢速复读中" : "🐢 慢速 0.75x";
    }
  }

  /* ---------------- ✂️ 音块：打点 / 存片段 / 片段列表 ----------------
     全部动作都经由既有窗口函数（abWindowOf）与既有播放路径（playCue / toggleAb）——
     这里只负责"把哪两个秒数交给它们"，不新写循环、不新写第二条播放路径。 */
  function clipNoteText() {
    const s = state;
    const cue = s.cues[s.current];
    const m = marksOf(s.current);
    const pos = (s.mediaEl && isFinite(s.mediaEl.currentTime)) ? fmtSec(s.mediaEl.currentTime) : "--";
    if (!cue) return "点一句字幕再开始。";
    if (!s.mediaUrl) return "音块打点需要真实音/视频：TTS 按拼写读、念不出真连读，慢放合成音没有意义。";
    if (!m) return "当前 " + pos + " · 点波形定位 →「设 A」→ 播到气口 →「设 B」，循环窗口就是 A→B";
    return "当前 " + pos + " · A " + (m.a == null ? "未设" : fmtSec(m.a)) + " · B " + (m.b == null ? "未设" : fmtSec(m.b)) +
      (m.a != null && m.b != null ? "（窗口 " + (m.b - m.a).toFixed(2) + " 秒）" : "");
  }
  function renderClipNote() {
    const el = document.getElementById("diClipNote");
    if (el) el.textContent = clipNoteText();
    const save = document.querySelector('#app [data-clip="save"]');
    const m = marksOf(state.current);
    if (save) save.disabled = !(m && m.a != null && m.b != null);
  }
  function renderClipBar() { renderClipNote(); drawSrcWave(); }

  function setMark(which) {
    const s = state;
    const cue = s.cues[s.current];
    if (!cue) { toastMsg("先点一句字幕开始点读"); return; }
    if (!s.mediaEl || !s.mediaUrl) { toastMsg("音块打点需要真实音/视频 —— TTS 朗读没有时间轴可抠"); return; }
    const t = Number(s.mediaEl.currentTime);
    if (!isFinite(t)) return;
    const cur = marksOf(s.current);
    const mark = { idx: s.current, a: cur ? cur.a : null, b: cur ? cur.b : null };
    if (which === "a") mark.a = clampToCue(t, cue); else mark.b = clampToCue(t, cue);
    /* A 必须早于 B：顺序反了就清掉旧的那个点，而不是偷偷交换（交换会让人以为点对了） */
    if (mark.a != null && mark.b != null && mark.b <= mark.a) {
      if (which === "a") mark.b = null; else mark.a = null;
      toastMsg("⚠️ B 要晚于 A —— 已清掉反序的那个点，请重设");
    }
    s.marks = mark;
    const w = abWindowOf(cue, mark.a, mark.b);
    if (s.ab && w) { s.ab.a = w.a; s.ab.b = w.b; }
    applyAbDom();       /* 打点后 A-B 按钮要立刻改成「复读这一小段」——不等开关打开才改 */
    renderClipBar();
  }

  function saveClip() {
    const s = state;
    const cue = s.cues[s.current];
    const m = marksOf(s.current);
    if (!cue) return;
    if (!m || m.a == null || m.b == null) { toastMsg("先设 A 和 B 再存 —— 存的是「这一段」，不是整句"); return; }
    const w = abWindowOf(cue, m.a, m.b);
    const key = cueKeyOf(s.fileName, cue);
    if (!w || !key || !clipOk(w.a, w.b)) { toastMsg("这一段超出可存范围（最长 " + CLIP_MAX_LEN + " 秒，或字幕没载入文件名），没有存"); return; }
    clipPut(key, w.a, w.b);
    if (!saveClips()) { toastMsg("⚠️ 片段没能写入本机存储（隐私模式或空间已满）—— 先导出备份再试"); return; }
    renderClipList();
    toastMsg("✂️ 已存 " + fmtSec(w.a) + "–" + fmtSec(w.b) + "（" + (w.b - w.a).toFixed(2) + " 秒）");
  }

  function delClip(key) { delete state.clips[key]; saveClips(); renderClipList(); renderClipNote(); }
  function clearClips() {
    const list = clipsOfFile(state.fileName);
    list.forEach(function (c) { delete state.clips[c.key]; });
    saveClips(); renderClipList();
    toastMsg(list.length ? "已清空本集 " + list.length + " 个片段" : "本集还没有片段");
  }
  /* 点片段 ▶：恢复打点 → 走既有 playCue → 确保 A-B 开着（与手点 A-B 完全同一条路径） */
  function playClip(key) {
    const s = state;
    const idx = cueIdxOfKey(key);
    const v = s.clips[key];
    if (idx < 0 || !v) { toastMsg("这个片段对应的句子不在当前字幕里（换过字幕？）—— 时间点还在，但没法定位到句"); return; }
    s.marks = { idx: idx, a: v.a, b: v.b };
    playCue(idx);
    if (!s.ab) toggleAb(false);
    s.clips[key].plays = Math.min(9999, (v.plays || 0) + 1);
    saveClips();
    renderClipList(); renderClipNote(); applyAbDom();
  }

  function renderClipList() {
    const box = document.getElementById("diClipList");
    if (!box) return;
    const s = state;
    const list = clipsOfFile(s.fileName);
    const all = Object.keys(s.clips).length;
    const sum = document.getElementById("diClipSum");
    if (sum) sum.textContent = "✂️ 我的片段（本集 " + list.length + " 条" + (all > list.length ? " · 全部 " + all + " 条" : "") + "）";
    if (!list.length) {
      box.innerHTML = '<div class="field-note">还没有片段。用法：点波形定位 →「设 A」→ 播到气口 →「设 B」→「💾 存片段」。整句 3–5 秒一起磨容易听了前面忘后面，1–2 秒一段才记得住。</div>';
      return;
    }
    box.innerHTML = list.map(function (c) {
      const idx = cueIdxOfKey(c.key);
      const full = idx >= 0 ? String(s.cues[idx].text || "") : "";
      const txt = full ? (full.length > 40 ? full.slice(0, 40) + "…" : full) : "（句子不在当前字幕）";
      return '<div class="sub-clip">' +
        '<span class="sub-clip-t">' + fmtSec(c.a) + "–" + fmtSec(c.b) + "</span>" +
        '<span class="sub-clip-x">' + esc(txt) + "</span>" +
        '<span class="field-note">' + (c.plays || 0) + ' 次</span>' +
        '<button class="btn btn-primary btn-sm" data-clip="play" data-key="' + esc(c.key) + '">▶ 练</button>' +
        '<button class="btn btn-outline btn-sm" data-clip="del" data-key="' + esc(c.key) + '" title="删除这个片段">✕</button>' +
        "</div>";
    }).join("");
  }

  /* 波形点一下 = 跳到那个位置（不是直接打点：先听准，再设 A/B，避免误点就改窗口）。
     像素→秒走 Player.waveTimeAt（与 waveSegRange 同一套口径的唯一逆映射），这里不自己算时间。 */
  function onWaveSeek(e) {
    const s = state;
    if (!s.mediaEl || !(s.mediaEl.duration > 0)) return;
    const cv = e.currentTarget;
    const W = cv.width || 960;
    const rect = cv.getBoundingClientRect ? cv.getBoundingClientRect() : null;
    if (!rect || !(rect.width > 0)) return;
    const t = (window.Player && window.Player.waveTimeAt)
      ? window.Player.waveTimeAt((e.clientX - rect.left) / rect.width * W, W, s.mediaEl.duration) : null;
    if (t == null) return;
    try { s.mediaEl.currentTime = t; } catch (_) { /* ignore */ }
    renderClipNote();
  }

  /* ---------------- 🌊 原声波形对照（P8 · 借鉴 English Anchor 的波形对照） ----------------
     为什么补它：站内此前只有「我的录音」波形（app.js 的 wave-wrap），没有原声波形 ——
     而"我的节奏 vs 母语者节奏"的差距，正是外贸听力/口语最该看得见的东西。
     实现口径：
       · 绘制与「区间→像素」映射**全在 Player 侧唯一实现**（waveform / waveSegRange），
         这里只传 seg 时间区间，绝不自己算像素（否则就是第二份映射）；
       · 换句即重画，但音频只解码一次（Player 内部单条缓存）；
       · 画不出来必须给出明确原因，不静默 —— 超长媒资与视频容器解不出音轨都走这条路。 */
  let waveSeq = 0;   // 重画令牌：快速连点时只认最后一次的结果，避免旧结果覆盖新句
  function drawSrcWave() {
    const s = state;
    const cv = document.getElementById("diWave");
    const note = document.getElementById("diWaveNote");
    if (!cv || !note) return;
    /* 远程音频跨域： decodeAudioData 会被 CORS 拒绝 → 不尝试、不静默，直接写清原因（文案在 podcast.js 统一维护） */
    if (s.mediaRemote) {
      note.textContent = (window.Podcast && window.Podcast.XO_WAVE_NOTICE) ||
        "🌊 原声波形已禁用：远程音频跨域，浏览器不允许读取它的音频数据（解码需要 CORS）。逐句点读不受影响。";
      return;
    }
    const cue = s.cues[s.current];
    if (!s.mediaUrl || !cue) {
      note.textContent = "载入音/视频后，这里显示原声波形并高亮当前句。";
      return;
    }
    const P = window.Player;
    if (!P || !P.waveform) { note.textContent = "当前环境不支持波形绘制 —— 不影响逐句点读。"; return; }
    /* 高亮带 = 真正在循环的窗口（有打点就是 A→B，没打点就是整句）；A/B 竖线另画在上面 */
    const m = marksOf(s.current);
    const w = abWindowOf(cue, m && m.a, m && m.b);
    const marks = [];
    if (m && m.a != null) marks.push({ t: m.a, label: "A" });
    if (m && m.b != null) marks.push({ t: m.b, label: "B" });
    const my = ++waveSeq;
    const label = (w && (m && m.a != null) ? "橙色 = 你打的 A/B（" + fmtSec(w.a) + "–" + fmtSec(w.b) + "，循环这一段）" : "灰色高亮 = 第 " + (s.current + 1) + " 句（" + fmtSec(cue.start) + "–" + fmtSec(cue.end) + "）") + "；下方可对照你的录音波形。";
    P.waveform(s.mediaUrl, cv, { color: "#94a3b8", seg: { start: w ? w.a : cue.start, end: w ? w.b : cue.end }, marks: marks })
      .then(function (drawn) {
        if (my !== waveSeq) return;   // 已有更新的一次重画在跑，放弃这次结果
        note.textContent = drawn
          ? label
          : "原声波形需要纯音频文件或较短视频（≤ " + Math.round((P.WAVE_MAX_SEC || 1200) / 60) +
            " 分钟）；当前媒资解不出音轨，已跳过绘制 —— 不影响逐句点读。";
      });
  }

  function highlightCue(idx) {
    document.querySelectorAll("#app .sub-row").forEach(function (r) {
      r.classList.toggle("cur", parseInt(r.getAttribute("data-idx"), 10) === idx);
    });
    drawSrcWave();   // 换句即重画原声波形（音频只解码一次，见 Player 内部缓存）
  }
  function updateCounter() {    const el = document.getElementById("diCounter");
    if (el) el.textContent = state.cues.length ? (state.current >= 0 ? (state.current + 1) + " / " + state.cues.length : "0 / " + state.cues.length) : "0 / 0";
  }

  /* ---------------- 点词查意 ---------------- */
  function onWordClick(word) {
    const info = lookupWord(word);
    const d = diff(word);
    let msg;
    /* P0′（安全）：这里此前把 `info`（一个**对象**）当 isHtml 传给了 toastMsg → 真值 → 按 HTML 渲染，
       而 msg 里含用户可控的 word（来自字幕文件的 data-w）→ 转义极性装反。
       现在：词库命中的长释义**一律走转义**（长文本本来也不需要 HTML）；
       只有未命中时那条由本站构造、内含 #/units 链接的固定文案才显式声明按 HTML 渲染。
       注意：**不要在调用方预转义 word**（会被出口二次转义成 &amp;lt;）——
       渲染决策统一由出口用 isHtml === true 表达。 */
    if (info) {
      msg = "「" + word + "」" + (info.ipa ? " " + info.ipa : "") + " · " + (info.pos || "") + " \n" + info.cn + "\n" + (info.ex || "") + (info.exCn ? "\n" + info.exCn : "") + (info.unit ? "\n（来自 " + info.unit + "）" : "");
      toastMsg(msg, false);
    } else {
      msg = "「" + word + "」不在本站课程词库，难度：[" + d.label + "]。\n可到 <a href='#/units'>单元词汇</a> 找同源词，或到外部词典查释义后加入单词卡。";
      toastMsg(msg, true);
    }
  }

  let toastTimer = null;
  /* P0′（安全·第二版）：toast 唯一渲染出口。**默认转义**，只有「全部片段都由本站构造」时
     才允许显式传 html:true（目前只有「点词查意」那条含 #/units 链接的固定文案）。
     历史：此处曾把 info 对象当 isHtml 传（真值）→ 词库命中分支走未转义 innerHTML；
     而调用方把 esc(word) 的结果再交给被转义的出口，会双重转义成 "&amp;lt;"。
     所以口径定为：**调用方传原始值，出口决定怎么渲染**，不要在调用方预转义再声明 HTML。 */
  function toastMsg(msg, isHtml) {
    const t = document.getElementById("toast");
    if (t) {
      t.innerHTML = isHtml === true ? msg : esc(msg);
      t.hidden = false; t.classList.remove("show"); void t.offsetWidth; t.classList.add("show");
      clearTimeout(toastTimer); toastTimer = setTimeout(function () { t.hidden = true; }, 6500);
    }
  }
})();
