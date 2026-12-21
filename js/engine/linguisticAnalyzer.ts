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
const FIRST_SECOND_THIRD_VOWELS = /[āēīōūǖáéíóúǘǎěǐǒǔǚ]/;

function raiseThirdToSecond(syllable: string): string {
  return syllable
    .replace('ǎ', 'á')
    .replace('ě', 'é')
    .replace('ǐ', 'í')
    .replace('ǒ', 'ó')
    .replace('ǔ', 'ú')
    .replace('ǚ', 'ǘ');
}

function extractHanziChars(text: string): string[] {
  return Array.from(text).filter((ch) => /[\u4e00-\u9fff]/.test(ch));
}

/**
 * Detects spoken Mandarin tone sandhi rules for a word or compound:
 *  - 不 (bù) -> bú before any 4th-tone syllable
 *  - 一 (yī) -> yí before 4th tone; yì before 1st/2nd/3rd tone (excluding ordinals like 第一 / counting 一二)
 *  - Consecutive 3rd tones (3+3 -> 2+3, 3+3+3 -> 2+2+3)
 */
export function detectToneSandhi(token: string, lexicalPinyin: string): SandhiNote | null {
  if (!token || !lexicalPinyin) return null;
  const rawSyllables = lexicalPinyin.trim().split(/\s+/);
  if (rawSyllables.length < 2) return null;

  const chars = extractHanziChars(token);
  const updated = [...rawSyllables];
  const rules: string[] = [];
  let changed = false;

  // Map Hanzi characters to syllable indices (gracefully handles erhua trailing 'r' syllable)
  const effectiveLen = Math.min(chars.length, updated.length);

  // Rule 1: 不 (bù) before a 4th-tone syllable becomes bú (2nd tone)
  for (let i = 0; i < effectiveLen - 1; i++) {
    if (chars[i] === '不' && /^bù$/i.test(updated[i])) {
      const nextSyl = updated[i + 1];
      if (FOURTH_TONE_VOWELS.test(nextSyl)) {
        updated[i] = 'bú';
        changed = true;
        if (!rules.some((r) => r.startsWith('不 sandhi'))) {
          rules.push('不 sandhi: bù rises to bú before a 4th tone.');
        }
      }
    }
  }

  // Rule 2: 一 (yī) changes before 4th tone (-> yí) or 1st/2nd/3rd tone (-> yì)
  const isOrdinalOrCounting =
    /^(第|初|十|二|三|四|五|六|七|八|九|百|千|万)一/.test(token) ||
    /^一[二三四五六七八九十零]/.test(token);

  if (!isOrdinalOrCounting) {
    for (let i = 0; i < effectiveLen - 1; i++) {
      if (chars[i] === '一' && /^yī$/i.test(updated[i])) {
        const nextSyl = updated[i + 1];
        if (FOURTH_TONE_VOWELS.test(nextSyl)) {
          updated[i] = 'yí';
          changed = true;
          if (!rules.some((r) => r.startsWith('一 sandhi'))) {
            rules.push('一 sandhi: yī rises to yí before a 4th tone.');
          }
        } else if (FIRST_SECOND_THIRD_VOWELS.test(nextSyl)) {
          updated[i] = 'yì';
          changed = true;
          if (!rules.some((r) => r.startsWith('一 sandhi'))) {
            rules.push('一 sandhi: yī falls to yì before a 1st, 2nd, or 3rd tone.');
          }
        }
      }
    }
  }

  // Rule 3: Consecutive 3rd-tone sandhi (3+3 -> 2+3; 3+3+3 -> 2+2+3)
  let thirdRunStart = -1;
  const applyThirdToneRun = (start: number, end: number) => {
    const runLen = end - start;
    if (runLen < 2) return;
    // Standard Mandarin raises all but the final 3rd tone in a 2- or 3-syllable word
    for (let k = start; k < end - 1; k++) {
      const raised = raiseThirdToSecond(updated[k]);
      if (raised !== updated[k]) {
        updated[k] = raised;
        changed = true;
      }
    }
    if (!rules.some((r) => r.startsWith('3rd-tone sandhi'))) {
      rules.push(
        runLen >= 3
          ? '3rd-tone sandhi: consecutive 3rd tones rise to 2nd tone before the final 3rd tone.'
          : '3rd-tone sandhi: the first of two consecutive 3rd tones rises to a 2nd tone in speech.'
      );
    }
  };

  for (let i = 0; i <= updated.length; i++) {
    const isThird = i < updated.length && THIRD_TONE_VOWELS.test(updated[i]);
    if (isThird && thirdRunStart === -1) {
      thirdRunStart = i;
    } else if (!isThird && thirdRunStart !== -1) {
      applyThirdToneRun(thirdRunStart, i);
      thirdRunStart = -1;
    }
  }

  if (!changed) return null;

  return {
    spokenPinyin: updated.join(' '),
    rule: rules.join(' ')
  };
}

