#!/usr/bin/env node
/**
 * PURPOSE: Phase 58A — Pre-Examined YouTube Verifier CLI (`npm run curate:verify-youtube`).
 * WHY THIS EXISTS: Verifies every curated YouTube entry in sources.json and public/data/catalog.json
 *                  via live YouTube oEmbed HTTP 200 check, audits its paired .srt track via
 *                  quality-gate.mjs (>= 80% Hanzi purity, valid monotonic timestamps, zero
 *                  repetition loops), and computes estimated HSK band & speech pace (chars/min).
 */

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { auditSubtitleSrt, parseSrtStrict } from './quality-gate.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const ROOT_DIR = path.resolve(__dirname, '../..');
const SOURCES_PATH = path.join(__dirname, 'sources.json');
const CATALOG_PATH = path.join(ROOT_DIR, 'public/data/catalog.json');
const PUBLIC_DIR = path.join(ROOT_DIR, 'public');

const HSK1_CORE = new Set([
  '我', '你', '他', '她', '们', '我们', '你们', '他们', '的', '是', '不', '了', '在', '有',
  '人', '这', '那', '个', '和', '来', '去', '说', '看', '听', '吃', '喝', '想', '要', '会',
  '能', '做', '好', '大', '小', '多', '少', '很', '太', '都', '也', '没', '没有', '什么',
  '谁', '哪', '哪儿', '怎么', '多少', '几', '一', '二', '三', '四', '五', '六', '七', '八',
  '九', '十', '年', '月', '日', '天', '今天', '明天', '昨天', '现在', '时候', '时间', '点',
  '家', '学校', '医院', '朋友', '老师', '学生', '爸爸', '妈妈', '名字', '中国', '汉语', '北京',
  '钱', '水', '茶', '米饭', '苹果', '菜', '书', '电影', '电脑', '手机', '天气', '冷', '热',
  '高兴', '喜欢', '爱', '认识', '学习', '工作', '睡觉', '买', '开', '坐', '住', '回', '叫',
  '写', '读', '请', '谢谢', '对不起', '再见', '你好', '吗', '呢', '吧', '啊', '上', '下', '里'
]);

const HSK2_CORE = new Set([
  '大家', '因为', '所以', '但是', '虽然', '已经', '还', '就', '才', '再', '又', '真', '非常',
  '最', '更', '比', '正在', '准备', '开始', '知道', '觉得', '希望', '可以', '应该', '可能',
  '必须', '需要', '帮助', '告诉', '问', '回答', '问题', '意思', '明白', '懂', '忘记', '记得',
  '找到', '找', '给', '穿', '走', '跑', '进', '出', '到', '过', '玩', '笑', '哭', '唱', '运动',
  '身体', '休息', '累', '忙', '快', '慢', '早', '晚', '新', '旧', '长', '短', '高', '贵',
  '便宜', '错', '对', '房间', '门', '路', '旁边', '外面', '公司', '商店', '机场', '事情',
  '故事', '新闻', '声音', '颜色', '味道', '小时', '每天', '一起', '为什么', '一定', '当然',
  '其实', '然后', '如果', '或者', '还是', '让', '把', '被', '跟'
]);

const HSK3_CORE = new Set([
  '决定', '影响', '经验', '解决', '办法', '计划', '机会', '条件', '环境', '社会', '生活',
  '文化', '历史', '经济', '世界', '国家', '城市', '地方', '方向', '关系', '情况', '变化',
  '发展', '提高', '增加', '减少', '注意', '关心', '担心', '满意', '难过', '害怕', '奇怪',
  '清楚', '简单', '容易', '重要', '主要', '特别', '一般', '普通', '健康', '安全', '安静',
  '热闹', '干净', '舒服', '方便', '认真', '努力', '坚持', '放弃', '成功', '完成', '结束',
  '继续', '保持', '保护', '参加', '选择', '比较', '相信', '同意', '要求', '建议', '发现',
  '出现', '发生', '经过', '通过', '遇到', '离开', '照顾', '了解', '熟悉', '习惯', '练习',
  '复习', '检查', '研究', '讨论', '介绍', '解释', '说明', '负责', '管理', '安排', '联系',
  '合作', '交流', '沟通', '甚至', '原来', '突然', '终于', '几乎', '差不多', '大概', '也许'
]);

