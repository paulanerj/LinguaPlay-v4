/**
 * PURPOSE: Deterministic Mandarin Linguistic Analyzer (Phase 4).
 * WHY THIS EXISTS: Provides Simplified↔Traditional script display, Mandarin tone sandhi
 *                  annotations (3rd-tone, 一, 不), and 20+ structural grammar pattern detectors.
 */

export type ScriptMode = 'simplified' | 'traditional';

// High-frequency Simplified -> Traditional character map covering core HSK 1–4 & studio lessons
const S2T_MAP: Record<string, string> = {
  爱: '愛', 办: '辦', 帮: '幫', 报: '報', 备: '備', 边: '邊', 变: '變', 标: '標', 别: '別',
  宾: '賓', 产: '產', 长: '長', 场: '場', 车: '車', 彻: '徹', 衬: '襯', 称: '稱', 诚: '誠',
  迟: '遲', 处: '處', 传: '傳', 创: '創', 词: '詞', 从: '從', 错: '錯', 达: '達', 带: '帶',
  单: '單', 当: '當', 导: '導', 担: '擔', 灯: '燈', 点: '點', 电: '電', 订: '訂', 东: '東',
  动: '動', 独: '獨', 读: '讀', 短: '短', 锻: '鍛', 对: '對', 顿: '頓', 队: '隊', 饿: '餓',
  儿: '兒', 发: '發', 饭: '飯', 飞: '飛', 费: '費', 丰: '豐', 风: '風', 复: '複', 该: '該',
  赶: '趕', 干: '乾', 刚: '剛', 钢: '鋼', 个: '個', 给: '給', 关: '關', 观: '觀', 广: '廣',
  规: '規', 贵: '貴', 国: '國', 过: '過', 还: '還', 汉: '漢', 号: '號', 华: '華', 画: '畫',
  话: '話', 坏: '壞', 欢: '歡', 环: '環', 换: '換', 会: '會', 机: '機', 极: '極', 际: '際',
  计: '計', 记: '記', 继: '繼', 价: '價', 间: '間', 简: '簡', 见: '見', 建: '建', 讲: '講',
  将: '將', 觉: '覺', 节: '節', 结: '結', 解: '解', 进: '進', 经: '經', 净: '淨', 静: '靜',
  旧: '舊', 举: '舉', 决: '決', 开: '開', 课: '課', 块: '塊', 快: '快', 宽: '寬', 来: '來',
  兰: '蘭', 蓝: '藍', 乐: '樂', 离: '離', 里: '裡', 历: '歷', 丽: '麗', 俩: '倆', 连: '連',
  联: '聯', 练: '練', 炼: '煉', 凉: '涼', 两: '兩', 亮: '亮', 聊: '聊', 邻: '鄰', 领: '領',
  留: '留', 龙: '龍', 楼: '樓', 录: '錄', 路: '路', 旅: '旅', 绿: '綠', 论: '論', 妈: '媽',
  马: '馬', 吗: '嗎', 买: '買', 卖: '賣', 满: '滿', 忙: '忙', 么: '麼', 没: '沒', 门: '門',
  们: '們', 梦: '夢', 面: '麵', 民: '民', 难: '難', 脑: '腦', 闹: '鬧', 拟: '擬', 鸟: '鳥',
  您: '您', 宁: '寧', 农: '農', 努: '努', 暖: '暖', 盘: '盤', 旁: '旁', 跑: '跑', 朋: '朋',
  票: '票', 评: '評', 凭: '憑', 齐: '齊', 气: '氣', 汽: '汽', 签: '簽', 钱: '錢', 浅: '淺',
  墙: '牆', 桥: '橋', 亲: '親', 轻: '輕', 倾: '傾', 清: '清', 情: '情', 请: '請', 庆: '慶',
  穷: '窮', 区: '區', 权: '權', 劝: '勸', 确: '確', 让: '讓', 热: '熱', 认: '認', 荣: '榮',
  软: '軟', 赛: '賽', 扫: '掃', 伤: '傷', 赏: '賞', 烧: '燒', 设: '設', 社: '社', 声: '聲',
  胜: '勝', 师: '師', 时: '時', 实: '實', 识: '識', 驶: '駛', 适: '適', 视: '視', 试: '試',
  饰: '飾', 书: '書', 术: '術', 树: '樹', 数: '數', 双: '雙', 谁: '誰', 税: '稅', 顺: '順',
  说: '說', 丝: '絲', 司: '司', 虽: '雖', 随: '隨', 岁: '歲', 损: '損', 缩: '縮', 所: '所',
  台: '臺', 态: '態', 谈: '談', 汤: '湯', 讨: '討', 题: '題', 体: '體', 条: '條', 听: '聽',
  厅: '廳', 停: '停', 通: '通', 统: '統', 头: '頭', 图: '圖', 团: '團', 退: '退', 袜: '襪',
  万: '萬', 网: '網', 为: '為', 卫: '衛', 温: '溫', 闻: '聞', 问: '問', 务: '務', 误: '誤',
  习: '習', 戏: '戲', 细: '細', 虾: '蝦', 峡: '峽', 显: '顯', 险: '險', 现: '現', 线: '線',
  限: '限', 乡: '鄉', 响: '響', 项: '項', 象: '象', 晓: '曉', 写: '寫', 谢: '謝', 兴: '興',
  须: '須', 许: '許', 选: '選', 学: '學', 寻: '尋', 训: '訓', 压: '壓', 亚: '亞', 烟: '煙',
  严: '嚴', 研: '研', 验: '驗', 养: '養', 样: '樣', 药: '藥', 爷: '爺', 页: '頁', 业: '業',
  医: '醫', 仪: '儀', 艺: '藝', 忆: '憶', 议: '議', 译: '譯', 异: '異', 阴: '陰', 银: '銀',
  饮: '飲', 应: '應', 营: '營', 影: '影', 硬: '硬', 拥: '擁', 优: '優', 邮: '郵', 游: '遊',
  犹: '猶', 鱼: '魚', 娱: '娛', 与: '與', 语: '語', 预: '預', 园: '園', 圆: '圓', 远: '遠',
  愿: '願', 约: '約', 悦: '悅', 阅: '閱', 云: '雲', 运: '運', 杂: '雜', 载: '載', 暂: '暫',
  赞: '讚', 脏: '髒', 责: '責', 则: '則', 择: '擇', 赠: '贈', 战: '戰', 站: '站', 张: '張',
  涨: '漲', 帐: '帳', 账: '賬', 找: '找', 照: '照', 这: '這', 珍: '珍', 阵: '陣', 挣: '掙',
  证: '證', 郑: '鄭', 织: '織', 职: '職', 执: '執', 纸: '紙', 质: '質', 钟: '鐘', 终: '終',
  种: '種', 众: '眾', 周: '週', 猪: '豬', 烛: '燭', 筑: '築', 专: '專', 转: '轉', 赚: '賺',
  装: '裝', 壮: '壯', 状: '狀', 准: '準', 桌: '桌', 资: '資', 仔: '仔', 总: '總', 纵: '縱',
  组: '組', 钻: '鑽', 馆: '館'
};