export interface GrammarPatternMatch {
  id: string;
  pattern: string;
  level: string;
  formula: string;
  explanation: string;
  matchedText: string;
  exampleZh: string;
  examplePinyin: string;
  exampleEn: string;
}

interface PatternRule {
  id: string;
  pattern: string;
  level: string;
  formula: string;
  regex: RegExp;
  explanation: string;
  exampleZh: string;
  examplePinyin: string;
  exampleEn: string;
  priority?: number;
}

const GRAMMAR_RULES: PatternRule[] = [
  // Conjunctions & Discourse Connectors (Highest specificity first)
  {
    id: 'suiran-danshi',
    pattern: '虽然……但是……',
    level: 'HSK 2',
    formula: '虽然 + Clause A，但是 + Clause B',
    regex: /虽然.+?(但是|可是|不过)/,
    explanation: 'Concessive pairing: "Although [A], [B]..." Mandarin normally uses both halves together.',
    exampleZh: '虽然很累，但是我很开心。',
    examplePinyin: 'suī rán hěn lèi, dàn shì wǒ hěn kāi xīn.',
    exampleEn: 'Although I am tired, I am very happy.',
    priority: 10
  },
  {
    id: 'yinwei-suoyi',
    pattern: '因为……所以……',
    level: 'HSK 2',
    formula: '因为 + Cause，所以 + Result',
    regex: /因为.+?所以/,
    explanation: 'Connects cause and effect clearly: "Because [A], therefore [B]."',
    exampleZh: '因为下雨了，所以我们没去公园。',
    examplePinyin: 'yīn wèi xià yǔ le, suǒ yǐ wǒ men méi qù gōng yuán.',
    exampleEn: 'Because it rained, we did not go to the park.',
    priority: 10
  },
  {
    id: 'ruguo-jiu',
    pattern: '如果……就……',
    level: 'HSK 3',
    formula: '如果 + Condition，就/也 + Outcome',
    regex: /(如果|要是|假如).+?(就|也|那|的话)/,
    explanation: 'Conditional clause stating a hypothetical situation and its consequence.',
    exampleZh: '如果明天有空，我就去看你。',
    examplePinyin: 'rú guǒ míng tiān yǒu kòng, wǒ jiù qù kàn nǐ.',
    exampleEn: 'If I am free tomorrow, I will go see you.',
    priority: 10
  },
  {
    id: 'budan-erqie',
    pattern: '不但/不仅……而且/还……',
    level: 'HSK 3',
    formula: '不但/不仅 + A，而且/还 + B',
    regex: /(不但|不仅).+?(而且|还|也)/,
    explanation: 'Progressive addition: "Not only [A], but also [B]."',
    exampleZh: '这家店不仅便宜，而且很好吃。',
    examplePinyin: 'zhè jiā diàn bù jǐn pián yi, ér qiě hěn hǎo chī.',
    exampleEn: 'This shop is not only affordable, but also delicious.',
    priority: 10
  },
  {
    id: 'zhiyou-cai',
    pattern: '只有……才……',
    level: 'HSK 4',
    formula: '只有 + Necessary Condition，才 + Result',
    regex: /只有.+?才/,
    explanation: 'Expresses the sole necessary condition: "Only if [A], then [B]."',
    exampleZh: '只有多练习，才能说得流利。',
    examplePinyin: 'zhǐ yǒu duō liàn xí, cái néng shuō de liú lì.',
    exampleEn: 'Only by practicing more can you speak fluently.',
    priority: 10
  },
  {
    id: 'zhiyao-jiu',
    pattern: '只要……就……',
    level: 'HSK 4',
    formula: '只要 + Sufficient Condition，就 + Result',
    regex: /只要.+?就/,
    explanation: 'Sufficient condition: "As long as [A], then [B]."',
    exampleZh: '只要你努力，就一定能成功。',
    examplePinyin: 'zhǐ yào nǐ nǔ lì, jiù yí dìng néng chéng gōng.',
    exampleEn: 'As long as you work hard, you will surely succeed.',
    priority: 10
  },
  {
    id: 'buguan-dou',
    pattern: '不管/无论……都/也……',
    level: 'HSK 4',
    formula: '不管/无论 + Any Case，都/也 + Unchanged Outcome',
    regex: /(不管|无论).+?(都|也)/,
    explanation: 'Unconditional statement: "No matter [what/how], [outcome still holds]."',
    exampleZh: '不管天气怎么样，我们都出发。',
    examplePinyin: 'bù guǎn tiān qì zěn me yàng, wǒ men dōu chū fā.',
    exampleEn: 'No matter what the weather is like, we are setting off.',
    priority: 10
  },
  {
    id: 'chule-yiwai',
    pattern: '除了……(以外)',
    level: 'HSK 3',
    formula: '除了 + X (以外)，还/都 + Clause',
    regex: /除了.+?(以外|之外|还|都|也)/,
    explanation: 'Means "besides X (also...)" with 还/也, or "except X (all...)" with 都.',
    exampleZh: '除了中文以外，她还会说日语。',
    examplePinyin: 'chú le zhōng wén yǐ wài, tā hái huì shuō rì yǔ.',
    exampleEn: 'Besides Chinese, she can also speak Japanese.',
    priority: 9
  },
  {
    id: 'yi-jiu',
    pattern: '一……就……',
    level: 'HSK 3',
    formula: 'Subject + 一 + Action A，就 + Action B',
    regex: /一[\u4e00-\u9fa5]{1,8}就/,
    explanation: 'Immediate sequence: "As soon as [A] happens, [B] happens immediately."',
    exampleZh: '我一到家就给你打电话。',
    examplePinyin: 'wǒ yí dào jiā jiù gěi nǐ dǎ diàn huà.',
    exampleEn: 'As soon as I get home, I will call you.',
    priority: 9
  },
  {
    id: 'yue-yue',
    pattern: '越……越……',
    level: 'HSK 3',
    formula: '越 + A + 越 + B (or 越来越 + Adj)',
    regex: /越[\u4e00-\u9fa5]{1,5}越[\u4e00-\u9fa5]{1,4}/,
    explanation: 'Parallel progression: "The more [A], the more [B]" or "more and more [Adj]."',
    exampleZh: '天气越来越冷了。',
    examplePinyin: 'tiān qì yuè lái yuè lěng le.',
    exampleEn: 'The weather is getting colder and colder.',
    priority: 9
  },
  {
    id: 'yibian-yibian',
    pattern: '一边……一边……',
    level: 'HSK 3',
    formula: '一边 + Verb 1，一边 + Verb 2',
    regex: /一边.+?一边/,
    explanation: 'Two simultaneous actions performed at the same time.',
    exampleZh: '他喜欢一边喝茶一边看书。',
    examplePinyin: 'tā xǐ huan yì biān hē chá yì biān kàn shū.',
    exampleEn: 'He likes to drink tea while reading.',
    priority: 9
  },
  {
    id: 'xian-zai',
    pattern: '先……再/然后……',
    level: 'HSK 2',
    formula: '先 + Action 1，再/然后 + Action 2',
    regex: /先.+?(再|然后)/,
    explanation: 'Sequences two actions clearly in time: "First [A], then [B]."',
    exampleZh: '我们先吃饭，然后再去看电影。',
    examplePinyin: 'wǒ men xiān chī fàn, rán hòu zài qù kàn diàn yǐng.',
    exampleEn: 'Let us eat first, and then go watch a movie.',
    priority: 9
  },
  {
    id: 'ji-you',
    pattern: '既……又……',
    level: 'HSK 4',
    formula: '既 + Quality A + 又 + Quality B',
    regex: /既.+?(又|也)/,
    explanation: 'Combines two equal qualities or actions: "both [A] and [B]."',
    exampleZh: '这件衣服既舒服又好看。',
    examplePinyin: 'zhè jiàn yī fu jì shū fu yòu hǎo kàn.',
    exampleEn: 'This piece of clothing is both comfortable and stylish.',
    priority: 9
  },
  {
    id: 'lian-dou',
    pattern: '连……都/也……',
    level: 'HSK 4',
    formula: '连 + Extreme Example + 都/也 + Verb',
    regex: /连[\u4e00-\u9fa5]{1,8}(都|也)/,
    explanation: 'Emphasizes an extreme case: "Even [X]..."',
    exampleZh: '他忙得连午饭都没时间吃。',
    examplePinyin: 'tā máng de lián wǔ fàn dōu méi shí jiān chī.',
    exampleEn: 'He is so busy that he does not even have time for lunch.',
    priority: 9
  },
  {
    id: 'nandao-ma',
    pattern: '难道……(吗)',
    level: 'HSK 4',
    formula: '难道 + Rhetorical Statement (+ 吗)?',
    regex: /难道.+?[吗？?]?/,
    explanation: 'Rhetorical emphasis expressing disbelief: "Could it really be that...?"',
    exampleZh: '难道你忘了吗？',
    examplePinyin: 'nán dào nǐ wàng le ma?',
    exampleEn: 'Could it be that you actually forgot?',
    priority: 9
  },
  // Disposal, Passive, Comparison & Emphasis
  {
    id: 'ba-disposal',
    pattern: '把 + Object + Verb',
    level: 'HSK 3',
    formula: 'Subject + 把 + Object + Verb + Result',
    regex: /把[\u4e00-\u9fa5]{1,10}[了过着完好到在给成出去来开掉]/,
    explanation: 'Disposal structure highlighting how a verb changes, moves, or finishes a specific object.',
    exampleZh: '请把窗户打开。',
    examplePinyin: 'qǐng bǎ chuāng hu dǎ kāi.',
    exampleEn: 'Please open the window.',
    priority: 9
  },
  {
    id: 'bei-passive',
    pattern: '被/叫/让 + Passive',
    level: 'HSK 3',
    formula: 'Patient + 被 (+ Agent) + Verb + Result',
    regex: /被[\u4e00-\u9fa5]{1,8}/,
    explanation: 'Passive voice marker showing the subject receives or is affected by an action.',
    exampleZh: '我的自行车被人借走了。',
    examplePinyin: 'wǒ de zì xíng chē bèi rén jiè zǒu le.',
    exampleEn: 'My bicycle was borrowed by someone.',
    priority: 9
  },
  {
    id: 'shi-de-focus',
    pattern: '是……的 (Emphasis)',
    level: 'HSK 2',
    formula: 'Subject + 是 + [Time / Place / Manner] + Verb + 的',
    regex: /是[\u4e00-\u9fa5]{2,12}的(?=[。！？，,.!?]?$|\s)/,
    explanation: 'Focuses attention on when, where, how, or by whom a past action happened.',
    exampleZh: '我是坐地铁来的。',
    examplePinyin: 'wǒ shì zuò dì tiě lái de.',
    exampleEn: 'I came by subway (emphasizing how I came).',
    priority: 8
  },
  {
    id: 'gen-yiyang',
    pattern: '跟/和……一样',
    level: 'HSK 3',
    formula: 'A + 跟/和 + B + (不)一样 (+ Adj)',
    regex: /(跟|和)[\u4e00-\u9fa5]{1,8}(不)?一样/,
    explanation: 'Equative comparison: "[A] is the same as (or different from) [B]."',
    exampleZh: '今天跟昨天一样热。',
    examplePinyin: 'jīn tiān gēn zuó tiān yí yàng rè.',
    exampleEn: 'Today is just as hot as yesterday.',
    priority: 8
  },
  {
    id: 'bi-compare',
    pattern: 'A 比 B + Adj',
    level: 'HSK 2',
    formula: 'A + 比 + B + Adjective (+ 一点儿 / 得多)',
    regex: /[\u4e00-\u9fa5]{1,4}比[\u4e00-\u9fa5]{1,6}(更|还|多|少|大|小|好|快|慢|高|低|长|短|早|晚|贵|便宜|远|近|难|容易|冷|热)/,
    explanation: 'Comparative structure stating that A surpasses B in a specific quality.',
    exampleZh: '北京的冬天比上海冷得多。',
    examplePinyin: 'běi jīng de dōng tiān bǐ shàng hǎi lěng de duō.',
    exampleEn: 'Winter in Beijing is much colder than in Shanghai.',
    priority: 8
  },
  // Complements (Potential, Degree, Directional, Resultative)
  {
    id: 'potential-complement',
    pattern: 'Verb + 得/不 + Complement (Potential)',
    level: 'HSK 3',
    formula: 'Verb + 得 (can) / 不 (cannot) + 了/动/起/住/到/见/懂/完/下',
    regex: /[\u4e00-\u9fa5][得不](了|动|起|住|到|见|懂|完|下|过|开|着)/,
    explanation: 'Potential complement expressing whether an action is physically or practically achievable.',
    exampleZh: '这么多菜，我们吃不完。',
    examplePinyin: 'zhè me duō cài, wǒ men chī bù wán.',
    exampleEn: 'There is so much food—we cannot finish eating it.',
    priority: 8
  },
  {
    id: 'degree-de',
    pattern: 'Verb + 得 + Adj (Degree Complement)',
    level: 'HSK 2',
    formula: 'Verb + 得 + 很 / 太 / 非常 + Adj',
    regex: /[\u4e00-\u9fa5]得(很|太|非常|特别|真|不|好|快|慢|早|晚|清楚|流利|不错)/,
    explanation: 'Describes how well or to what degree an action is performed using structural particle 得 (de).',
    exampleZh: '她说汉语说得很流利。',
    examplePinyin: 'tā shuō hàn yǔ shuō de hěn liú lì.',
    exampleEn: 'She speaks Chinese very fluently.',
    priority: 8
  },
  {
    id: 'directional-compound',
    pattern: 'Verb + 进去/出来/回来/上去/下来',
    level: 'HSK 2',
    formula: 'Verb + Direction (进/出/回/上/下/过/起) + 来/去',
    regex: /[\u4e00-\u9fa5]?(进去|进来|出去|出来|回去|回来|上去|上来|下去|下来|过去|过来|起来)/,
    explanation: 'Compound directional complement indicating movement toward (来) or away from (去) the speaker.',
    exampleZh: '我们大家进去歇息一会儿吧。',
    examplePinyin: 'wǒ men dà jiā jìn qù xiē xi yí huì r ba.',
    exampleEn: 'Let us all go inside and rest for a while.',
    priority: 7
  },
  {
    id: 'resultative-complement',
    pattern: 'Verb + 完/好/到/懂/见/清楚 (Result)',
    level: 'HSK 2',
    formula: 'Action Verb + Result (完/好/到/懂/见/错/明白/清楚)',
    regex: /(看|听|写|做|吃|喝|买|找|学|读|说|想|拿|放|订|准备|完成)(完|好|到|懂|见|错|明白|清楚)/,
    explanation: 'Resultative complement attaching the achieved outcome directly onto the action verb.',
    exampleZh: '我听懂你的意思了。',
    examplePinyin: 'wǒ tīng dǒng nǐ de yì si le.',
    exampleEn: 'I understood what you meant.',
    priority: 7
  },
  // Aspect & Time Markers
  {
    id: 'zhengzai-ne',
    pattern: '正在/在 + Verb (+ 呢)',
    level: 'HSK 2',
    formula: 'Subject + 正在/在 + Verb (+ 呢)',
    regex: /(正在|正)[\u4e00-\u9fa5]{1,8}(呢)?/,
    explanation: 'Progressive aspect indicating an action currently underway ("in the middle of doing").',
    exampleZh: '他正在厨房做晚饭呢。',
    examplePinyin: 'tā zhèng zài chú fáng zuò wǎn fàn ne.',
    exampleEn: 'He is cooking dinner in the kitchen right now.',
    priority: 8
  },
  {
    id: 'kuaiyao-le',
    pattern: '快(要)/就要……了',
    level: 'HSK 2',
    formula: '快(要) / 就要 + Event + 了',
    regex: /(快要|就要|快)[\u4e00-\u9fa5]{1,6}了/,
    explanation: 'Imminent future: indicates something is about to happen very soon.',
    exampleZh: '火车快要开了，快点走吧！',
    examplePinyin: 'huǒ chē kuài yào kāi le, kuài diǎn zǒu ba!',
    exampleEn: 'The train is about to depart—let us hurry!',
    priority: 8
  },
  {
    id: 'yijing-le',
    pattern: '已经 + Verb/Adj + 了',
    level: 'HSK 2',
    formula: 'Subject + 已经 + Predicate + 了',
    regex: /已经.+?了/,
    explanation: 'Marks a completed action or established new state ("already").',
    exampleZh: '我已经把门票买好了。',
    examplePinyin: 'wǒ yǐ jīng bǎ mén piào mǎi hǎo le.',
    exampleEn: 'I have already bought the tickets.',
    priority: 8
  },
  {
    id: 'verb-guo',
    pattern: 'Verb + 过 (Experiential Aspect)',
    level: 'HSK 2',
    formula: 'Subject + (没) + Verb + 过 + Object',
    regex: /[\u4e00-\u9fa5](过)(去|来|这|那|一|很|不|吗|了|的|山|海|人|饭|茶|影|书|话|事|地)/,
    explanation: 'Experiential aspect particle 过 (guò) indicating past life experience ("have ever done").',
    exampleZh: '你去过成都吗？',
    examplePinyin: 'nǐ qù guo chéng dū ma?',
    exampleEn: 'Have you ever been to Chengdu?',
    priority: 6
  },
  {
    id: 'verb-zhe',
    pattern: 'Verb + 着 (Continuous State)',
    level: 'HSK 2',
    formula: 'Verb + 着 (+ Object / Verb 2)',
    regex: /(站|坐|躺|拿|带|穿|开|关|挂|放|看|听|笑|哭|等|背|抱|握|藏)着/,
    explanation: 'Durative aspect particle 着 (zhe) describing an ongoing posture, state, or accompanying manner.',
    exampleZh: '门开着，请进吧。',
    examplePinyin: 'mén kāi zhe, qǐng jìn ba.',
    exampleEn: 'The door is open—please come in.',
    priority: 7
  },
  {
    id: 'ganggang',
    pattern: '刚(刚) + Verb',
    level: 'HSK 3',
    formula: 'Subject + 刚(刚) + Action',
    regex: /刚(刚)?[\u4e00-\u9fa5]{1,6}/,
    explanation: 'Adverb indicating an action occurred just moments ago ("just now").',
    exampleZh: '我刚刚下班回家。',
    examplePinyin: 'wǒ gāng gāng xià bān huí jiā.',
    exampleEn: 'I just got off work and came home.',
    priority: 6
  },
  // Questions, Modals, Reduplication & Exclamations
  {
    id: 'v-bu-v',
    pattern: 'V + 不 + V (Choice Question)',
    level: 'HSK 1',
    formula: 'Verb/Adj + 不 + Verb/Adj?',
    regex: /([\u4e00-\u9fa5])不\1/,
    explanation: 'Affirmative-negative yes/no question formed by repeating the verb or adjective around 不.',
    exampleZh: '你今天忙不忙？',
    examplePinyin: 'nǐ jīn tiān máng bù máng?',
    exampleEn: 'Are you busy today?',
    priority: 9
  },
  {
    id: 'v-yi-v',
    pattern: 'V + 一 + V (Tentative Action)',
    level: 'HSK 2',
    formula: 'Verb + 一 + Verb',
    regex: /([\u4e00-\u9fa5])一\1/,
    explanation: 'Softens a verb to mean doing something briefly, casually, or giving it a try.',
    exampleZh: '去公园走一走吧。',
    examplePinyin: 'qù gōng yuán zǒu yì zǒu ba.',
    exampleEn: 'Let us take a casual stroll in the park.',
    priority: 9
  },
  {
    id: 'verb-yixia',
    pattern: 'Verb + 一下 / 一会儿',
    level: 'HSK 2',
    formula: 'Verb + 一下 (briefly) / 一会儿 (for a while)',
    regex: /[\u4e00-\u9fa5]{1,2}(一下|一会儿|一会)/,
    explanation: 'Makes a request or action sound brief, polite, and relaxed.',
    exampleZh: '请等我一下。',
    examplePinyin: 'qǐng děng wǒ yí xià.',
    exampleEn: 'Please wait a moment for me.',
    priority: 8
  },
  {
    id: 'tai-le',
    pattern: '太 + Adj + 了',
    level: 'HSK 1',
    formula: '太 + Adjective + 了',
    regex: /太[\u4e00-\u9fa5]{1,3}了/,
    explanation: 'Exclamative emphasis: "So / extremely [adjective]!" or "too [adjective]!"',
    exampleZh: '这个主意太棒了！',
    examplePinyin: 'zhè ge zhǔ yi tài bàng le!',
    exampleEn: 'This idea is awesome!',
    priority: 8
  },
  {
    id: 'haishi-choice',
    pattern: 'A 还是 B (Choice Question)',
    level: 'HSK 2',
    formula: 'Option A + 还是 + Option B?',
    regex: /[\u4e00-\u9fa5]{1,6}还是[\u4e00-\u9fa5]{1,6}/,
    explanation: 'Used in questions ("A or B?") or to express preference ("had better / still prefer").',
    exampleZh: '你想喝茶还是喝咖啡？',
    examplePinyin: 'nǐ xiǎng hē chá hái shì hē kā fēi?',
    exampleEn: 'Would you like tea or coffee?',
    priority: 8
  },
  {
    id: 'juede-zenmeyang',
    pattern: '觉得 + Topic + 怎么样',
    level: 'HSK 2',
    formula: '你觉得 + Topic + 怎么样?',
    regex: /觉得.+?怎么样/,
    explanation: 'Asks for someone’s impression or opinion: "What do you think of [topic]?"',
    exampleZh: '你觉得这部电影怎么样？',
    examplePinyin: 'nǐ jué de zhè bù diàn yǐng zěn me yàng?',
    exampleEn: 'What do you think of this movie?',
    priority: 9
  },
  {
    id: 'buyong-verb',
    pattern: '不用 + Verb',
    level: 'HSK 2',
    formula: '不用 + Action',
    regex: /不用[\u4e00-\u9fa5]{1,5}/,
    explanation: 'Polite negation of necessity: "No need to [verb]."',
    exampleZh: '不用客气，随便坐吧。',
    examplePinyin: 'bú yòng kè qi, suí biàn zuò ba.',
    exampleEn: 'No need to be polite—make yourself comfortable.',
    priority: 8
  },
  {
    id: 'bie-buyao',
    pattern: '别 / 不要 + Verb (Imperative)',
    level: 'HSK 2',
    formula: '别 / 不要 + Action (+ 了)',
    regex: /(别|不要)[\u4e00-\u9fa5]{1,5}/,
    explanation: 'Negative imperative advising or warning someone not to do something ("don’t...").',
    exampleZh: '别着急，慢慢说。',
    examplePinyin: 'bié zháo jí, màn màn shuō.',
    exampleEn: 'Do not worry—speak slowly.',
    priority: 7
  },
  {
    id: 'youdian-adj',
    pattern: '有点(儿) + Adj',
    level: 'HSK 2',
    formula: '有点(儿) + Adjective',
    regex: /有点(儿)?[\u4e00-\u9fa5]{1,3}/,
    explanation: 'Softens an undesirable or unexpected quality: "a bit / somewhat [adj]."',
    exampleZh: '我今天有点累。',
    examplePinyin: 'wǒ jīn tiān yǒu diǎn lèi.',
    exampleEn: 'I am a little tired today.',
    priority: 8
  },
  {
    id: 'yiqi-ba',
    pattern: '一起 + Verb (+ 吧)',
    level: 'HSK 1',
    formula: '我们 + 一起 + Verb + 吧',
    regex: /一起[\u4e00-\u9fa5]{1,8}/,
    explanation: 'Warm invitation or shared plan: "together / let us [verb] together."',
    exampleZh: '我们一起去吃饭吧！',
    examplePinyin: 'wǒ men yì qǐ qù chī fàn ba!',
    exampleEn: 'Let us go eat together!',
    priority: 7
  },
  {
    id: 'duo-adj',
    pattern: '多(么) + Adj',
    level: 'HSK 3',
    formula: '多(么) + Adjective (+ 啊/呀)!',
    regex: /多(么)?(好|大|美|漂亮|远|高|快|冷|热|累|难|棒|幸福|可怜|厉害)/,
    explanation: 'Exclamatory degree adverb: "How [adjective]!"',
    exampleZh: '这里的风景多美啊！',
    examplePinyin: 'zhè lǐ de fēng jǐng duō měi a!',
    exampleEn: 'How beautiful the scenery is here!',
    priority: 7
  },
  {
    id: 'jingran',
    pattern: '竟然 / 居然 (Unexpectedly)',
    level: 'HSK 4',
    formula: 'Subject + 竟然/居然 + Surprising Fact',
    regex: /(竟然|居然)[\u4e00-\u9fa5]{1,8}/,
    explanation: 'Expresses surprise that something unexpected actually happened ("actually / surprisingly").',
    exampleZh: '他竟然一个人把工作做完了。',
    examplePinyin: 'tā jìng rán yí gè rén bǎ gōng zuò zuò wán le.',
    exampleEn: 'He surprisingly finished the whole job by himself.',
    priority: 8
  },
  {
    id: 'zuihao-verb',
    pattern: '最好 + Verb',
    level: 'HSK 3',
    formula: 'Subject + 最好 + Recommendation',
    regex: /最好[\u4e00-\u9fa5]{1,6}/,
    explanation: 'Gives practical advice: "had better / it is best to..."',
    exampleZh: '出门前最好带把伞。',
    examplePinyin: 'chū mén qián zuì hǎo dài bǎ sǎn.',
    exampleEn: 'You had better bring an umbrella before heading out.',
    priority: 7
  },
  {
    id: 'yinggai-bixu',
    pattern: '应该 / 必须 / 得 (Obligation)',
    level: 'HSK 2',
    formula: 'Subject + 应该 / 必须 + Verb',
    regex: /(应该|必须|一定得)[\u4e00-\u9fa5]{1,6}/,
    explanation: 'Modal verbs expressing duty, necessity, or logical expectation ("should / must").',
    exampleZh: '我们应该早点出发。',
    examplePinyin: 'wǒ men yīng gāi zǎo diǎn chū fā.',
    exampleEn: 'We should set off a little earlier.',
    priority: 6
  },
  {
    id: 'mei-dou',
    pattern: '每……都……',
    level: 'HSK 2',
    formula: '每 + Unit + 都 + Verb',
    regex: /每[\u4e00-\u9fa5]{1,5}都/,
    explanation: 'Universal quantifier pairing 每 ("every") with 都 ("all") before the predicate.',
    exampleZh: '他每天早上都跑步。',
    examplePinyin: 'tā měi tiān zǎo shang dōu pǎo bù.',
    exampleEn: 'He goes jogging every single morning.',
    priority: 8
  },
  {
    id: 'hen-ye-hen',
    pattern: '很 + Adj，也很 + Adj',
    level: 'HSK 1',
    formula: '很 + Adj 1，也很 + Adj 2',
    regex: /很[\u4e00-\u9fa5]{1,3}[，,]?也很[\u4e00-\u9fa5]{1,3}/,
    explanation: 'Pairs two complementary descriptive qualities naturally using 也.',
    exampleZh: '房间很大，也很安静。',
    examplePinyin: 'fáng jiān hěn dà, yě hěn ān jìng.',
    exampleEn: 'The room is spacious and also very quiet.',
    priority: 8
  },
  {
    id: 'zenme-question',
    pattern: '怎么 + Verb (How / Why)',
    level: 'HSK 1',
    formula: '怎么 + Action (how to) / 怎么 + Event (why/how come)',
    regex: /怎么[\u4e00-\u9fa5]{1,6}/,
    explanation: 'Asks either manner ("how do you...") or surprised cause ("how come / why...").',
    exampleZh: '请问去地铁站怎么走？',
    examplePinyin: 'qǐng wèn qù dì tiě zhàn zěn me zǒu?',
    exampleEn: 'Excuse me, how do I walk to the subway station?',
    priority: 5
  },
  {
    id: 'weishm-question',
    pattern: '为什么 (Asking Why)',
    level: 'HSK 2',
    formula: 'Subject + 为什么 + Verb?',
    regex: /为什么[\u4e00-\u9fa5]{1,6}/,
    explanation: 'Directly asks the reason or motive behind an action or situation.',
    exampleZh: '你为什么今天这么高兴？',
    examplePinyin: 'nǐ wèi shén me jīn tiān zhè me gāo xìng?',
    exampleEn: 'Why are you so happy today?',
    priority: 6
  },
  {
    id: 'modal-neng-keyi',
    pattern: '能 / 可以 / 会 (Ability & Permission)',
    level: 'HSK 1',
    formula: 'Subject + 能/可以/会 + Verb',
    regex: /(可以|不能|不会|能够|能)[\u4e00-\u9fa5]{1,5}/,
    explanation: '会 signals a learned skill, 能 signals physical/situational possibility, and 可以 signals permission.',
    exampleZh: '这里可以拍照吗？',
    examplePinyin: 'zhè lǐ kě yǐ pāi zhào ma?',
    exampleEn: 'May I take photos here?',
    priority: 4
  },
  {
    id: 'you-meiyou',
    pattern: '没(有) + Verb/Noun',
    level: 'HSK 1',
    formula: 'Subject + 没(有) + Past Action / Possession',
    regex: /没(有)?[\u4e00-\u9fa5]{1,5}/,
    explanation: 'Negates possession ("do not have") or past/completed actions ("did not").',
    exampleZh: '我昨天没看到他。',
    examplePinyin: 'wǒ zuó tiān méi kàn dào tā.',
    exampleEn: 'I did not see him yesterday.',
    priority: 3
  },
  {
    id: 'sentence-ba',
    pattern: 'Clause + 吧 (Suggestion / Softener)',
    level: 'HSK 1',
    formula: 'Statement / Proposal + 吧',
    regex: /[\u4e00-\u9fa5]{2,12}吧(?=[。！？!?\s]?$)/,
    explanation: 'Sentence-final particle 吧 (ba) turns a line into a friendly suggestion or seeks gentle confirmation.',
    exampleZh: '我们休息一会儿吧。',
    examplePinyin: 'wǒ men xiū xi yí huì r ba.',
    exampleEn: 'Let us take a short break, okay?',
    priority: 4
  },
  {
    id: 'sentence-ma',
    pattern: 'Statement + 吗 (Yes/No Question)',
    level: 'HSK 1',
    formula: 'Declarative Statement + 吗?',
    regex: /[\u4e00-\u9fa5]{2,12}吗(?=[？?\s]?$)/,
    explanation: 'Turns any statement into a yes/no question without changing Mandarin word order.',
    exampleZh: '你准备好了吗？',
    examplePinyin: 'nǐ zhǔn bèi hǎo le ma?',
    exampleEn: 'Are you ready?',
    priority: 3
  },
  {
    id: 'sentence-ne',
    pattern: 'Topic + 呢 (Follow-up / Ongoing)',
    level: 'HSK 1',
    formula: 'Noun + 呢? ("What about...?") or Clause + 呢',
    regex: /[\u4e00-\u9fa5]{2,12}呢(?=[？?!！。\s]?$)/,
    explanation: 'Bounces a question back ("what about X?"), asks where something is, or softens an ongoing fact.',
    exampleZh: '我很好，你呢？',
    examplePinyin: 'wǒ hěn hǎo, nǐ ne?',
    exampleEn: 'I am doing well—and you?',
    priority: 4
  },
  {
    id: 'change-of-state-le',
    pattern: 'Clause + 了 (Change of State / Completion)',
    level: 'HSK 1',
    formula: 'Predicate + 了 (new situation or completed event)',
    regex: /[\u4e00-\u9fa5]{2,10}了(?=[。！？!?\s]?$)/,
    explanation: 'Sentence-final 了 signals a new state of affairs or an update relevant to the present moment.',
    exampleZh: '下雨了，快回家吧。',
    examplePinyin: 'xià yǔ le, kuài huí jiā ba.',
    exampleEn: 'It has started raining—hurry home.',
    priority: 2
  }
];

