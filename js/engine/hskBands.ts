/**
 * PURPOSE: Phase 48 — Pure HSK 1–6 & HSK 3.0 Mastery Band Engine (Zero DOM).
 * WHY THIS EXISTS: Provides deterministic HSK 1–6 token level classification, mastery progress
 *                  aggregation (Known, Familiar, Learning, Saved, Mastered, Target, %),
 *                  Ignored-word exclusion, and HSK 3.0 band projection without touching
 *                  any frozen RC-1 core runtime files.
 */

import type { WordStatus } from './wordStatusStore.ts';

export type HskLevel = 1 | 2 | 3 | 4 | 5 | 6;
export type HskSystem = 'hsk2' | 'hsk3';
export type HskTranscriptFilter = 'hsk12' | 'hsk34' | 'hsk56';

export interface HskBandMetrics {
  level: HskLevel;
  label: string;
  sublabel: string;
  filterKey: HskTranscriptFilter;
  known: number;
  familiar: number;
  learning: number;
  encountered: number;
  saved: number;
  mastered: number;
  targetBenchmark: number;
  knownPercent: number;
  coveragePercent: number;
}

export interface ComputeHskBandsInput {
  wordStatuses: Record<string, WordStatus>;
  encounteredTokens?: Iterable<string>;
  savedCardTokens?: Iterable<string>;
  masteredCardTokens?: Iterable<string>;
  lookupEntryHsk?: (token: string) => number | undefined;
  system?: HskSystem;
}

export const HSK2_TARGETS: Record<HskLevel, number> = {
  1: 150,
  2: 150,
  3: 300,
  4: 600,
  5: 1300,
  6: 2500
};

export const HSK3_TARGETS: Record<HskLevel, number> = {
  1: 500,
  2: 772,
  3: 973,
  4: 1000,
  5: 1071,
  6: 1140
};

const HSK3_SUBLABELS: Record<HskLevel, string> = {
  1: 'Elementary I',
  2: 'Elementary II',
  3: 'Elementary III',
  4: 'Intermediate I',
  5: 'Intermediate II',
  6: 'Intermediate III'
};