export function formatScriptText(text: string, mode: ScriptMode): string {
  if (mode === 'simplified') return text;
  let out = '';
  for (const ch of text) {
    out += S2T_MAP[ch] || ch;
  }
  return out;
}

export interface SandhiNote {
  spokenPinyin: string;
  rule: string;
}

const THIRD_TONE_VOWELS = /[ǎěǐǒǔǚ]/;
const FOURTH_TONE_VOWELS = /[àèìòùǜ]/;

/**
 * Detects common Mandarin tone sandhi rules for a token or short compound.
 */
export function detectToneSandhi(token: string, lexicalPinyin: string): SandhiNote | null {
  if (!token || !lexicalPinyin) return null;
  const syllables = lexicalPinyin.trim().split(/\s+/);
  if (syllables.length < 2) return null;

  // Rule 1: 不 (bù) before a 4th tone becomes bú (2nd tone)
  if (token.includes('不') && syllables.length >= 2) {
    const buIdx = token.indexOf('不');
    if (buIdx >= 0 && buIdx + 1 < syllables.length) {
      const nextSyl = syllables[buIdx + 1];
      if (FOURTH_TONE_VOWELS.test(nextSyl)) {
        const updated = [...syllables];
        updated[buIdx] = 'bú';
        return {
          spokenPinyin: updated.join(' '),
          rule: '不 tone sandhi: bù shifts to 2nd tone (bú) before a 4th-tone syllable.'
        };
      }
    }
  }

  // Rule 2: 一 (yī) changes tone before 4th tone (yí) or before 1st/2nd/3rd tone (yì)
  if (token.startsWith('一') && syllables.length >= 2) {
    const nextSyl = syllables[1];
    if (FOURTH_TONE_VOWELS.test(nextSyl)) {
      const updated = [...syllables];
      updated[0] = 'yí';
      return {
        spokenPinyin: updated.join(' '),
        rule: '一 tone sandhi: yī shifts to 2nd tone (yí) before a 4th-tone syllable.'
      };
    }
    if (/[āēīōūǖáéíóúǘǎěǐǒǔǚ]/.test(nextSyl)) {
      const updated = [...syllables];
      updated[0] = 'yì';
      return {
        spokenPinyin: updated.join(' '),
        rule: '一 tone sandhi: yī shifts to 4th tone (yì) before 1st, 2nd, or 3rd tones.'
      };
    }
  }

  // Rule 3: Two consecutive 3rd tones -> first becomes 2nd tone
  if (syllables.length === 2 && THIRD_TONE_VOWELS.test(syllables[0]) && THIRD_TONE_VOWELS.test(syllables[1])) {
    const raised = syllables[0]
      .replace('ǎ', 'á')
      .replace('ě', 'é')
      .replace('ǐ', 'í')
      .replace('ǒ', 'ó')
      .replace('ǔ', 'ú')
      .replace('ǚ', 'ǘ');
    return {
      spokenPinyin: `${raised} ${syllables[1]}`,
      rule: '3rd-tone sandhi: the first of two consecutive 3rd tones rises to a 2nd tone in speech.'
    };
  }

  return null;
}

