/**
 * PURPOSE: 5-Stage Word Knowledge Engine (Phase 20 — LingQ / Migaku Mastery Spectrum).
 * WHY THIS EXISTS: Tracks learner familiarity for every Chinese word across 5 clear stages
 *                  (0=New, 1=Learning, 2=Familiar, 3=Known, 4=Ignored) with HSK pre-seeding,
 *                  bulk "Mark Line Known", and live UI subscription updates.
 */

import { dictionaryEngine } from '../dictionaryEngine.ts';
import { getHskWordsByLevel } from './hskBands.ts';

export type WordStatus = 0 | 1 | 2 | 3 | 4;

export type WordStatusKey = 'new' | 'learning' | 'familiar' | 'known' | 'ignored';

export interface WordStatusMeta {
  status: WordStatus;
  key: WordStatusKey;
  label: string;
  shortLabel: string;
}

export const WORD_STATUS_LIST: WordStatusMeta[] = [
  { status: 0, key: 'new', label: 'New', shortLabel: 'New' },
  { status: 1, key: 'learning', label: 'Learning', shortLabel: '1' },
  { status: 2, key: 'familiar', label: 'Familiar', shortLabel: '2' },
  { status: 3, key: 'known', label: 'Known', shortLabel: 'Known' },
  { status: 4, key: 'ignored', label: 'Ignored', shortLabel: 'Skip' }
];

const STORAGE_KEY = 'linguaplay_word_status_v1';

// Core HSK 1–3 high-frequency baseline tokens so HSK calibration works instantly
// even before the background 120k CC-CEDICT worker completes loading.
const CORE_HSK1_WORDS = [
  '我', '你', '他', '她', '们', '我们', '你们', '他们', '的', '是', '不', '了', '在', '有',
  '人', '这', '那', '个', '和', '来', '去', '说', '看', '听', '吃', '喝', '想', '要', '会',
  '能', '做', '好', '大', '小', '多', '少', '很', '太', '都', '也', '没', '没有', '什么',
  '谁', '哪', '哪儿', '怎么', '多少', '几', '一', '二', '三', '四', '五', '六', '七', '八',
  '九', '十', '零', '年', '月', '日', '天', '今天', '明天', '昨天', '现在', '时候', '时间',
  '点', '分', '家', '学校', '医院', '朋友', '老师', '学生', '爸爸', '妈妈', '儿子', '女儿',
  '名字', '中国', '汉语', '北京', '钱', '水', '茶', '米饭', '苹果', '菜', '书', '电影',
  '电视', '电脑', '手机', '飞机', '出租车', '天气', '冷', '热', '下雨', '高兴', '喜欢',
  '爱', '认识', '学习', '工作', '睡觉', '打电话', '买', '开', '坐', '住', '回', '叫',
  '写', '读', '请', '谢谢', '不客气', '对不起', '没关系', '再见', '您好', '你好', '吗',
  '呢', '吧', '啊', '上', '下', '前', '后', '里', '里面', '前面', '后面', '东西', '衣服'
];

const CORE_HSK2_WORDS = [
  '大家', '因为', '所以', '但是', '虽然', '已经', '还', '就', '才', '再', '又', '真',
  '非常', '最', '更', '比', '正在', '准备', '开始', '知道', '觉得', '希望', '可以', '应该',
  '可能', '必须', '需要', '帮助', '告诉', '问', '回答', '问题', '意思', '明白', '懂',
  '忘记', '记得', '找到', '找', '给', '送', '穿', '走', '跑', '进', '出', '到', '过',
  '玩', '笑', '哭', '唱', '跳舞', '游泳', '踢足球', '打篮球', '跑步', '运动', '身体',
  '生病', '药', '休息', '累', '忙', '快', '慢', '早', '晚', '新', '旧', '长', '短', '高',
  '矮', '近', '远', '贵', '便宜', '错', '对', '白', '黑', '红', '黄', '蓝', '绿',
  '房间', '门', '窗', '路', '左边', '右边', '旁边', '外面', '公司', '商店', '机场',
  '火车站', '公共汽车', '自行车', '船', '票', '宾馆', '教室', '课', '考试', '题',
  '事情', '故事', '新闻', '报纸', '眼睛', '手', '脚', '头', '声音', '颜色', '味道',
  '小时', '分钟', '星期', '去年', '明年', '每天', '一起', '一下', '一会儿', '一点儿',
  '为什么', '怎么样', '别', '不要', '不用', '一定', '当然', '真的', '好像', '其实',
  '然后', '如果', '或者', '还是', '让', '把', '被', '离', '向', '从', '往', '跟', '对'
];