// Core HSK 1–6 curated high-frequency vocabulary bands (deterministic, offline-first).
// Used for both HSK 1–6 mastery tracking, HSK 1–6 transcript filtering, and Bulk Importer presets.
export const CORE_HSK_WORDS: Record<HskLevel, readonly string[]> = {
  1: [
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
    '呢', '吧', '啊', '上', '下', '前', '后', '里', '里面', '前面', '后面', '东西', '衣服',
    '欢迎', '来到', '饭馆', '怎么样', '猫', '狗', '医生', '先生', '小姐', '杯子', '桌子',
    '椅子', '水果', '漂亮', '中午', '上午', '下午', '星期', '分钟', '汉字', '说话', '看见'
  ],
  2: [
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
    '小时', '去年', '明年', '每天', '一起', '一下', '一会儿', '一点儿', '好久不见',
    '为什么', '别', '不要', '不用', '一定', '当然', '真的', '好像', '其实',
    '然后', '如果', '或者', '还是', '让', '把', '被', '离', '向', '从', '往', '跟'
  ],
  3: [
    '决定', '影响', '经验', '解决', '办法', '计划', '机会', '条件', '环境', '社会', '生活',
    '文化', '历史', '经济', '世界', '国家', '城市', '地方', '方向', '位置', '关系', '情况',
    '变化', '发展', '提高', '增加', '减少', '注意', '小心', '关心', '担心', '放心', '满意',
    '难过', '生气', '害怕', '奇怪', '清楚', '简单', '容易', '难', '重要', '主要', '特别',
    '一般', '普通', '正常', '健康', '安全', '危险', '安静', '热闹', '干净', '舒服', '方便',
    '认真', '努力', '坚持', '放弃', '成功', '失败', '完成', '结束', '继续', '保持', '保护',
    '参加', '选择', '比较', '相信', '同意', '反对', '要求', '建议', '表示', '发现', '出现',
    '发生', '经过', '通过', '遇到', '离开', '搬', '换', '借', '拿', '放', '带', '接',
    '照顾', '了解', '熟悉', '习惯', '练习', '复习', '预习', '检查', '研究', '讨论', '介绍',
    '解释', '说明', '证明', '负责', '管理', '组织', '安排', '联系', '合作', '交流', '沟通',
    '甚至', '竟然', '毕竟', '原来', '突然', '终于', '几乎', '差不多', '大概', '也许', '肯定',
    '只好', '除了', '不仅', '而且', '只要', '只有', '不管', '无论', '否则', '于是', '排队',
    '锻炼', '邻居', '季节', '冬天', '夏天', '秋天', '春天', '花园', '草', '树', '花'
  ],
  4: [
    '按时', '按照', '百分之', '棒', '包子', '保证', '报名', '抱', '抱歉', '倍',
    '本来', '笨', '比如', '毕业', '遍', '标准', '表格', '表演', '表扬', '饼干',
    '并且', '博士', '不得不', '不过', '部分', '擦', '猜', '材料', '参观', '餐厅',
    '厕所', '长城', '长江', '尝', '场', '超过', '成为', '诚实', '乘坐', '吃惊',
    '重新', '抽烟', '出差', '出发', '出生', '厨房', '传真', '窗户', '词语', '从来',
    '粗心', '存', '错误', '答案', '打扮', '打扰', '打印', '打招呼', '打折', '打针',
    '大使馆', '大约', '大夫', '戴', '当', '当时', '刀', '导游', '到处', '到底',
    '倒', '道歉', '得意', '得', '登机牌', '等', '低', '底', '地点', '地球',
    '地道', '地址', '调查', '掉', '丢', '动作', '堵车', '肚子', '短信', '对话',
    '对面', '儿童', '发烧', '法律', '翻译', '烦恼', '范围', '方法', '方面', '访问',
    '符合', '父亲', '付款', '复杂', '改变', '干杯', '感动', '感觉', '感情', '感谢',
    '鼓励', '故意', '顾客', '挂', '关键', '观众', '广播', '广告', '逛', '规定',
    '国际', '果然', '过程', '海洋', '害羞', '寒假', '汗', '航班', '好处', '号码'
  ],
  5: [
    '安慰', '岸', '把握', '摆', '办理', '傍晚', '包裹', '包含', '包括', '薄',
    '宝贝', '宝贵', '保存', '保留', '保险', '报到', '报道', '报告', '报社', '抱怨',
    '背', '悲观', '背景', '被子', '本科', '本领', '本质', '比例', '彼此', '必然',
    '必要', '避免', '编辑', '鞭炮', '便', '辩论', '标点', '标志', '表达', '表面',
    '表明', '表情', '表现', '冰激凌', '病毒', '玻璃', '播放', '脖子', '博物馆', '补充',
    '不安', '不断', '不见得', '不耐烦', '不然', '不如', '不要紧', '不足', '布', '步骤',
    '部门', '财产', '采访', '采取', '彩虹', '踩', '参考', '参与', '惭愧', '操场',
    '操心', '册', '测验', '曾经', '叉子', '差距', '插', '拆', '产品', '产生',
    '长途', '常识', '抄', '超级', '朝', '朝代', '炒', '吵架', '车库', '车厢',
    '彻底', '沉默', '趁', '称', '称呼', '称赞', '成分', '成果', '成就', '成立',
    '成人', '成熟', '成语', '成长', '诚恳', '承担', '承认', '承受', '程度', '程序',
    '吃亏', '池塘', '迟早', '持续', '尺子', '翅膀', '冲', '充电器', '充分', '充满',
    '重复', '宠物', '抽屉', '抽象', '丑', '臭', '出版', '出口', '出色', '出示',
    '出席', '初级', '除非', '除夕', '处理', '传播', '传染', '传说', '传统', '窗帘',
    '闯', '创造', '吹', '词汇', '辞职', '此外', '次要', '刺激', '匆忙', '从此',
    '从而', '从前', '从事', '粗糙', '促进', '促使', '醋', '催', '存在', '措施',
    '答应', '达到', '打工', '打交道', '打喷嚏', '打听', '大方', '大厦', '大象', '大型',
    '呆', '代表', '代替', '贷款', '待遇', '担任', '单纯', '单调', '单独', '单位',
    '单元', '耽误', '胆小鬼', '淡', '当地', '当心', '挡', '导演', '导致', '岛屿',
    '倒霉', '到达', '道德', '道理', '登记', '等待', '等于', '滴', '的确', '敌人'
  ],
  6: [
    '挨', '癌症', '爱不释手', '爱戴', '暧昧', '安宁', '安详', '安置', '按理说', '案件',
    '案例', '按摩', '暗示', '昂贵', '凹凸', '熬', '奥秘', '巴不得', '巴结', '扒',
    '疤', '拔苗助长', '把关', '把手', '罢工', '霸道', '掰', '摆脱', '拜访', '拜年',
    '拜托', '颁布', '颁发', '斑', '版本', '伴侣', '伴随', '半途而废', '扮演', '绑架',
    '榜样', '磅', '包庇', '包袱', '包围', '包装', '饱和', '饱经沧桑', '保管', '保密',
    '保姆', '保守', '保卫', '保养', '保障', '保重', '报仇', '报酬', '报答', '报复',
    '报警', '报销', '抱负', '暴力', '暴露', '曝光', '爆发', '爆炸', '卑鄙', '悲哀',
    '悲惨', '北极', '被动', '备份', '被告', '贝壳', '背叛', '背诵', '奔波', '奔驰',
    '本能', '本钱', '本人', '本身', '本事', '笨拙', '崩溃', '甭', '蹦', '迸发',
    '逼迫', '鼻涕', '比方', '比喻', '比重', '臂', '弊病', '弊端', '闭塞', '碧玉',
    '鞭策', '边疆', '边界', '边境', '边缘', '编织', '扁', '贬低', '贬义', '遍布',
    '变故', '变迁', '变质', '便利', '便条', '便于', '辨别', '辨认', '辩护', '辩解',
    '辩证', '辫子', '标本', '标记', '标题', '表决', '表态', '表彰', '憋', '别墅',
    '别致', '别扭', '濒临', '冰雹', '并存', '并非', '并列', '拨打', '波浪', '波涛',
    '剥削', '播种', '博大精深', '博览会', '搏斗', '薄弱', '补偿', '补救', '补贴', '捕捉',
    '哺乳', '不得已', '不妨', '不敢当', '不顾', '不禁', '不堪', '不可思议', '不愧', '不料',
    '不免', '不时', '不惜', '不相上下', '不像话', '不屑一顾', '不言而喻', '不由得', '不择手段', '不止',
    '布置', '步伐', '部署', '部位', '才干', '财富', '财务', '财政', '裁缝', '裁判',
    '裁员', '采购', '采集', '采纳', '彩票', '参谋', '参照', '残酷', '残留', '残忍',
    '灿烂', '仓促', '仓库', '苍白', '舱', '操劳', '操练', '操纵', '操作', '嘈杂',
    '草案', '草率', '策划', '测量', '策略', '侧面', '层出不穷', '层次', '插手', '插嘴',
    '妖怪', '妖精', '法术', '神通', '法宝', '山洞', '芭蕉扇', '火焰山', '和尚', '师父',
    '徒弟', '悟空', '八戒', '铁扇公主', '牛魔王', '认知', '引擎'
  ]
};