const HSK4_CORE = new Set([
  '按时', '按照', '保证', '报名', '抱歉', '本来', '比如', '毕业', '标准', '表演', '并且',
  '不得不', '不过', '部分', '材料', '参观', '餐厅', '超过', '成为', '诚实', '重新', '出发',
  '厨房', '从来', '错误', '答案', '打扮', '打扰', '打招呼', '打折', '大概', '大约', '到处',
  '到底', '道歉', '得意', '地点', '地球', '地道', '地址', '调查', '动作', '堵车', '对话',
  '对面', '儿童', '法律', '翻译', '烦恼', '范围', '方法', '方面', '访问', '符合', '付款',
  '复杂', '改变', '感动', '感觉', '感情', '感谢', '鼓励', '故意', '顾客', '关键', '观众',
  '广告', '规定', '国际', '果然', '过程', '海洋', '害羞', '航班', '好处', '号码'
]);

const HSK5_6_CORE = new Set([
  '安慰', '把握', '办理', '包含', '包括', '宝贵', '保存', '保留', '保险', '报道', '报告',
  '抱怨', '悲观', '背景', '本质', '比例', '彼此', '必然', '必要', '避免', '辩论', '标志',
  '表达', '表面', '表明', '表情', '表现', '补充', '不断', '步骤', '部门', '财产', '采访',
  '采取', '参考', '参与', '差距', '产品', '产生', '常识', '彻底', '沉默', '称赞', '成分',
  '成果', '成就', '成立', '成熟', '成语', '成长', '承担', '承认', '承受', '程度', '程序',
  '持续', '充分', '充满', '重复', '抽象', '出版', '出色', '处理', '传播', '传统', '创造',
  '词汇', '刺激', '从事', '促进', '促使', '存在', '措施', '代表', '代替', '待遇', '担任',
  '单纯', '单调', '单独', '单位', '当地', '导演', '导致', '道德', '道理', '的确', '哲学',
  '逻辑', '心理', '效率', '策略', '机制', '趋势', '格局', '维度', '认知', '体系'
]);

export async function probeYouTubeOEmbed(videoId, { timeoutMs = 10000, fetchImpl = fetch } = {}) {
  const started = Date.now();
  const watchUrl = `https://www.youtube.com/watch?v=${videoId}`;
  const oembedUrl = `https://www.youtube.com/oembed?url=${encodeURIComponent(watchUrl)}&format=json`;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  try {
    const res = await fetchImpl(oembedUrl, {
      method: 'GET',
      headers: { Accept: 'application/json' },
      signal: controller.signal
    });
    if (!res.ok) {
      return {
        ok: false,
        status: res.status,
        latencyMs: Date.now() - started,
        error: `YouTube oEmbed HTTP ${res.status}`
      };
    }
    const json = await res.json();
    return {
      ok: true,
      status: res.status,
      title: String(json.title || ''),
      authorName: String(json.author_name || ''),
      thumbnailUrl: String(json.thumbnail_url || ''),
      latencyMs: Date.now() - started,
      error: null
    };
  } catch (err) {
    return {
      ok: false,
      status: 0,
      latencyMs: Date.now() - started,
      error: err instanceof Error ? err.message : String(err)
    };
  } finally {
    clearTimeout(timer);
  }
}