const CORE_HSK3_WORDS = [
  '决定', '影响', '经验', '解决', '办法', '计划', '机会', '条件', '环境', '社会', '生活',
  '文化', '历史', '经济', '世界', '国家', '城市', '地方', '方向', '位置', '关系', '情况',
  '变化', '发展', '提高', '增加', '减少', '注意', '小心', '关心', '担心', '放心', '满意',
  '难过', '生气', '害怕', '奇怪', '清楚', '简单', '容易', '难', '重要', '主要', '特别',
  '一般', '普通', '正常', '健康', '安全', '危险', '安静', '热闹', '干净', '舒服', '方便',
  '认真', '努力', '坚持', '放弃', '成功', '失败', '完成', '结束', '继续', '保持', '保护',
  '参加', '选择', '比较', '相信', '同意', '反对', '要求', '建议', '表示', '发现', '出现',
  '发生', '经过', '通过', '遇到', '离开', '搬', '换', '借', '还', '拿', '放', '带', '接',
  '照顾', '了解', '熟悉', '习惯', '练习', '复习', '预习', '检查', '研究', '讨论', '介绍',
  '解释', '说明', '证明', '负责', '管理', '组织', '安排', '联系', '合作', '交流', '沟通',
  '甚至', '竟然', '毕竟', '原来', '突然', '终于', '几乎', '差不多', '大概', '也许', '肯定',
  '必须', '只好', '除了', '不仅', '而且', '只要', '只有', '不管', '无论', '否则', '于是'
];

const CORE_HSK4_WORDS = [
  '安排', '安全', '按时', '按照', '百分之', '棒', '包子', '保护', '保证', '报名',
  '抱', '抱歉', '倍', '本来', '笨', '比如', '毕业', '遍', '标准', '表格',
  '表示', '表演', '表扬', '饼干', '并且', '博士', '不得不', '不管', '不过', '不仅',
  '部分', '擦', '猜', '材料', '参观', '餐厅', '厕所', '差不多', '长城', '长江',
  '尝', '场', '超过', '成功', '成为', '诚实', '乘坐', '吃惊', '重新', '抽烟',
  '出差', '出发', '出生', '出现', '厨房', '传真', '窗户', '词语', '从来', '粗心',
  '存', '错误', '答案', '打扮', '打扰', '打印', '打招呼', '打折', '打针', '大概',
  '大使馆', '大约', '大夫', '戴', '当', '当时', '刀', '导游', '到处', '到底',
  '倒', '道歉', '得意', '得', '登机牌', '等', '低', '底', '地点', '地球'
];

function emitOrganicMastery(count: number) {
  if (count <= 0 || typeof window === 'undefined' || typeof window.dispatchEvent !== 'function') return;
  try {
    window.dispatchEvent(new CustomEvent('linguaplay:words-mastered', { detail: { count } }));
  } catch {
    // Ignore in non-DOM test environments
  }
}

class WordStatusStore {
  private statuses: Record<string, WordStatus> = {};
  private listeners: Array<() => void> = [];
  private version = 0;

  constructor() {
    this.load();
  }