const HSK_LEVEL_BY_TOKEN = new Map<string, HskLevel>();
// Populate from lowest level (1) to highest (6) so earliest standard level takes precedence
for (const level of [1, 2, 3, 4, 5, 6] as const) {
  const words = CORE_HSK_WORDS[level];
  for (let i = 0; i < words.length; i++) {
    const word = words[i];
    if (!HSK_LEVEL_BY_TOKEN.has(word)) {
      HSK_LEVEL_BY_TOKEN.set(word, level);
    }
  }
}

/**
 * Deterministic O(1) HSK 1–6 level resolver for any token.
 * Respects explicit dictionary HSK metadata first (1–6), then falls back to bundled HSK 1–6 tables.
 */
export function resolveTokenHskLevel(token: string, entryHsk?: number): HskLevel | null {
  if (entryHsk && Number.isInteger(entryHsk) && entryHsk >= 1 && entryHsk <= 6) {
    return entryHsk as HskLevel;
  }
  if (!token) return null;
  return HSK_LEVEL_BY_TOKEN.get(token) ?? null;
}

/**
 * Returns the filter group key for a given HSK 1–6 level.
 */
export function getHskFilterKeyForLevel(level: HskLevel): HskTranscriptFilter {
  if (level <= 2) return 'hsk12';
  if (level <= 4) return 'hsk34';
  return 'hsk56';
}