export interface GrammarPatternMatch {
  pattern: string;
  level: string;
  explanation: string;
  matchedText: string;
}

interface PatternRule {
  pattern: string;
  level: string;
  regex: RegExp;
  explanation: string;
}

const GRAMMAR_RULES: PatternRule[] = [
  {
    pattern: '虽然……但是……',
    level: 'HSK 2',
    regex: /虽然.+但是/,
    explanation: 'Expresses concession: "Although [A], [B]..."'
  },
  {
    pattern: '因为……所以……',
    level: 'HSK 2',
    regex: /因为.+所以/,
    explanation: 'Connects cause and effect: "Because [A], therefore [B]."'
  },
  {
    pattern: '如果……(就/也)……',
    level: 'HSK 3',
    regex: /如果.+?(就|也)/,
    explanation: 'Conditional clause: "If [condition], then [outcome]."'
  },
  {
    pattern: '把 + Object + Verb',
    level: 'HSK 3',
    regex: /把[\u4e00-\u9fa5]{1,8}[了过着完好到在给]/,
    explanation: 'Disposal construction emphasizing what happens to a specific object.'
  },
  {
    pattern: '被 + Agent + Verb',
    level: 'HSK 3',
    regex: /被[\u4e00-\u9fa5]{1,6}/,
    explanation: 'Passive voice marker showing the subject is affected by an action.'
  },
  {
    pattern: '太 + Adj + 了',
    level: 'HSK 1',
    regex: /太[\u4e00-\u9fa5]{1,3}了/,
    explanation: 'Exclamative emphasis: "So / extremely [adjective]!"'
  },
  {
    pattern: '觉得 + Topic + 怎么样',
    level: 'HSK 2',
    regex: /觉得.+怎么样/,
    explanation: 'Asks for an opinion: "What do you think of [topic]?"'
  },
  {
    pattern: '不用 + Verb',
    level: 'HSK 2',
    regex: /不用[\u4e00-\u9fa5]{1,4}/,
    explanation: 'Polite negation of necessity: "No need to [verb]."'
  },
  {
    pattern: '有点 + Adj',
    level: 'HSK 2',
    regex: /有点[\u4e00-\u9fa5]{1,3}/,
    explanation: 'Softens an undesirable state: "a bit / somewhat [adjective]."'
  },
  {
    pattern: '一起 + Verb + 吧',
    level: 'HSK 1',
    regex: /一起.+吧/,
    explanation: 'Warm invitation or suggestion: "Let us [verb] together!"'
  },
  {
    pattern: 'V + 不 + V (Choice Question)',
    level: 'HSK 1',
    regex: /([\u4e00-\u9fa5])不\1/,
    explanation: 'Affirmative-negative yes/no question formed by repeating the verb or adjective around 不.'
  },
  {
    pattern: 'V + 一 + V (Tentative Action)',
    level: 'HSK 2',
    regex: /([\u4e00-\u9fa5])一\1/,
    explanation: 'Softens a verb to mean doing something casually or briefly (e.g., 走一走 "take a quick walk").'
  },
  {
    pattern: 'Verb + 一下',
    level: 'HSK 2',
    regex: /[\u4e00-\u9fa5]{1,2}一下/,
    explanation: 'Makes an action sound brief, casual, or polite ("for a moment").'
  },
  {
    pattern: '先……再/然后……',
    level: 'HSK 2',
    regex: /先.+?(再|然后)/,
    explanation: 'Sequences two actions in time: "First [A], then [B]."'
  },
  {
    pattern: '很 + Adj，也很 + Adj',
    level: 'HSK 1',
    regex: /很[\u4e00-\u9fa5]{1,3}[，,]?也很[\u4e00-\u9fa5]{1,3}/,
    explanation: 'Pairs two complementary descriptive qualities naturally using 也.'
  },
  {
    pattern: '已经 + Verb/Adj + 了',
    level: 'HSK 2',
    regex: /已经.+了/,
    explanation: 'Marks a completed state or change that has already occurred ("already").'
  },
  {
    pattern: '每天都 + Verb',
    level: 'HSK 2',
    regex: /每天.+都/,
    explanation: 'Habitual emphasis pairing 每天 ("every day") with 都 ("all/always").'
  }
];

export function detectGrammarPatterns(sentence: string): GrammarPatternMatch[] {
  if (!sentence) return [];
  const matches: GrammarPatternMatch[] = [];

  for (const rule of GRAMMAR_RULES) {
    const match = sentence.match(rule.regex);
    if (match) {
      matches.push({
        pattern: rule.pattern,
        level: rule.level,
        explanation: rule.explanation,
        matchedText: match[0]
      });
    }
  }

  return matches.slice(0, 3);
}
