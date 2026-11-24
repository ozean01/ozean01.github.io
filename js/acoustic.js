/* ============ 🎙 声学反馈 · 音高曲线与停顿统计（Acoustic）============
   为什么要有这个模块（P0-1，2026-10-24 评估结论）：
     全站跟读反馈此前只有「逐词命中（ASR 比对）+ 出声时长启发式」，语调/停顿这些
     「说得像不像」的核心信号一个都没测。而跟读录音本身（blob → decodeAudioData）
     就是最现成的原材料——不需要任何 API、任何模型，纯前端 DSP 就能测。

   数据来源与口径（诚实边界，不可越界）：
     ① 只分析**用户自己的录音**。TTS 原声（speechSynthesis）不给页面音频流，
        无法采集对照曲线——所以本模块**不做**「你的音高 vs 原声音高」的自动对比，
        用户以 🔁 A/B 回听 + 本曲线自查。不要发明假的对照曲线。
     ② 音高检测是**基频（F0）估计**，不是音素判分；识别≠发音，曲线≠教学结论，
        输出一律用「约 / 偏 / 试试」措辞（describe）。
     ③ 超长录音只分析前 MAX_SEC 秒并在结果里如实标注（capped）。

   导出（window.Acoustic，纯函数，Node 可测）：
     analyzePcm(pcm, sr)          一站式：{ ok, f0, rms, hopSec, durationSec, capped,
                                              voicedRatio, pitch:{...}, silence:{...} }
     f0Contour(pcm, sr)           自相关基频：{ f0, rms, hopSec }（0 = 未成嗓/静音帧）
     silenceProfile(rms, hopSec)  停顿统计：{ pauses, count, totalSec, longestSec, speechSec }
     pitchStats(f0)               { medianHz, rangeSemitones, tail, tailDeltaSemitones }
     describe(an)                 给用户的一句话解读（UI 直接可用的中文文案）
     drawPitchCurve(canvas, an)   画音高曲线（仅浏览器调用）

   实现口径：
     · 8kHz 重采样后做帧分析：窗 40ms、跳 10ms——人声基频范围 60–400Hz 足够。
     · 帧成嗓判定：RMS 超过自适应阈值 且 自相关峰值清晰度 ≥ CLARITY_MIN。
     · 八度错误防护：优先更短的滞后（更高的 F0），当清晰度接近时（≥0.9×）。
     · 停顿 = 无声段 ≥ PAUSE_MIN_SEC；成嗓占比、最长停顿都来自同一阈值口径。 */