  private load() {
    if (typeof window === 'undefined' || !window.localStorage) return;
    try {
      const raw = window.localStorage.getItem(STORAGE_KEY);
      if (!raw) return;
      const parsed = JSON.parse(raw) as Record<string, unknown>;
      if (parsed && typeof parsed === 'object') {
        for (const [token, val] of Object.entries(parsed)) {
          if (val === 0 || val === 1 || val === 2 || val === 3 || val === 4) {
            if (val !== 0) {
              this.statuses[token] = val;
            }
          }
        }
      }
    } catch {
      // Ignore malformed storage
    }
  }

  private persist() {
    this.version += 1;
    if (typeof window !== 'undefined' && window.localStorage) {
      try {
        window.localStorage.setItem(STORAGE_KEY, JSON.stringify(this.statuses));
      } catch {
        // Ignore storage quota errors
      }
    }
    this.listeners.forEach((fn) => fn());
  }

  subscribe(fn: () => void): () => void {
    this.listeners.push(fn);
    return () => {
      this.listeners = this.listeners.filter((l) => l !== fn);
    };
  }

  getVersion(): number {
    return this.version;
  }

  getStatus(token: string): WordStatus {
    if (!token) return 0;
    return this.statuses[token] ?? 0;
  }

  getStatusMeta(token: string): WordStatusMeta {
    const status = this.getStatus(token);
    return WORD_STATUS_LIST[status] || WORD_STATUS_LIST[0];
  }

  getStatusKey(token: string): WordStatusKey {
    return this.getStatusMeta(token).key;
  }

  isKnown(token: string): boolean {
    return this.getStatus(token) === 3;
  }

  isKnownOrIgnored(token: string): boolean {
    const s = this.getStatus(token);
    return s === 3 || s === 4;
  }

  setStatus(token: string, status: WordStatus) {
    if (!token) return;
    const prev = this.getStatus(token);
    if (prev === status) return;
    if (status === 0) {
      delete this.statuses[token];
    } else {
      this.statuses[token] = status;
    }
    this.persist();
    if (prev !== 3 && status === 3) {
      emitOrganicMastery(1);
    }
  }

  /**
   * Marks every New (0) lexical token in the provided array as Known (3),
   * while preserving words already marked Learning (1), Familiar (2), Known (3), or Ignored (4).
   * Returns count of newly marked Known words.
   */
  markRestOfTokensKnown(tokens: string[]): number {
    let marked = 0;
    for (let i = 0; i < tokens.length; i++) {
      const token = tokens[i];
      if (!token) continue;
      const res = dictionaryEngine.getEntry(token);
      if (res.truthStatus === 'NON_LEXICAL') continue;
      if (this.getStatus(token) === 0) {
        this.statuses[token] = 3;
        marked += 1;
      }
    }
    if (marked > 0) {
      this.persist();
      emitOrganicMastery(marked);
    }
    return marked;
  }

  /**
   * Returns the unique word list for a specific HSK level (1–6), combining
   * instant core lists (HSK 1–4) with all tagged entries in the loaded dictionary.
   */
  getHskPresetWords(level: number): string[] {
    const pool = new Set<string>();
    getHskWordsByLevel(level).forEach((w) => pool.add(w));
    if (level === 1) CORE_HSK1_WORDS.forEach((w) => pool.add(w));
    else if (level === 2) CORE_HSK2_WORDS.forEach((w) => pool.add(w));
    else if (level === 3) CORE_HSK3_WORDS.forEach((w) => pool.add(w));
    else if (level === 4) CORE_HSK4_WORDS.forEach((w) => pool.add(w));

    try {
      const allDict = dictionaryEngine.getLoadedEntries();
      for (let i = 0; i < allDict.length; i++) {
        const [word, entry] = allDict[i];
        if (entry.hsk === level) {
          pool.add(word);
        }
      }
    } catch {
      // Ignore if dictionary isn't ready
    }

    return Array.from(pool);
  }