export function detectGrammarPatterns(sentence: string, limit = 4): GrammarPatternMatch[] {
  if (!sentence) return [];
  const scored: Array<{ priority: number; match: GrammarPatternMatch }> = [];

  for (const rule of GRAMMAR_RULES) {
    const match = sentence.match(rule.regex);
    if (match) {
      scored.push({
        priority: rule.priority ?? 5,
        match: {
          id: rule.id,
          pattern: rule.pattern,
          level: rule.level,
          formula: rule.formula,
          explanation: rule.explanation,
          matchedText: match[0],
          exampleZh: rule.exampleZh,
          examplePinyin: rule.examplePinyin,
          exampleEn: rule.exampleEn
        }
      });
    }
  }

  scored.sort((a, b) => b.priority - a.priority);
  return scored.slice(0, limit).map((s) => s.match);
}

/**
 * Scans a lesson's subtitles to find other lines demonstrating the same grammar structure.
 */
export function findSubtitlesMatchingPattern<T extends { id: number; text: string }>(
  patternId: string,
  subtitles: T[],
  excludeId?: number,
  limit = 3
): T[] {
  const rule = GRAMMAR_RULES.find((r) => r.id === patternId);
  if (!rule || subtitles.length === 0) return [];
  const results: T[] = [];
  for (let i = 0; i < subtitles.length; i++) {
    const sub = subtitles[i];
    if (excludeId !== undefined && sub.id === excludeId) continue;
    if (rule.regex.test(sub.text)) {
      results.push(sub);
      if (results.length >= limit) break;
    }
  }
  return results;
}