export function computeSrtStudyFitMetrics(srtText, durationSec = 0) {
  const { cues } = parseSrtStrict(srtText);
  let totalHanzi = 0;
  const intervals = [];
  const uniqueHits = new Map();

  for (const cue of cues) {
    const line = String(cue.primaryLine || '');
    for (const ch of line) {
      if (/[\u4e00-\u9fff\u3400-\u4dbf]/.test(ch)) {
        totalHanzi += 1;
      }
    }
    if (cue.endSec > cue.startSec) {
      intervals.push([Math.max(0, cue.startSec), cue.endSec]);
    }
    // Lightweight dictionary scan against core HSK 1–6 word sets for CLI estimation
    for (let i = 0; i < line.length; i++) {
      for (let len = 3; len >= 1; len--) {
        if (i + len > line.length) continue;
        const sub = line.slice(i, i + len);
        if (HSK5_6_CORE.has(sub)) {
          uniqueHits.set(sub, 5);
          break;
        }
        if (HSK4_CORE.has(sub)) {
          uniqueHits.set(sub, 4);
          break;
        }
        if (HSK3_CORE.has(sub)) {
          uniqueHits.set(sub, 3);
          break;
        }
        if (HSK2_CORE.has(sub)) {
          uniqueHits.set(sub, 2);
          break;
        }
        if (HSK1_CORE.has(sub)) {
          uniqueHits.set(sub, 1);
          break;
        }
      }
    }
  }

  intervals.sort((a, b) => a[0] - b[0]);
  let activeSec = 0;
  if (intervals.length > 0) {
    let curStart = intervals[0][0];
    let curEnd = intervals[0][1];
    for (let i = 1; i < intervals.length; i++) {
      const [ns, ne] = intervals[i];
      if (ns <= curEnd) {
        if (ne > curEnd) curEnd = ne;
      } else {
        activeSec += curEnd - curStart;
        curStart = ns;
        curEnd = ne;
      }
    }
    activeSec += curEnd - curStart;
  } else if (durationSec > 0) {
    activeSec = durationSec;
  }

  const charsPerMin = activeSec > 0 ? Math.round((totalHanzi / activeSec) * 60) : 0;
  const paceLabel = charsPerMin < 140 ? 'Slow' : charsPerMin <= 210 ? 'Natural' : 'Fast';

  let sum = 0;
  let count = 0;
  uniqueHits.forEach((lvl) => {
    sum += lvl;
    count += 1;
  });
  const avg = count > 0 ? sum / count : 3;
  const estimatedHskBand = avg <= 2.25 ? 'HSK 1–2' : avg >= 3.85 ? 'HSK 5–6' : 'HSK 3–4';

  return {
    lineCount: cues.length,
    totalHanzi,
    activeSec: Math.round(activeSec),
    charsPerMin,
    paceLabel,
    estimatedHskBand
  };
}

function collectYouTubeEntries() {
  const byKey = new Map();

  const register = (source, entry) => {
    if (!entry || entry.format !== 'youtube') return;
    const key = `${source}:${entry.id}`;
    if (byKey.has(key)) return;
    byKey.set(key, {
      source,
      id: entry.id,
      title: entry.title || entry.id,
      youtubeVideoId: entry.youtubeVideoId || '',
      durationSec: Number(entry.durationSec || 0),
      srtPath: entry.srtPath || `/data/subtitles/${entry.id}.srt`
    });
  };

  if (fs.existsSync(SOURCES_PATH)) {
    const sourcesJson = JSON.parse(fs.readFileSync(SOURCES_PATH, 'utf8'));
    for (const item of sourcesJson.items || []) register('sources.json', item);
  }

  if (fs.existsSync(CATALOG_PATH)) {
    const catalogJson = JSON.parse(fs.readFileSync(CATALOG_PATH, 'utf8'));
    for (const entry of catalogJson.entries || []) register('catalog.json', entry);
  }

  return Array.from(byKey.values());
}