  /**
   * Atomically applies a target status to a list of tokens with optional overwrite.
   * Returns applied/skipped counts and a snapshot for one-tap Undo.
   */
  batchApplyStatuses(
    tokens: string[],
    targetStatus: WordStatus,
    overwrite = false
  ): { applied: number; skipped: number; previousSnapshot: Record<string, WordStatus> } {
    const previousSnapshot = this.exportMap();
    const seen = new Set<string>();
    let applied = 0;
    let skipped = 0;

    for (let i = 0; i < tokens.length; i++) {
      const token = tokens[i]?.trim();
      if (!token || seen.has(token)) continue;
      seen.add(token);

      const current = this.getStatus(token);
      const isSameOrHigher =
        current === targetStatus ||
        (targetStatus !== 0 && current !== 0 && current >= targetStatus);

      if (!overwrite && isSameOrHigher) {
        skipped += 1;
        continue;
      }

      if (current === targetStatus) {
        skipped += 1;
        continue;
      }

      if (targetStatus === 0) {
        delete this.statuses[token];
      } else {
        this.statuses[token] = targetStatus;
      }
      applied += 1;
    }

    if (applied > 0) {
      this.persist();
    }

    return { applied, skipped, previousSnapshot };
  }

  /**
   * Restores the exact status map captured before a bulk import (Undo).
   */
  restoreSnapshot(snapshot: Record<string, WordStatus>) {
    const next: Record<string, WordStatus> = {};
    if (snapshot && typeof snapshot === 'object') {
      for (const [token, val] of Object.entries(snapshot)) {
        if (val === 1 || val === 2 || val === 3 || val === 4) {
          next[token] = val;
        }
      }
    }
    this.statuses = next;
    this.persist();
  }

  /**
   * Pre-seeds core HSK vocabulary up to maxLevel as Known (3) without overriding
   * words the user explicitly marked Learning (1) or Familiar (2).
   */
  seedHskLevel(maxLevel: number, extraKnownTokens: string[] = []): number {
    const pool = new Set<string>();
    for (let lvl = 1; lvl <= maxLevel; lvl++) {
      this.getHskPresetWords(lvl).forEach((w) => pool.add(w));
    }

    extraKnownTokens.forEach((w) => {
      if (w) pool.add(w);
    });

    let added = 0;
    pool.forEach((token) => {
      const current = this.getStatus(token);
      if (current === 0) {
        this.statuses[token] = 3;
        added += 1;
      }
    });

    if (added > 0) {
      this.persist();
    }
    return added;
  }

  getCounts(): Record<WordStatusKey, number> {
    const counts: Record<WordStatusKey, number> = {
      new: 0,
      learning: 0,
      familiar: 0,
      known: 0,
      ignored: 0
    };
    for (const val of Object.values(this.statuses)) {
      if (val === 1) counts.learning += 1;
      else if (val === 2) counts.familiar += 1;
      else if (val === 3) counts.known += 1;
      else if (val === 4) counts.ignored += 1;
    }
    return counts;
  }

  getKnownTokens(): Set<string> {
    const set = new Set<string>();
    for (const [token, val] of Object.entries(this.statuses)) {
      if (val === 3) set.add(token);
    }
    return set;
  }

  hasAnyUserProgress(): boolean {
    return Object.keys(this.statuses).length > 0;
  }

  exportMap(): Record<string, WordStatus> {
    return { ...this.statuses };
  }

  importMap(map: Record<string, WordStatus>) {
    if (!map || typeof map !== 'object') return;
    let changed = false;
    for (const [token, val] of Object.entries(map)) {
      if (val === 1 || val === 2 || val === 3 || val === 4) {
        if (this.statuses[token] !== val) {
          this.statuses[token] = val;
          changed = true;
        }
      }
    }
    if (changed) {
      this.persist();
    }
  }
}

export const wordStatusStore = new WordStatusStore();