(function () {
  "use strict";

  const SR_TARGET = 8000;        /* 分析采样率（Hz） */
  const WIN_SEC = 0.04;          /* 帧窗 40ms */
  const HOP_SEC = 0.01;          /* 帧跳 10ms */
  const F0_MIN = 60, F0_MAX = 400;
  const CLARITY_MIN = 0.35;      /* 自相关峰清晰度下限（低于此判未成嗓） */
  const MAX_SEC = 30;            /* 分析时长上限 */
  const PAUSE_MIN_SEC = 0.4;     /* 短于它的无声只算节奏，不算停顿 */
  const RANGE_LEVELS = [4, 9];   /* 半音：<4 平直 · 4-9 适中 · >9 起伏大 */

  /* ---- 重采样（简单抽取 + 3 点平均低通；对 F0 检测足够，别名失真可忽略） ---- */
  function decimate(pcm, sr) {
    const factor = Math.max(1, Math.floor(sr / SR_TARGET));
    if (factor <= 1) return { pcm: pcm, sr: sr };
    const n = Math.floor(pcm.length / factor);
    const out = new Float32Array(n);
    for (let i = 0; i < n; i++) {
      let s = 0;
      const base = i * factor;
      for (let k = 0; k < factor; k++) s += pcm[base + k] || 0;
      out[i] = s / factor;
    }
    return { pcm: out, sr: sr / factor };
  }

  /* ---- 一帧的归一化自相关，返回 { lag, clarity }；未成嗓返回 clarity=0 ---- */
  function framePitch(frame, sr) {
    const minLag = Math.floor(sr / F0_MAX);
    const maxLag = Math.min(Math.floor(sr / F0_MIN), frame.length - 1);
    let r0 = 0;
    for (let i = 0; i < frame.length; i++) r0 += frame[i] * frame[i];
    if (r0 < 1e-7) return { lag: 0, clarity: 0 };
    let bestLag = 0, bestClarity = 0;
    for (let lag = minLag; lag <= maxLag; lag++) {
      let r = 0;
      for (let i = 0; i + lag < frame.length; i++) r += frame[i] * frame[i + lag];
      const clarity = r / r0;
      if (clarity > bestClarity) { bestClarity = clarity; bestLag = lag; }
    }
    if (bestClarity < CLARITY_MIN || !bestLag) return { lag: 0, clarity: 0 };
    /* 八度错误防护：真周期常被误认成 2 倍——更短滞后清晰度接近时优先取更短（更高 F0） */
    for (let d = 2; d <= 3; d++) {
      const L = Math.round(bestLag / d);
      if (L < minLag) continue;
      let r = 0;
      for (let i = 0; i + L < frame.length; i++) r += frame[i] * frame[i + L];
      if (r / r0 >= bestClarity * 0.9) { bestLag = L; break; }
    }
    return { lag: bestLag, clarity: bestClarity };
  }

  /* ---- 基频轮廓 ---- */
  function f0Contour(pcm, sr) {
    const d = decimate(pcm, sr);
    const x = d.pcm, srr = d.sr;
    const win = Math.round(WIN_SEC * srr);
    const hop = Math.round(HOP_SEC * srr);
    const nFrames = x.length >= win ? Math.floor((x.length - win) / hop) + 1 : 0;
    const f0 = new Float32Array(nFrames);
    const rms = new Float32Array(nFrames);
    /* 自适应成嗓阈值：max(固定下限, 全局 p95 的 8%)——安静的房间不至于把呼吸当嗓音。
       在降采样后的样本上取 p95（全采样率排序太贵），帧内 RMS 与它同口径。 */
    const abs = new Float32Array(x.length);
    for (let i = 0; i < x.length; i++) abs[i] = Math.abs(x[i]);
    const sorted = Array.prototype.slice.call(abs).sort(function (a, b) { return a - b; });
    const p95 = sorted.length ? sorted[Math.floor(sorted.length * 0.95)] : 0;
    const voiceThr = Math.max(0.012, p95 * 0.08);
    for (let f = 0; f < nFrames; f++) {
      const off = f * hop;
      let sum = 0;
      for (let i = 0; i < win; i++) sum += x[off + i] * x[off + i];
      const frameRms = Math.sqrt(sum / win);
      rms[f] = frameRms;
      if (frameRms < voiceThr) continue;
      const frame = x.subarray(off, off + win);
      const p = framePitch(frame, srr);
      if (p.clarity >= CLARITY_MIN && p.lag > 0) f0[f] = srr / p.lag;
    }
    return { f0: f0, rms: rms, hopSec: HOP_SEC, voiceThr: voiceThr };
  }

  /* ---- 停顿统计（同一成嗓阈值口径；"停顿" = 无声 ≥ PAUSE_MIN_SEC） ---- */
  function silenceProfile(rms, hopSec, voiceThr) {
    const thr = voiceThr != null ? voiceThr : Math.max(0.012, p95Of(rms) * 0.08);
    const pauses = [];
    let runStart = -1;
    let totalSilentSec = 0;
    for (let i = 0; i < rms.length; i++) {
      const silent = rms[i] < thr;
      if (silent) {
        totalSilentSec += hopSec;
        if (runStart < 0) runStart = i;
      } else if (runStart >= 0) {
        const sec = (i - runStart) * hopSec;
        if (sec >= PAUSE_MIN_SEC) pauses.push({ start: runStart * hopSec, end: i * hopSec, sec: sec });
        runStart = -1;
      }
    }
    if (runStart >= 0) {
      const sec = (rms.length - runStart) * hopSec;
      if (sec >= PAUSE_MIN_SEC) pauses.push({ start: runStart * hopSec, end: rms.length * hopSec, sec: sec });
    }
    let longest = 0;
    for (let i = 0; i < pauses.length; i++) longest = Math.max(longest, pauses[i].sec);
    const durationSec = rms.length * hopSec;
    return {
      pauses: pauses, count: pauses.length,
      totalSec: Math.round(totalSilentSec * 10) / 10,
      longestSec: Math.round(longest * 10) / 10,
      speechSec: Math.round((durationSec - totalSilentSec) * 10) / 10,
      durationSec: Math.round(durationSec * 10) / 10
    };
  }
  function p95Of(rms) {
    const s = Array.prototype.slice.call(rms).sort(function (a, b) { return a - b; });
    return s.length ? s[Math.floor(s.length * 0.95)] : 0;
  }

  /* ---- 音高统计：中位、p10-p90 半音跨度、句尾走势 ---- */
  function pitchStats(f0) {
    const v = [];
    for (let i = 0; i < f0.length; i++) if (f0[i] > 0) v.push(f0[i]);
    if (v.length < 5) return null;
    v.sort(function (a, b) { return a - b; });
    const q = function (p) { return v[Math.min(v.length - 1, Math.floor(v.length * p))]; };
    const medianHz = q(0.5), p10 = q(0.1), p90 = q(0.9);
    const rangeSemitones = p10 > 0 ? 12 * Math.log2(p90 / p10) : 0;
    /* 句尾走势：末 25% 成嗓帧的中位 vs 中段 50% 的中位（差 <1.5 半音算平稳） */
    const mid = v.slice(Math.floor(v.length * 0.3), Math.ceil(v.length * 0.7));
    const midMed = mid.length ? mid[Math.floor(mid.length / 2)] : medianHz;
    const tailV = [];
    for (let i = Math.floor(f0.length * 0.75); i < f0.length; i++) if (f0[i] > 0) tailV.push(f0[i]);
    let tail = "level", tailDelta = 0;
    if (tailV.length >= 3) {
      tailV.sort(function (a, b) { return a - b; });
      const tailMed = tailV[Math.floor(tailV.length / 2)];
      tailDelta = midMed > 0 ? 12 * Math.log2(tailMed / midMed) : 0;
      if (tailDelta <= -1.5) tail = "fall";
      else if (tailDelta >= 1.5) tail = "rise";
    }
    return { medianHz: Math.round(medianHz), rangeSemitones: Math.round(rangeSemitones * 10) / 10, tail: tail, tailDeltaSemitones: Math.round(tailDelta * 10) / 10 };
  }

  /* ==================== 🎓 单词级诊断（逐词跟读用，纯离线）====================
     来历（2026-11-24 用户反馈）：跟读面板原来只给「音高曲线 + 语速」这类统计，
     用户明确说「没用，要的是告诉我哪个词读错、正确读法是什么、句子哪处要改」。

     为什么放在本模块：判定只需要**已录到的 PCM + 站内 IPA**，不需要识别服务、不需要模型。
     单词录音时「音频 ↔ 词」的对齐是平凡的（整段就是这个词），所以可以做下面四件事——

     ① 音节数：IPA 里的元音核个数 vs 实测「能量隆起」个数。差 ≥1 就提示（可能吞音或多读）。
     ② 重音位置：每个音节取 rms 峰值 + 音高均值，合成响度分，最高者 = 实测重读音节；
        与 IPA 中 ˈ 之后的元音核序号比对。放错重音会改变词义（CONtract 合同 / conTRACT 收缩），
        这条最值钱。
     ③ 词尾摩擦音：只有擦音（/s/ /z/ /f/ /v/ /θ/ /ð/ /ʃ/ /ʒ/ /tʃ/ /dʒ/）能靠高频能量判——
        对这类尾音看最后 120ms 的高频比是否明显高于元音段；不明亮 → 尾音可能没发出来。
        /l/ /r/ /m/ /n/ 与元音同为低频持续音，纯 DSP 无法区分「发了」与「吞了」——
        **不猜、不报**（这类词只给音节数与重音判定）。
     ④ 长元音时长：/iː/ /uː/ /ɑː/ 这类长音，实测该段时长 < 90ms → 读太短
        （lead /liːd/ 读成 /lɪd/ 就成了 lid）。

     诚实边界（写死在输出里，不得越界）：
       · 本判定是**声学参考**，不是音素评分：它能确认「重音落在第 2 音节」「尾音很弱」，
         但不能确认「你把 /θ/ 读成了 /s/」——那需要音素级模型（Azure 音素级评测 / wav2vec2 深度诊断）。
       · 所有文案用「可能 / 多半 / 建议」措辞；不给百分制分数（没有标尺，给了就是假的）。
       · 单词录音才成立：句子录音时音频与词无法对齐，本函数不调用（由调用方保证）。 */

  const VOWELS = ["iː", "uː", "ɑː", "ɔː", "ɜː", "aɪ", "eɪ", "ɔɪ", "aʊ", "oʊ", "ɪə", "eə", "ʊə",
    "i", "ɪ", "e", "ɛ", "æ", "ɑ", "ɒ", "ɔ", "ʊ", "u", "ʌ", "ɜ", "ə", "ɚ", "ɝ", "y", "ø", "œ", "ɪ", "ɑ"];
  const LONG_VOWELS = ["iː", "uː", "ɑː", "ɔː", "ɜː"];

  /* 把 IPA 拆成音素 token（与 eval4.phonemeTokens 同一套表，两处独立实现避免跨模块依赖）。 */
  const IPA_2 = ["tʃ", "dʒ", "ts", "dz", "tr", "dr", "aɪ", "eɪ", "ɔɪ", "aʊ", "oʊ", "ɪə", "eə", "ʊə", "iː", "uː", "ɑː", "ɔː", "ɜː"];
  const IPA_1 = ["p", "b", "t", "d", "k", "ɡ", "g", "m", "n", "ŋ", "f", "v", "s", "z", "ʃ", "ʒ", "h", "l", "r", "w", "j", "θ", "ð", "æ", "e", "ɪ", "ʊ", "ʌ", "ɒ", "ə", "ɚ", "ɔ", "a", "u", "i", "ɑ", "ɜ", "ɝ"];
  function ipaTokens(ipa) {
    const s = String(ipa || "").replace(/[ˈˌ.()\s-]/g, "");
    const out = [];
    let i = 0;
    while (i < s.length) {
      const two = s.substr(i, 2);
      if (IPA_2.indexOf(two) !== -1) { out.push(two); i += 2; }
      else if (IPA_1.indexOf(s[i]) !== -1) { out.push(s[i]); i += 1; }
      else { i += 1; }
    }
    return out;
  }
  /* 元音核个数 = 应读出的音节数（ship·wa·ter 三个元音核 → 三音节）。 */
  function countVowels(ipa) {
    return ipaTokens(ipa).filter(function (t) { return VOWELS.indexOf(t) !== -1; }).length;
  }
  /* 主重音落在第几个元音核（0 起）：数 ˈ 之前的元音核个数。未标注或没有多音节 → null（不判定，不猜）。 */
  function stressIndex(ipa) {
    const s = String(ipa || "");
    const mark = s.indexOf("ˈ");
    if (mark < 0) return null;
    const before = ipaTokens(s.slice(0, mark));
    return before.filter(function (t) { return VOWELS.indexOf(t) !== -1; }).length;
  }
  /* IPA 是否以辅音收尾（词尾辅音检测的前提）。 */
  function endsWithConsonant(ipa) {
    const tk = ipaTokens(ipa);
    if (!tk.length) return false;
    return VOWELS.indexOf(tk[tk.length - 1]) === -1;
  }
  /* 是否含长元音（用于「读太短」检查）。 */
  function hasLongVowel(ipa) {
    return ipaTokens(ipa).some(function (t) { return LONG_VOWELS.indexOf(t) !== -1; });
  }

  /* ---- 16k 重采样（线性插值：词级判定对相位不敏感，插值足够） ---- */
  function resample16k(x, sr) {
    if (!x || !x.length) return { pcm: x, sr: sr };
    if (sr === 16000) return { pcm: x, sr: sr };
    const ratio = sr / 16000;
    const n = Math.max(1, Math.round(x.length / ratio));
    const out = new Float32Array(n);
    for (let i = 0; i < n; i++) {
      const pos = i * ratio, i0 = Math.floor(pos), i1 = Math.min(i0 + 1, x.length - 1), f = pos - i0;
      out[i] = x[i0] * (1 - f) + x[i1] * f;
    }
    return { pcm: out, sr: 16000 };
  }

  /* ---- 单词级诊断主函数 ----
     返回 { ok, expected:{syllables,stress,finalConsonant,longVowel}, measured:{...}, findings:[...] }
     findings 项：{ kind, sym?, msg, tip?, sev: 'warn'|'info' } */
  function wordCheck(pcm, sr, ipa) {
    if (!pcm || !(sr > 0) || pcm.length < sr * 0.15) return { ok: false, reason: "too-short" };
    const r = resample16k(pcm, sr);
    const x = r.pcm, s = 16000;
    const win = Math.round(0.032 * s), hop = Math.round(0.01 * s);
    const nFrames = x.length >= win ? Math.floor((x.length - win) / hop) + 1 : 0;
    if (nFrames < 4) return { ok: false, reason: "too-short" };
    const rms = new Float32Array(nFrames);
    const f0 = new Float32Array(nFrames);
    for (let f = 0; f < nFrames; f++) {
      let sum = 0;
      for (let i = 0; i < win; i++) { const v = x[f * hop + i] || 0; sum += v * v; }
      rms[f] = Math.sqrt(sum / win);
    }
    /* 成嗓阈值：与 analyzePcm 同口径（p95 的 8%），保证两条链路对「有声」的判断一致。 */
    const abs = Array.prototype.slice.call(x).map(function (v) { return Math.abs(v); }).sort(function (a, b) { return a - b; });
    const p95 = abs.length ? abs[Math.floor(abs.length * 0.95)] : 0;
    const thr = Math.max(0.012, p95 * 0.08);
    for (let f = 0; f < nFrames; f++) {
      if (rms[f] < thr) continue;
      const p = framePitch(x.subarray(f * hop, f * hop + win), s);
      if (p.clarity >= CLARITY_MIN && p.lag > 0) f0[f] = s / p.lag;
    }
    /* 有效区间：首尾成嗓帧，裁掉前后静音 */
    let first = -1, last = -1;
    for (let f = 0; f < nFrames; f++) { if (rms[f] >= thr) { if (first < 0) first = f; last = f; } }
    if (first < 0 || last - first < 3) return { ok: false, reason: "silence" };

    /* 音节切分：rms 包络超过峰值 35% 的连通段；段间间隔 < 60ms 视为同音节（连读/弱读不断开）。 */
    const peak = (function () { let m = 0; for (let f = first; f <= last; f++) if (rms[f] > m) m = rms[f]; return m; })();
    const segThr = Math.max(peak * 0.18, thr * 1.5);   /* 低于 0.18×峰值就把「读得轻的音节」全漏掉 */
    const MERGE_GAP = 0.06;
    const segs = [];
    let cur = null;
    for (let f = first; f <= last; f++) {
      const on = rms[f] >= segThr;
      if (!on) continue;
      if (!cur) { cur = { a: f, b: f, peak: rms[f], f0s: [], f0n: 0 }; }
      else if ((f - cur.b) * 0.01 >= MERGE_GAP) { segs.push(cur); cur = { a: f, b: f, peak: rms[f], f0s: [], f0n: 0 }; }
      cur.b = f;
      if (rms[f] > cur.peak) cur.peak = rms[f];
      if (f0[f] > 0) { cur.f0s.push(f0[f]); cur.f0n++; }
    }
    if (cur) segs.push(cur);
    /* 极短的碎段（<50ms，多为爆破间隔）并入相邻段，不计音节 */
    const merged = [];
    for (let i = 0; i < segs.length; i++) {
      const sg = segs[i];
      if ((sg.b - sg.a + 1) * 0.01 < 0.05 && merged.length) { merged[merged.length - 1].b = sg.b; continue; }
      merged.push(sg);
    }

    const expected = {
      syllables: countVowels(ipa),
      stress: stressIndex(ipa),
      finalConsonant: endsWithConsonant(ipa),
      longVowel: hasLongVowel(ipa)
    };
    const measured = {
      syllables: merged.length,
      stress: null,
      voicedSec: 0,
      longestSec: 0,
      tailHf: null
    };
    merged.forEach(function (sg) {
      measured.voicedSec += (sg.b - sg.a + 1) * 0.01;
      measured.longestSec = Math.max(measured.longestSec, (sg.b - sg.a + 1) * 0.01);
    });
    if (merged.length) {
      let best = 0, bestScore = -1;
      merged.forEach(function (sg, i) {
        const f0m = sg.f0n ? sg.f0s.reduce(function (a, b) { return a + b; }, 0) / sg.f0n : 0;
        const rmsN = peak > 0 ? sg.peak / peak : 0;
        const f0N = f0m > 0 ? Math.min(1, f0m / 220) : 0;
        const score = 0.65 * rmsN + 0.35 * f0N;
        if (score > bestScore) { bestScore = score; best = i; }
      });
      measured.stress = best;
    }

    const findings = [];
    /* ① 音节数 */
    if (expected.syllables > 0 && measured.syllables !== expected.syllables) {
      const diff = expected.syllables - measured.syllables;
      findings.push({
        kind: "syllable", sev: "warn",
        msg: "音标有 " + expected.syllables + " 个音节，你的录音里有 " + measured.syllables + " 段" +
          (diff > 0 ? "—— 可能吞了音（常见于词尾辅音、-ed、-s）" : "—— 可能多读了一个音或把音节拆开了"),
        tip: "放慢，按音标逐音节读一遍，每个元音都读出来"
      });
    }
    /* ② 重音位置 */
    if (expected.stress != null && measured.stress != null && measured.stress !== expected.stress &&
        expected.syllables > 1) {
      findings.push({
        kind: "stress", sev: "warn",
        msg: "重音可能在第 " + (measured.stress + 1) + " 个音节，音标要求在第 " + (expected.stress + 1) + " 个音节",
        tip: "重音一挪意思就变（CONtract 是合同，conTRACT 是收缩）——先把重音那个音节读重、读长，再连起来"
      });
    }
    /* ③ 词尾摩擦音：只有 /s z f v θ ð ʃ ʒ tʃ dʒ/ 这类能靠高频能量判
       （/l/ /r/ /m/ /n/ 与元音同为低频持续音，纯 DSP 分不出「发了」还是「吞了」——不猜、不报）。
       判据：词尾 120ms 的高频比（一阶差分能量/总能量）与元音段比。摩擦音应明显更高。 */
    const FRICATIVE_FINAL = ["s", "z", "f", "v", "θ", "ð", "ʃ", "ʒ", "tʃ", "dʒ"];
    if (merged.length) {
      const tk = ipaTokens(ipa);
      const lastPh = tk[tk.length - 1];
      if (lastPh && FRICATIVE_FINAL.indexOf(lastPh) !== -1) {
        const hfRatio = function (aFrame, bFrame) {
          const a = Math.max(1, aFrame * hop), b = Math.min(x.length, bFrame * hop + win);
          let d = 0, e = 0;
          for (let i = a; i < b; i++) { const df = x[i] - x[i - 1]; d += df * df; e += x[i] * x[i]; }
          return e > 1e-9 ? d / e : 0;
        };
        let loud = merged[0];
        merged.forEach(function (sg) { if (sg.peak > loud.peak) loud = sg; });
        const vowelHf = hfRatio(loud.a, loud.b);
        const tailHf = hfRatio(Math.max(first, last - 12), last);   /* 最后 120ms */
        measured.tailHf = vowelHf > 0 ? Math.round(tailHf / vowelHf * 100) / 100 : null;
        /* 阈值 1.25：擦音的高频比通常明显高于元音（实测噪声段可达 2 倍以上）；
           1.02 这类「和元音差不多」才是擦音没发出来的信号。 */
        if (vowelHf > 0 && tailHf < vowelHf * 1.25) {
          findings.push({
            kind: "tail", sev: "warn", sym: "/" + lastPh + "/",
            msg: "词尾 /" + lastPh + "/ 没有明显的摩擦声（高频能量约为元音段的 " + Math.round(tailHf / vowelHf * 100) +
              "%，擦音通常要高得多），这个尾音可能没发出来",
            tip: "词尾擦音要送气、出声：customs /ˈkʌstəmz/ 的 /z/、price list 的 /s/、with 的 /ð/ 都要听得见，别在元音处就停"
          });
        }
      }
    }
    /* ④ 长元音时长 */
    if (expected.longVowel && measured.longestSec > 0 && measured.longestSec < 0.09) {
      findings.push({
        kind: "vowel", sev: "warn",
        msg: "最长的一段只有 " + Math.round(measured.longestSec * 1000) + "ms——长元音（/iː/ /uː/ /ɑː/）要拉够，别读成短音",
        tip: "lead /liːd/ 说成 /lɪd/ 就成了 lid（盖子）；先把嘴角展开、肌肉绷紧、拖长，再连读"
      });
    }
    /* ⑤ 整体时长参考（只作提示，不计分） */
    const tk = ipaTokens(ipa);
    const refSec = tk.length * 0.075 + 0.05;
    if (measured.voicedSec > refSec * 1.9 && tk.length > 2) {
      findings.push({
        kind: "extra", sev: "info",
        msg: "你读的时间约为参考的 2 倍——可能是把辅音之间补了元音（consonant 之间不要加「呃」）",
        tip: "每个词都是一个整体：辅音紧接元音，中间不额外加音"
      });
    } else if (measured.voicedSec < refSec * 0.5 && tk.length > 2) {
      findings.push({
        kind: "clip", sev: "info",
        msg: "你读的时间只有参考的一半左右——可能整段读得太快，把音吞了",
        tip: "先求读准，再求读快"
      });
    }
    return {
      ok: true, expected: expected, measured: measured, findings: findings,
      conf: "参考判定：基于你的录音与音标的声学比对，不是音素评分"
    };
  }

  /* ---- 一站式分析 ---- */
  function analyzePcm(pcm, sr) {
    if (!pcm || !(sr > 0) || pcm.length < sr * 0.3) {
      return { ok: false, reason: "too-short" };
    }
    let x = pcm, srr = sr, capped = false;
    const maxLen = MAX_SEC * sr;
    if (pcm.length > maxLen) { x = pcm.subarray(0, maxLen); capped = true; }
    const c = f0Contour(x, srr);
    const silence = silenceProfile(c.rms, c.hopSec, c.voiceThr);
    const pitch = pitchStats(c.f0);
    let voiced = 0;
    let onsetSec = null;   /* 开口延迟：录音开始 → 首次成嗓帧（P2-11 影子跟读节奏反馈） */
    for (let i = 0; i < c.f0.length; i++) {
      if (c.f0[i] > 0) { voiced++; if (onsetSec == null) onsetSec = Math.round(i * c.hopSec * 100) / 100; }
    }
    return {
      ok: true, capped: capped,
      f0: c.f0, rms: c.rms, hopSec: c.hopSec,
      durationSec: silence.durationSec,
      voicedRatio: c.f0.length ? Math.round(voiced / c.f0.length * 100) / 100 : 0,
      onsetSec: onsetSec,
      pitch: pitch, silence: silence
    };
  }

  /* ---- 用户可读的一句话解读（全部是「约/偏/试试」措辞，不做权威判定） ---- */
  function describe(an) {
    if (!an || !an.ok || !an.pitch) return "";
    const p = an.pitch, s = an.silence;
    const rangeTxt = p.rangeSemitones < RANGE_LEVELS[0]
      ? "语调偏平——试试把关键词（报价、交期、数量）读出高低差"
      : p.rangeSemitones > RANGE_LEVELS[1] ? "起伏偏大——商务场合可稍微收一点，别让重音盖过内容"
      : "起伏适中";
    const tailTxt = p.tail === "fall" ? "下降 ↘（陈述/收尾的常态）"
      : p.tail === "rise" ? "上升 ↗（像在提问或留余地——若不是一般疑问句，可以收平一点）"
      : "平稳";
    const pauseTxt = s.count === 0 ? "没有 ≥" + PAUSE_MIN_SEC + "s 的停顿——很连贯"
      : s.count <= 2 ? "停顿 " + s.count + " 处共 " + s.totalSec + "s（最长 " + s.longestSec + "s）"
      : "停顿偏多：" + s.count + " 处共 " + s.totalSec + "s（最长 " + s.longestSec + "s）——先按意群连顺再整句读";
    return "音高范围约 " + p.rangeSemitones + " 个半音（" + rangeTxt + "）· 句尾走势 " + tailTxt + " · " + pauseTxt;
  }

  /* ---- 画音高曲线：纵轴对数刻度（60-400Hz），灰带 = 停顿，蓝线 = 成嗓帧 ---- */
  function drawPitchCurve(canvas, an, opts) {
    const g = canvas.getContext && canvas.getContext("2d");
    if (!g || !an || !an.ok) return false;
    const W = canvas.width, H = canvas.height;
    const o = opts || {};
    const lineColor = o.lineColor || "#2563eb";
    const pauseColor = o.pauseColor || "rgba(148,163,184,0.35)";
    g.clearRect(0, 0, W, H);
    const dur = an.durationSec || 1;
    const yOf = function (hz) {
      const t = (Math.log2(hz) - Math.log2(F0_MIN)) / (Math.log2(F0_MAX) - Math.log2(F0_MIN));
      return H - 6 - t * (H - 12);
    };
    /* 参考线 100/200 Hz */
    g.strokeStyle = "rgba(100,116,139,0.25)";
    g.lineWidth = 1;
    [100, 200].forEach(function (hz) {
      const y = Math.round(yOf(hz)) + 0.5;
      g.beginPath(); g.moveTo(0, y); g.lineTo(W, y); g.stroke();
    });
    /* 停顿灰带 */
    g.fillStyle = pauseColor;
    for (let i = 0; i < an.silence.pauses.length; i++) {
      const p = an.silence.pauses[i];
      const x0 = p.start / dur * W, x1 = p.end / dur * W;
      g.fillRect(x0, 0, Math.max(1, x1 - x0), H);
    }
    /* 音高曲线（成嗓帧连线；跨过未成嗓帧则断开） */
    g.strokeStyle = lineColor;
    g.lineWidth = 2;
    g.beginPath();
    let pen = false;
    for (let i = 0; i < an.f0.length; i++) {
      const hz = an.f0[i];
      const x = (i * an.hopSec) / dur * W;
      if (hz > 0) {
        const y = yOf(hz);
        if (pen) g.lineTo(x, y); else { g.moveTo(x, y); pen = true; }
      } else { pen = false; }
    }
    g.stroke();
    return true;
  }

  window.Acoustic = {
    analyzePcm: analyzePcm,
    f0Contour: f0Contour,
    silenceProfile: silenceProfile,
    pitchStats: pitchStats,
    describe: describe,
    drawPitchCurve: drawPitchCurve,
    /* 单词级诊断（P0-2，2026-11-24）：逐词跟读的「哪个词哪里读得不对」离线判定 */
    wordCheck: wordCheck,
    ipaTokens: ipaTokens,
    countVowels: countVowels,
    stressIndex: stressIndex,
    endsWithConsonant: endsWithConsonant,
    hasLongVowel: hasLongVowel,
    resample16k: resample16k
  };

  /* 供自动化测试使用。放在文件末尾：本文件内 const 在前，避免 TDZ。 */
  window.Acoustic._t = {
    decimate: decimate, framePitch: framePitch,
    SR_TARGET: SR_TARGET, PAUSE_MIN_SEC: PAUSE_MIN_SEC,
    F0_MIN: F0_MIN, F0_MAX: F0_MAX, MAX_SEC: MAX_SEC, CLARITY_MIN: CLARITY_MIN
  };
})();