function printTable(rows) {
  const cols = [
    ['STATUS', 6],
    ['SOURCE', 12],
    ['ID', 24],
    ['YT_ID', 11],
    ['OEMBED', 6],
    ['HANZI', 6],
    ['LINES', 5],
    ['HSK', 8],
    ['PACE', 18]
  ];
  const header = cols.map(([label, w]) => label.padEnd(w)).join('  ');
  const sep = cols.map(([, w]) => '-'.repeat(w)).join('  ');
  console.log(header);
  console.log(sep);
  for (const r of rows) {
    const line = [
      (r.ok ? 'PASS' : 'FAIL').padEnd(6),
      String(r.source).slice(0, 12).padEnd(12),
      String(r.id).slice(0, 24).padEnd(24),
      String(r.youtubeVideoId || '-').slice(0, 11).padEnd(11),
      String(r.oembedStatus || 'ERR').padEnd(6),
      `${Math.round((r.hanziRatio || 0) * 100)}%`.padEnd(6),
      String(r.lineCount || 0).padEnd(5),
      String(r.estimatedHskBand || '-').padEnd(8),
      `${r.charsPerMin || 0} cpm (${r.paceLabel || '-'})`.slice(0, 18).padEnd(18)
    ].join('  ');
    console.log(line);
    if (!r.ok && r.errors.length > 0) {
      for (const err of r.errors) {
        console.log(`        └─ ${err}`);
      }
    }
  }
}

const isMainModule =
  typeof process !== 'undefined' &&
  process.argv[1] &&
  path.resolve(process.argv[1]) === path.resolve(fileURLToPath(import.meta.url));

if (isMainModule) {
  const jsonMode = process.argv.includes('--json');
  const entries = collectYouTubeEntries();
  const oembedCache = new Map();
  const results = [];

  for (const entry of entries) {
    const errors = [];
    if (!/^[A-Za-z0-9_-]{11}$/.test(entry.youtubeVideoId)) {
      errors.push(`Invalid youtubeVideoId: "${entry.youtubeVideoId}"`);
    }

    let oembed = oembedCache.get(entry.youtubeVideoId);
    if (!oembed && /^[A-Za-z0-9_-]{11}$/.test(entry.youtubeVideoId)) {
      oembed = await probeYouTubeOEmbed(entry.youtubeVideoId);
      oembedCache.set(entry.youtubeVideoId, oembed);
    }

    if (!oembed || !oembed.ok) {
      errors.push(oembed?.error || 'oEmbed probe failed');
    }

    const relSrt = String(entry.srtPath || '').replace(/^\/+/, '');
    const absSrt = path.join(PUBLIC_DIR, relSrt);
    let audit = null;
    let fit = null;

    if (!fs.existsSync(absSrt)) {
      errors.push(`Missing SRT file: public/${relSrt}`);
    } else {
      const srtText = fs.readFileSync(absSrt, 'utf8');
      audit = auditSubtitleSrt(srtText, {
        durationSec: entry.durationSec,
        minHanziRatio: 0.8,
        minFullLineCount: 20,
        minCoverageRatio: 0.65
      });
      if (!audit.passed) {
        errors.push(...audit.reasons);
      }
      fit = computeSrtStudyFitMetrics(srtText, entry.durationSec);
    }

    results.push({
      ...entry,
      ok: errors.length === 0,
      errors,
      oembedStatus: oembed?.status || 0,
      oembedTitle: oembed?.title || '',
      oembedAuthor: oembed?.authorName || '',
      hanziRatio: audit?.hanziRatio ?? 0,
      lineCount: audit?.lineCount ?? 0,
      coverageRatio: audit?.coverageRatio ?? 0,
      estimatedHskBand: fit?.estimatedHskBand ?? '-',
      charsPerMin: fit?.charsPerMin ?? 0,
      paceLabel: fit?.paceLabel ?? '-'
    });
  }

  const passedCount = results.filter((r) => r.ok).length;
  const failedCount = results.length - passedCount;

  if (jsonMode) {
    console.log(JSON.stringify({ passedCount, failedCount, total: results.length, results }, null, 2));
  } else {
    console.log(`\nLinguaPlay YouTube Study-Fit Verifier — ${results.length} checks (${oembedCache.size} unique videos)\n`);
    if (results.length === 0) {
      console.log('No format: "youtube" entries found in sources.json or public/data/catalog.json.\n');
    } else {
      printTable(results);
      console.log(`\nSummary: ${passedCount}/${results.length} YouTube lessons verified (${failedCount} failed)\n`);
    }
  }

  process.exit(results.length > 0 && failedCount === 0 ? 0 : 1);
}