/**
 * Checks whether a token matches an HSK transcript filter ('hsk12' | 'hsk34' | 'hsk56').
 */
export function matchesHskTranscriptFilter(
  token: string,
  filter: HskTranscriptFilter,
  entryHsk?: number
): boolean {
  const level = resolveTokenHskLevel(token, entryHsk);
  if (!level) return false;
  return getHskFilterKeyForLevel(level) === filter;
}

/**
 * Returns the deterministic bundled word list for an HSK level (1–6).
 */
export function getHskWordsByLevel(level: number): string[] {
  if (level < 1 || level > 6 || !Number.isInteger(level)) return [];
  return Array.from(new Set(CORE_HSK_WORDS[level as HskLevel]));
}

/**
 * Pure aggregation engine for HSK 1–6 (HSK 2.0) and HSK 3.0 mastery bands.
 * Explicitly excludes Ignored (status === 4) words from all progress totals.
 */
export function computeHskBands(input: ComputeHskBandsInput): HskBandMetrics[] {
  const system: HskSystem = input.system === 'hsk3' ? 'hsk3' : 'hsk2';
  const targets = system === 'hsk3' ? HSK3_TARGETS : HSK2_TARGETS;
  const wordStatuses = input.wordStatuses || {};

  const savedSet = new Set<string>(input.savedCardTokens || []);
  const masteredCardSet = new Set<string>(input.masteredCardTokens || []);

  // Build union of all candidate tokens from statuses, learning memory, and flashcards
  const candidateTokens = new Set<string>();
  for (const token of Object.keys(wordStatuses)) {
    candidateTokens.add(token);
  }
  if (input.encounteredTokens) {
    for (const token of input.encounteredTokens) {
      if (token) candidateTokens.add(token);
    }
  }
  savedSet.forEach((t) => candidateTokens.add(t));
  masteredCardSet.forEach((t) => candidateTokens.add(t));

  const bands = new Map<HskLevel, HskBandMetrics>();
  for (const level of [1, 2, 3, 4, 5, 6] as const) {
    bands.set(level, {
      level,
      label: system === 'hsk3' ? `Band ${level}` : `HSK ${level}`,
      sublabel: system === 'hsk3' ? HSK3_SUBLABELS[level] : `Level ${level}`,
      filterKey: getHskFilterKeyForLevel(level),
      known: 0,
      familiar: 0,
      learning: 0,
      encountered: 0,
      saved: 0,
      mastered: 0,
      targetBenchmark: targets[level],
      knownPercent: 0,
      coveragePercent: 0
    });
  }

  candidateTokens.forEach((token) => {
    const status = wordStatuses[token] ?? 0;
    // Ignored (status === 4) words are strictly excluded from mastery and learning metrics
    if (status === 4) return;

    const entryHsk = input.lookupEntryHsk ? input.lookupEntryHsk(token) : undefined;
    const level = resolveTokenHskLevel(token, entryHsk);
    if (!level) return;

    const band = bands.get(level);
    if (!band) return;

    const isSaved = savedSet.has(token);
    const isCardMastered = masteredCardSet.has(token);

    if (status === 3) {
      band.known += 1;
    } else if (status === 2) {
      band.familiar += 1;
    } else if (status === 1) {
      band.learning += 1;
    }

    if (isSaved) {
      band.saved += 1;
    }

    if (status === 3 || isCardMastered) {
      band.mastered += 1;
    }

    if (status > 0 || isSaved || isCardMastered || (input.encounteredTokens && true)) {
      band.encountered += 1;
    }
  });

  const result: HskBandMetrics[] = [];
  for (const level of [1, 2, 3, 4, 5, 6] as const) {
    const band = bands.get(level)!;
    const denom = Math.max(1, band.targetBenchmark);
    band.knownPercent = Math.min(100, Math.round((band.known / denom) * 100));
    band.coveragePercent = Math.min(
      100,
      Math.round(((band.known + band.familiar + band.learning) / denom) * 100)
    );
    result.push(band);
  }

  return result;
}
