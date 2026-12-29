/**
 * PURPOSE: Phase 49 — Pure Offline Hanzi Radical + Stroke-Count Lookup & Stroke-Vector Handwriting Engine (Zero DOM).
 * WHY THIS EXISTS: Enables learners to look up any unfamiliar Hanzi inside Word Study without
 *                  knowing its pinyin—either by drawing strokes on a canvas or filtering by
 *                  Kangxi radical and stroke count—deterministically and 100% offline.
 */

import { getAllAnalyzedCharacters } from './characterBreakdown.ts';
import { resolveTokenHskLevel } from './hskBands.ts';
import { isHanziChar } from './sharedUtils.ts';

export type StrokePoint = [number, number];
export type StrokePolyline = StrokePoint[];

export interface RadicalInfo {
  radical: string;
  meaning: string;
  strokeCount: number;
  variants?: string[];
}

export interface RadicalGroup {
  strokeCount: number;
  label: string;
  radicals: Array<RadicalInfo & { charCount: number }>;
}

export interface RadicalCharEntry {
  char: string;
  radical: string;
  strokesCount: number;
  hsk?: number;
}

export interface RadicalLookupQuery {
  radical: string;
  totalStrokes?: number | null;
  additionalStrokes?: number | null;
  limit?: number;
}

export interface RadicalLookupResult {
  radical: RadicalInfo | null;
  availableStrokeCounts: number[];
  candidates: RadicalCharEntry[];
}

export interface HandwritingCandidate {
  char: string;
  score: number;
  strokesCount: number;
  radical: string;
  hsk?: number;
}

export interface HandwritingMatchOptions {
  limit?: number;
  strokeTolerance?: number;
}

export interface ExternalStrokeTemplate {
  char: string;
  /** Make-Me-a-Hanzi medians in 1024x1024 Y-up space (top=900, bottom=-124) OR normalized [0..1] Y-down */
  medians: StrokePolyline[];
  coordinateSpace?: 'mmah-yup' | 'unit-ydown';
}

// ============================================================================
// 1. Core Kangxi Radical Catalog (Grouped by Radical Stroke Count)
// ============================================================================

export const RADICAL_CATALOG: readonly RadicalInfo[] = [
  // 1 stroke
  { radical: '一', meaning: 'one', strokeCount: 1 },
  { radical: '丨', meaning: 'line', strokeCount: 1 },
  { radical: '丶', meaning: 'dot', strokeCount: 1 },
  { radical: '乙', meaning: 'curve', strokeCount: 1 },
  // 2 strokes
  { radical: '人', meaning: 'person', strokeCount: 2, variants: ['亻'] },
  { radical: '亻', meaning: 'person (left)', strokeCount: 2, variants: ['人'] },
  { radical: '儿', meaning: 'legs', strokeCount: 2 },
  { radical: '八', meaning: 'eight / split', strokeCount: 2 },
  { radical: '冫', meaning: 'ice', strokeCount: 2 },
  { radical: '刂', meaning: 'knife', strokeCount: 2, variants: ['刀'] },
  { radical: '力', meaning: 'power', strokeCount: 2 },
  { radical: '十', meaning: 'ten', strokeCount: 2 },
  { radical: '又', meaning: 'again / hand', strokeCount: 2 },
  { radical: '讠', meaning: 'speech', strokeCount: 2, variants: ['言'] },
  { radical: '阝', meaning: 'hill / city', strokeCount: 2 },
  // 3 strokes
  { radical: '口', meaning: 'mouth', strokeCount: 3 },
  { radical: '囗', meaning: 'enclosure', strokeCount: 3 },
  { radical: '土', meaning: 'earth', strokeCount: 3 },
  { radical: '大', meaning: 'big', strokeCount: 3 },
  { radical: '女', meaning: 'woman', strokeCount: 3 },
  { radical: '子', meaning: 'child', strokeCount: 3 },
  { radical: '宀', meaning: 'roof', strokeCount: 3 },
  { radical: '寸', meaning: 'inch', strokeCount: 3 },
  { radical: '小', meaning: 'small', strokeCount: 3 },
  { radical: '山', meaning: 'mountain', strokeCount: 3 },
  { radical: '工', meaning: 'work', strokeCount: 3 },
  { radical: '广', meaning: 'shelter', strokeCount: 3 },
  { radical: '门', meaning: 'door', strokeCount: 3 },
  { radical: '辶', meaning: 'walk / road', strokeCount: 3 },
  { radical: '氵', meaning: 'water (3-drop)', strokeCount: 3, variants: ['水'] },
  { radical: '扌', meaning: 'hand (left)', strokeCount: 3, variants: ['手'] },
  { radical: '忄', meaning: 'heart (left)', strokeCount: 3, variants: ['心'] },
  { radical: '艹', meaning: 'grass / plant', strokeCount: 3 },
  { radical: '纟', meaning: 'silk', strokeCount: 3 },
  { radical: '马', meaning: 'horse', strokeCount: 3 },
  // 4 strokes
  { radical: '心', meaning: 'heart / mind', strokeCount: 4, variants: ['忄'] },
  { radical: '戈', meaning: 'weapon', strokeCount: 4 },
  { radical: '户', meaning: 'door / house', strokeCount: 4 },
  { radical: '手', meaning: 'hand', strokeCount: 4, variants: ['扌'] },
  { radical: '文', meaning: 'script', strokeCount: 4 },
  { radical: '日', meaning: 'sun / day', strokeCount: 4 },
  { radical: '月', meaning: 'moon / body', strokeCount: 4 },
  { radical: '木', meaning: 'tree / wood', strokeCount: 4 },
  { radical: '欠', meaning: 'yawn / exhale', strokeCount: 4 },
  { radical: '水', meaning: 'water', strokeCount: 4, variants: ['氵'] },
  { radical: '火', meaning: 'fire', strokeCount: 4 },
  { radical: '王', meaning: 'king / jade', strokeCount: 4 },
  { radical: '牛', meaning: 'ox', strokeCount: 4 },
  { radical: '车', meaning: 'vehicle', strokeCount: 4 },
  { radical: '贝', meaning: 'shell / money', strokeCount: 4 },
  // 5+ strokes
  { radical: '白', meaning: 'white', strokeCount: 5 },
  { radical: '目', meaning: 'eye', strokeCount: 5 },
  { radical: '田', meaning: 'field', strokeCount: 5 },
  { radical: '石', meaning: 'stone', strokeCount: 5 },
  { radical: '禾', meaning: 'grain', strokeCount: 5 },
  { radical: '钅', meaning: 'metal / gold', strokeCount: 5 },
  { radical: '竹', meaning: 'bamboo', strokeCount: 6 },
  { radical: '米', meaning: 'rice', strokeCount: 6 },
  { radical: '衣', meaning: 'clothes', strokeCount: 6 },
  { radical: '走', meaning: 'walk / run', strokeCount: 7 },
  { radical: '足', meaning: 'foot', strokeCount: 7 },
  { radical: '雨', meaning: 'rain', strokeCount: 8 }
];

// High-frequency HSK 1–6 radical-to-character mappings (format: "char:totalStrokes")
// Automatically merged with CHARACTER_DB from characterBreakdown.ts.
const CURATED_RADICAL_CHAR_MAP: Record<string, string> = {
  '一': '一:1 二:2 三:3 上:3 下:3 干:3 万:3 不:4 五:4 东:5 七:2 世:5 丙:5 业:5 两:7',
  '丨': '中:4 丰:4 个:3 临:9 串:7 书:4',
  '丶': '主:5 为:4 义:3 久:3 之:3 乐:5 举:9',
  '乙': '乙:1 九:2 习:3 也:3 飞:3 买:6 乱:7 乳:8',
  '人': '人:2 从:4 今:4 会:6 众:6 全:6 合:6 企:6 伞:6 介:4 令:5 拿:10',
  '亻': '你:7 他:5 们:5 休:6 体:7 住:7 位:7 作:7 何:7 借:10 做:11 像:13 什:4 仁:4 仅:4 付:5 代:5 份:6 伙:6 伴:7 但:7 低:7 保:9 信:9 便:9 候:10 停:11 健:10 假:11 偷:11 伤:6 件:6 传:6 价:6 优:6',
  '儿': '儿:2 几:2 元:4 兄:5 充:6 先:6 光:6 克:7 免:7 党:10',
  '八': '八:2 六:4 公:4 兰:5 共:6 兴:6 关:6 具:8 典:8 兼:10',
  '冫': '冰:6 冲:6 决:6 况:7 冷:7 净:8 准:10 凉:10 减:11 冻:7',
  '刂': '刚:6 别:7 利:7 到:8 制:8 刷:8 刻:8 前:9 剩:12 划:6 列:6 则:6 初:7 判:7 切:4 分:4 刀:2 办:4',
  '力': '力:2 办:4 功:5 加:5 务:5 动:6 助:7 努:7 励:7 劲:7 劳:7 势:8 勇:9 勉:9 勤:13',
  '十': '十:2 千:3 午:4 升:4 半:5 华:6 协:6 卖:8 南:9 博:12 单:8',
  '又': '又:2 友:4 双:4 反:4 发:5 叔:8 取:8 受:8 变:8 叠:13',
  '讠': '计:4 认:4 让:5 议:5 讯:5 记:5 讲:6 许:6 论:6 设:6 访:6 证:7 评:7 识:7 诉:7 词:7 试:8 话:8 诗:8 诚:8 该:8 详:8 语:9 误:9 说:9 请:10 读:10 课:10 谁:10 调:10 谈:10 谊:10 谢:12 谦:12 谨:13 警:19',
  '阝': '队:4 阳:6 阴:6 防:6 阶:6 阻:7 阿:7 附:7 际:7 陆:7 陈:7 降:8 限:8 院:9 除:9 险:9 陪:10 随:11 隐:11 隔:12 障:13 那:6 邻:7 郊:8 郎:8 郑:8 部:10 郭:10 都:10 邮:7 邦:6',
  '口': '口:3 古:5 句:5 另:5 只:5 叫:5 可:5 台:5 右:5 叶:5 号:5 司:5 吃:6 各:6 合:6 同:6 名:6 后:6 向:6 吗:6 吧:7 听:7 吹:7 呀:7 告:7 员:7 呢:8 周:8 味:8 呼:8 命:8 和:8 咖:8 啡:11 咱:9 咳:9 咸:9 响:9 哈:9 哪:9 哥:10 哭:10 哲:10 啊:10 商:11 唱:11 啤:11 啥:11 喂:12 善:12 喜:12 喝:12 嘴:16 器:16',
  '囗': '四:5 回:6 因:6 团:6 园:7 困:7 围:7 固:8 国:8 图:8 圆:10 圈:11',
  '土': '土:3 在:6 地:6 场:6 坏:7 坐:7 块:7 坚:7 坛:7 坝:7 坡:8 坦:8 垃:8 圾:6 城:9 垫:9 埋:10 培:11 基:11 堂:11 堆:11 堵:11 塔:12 填:13 墙:14 增:15 墨:15 境:14 压:6',
  '大': '大:3 天:4 太:4 夫:4 央:5 失:5 头:5 夷:6 夸:6 夹:6 夺:6 奇:8 奈:8 奉:8 奋:8 奔:8 奖:9 套:10 奥:12',
  '女': '女:3 奶:5 她:6 好:6 如:6 妈:6 妙:7 妥:7 妨:7 妹:8 妻:8 姆:8 始:8 姐:8 姑:8 姓:8 委:8 姨:9 姿:9 威:9 娃:9 娘:10 娱:10 婚:11 婆:11 媒:12 嫁:13 嫌:13 嫩:14 要:9',
  '子': '子:3 孔:4 字:6 存:6 孙:6 孝:7 季:8 学:8 孩:9 孤:8 孟:8 享:8 熟:15',
  '宀': '宁:5 它:5 守:6 安:6 完:7 宏:7 宗:8 官:8 定:8 宜:8 宝:8 实:8 客:9 宣:9 室:9 宫:9 害:10 宴:10 宵:10 家:10 容:10 宽:10 宾:10 宿:11 寄:11 密:11 富:12 寒:12 察:14 写:5 军:6 农:6',
  '寸': '寸:3 对:5 寺:6 寻:6 导:6 寿:7 封:9 射:10 将:9 尊:12',
  '小': '小:3 少:4 尔:5 尖:6 尘:6 尚:8 尝:9 常:11 省:9',
  '山': '山:3 岁:6 岂:6 岛:7 岩:8 岸:8 峰:10 崇:11 崩:11 岭:8 峡:9 崖:11 嵌:12',
  '工': '工:3 左:5 巧:5 巨:4 巫:7 差:9 项:9 功:5 贡:7',
  '广': '广:3 庄:6 庆:6 床:7 应:7 序:7 库:7 底:8 店:8 庙:8 府:8 度:9 座:10 庭:9 康:11 庸:11 廉:13 厅:4 历:4 厕:8 厨:12 原:10',
  '门': '门:3 闪:5 闭:6 问:6 闯:6 闰:7 闲:7 间:7 闷:7 闹:8 闻:9 阁:9 阅:10 阔:12 开:4 关:6',
  '辶': '边:5 辽:5 达:6 迁:6 过:6 迈:6 迎:7 运:7 近:7 返:7 还:7 这:7 进:7 远:7 违:7 连:7 迟:7 迫:8 述:8 迷:9 追:9 退:9 送:9 适:9 逃:9 选:9 透:10 逐:10 递:10 途:10 逛:10 通:10 造:10 速:10 遇:12 遍:12 道:12 遗:12 避:16 邀:16',
  '氵': '汁:5 汉:5 汗:6 污:6 江:6 池:6 汤:6 汪:7 汽:7 沃:7 沉:7 沙:7 沟:7 没:7 河:8 油:8 治:8 沾:8 沿:8 泄:8 泡:8 波:8 泥:8 注:8 泪:8 泰:10 泳:8 法:8 洁:9 洋:9 洗:9 洛:9 洞:9 津:9 洪:9 洲:9 活:9 派:9 流:10 浅:8 济:9 测:9 浪:10 浮:10 浴:10 海:10 涂:10 消:10 涉:10 液:11 涵:11 淋:11 淘:11 淡:11 混:11 清:11 添:11 渐:11 渡:12 温:12 港:12 游:12 湖:12 湾:12 源:13 溜:13 溪:13 满:13 漂:14 漏:14 演:14 漫:14 滴:14 漆:14 潮:15 激:16 湿:12 滑:12',
  '扌': '打:5 扑:5 托:6 扣:6 执:6 扩:6 扫:6 扬:6 扰:7 扶:7 批:7 找:7 承:8 技:7 抄:7 把:7 抑:7 抓:7 投:7 抗:7 折:7 抢:7 护:7 报:7 披:8 抬:8 抱:8 抵:8 抹:8 抽:8 担:8 拆:8 拉:8 拌:8 拍:8 拒:8 拔:8 拖:8 招:8 拜:9 拟:7 拥:8 拦:8 拨:8 择:8 括:9 拭:9 拱:9 拳:10 拷:9 拼:9 拾:9 拿:10 持:9 指:9 按:9 挑:9 挖:9 挤:9 挥:9 挪:9 振:10 挺:9 挽:10 换:10 掉:11 推:11 控:11 接:11 探:11 提:12 插:12 握:12 搭:12 摘:14 擦:17',
  '忄': '忆:4 忙:6 怀:7 态:8 怕:8 怜:8 性:8 怪:8 恒:9 恢:9 恰:9 恼:9 恨:9 悔:10 悟:10 悄:10 悦:10 情:11 惊:11 惜:11 惨:11 惯:11 愉:12 慌:12 愧:12 慢:14 懂:15 懒:16 快:7',
  '艹': '艺:4 艾:5 节:5 芝:6 芦:7 芬:7 芭:7 花:7 芳:7 芽:7 苍:7 苏:7 苗:8 若:8 苦:8 英:8 茂:8 范:8 茶:9 荣:9 草:9 荐:9 荒:9 药:9 荷:10 莫:10 获:10 莹:10 菜:11 菩:11 菲:11 营:11 落:12 著:11 葡萄:12 董:12 蒂:12 蒙:13 蒜:13 蒸:13 蓄:13 蓝:13 藏:17 薪:16 薄:16 苹:8',
  '纟': '红:6 纤:6 约:6 级:6 纪:6 纯:7 纳:7 纵:7 纷:7 纸:7 纹:7 纺:7 纽:7 线:8 练:8 组:8 细:8 织:8 终:8 经:8 结:9 绕:9 绘:9 给:9 绝:9 统:9 继:10 绩:11 绪:11 续:11 维:11 综:11 绿:11 缓:12 编:12 缘:12 缩:14 缴:16',
  '马': '马:3 驭:5 驰:6 驱:7 驳:7 驴:7 驶:8 驻:8 驼:8 驾:8 骂:9 骄:9 骆:9 验:10 骑:11 骗:12 骚:12 骤:17',
  '心': '心:4 必:5 忍:7 志:7 忘:7 忠:8 念:8 忽:8 态:8 怎:9 怒:9 思:9 急:9 怨:9 总:9 恋:10 恐:10 恩:10 息:10 恶:10 悠:11 患:11 悬:11 悲:12 惠:12 惑:12 感:13 想:13 惹:12 愁:13 意:13 愚:13 慈:13 愿:14 慰:15 慧:15 懂:15 爱:10',
  '戈': '戈:4 戊:5 戏:6 成:6 我:7 戒:7 或:8 战:9 截:14 戴:17',
  '户': '户:4 房:8 所:8 扁:9 扇:10 雇:12',
  '手': '手:4 才:3 扎:4 承:8 拜:9 拳:10 拿:10 掌:12 摩:15 看:9',
  '文': '文:4 刘:6 齐:6 斋:10 斑:12',
  '日': '日:4 旧:5 旦:5 早:6 旬:6 旭:6 旱:7 时:7 旺:8 昂:8 昆:8 昌:8 明:8 昏:8 易:8 昔:8 星:9 映:9 春:9 昨:9 昭:9 是:9 显:9 晋:10 晒:10 晓:10 晚:11 晨:11 普:12 景:12 晴:12 晶:12 智:12 暂:12 暑:12 暖:13 暗:13 暴:15 影:15',
  '月': '月:4 有:6 朋:8 服:8 朗:10 望:11 朝:12 期:12 肌:6 肝:7 肚:7 肠:7 肥:8 肩:8 肯:8 育:8 肺:8 胃:9 胆:9 背:9 胎:9 胖:9 胜:9 胞:9 胡:9 胸:10 能:10 脆:10 脂:10 脉:9 脊:10 脏:10 脑:10 脖:11 脚:11 脱:11 脸:11 脾:12 腊:12 腕:12 腔:12 腰:13 腹:13 腾:13 腿:13 膏:14 膝:15',
  '木': '木:4 本:5 术:5 朱:6 朴:6 机:6 杀:6 杂:6 权:6 杉:7 杏:7 材:7 村:7 束:7 条:7 来:7 杨:7 杯:8 杰:8 松:8 板:8 极:7 构:8 析:8 林:8 果:8 枝:8 枪:8 枣:8 枯:9 架:9 柏:9 某:9 染:9 柔:9 柜:8 查:9 标:9 柱:9 柳:9 树:9 校:10 样:10 核:10 根:10 格:10 桃:10 框:10 案:10 桌:10 桥:10 桶:11 梁:11 梅:11 梦:11 梯:11 检:11 梨:11 棋:12 棒:12 棚:12 森:12 棵:12 植:12 椅:12 楼:13 概:13 榜:14 模:14 樱:15 橘:16 橙:16 橡:15',
  '欠': '欠:4 次:6 欢:6 欣:8 欧:8 欲:11 欺:12 款:12 歇:13 歉:14 歌:14',
  '水': '水:4 永:5 冰:6 求:7 汞:7 泵:9 泰:10 浆:10 泉:9 录:8 黎:15',
  '火': '火:4 灭:5 灯:6 灰:6 灵:7 灶:7 灾:7 灿:7 炉:8 炎:8 炒:8 炸:9 点:9 炼:9 烂:9 烈:10 烘:10 烤:10 烧:10 烦:10 烫:10 热:10 烹:11 焦:12 然:12 煤:13 照:13 煮:12 熟:15 燃:16 爆:19',
  '王': '王:4 玉:5 玛:7 玩:8 环:8 现:8 玫:8 玲:9 玻:9 珍:9 珠:10 班:10 球:11 理:11 琉:11 璃:15 琴:12 瑞:13 瑟:13 瑰:13 碧:14',
  '牛': '牛:4 牡:7 牢:7 牧:8 物:8 牲:9 牵:9 特:10 牺:10 犀:12 犁:11 靠:15',
  '车': '车:4 轧:5 轨:6 轩:7 转:8 轮:8 软:8 轰:8 轻:9 载:10 较:10 辅:11 辆:11 辈:12 辉:12 输:13 辑:13 辖:14 辛:7',
  '贝': '贝:4 贞:6 负:6 贡:7 财:7 责:8 贤:8 败:8 账:8 货:8 质:8 贩:8 贪:8 贫:8 购:8 贯:8 贴:9 贵:9 贷:9 贸:9 费:9 贺:9 贼:10 资:10 贾:10 赏:12 赔:12 赖:13 赚:14 赛:14 赠:16 赞:16 赢:17',
  '白': '白:5 百:6 皂:7 的:8 皆:9 皇:9 泉:9 碗:13 皓:12',
  '目': '目:5 盯:7 盲:8 直:8 相:9 省:9 眉:9 看:9 真:10 眠:10 眨:9 眼:11 眶:11 着:11 睁:11 睛:13 睡:13 督:13 瞧:17 瞬:17 瞄:13',
  '田': '田:5 由:5 甲:5 申:5 电:5 男:7 甸:7 画:8 畅:8 界:9 畏:9 畔:10 留:10 畜:10 略:11 番:12 异:6 备:8 思:9 累:11',
  '石': '石:5 矿:8 码:8 砂:9 砌:9 砍:9 研:9 砖:9 破:10 砸:10 硕:11 硝:12 硬:12 确:12 碎:13 碗:13 碟:14 碧:14 碰:13 磁:14 磨:16',
  '禾': '禾:5 秀:7 私:7 秃:7 秋:9 种:9 科:9 秒:9 秘:10 租:10 秤:10 秩:10 积:10 称:10 移:11 稀:12 程:12 稍:12 税:12 稳:14 稿:15 稻:15 稼:15',
  '钅': '针:7 钉:7 钓:8 钙:9 钟:9 钢:9 钥:9 钦:9 钱:10 铁:10 铃:10 铅:10 钻:10 银:11 铜:11 铭:11 链:12 销:12 锁:12 锅:12 锋:12 错:13 锦:13 键:13 镜:16 镇:15 金:8',
  '竹': '竹:6 笔:10 笑:10 笛:11 符:11 笨:11 第:11 笼:11 等:12 筋:12 答:12 策:12 简:13 算:14 管:14 箭:15 箱:15 篇:15 篮:16 籍:20',
  '米': '米:6 类:9 籽:9 粉:10 粒:11 粗:11 粘:11 粮:13 精:14 糊:15 糕:16 糖:16 糟:17',
  '衣': '衣:6 表:8 补:7 衬:8 衫:8 衰:10 袋:11 袍:10 袜:10 袖:10 被:10 袭:11 裁:12 裂:12 装:12 裕:12 裙:12 裤:12 裸:13 褂:13 褐:14',
  '走': '走:7 赴:9 赵:9 赶:10 起:10 趁:12 超:12 越:12 趋:12 趟:15 趣:15',
  '足': '足:7 趴:9 距:11 跟:13 迹:9 跨:13 跪:13 路:13 跳:13 踏:15 踩:15 踢:15 踪:15 跃:11 跑:12 跌:12 趴:9',
  '雨': '雨:8 雪:11 零:13 雷:13 雾:13 需:14 震:15 霍:16 霜:17 霞:17 露:21 霸:21'
};

// ============================================================================
// 2. Core Offline Stroke-Vector Templates (0..100 Y-down coordinate space)
//    Covers essential beginner/intermediate Hanzi + merges CHARACTER_DB & IDB cache.
// ============================================================================

const CORE_STROKE_TEMPLATES_100: Record<string, StrokePolyline[]> = {
  一: [[[14, 50], [86, 50]]],
  二: [
    [[24, 30], [76, 30]],
    [[14, 74], [86, 74]]
  ],
  三: [
    [[22, 22], [78, 22]],
    [[28, 50], [72, 50]],
    [[12, 80], [88, 80]]
  ],
  十: [
    [[14, 42], [86, 42]],
    [[50, 12], [50, 88]]
  ],
  人: [
    [[52, 14], [40, 54], [14, 86]],
    [[46, 44], [86, 86]]
  ],
  入: [
    [[46, 38], [16, 86]],
    [[36, 16], [56, 52], [86, 86]]
  ],
  八: [
    [[38, 28], [14, 82]],
    [[58, 18], [86, 82]]
  ],
  儿: [
    [[34, 18], [32, 58], [16, 86]],
    [[62, 16], [62, 82], [86, 82], [86, 68]]
  ],
  几: [
    [[28, 18], [26, 60], [14, 86]],
    [[28, 18], [68, 18], [68, 82], [86, 82], [86, 68]]
  ],
  七: [
    [[16, 48], [84, 36]],
    [[44, 14], [44, 80], [84, 80], [84, 66]]
  ],
  九: [
    [[42, 14], [36, 56], [14, 86]],
    [[18, 36], [72, 30], [66, 78], [86, 82], [86, 68]]
  ],
  力: [
    [[18, 34], [80, 34], [70, 84], [58, 76]],
    [[50, 14], [42, 56], [16, 86]]
  ],
  刀: [
    [[20, 24], [80, 24], [72, 84], [58, 76]],
    [[48, 26], [38, 58], [16, 84]]
  ],
  又: [
    [[22, 24], [74, 24], [48, 58], [16, 84]],
    [[26, 34], [54, 62], [86, 86]]
  ],
  口: [
    [[20, 24], [24, 76]],
    [[20, 24], [80, 24], [76, 74]],
    [[24, 74], [76, 74]]
  ],
  山: [
    [[50, 16], [50, 80]],
    [[20, 44], [20, 82], [82, 80]],
    [[82, 42], [82, 86]]
  ],
  川: [
    [[24, 18], [22, 62], [14, 84]],
    [[50, 20], [50, 74]],
    [[76, 14], [76, 88]]
  ],
  大: [
    [[14, 40], [86, 40]],
    [[50, 12], [44, 56], [14, 86]],
    [[48, 46], [86, 86]]
  ],
  小: [
    [[50, 14], [50, 86], [38, 76]],
    [[30, 42], [14, 68]],
    [[70, 42], [86, 68]]
  ],
  土: [
    [[24, 48], [76, 48]],
    [[50, 14], [50, 82]],
    [[14, 82], [86, 82]]
  ],
  工: [
    [[20, 22], [80, 22]],
    [[50, 24], [50, 80]],
    [[14, 80], [86, 80]]
  ],
  干: [
    [[22, 22], [78, 22]],
    [[14, 50], [86, 50]],
    [[50, 24], [50, 88]]
  ],
  千: [
    [[70, 16], [28, 28]],
    [[14, 52], [86, 52]],
    [[50, 24], [50, 88]]
  ],
  上: [
    [[48, 14], [48, 82]],
    [[50, 46], [78, 46]],
    [[14, 82], [86, 82]]
  ],
  下: [
    [[14, 20], [86, 20]],
    [[48, 22], [48, 86]],
    [[52, 42], [76, 58]]
  ],
  女: [
    [[46, 14], [30, 58], [74, 82]],
    [[66, 36], [52, 68], [20, 86]],
    [[14, 44], [86, 40]]
  ],
  子: [
    [[26, 20], [74, 20], [50, 38]],
    [[50, 38], [50, 86], [38, 78]],
    [[14, 52], [86, 52]]
  ],
  门: [
    [[24, 16], [34, 28]],
    [[20, 34], [20, 86]],
    [[42, 20], [82, 20], [82, 86], [70, 78]]
  ],
  马: [
    [[24, 20], [72, 20], [66, 48]],
    [[26, 26], [22, 54], [78, 52], [72, 86], [60, 78]],
    [[14, 70], [66, 68]]
  ],
  广: [
    [[48, 12], [54, 22]],
    [[22, 26], [84, 26]],
    [[24, 28], [22, 62], [14, 86]]
  ],
  寸: [
    [[14, 38], [86, 38]],
    [[64, 12], [64, 86], [52, 78]],
    [[30, 52], [42, 64]]
  ],
  飞: [
    [[20, 24], [68, 20], [62, 56], [78, 82], [86, 70]],
    [[74, 34], [62, 46]],
    [[64, 48], [78, 58]]
  ],
  也: [
    [[16, 52], [82, 34], [76, 66], [66, 60]],
    [[52, 16], [52, 70]],
    [[32, 28], [32, 82], [84, 82], [84, 68]]
  ],
  万: [
    [[14, 22], [86, 22]],
    [[46, 44], [78, 44], [68, 86], [56, 78]],
    [[46, 24], [38, 58], [16, 86]]
  ],
  木: [
    [[16, 38], [84, 38]],
    [[50, 12], [50, 88]],
    [[48, 40], [16, 82]],
    [[52, 40], [84, 82]]
  ],
  本: [
    [[16, 36], [84, 36]],
    [[50, 12], [50, 88]],
    [[48, 38], [16, 80]],
    [[52, 38], [84, 80]],
    [[30, 72], [70, 72]]
  ],
  禾: [
    [[68, 14], [28, 24]],
    [[16, 44], [84, 44]],
    [[50, 22], [50, 88]],
    [[48, 46], [16, 82]],
    [[52, 46], [84, 82]]
  ],
  水: [
    [[50, 12], [50, 88], [38, 78]],
    [[18, 44], [38, 44], [16, 78]],
    [[80, 28], [56, 48]],
    [[54, 46], [86, 80]]
  ],
  火: [
    [[24, 38], [18, 56]],
    [[78, 34], [62, 50]],
    [[50, 14], [46, 58], [16, 86]],
    [[48, 52], [84, 86]]
  ],
  心: [
    [[22, 52], [14, 72]],
    [[32, 46], [42, 76], [72, 78], [78, 62]],
    [[48, 30], [56, 46]],
    [[74, 44], [88, 62]]
  ],
  中: [
    [[20, 32], [24, 62]],
    [[20, 32], [80, 32], [76, 60]],
    [[24, 58], [76, 58]],
    [[50, 12], [50, 90]]
  ],
  日: [
    [[24, 18], [24, 84]],
    [[24, 18], [76, 18], [76, 84]],
    [[26, 50], [74, 50]],
    [[26, 82], [74, 82]]
  ],
  月: [
    [[28, 16], [28, 62], [18, 86]],
    [[28, 16], [74, 16], [74, 86], [62, 78]],
    [[30, 40], [72, 40]],
    [[30, 62], [72, 62]]
  ],
  目: [
    [[26, 16], [26, 86]],
    [[26, 16], [74, 16], [74, 86]],
    [[28, 38], [72, 38]],
    [[28, 60], [72, 60]],
    [[28, 84], [72, 84]]
  ],
  田: [
    [[20, 22], [22, 80]],
    [[20, 22], [80, 22], [78, 80]],
    [[22, 50], [78, 50]],
    [[50, 24], [50, 78]],
    [[24, 78], [76, 78]]
  ],
  白: [
    [[52, 12], [44, 28]],
    [[24, 28], [24, 86]],
    [[24, 28], [76, 28], [76, 86]],
    [[26, 56], [74, 56]],
    [[26, 84], [74, 84]]
  ],
  王: [
    [[22, 22], [78, 22]],
    [[26, 50], [74, 50]],
    [[50, 24], [50, 82]],
    [[14, 82], [86, 82]]
  ],
  玉: [
    [[22, 22], [78, 22]],
    [[26, 50], [74, 50]],
    [[50, 24], [50, 82]],
    [[14, 82], [86, 82]],
    [[64, 60], [74, 72]]
  ],
  天: [
    [[24, 24], [76, 24]],
    [[16, 48], [84, 48]],
    [[50, 26], [46, 58], [16, 86]],
    [[48, 52], [84, 86]]
  ],
  太: [
    [[16, 40], [84, 40]],
    [[50, 14], [44, 56], [16, 84]],
    [[48, 48], [84, 84]],
    [[44, 72], [56, 84]]
  ],
  夫: [
    [[22, 30], [78, 30]],
    [[14, 52], [86, 52]],
    [[50, 12], [44, 58], [16, 86]],
    [[48, 54], [84, 86]]
  ],
  手: [
    [[68, 14], [28, 24]],
    [[22, 40], [78, 40]],
    [[14, 58], [86, 58]],
    [[50, 22], [50, 88], [38, 80]]
  ],
  牛: [
    [[32, 18], [20, 44]],
    [[28, 34], [78, 34]],
    [[14, 58], [86, 58]],
    [[52, 12], [52, 88]]
  ],
  文: [
    [[46, 12], [54, 22]],
    [[16, 28], [84, 28]],
    [[64, 30], [44, 62], [16, 84]],
    [[34, 34], [56, 62], [86, 86]]
  ],
  方: [
    [[46, 12], [54, 22]],
    [[14, 28], [86, 28]],
    [[48, 48], [76, 48], [66, 86], [54, 78]],
    [[48, 30], [38, 60], [16, 84]]
  ],
  六: [
    [[46, 14], [54, 26]],
    [[14, 36], [86, 36]],
    [[38, 52], [18, 82]],
    [[62, 52], [82, 82]]
  ],
  五: [
    [[20, 22], [80, 22]],
    [[48, 24], [40, 82]],
    [[28, 50], [72, 50], [66, 82]],
    [[14, 82], [86, 82]]
  ],
  四: [
    [[18, 26], [22, 78]],
    [[18, 26], [82, 26], [78, 78]],
    [[42, 28], [38, 54], [28, 66]],
    [[58, 28], [58, 58], [74, 58]],
    [[24, 76], [76, 76]]
  ],
  风: [
    [[24, 18], [22, 60], [14, 86]],
    [[24, 18], [76, 18], [74, 78], [86, 86], [88, 72]],
    [[60, 34], [34, 72]],
    [[36, 40], [64, 70]]
  ],
  开: [
    [[20, 22], [80, 22]],
    [[14, 50], [86, 50]],
    [[36, 24], [34, 62], [22, 86]],
    [[64, 24], [64, 88]]
  ],
  见: [
    [[26, 16], [26, 60]],
    [[26, 16], [74, 16], [74, 60]],
    [[48, 30], [44, 64], [18, 86]],
    [[54, 58], [54, 84], [84, 84], [84, 70]]
  ],
  贝: [
    [[26, 16], [26, 62]],
    [[26, 16], [74, 16], [74, 62]],
    [[50, 32], [44, 66], [18, 86]],
    [[54, 62], [82, 86]]
  ],
  车: [
    [[18, 26], [80, 26]],
    [[42, 14], [24, 54], [78, 54]],
    [[14, 70], [86, 70]],
    [[50, 34], [50, 88]]
  ],
  长: [
    [[74, 20], [34, 42]],
    [[14, 50], [86, 50]],
    [[34, 14], [34, 84], [56, 72]],
    [[44, 52], [84, 86]]
  ],
  生: [
    [[32, 18], [18, 46]],
    [[28, 34], [78, 34]],
    [[24, 56], [76, 56]],
    [[50, 12], [50, 82]],
    [[14, 82], [86, 82]]
  ],
  立: [
    [[46, 14], [54, 26]],
    [[20, 32], [80, 32]],
    [[34, 40], [42, 74]],
    [[68, 38], [56, 78]],
    [[14, 82], [86, 82]]
  ],
  主: [
    [[46, 12], [54, 22]],
    [[22, 30], [78, 30]],
    [[26, 56], [74, 56]],
    [[50, 32], [50, 82]],
    [[14, 82], [86, 82]]
  ],
  公: [
    [[38, 18], [18, 50]],
    [[60, 16], [84, 50]],
    [[48, 44], [26, 80], [74, 76]],
    [[66, 62], [80, 84]]
  ],
  去: [
    [[24, 30], [76, 30]],
    [[50, 12], [50, 52]],
    [[14, 52], [86, 52]],
    [[48, 54], [24, 82], [76, 76]],
    [[66, 64], [82, 86]]
  ],
  出: [
    [[26, 24], [26, 48], [76, 48]],
    [[76, 22], [76, 52]],
    [[50, 12], [50, 82]],
    [[20, 60], [20, 84], [82, 82]],
    [[82, 58], [82, 88]]
  ],
  回: [
    [[16, 18], [18, 84]],
    [[16, 18], [84, 18], [82, 84]],
    [[34, 38], [36, 64]],
    [[34, 38], [66, 38], [64, 64]],
    [[36, 64], [64, 64]],
    [[20, 82], [80, 82]]
  ],
  休: [
    [[32, 16], [14, 52]],
    [[24, 40], [24, 86]],
    [[38, 40], [88, 40]],
    [[62, 14], [62, 88]],
    [[60, 42], [36, 78]],
    [[64, 42], [88, 80]]
  ],
  林: [
    [[12, 38], [46, 38]],
    [[30, 14], [30, 86]],
    [[28, 40], [12, 74]],
    [[32, 46], [44, 62]],
    [[52, 38], [88, 38]],
    [[70, 12], [70, 88]],
    [[68, 40], [48, 78]],
    [[72, 40], [90, 80]]
  ],
  他: [
    [[30, 16], [14, 52]],
    [[24, 40], [24, 86]],
    [[36, 52], [86, 34], [80, 66], [70, 60]],
    [[62, 16], [62, 72]],
    [[44, 28], [44, 82], [88, 82], [88, 68]]
  ],
  她: [
    [[28, 16], [18, 58], [38, 74]],
    [[38, 36], [28, 68], [12, 84]],
    [[10, 44], [44, 38]],
    [[44, 52], [88, 34], [82, 66], [72, 60]],
    [[66, 16], [66, 72]],
    [[50, 28], [50, 82], [88, 82], [88, 68]]
  ],
  在: [
    [[16, 28], [86, 28]],
    [[48, 12], [36, 48], [14, 72]],
    [[28, 48], [28, 86]],
    [[40, 56], [82, 56]],
    [[62, 38], [62, 82]],
    [[36, 82], [88, 82]]
  ],
  有: [
    [[14, 28], [86, 28]],
    [[48, 12], [36, 46], [14, 68]],
    [[34, 44], [34, 86]],
    [[34, 44], [74, 44], [74, 86], [62, 78]],
    [[36, 60], [72, 60]],
    [[36, 74], [72, 74]]
  ],
  是: [
    [[28, 14], [30, 38]],
    [[28, 14], [72, 14], [70, 38]],
    [[30, 26], [70, 26]],
    [[32, 38], [68, 38]],
    [[14, 48], [86, 48]],
    [[50, 50], [50, 78]],
    [[52, 64], [76, 64]],
    [[34, 58], [18, 84]],
    [[30, 68], [58, 82], [88, 84]]
  ]
};

// ============================================================================
// 3. Normalized Stroke Feature Extraction & Scoring
// ============================================================================

const RESAMPLE_POINTS = 8;

interface StrokeFeature {
  points: StrokePoint[]; // RESAMPLE_POINTS points in normalized [0..1] space
  dx: number; // unit direction X (start -> end)
  dy: number; // unit direction Y (start -> end)
  bendX: number; // midpoint offset relative to chord
  bendY: number;
  cx: number; // bounding center X
  cy: number; // bounding center Y
  bw: number; // bounding width
  bh: number; // bounding height
  length: number;
}

interface NormalizedTemplate {
  char: string;
  radical: string;
  strokesCount: number;
  hsk?: number;
  features: StrokeFeature[];
}

function resamplePolyline(poly: StrokePolyline, count: number): StrokePoint[] {
  if (poly.length === 0) {
    return Array.from({ length: count }, () => [0.5, 0.5] as StrokePoint);
  }
  if (poly.length === 1) {
    return Array.from({ length: count }, () => [poly[0][0], poly[0][1]] as StrokePoint);
  }

  const segLengths: number[] = [];
  let totalLen = 0;
  for (let i = 1; i < poly.length; i++) {
    const dx = poly[i][0] - poly[i - 1][0];
    const dy = poly[i][1] - poly[i - 1][1];
    const d = Math.hypot(dx, dy);
    segLengths.push(d);
    totalLen += d;
  }

  if (totalLen < 1e-6) {
    return Array.from({ length: count }, () => [poly[0][0], poly[0][1]] as StrokePoint);
  }

  const out: StrokePoint[] = [[poly[0][0], poly[0][1]]];
  for (let k = 1; k < count - 1; k++) {
    const targetDist = (k / (count - 1)) * totalLen;
    let accum = 0;
    let placed = false;
    for (let i = 0; i < segLengths.length; i++) {
      const seg = segLengths[i];
      if (accum + seg >= targetDist && seg > 1e-9) {
        const t = (targetDist - accum) / seg;
        const p0 = poly[i];
        const p1 = poly[i + 1];
        out.push([p0[0] + (p1[0] - p0[0]) * t, p0[1] + (p1[1] - p0[1]) * t]);
        placed = true;
        break;
      }
      accum += seg;
    }
    if (!placed) {
      const last = poly[poly.length - 1];
      out.push([last[0], last[1]]);
    }
  }
  const last = poly[poly.length - 1];
  out.push([last[0], last[1]]);
  return out;
}

/**
 * Normalizes a multi-stroke character drawing to [0.1..0.9] preserving aspect ratio
 * (so a single horizontal stroke `一` stays wide and thin instead of stretching into a square).
 */
export function normalizeStrokeSet(strokes: StrokePolyline[]): StrokePolyline[] {
  const valid = strokes.filter((s) => Array.isArray(s) && s.length >= 1);
  if (valid.length === 0) return [];

  let minX = Infinity;
  let maxX = -Infinity;
  let minY = Infinity;
  let maxY = -Infinity;

  for (let s = 0; s < valid.length; s++) {
    const poly = valid[s];
    for (let p = 0; p < poly.length; p++) {
      const x = Number(poly[p][0]);
      const y = Number(poly[p][1]);
      if (!Number.isFinite(x) || !Number.isFinite(y)) continue;
      if (x < minX) minX = x;
      if (x > maxX) maxX = x;
      if (y < minY) minY = y;
      if (y > maxY) maxY = y;
    }
  }

  if (!Number.isFinite(minX)) return [];

  const spanX = Math.max(maxX - minX, 1e-4);
  const spanY = Math.max(maxY - minY, 1e-4);
  const scale = Math.max(spanX, spanY);
  const padX = (scale - spanX) / 2;
  const padY = (scale - spanY) / 2;

  return valid.map((poly) =>
    poly.map(([x, y]) => [
      0.1 + ((x - minX + padX) / scale) * 0.8,
      0.1 + ((y - minY + padY) / scale) * 0.8
    ])
  );
}

function extractStrokeFeatures(normalizedStrokes: StrokePolyline[]): StrokeFeature[] {
  return normalizedStrokes.map((poly) => {
    const points = resamplePolyline(poly, RESAMPLE_POINTS);
    const start = points[0];
    const mid = points[Math.floor(RESAMPLE_POINTS / 2)];
    const end = points[points.length - 1];

    const vx = end[0] - start[0];
    const vy = end[1] - start[1];
    const chord = Math.hypot(vx, vy);
    const dx = chord > 1e-5 ? vx / chord : 0;
    const dy = chord > 1e-5 ? vy / chord : 0;

    const chordMidX = (start[0] + end[0]) / 2;
    const chordMidY = (start[1] + end[1]) / 2;
    const bendX = mid[0] - chordMidX;
    const bendY = mid[1] - chordMidY;

    let minX = Infinity;
    let maxX = -Infinity;
    let minY = Infinity;
    let maxY = -Infinity;
    let length = 0;
    for (let i = 0; i < points.length; i++) {
      const [px, py] = points[i];
      if (px < minX) minX = px;
      if (px > maxX) maxX = px;
      if (py < minY) minY = py;
      if (py > maxY) maxY = py;
      if (i > 0) {
        length += Math.hypot(px - points[i - 1][0], py - points[i - 1][1]);
      }
    }

    return {
      points,
      dx,
      dy,
      bendX,
      bendY,
      cx: (minX + maxX) / 2,
      cy: (minY + maxY) / 2,
      bw: maxX - minX,
      bh: maxY - minY,
      length
    };
  });
}

function strokeDistance(a: StrokeFeature, b: StrokeFeature): number {
  // 1. Point-by-point Euclidean distance along resampled polyline
  let ptDistSum = 0;
  for (let i = 0; i < RESAMPLE_POINTS; i++) {
    ptDistSum += Math.hypot(a.points[i][0] - b.points[i][0], a.points[i][1] - b.points[i][1]);
  }
  const avgPtDist = ptDistSum / RESAMPLE_POINTS;

  // 2. Start-to-end directional cosine penalty (0 = identical direction, 2 = opposite)
  const dirCos = a.dx * b.dx + a.dy * b.dy;
  const dirPenalty = (1 - dirCos) * 0.32;

  // 3. Bend/turn geometry difference (distinguishes hooked/corner strokes like 口/乙/心)
  const bendDist = Math.hypot(a.bendX - b.bendX, a.bendY - b.bendY) * 0.65;

  // 4. Bounding center + span similarity
  const boxDist =
    Math.hypot(a.cx - b.cx, a.cy - b.cy) * 0.25 +
    (Math.abs(a.bw - b.bw) + Math.abs(a.bh - b.bh)) * 0.18;

  return avgPtDist + dirPenalty + bendDist + boxDist;
}

/**
 * Computes a deterministic similarity cost between two stroke-feature sequences
 * (lower is better). Combines ordered alignment with lightweight greedy stroke-bag
 * forgiveness so learners who swap two strokes (e.g. dots in 火/心) still match cleanly.
 */
function compareStrokeSequences(user: StrokeFeature[], tmpl: StrokeFeature[]): number {
  const n = user.length;
  const m = tmpl.length;
  const minCount = Math.min(n, m);
  const countDiff = Math.abs(n - m);

  // Ordered stroke comparison
  let orderedCost = 0;
  for (let i = 0; i < minCount; i++) {
    orderedCost += strokeDistance(user[i], tmpl[i]);
  }
  orderedCost = minCount > 0 ? orderedCost / minCount : 1;

  // Order-tolerant best-match cost (for minor stroke-order swaps)
  const used = new Uint8Array(m);
  let bagCost = 0;
  for (let i = 0; i < n; i++) {
    let bestD = Infinity;
    let bestJ = -1;
    for (let j = 0; j < m; j++) {
      if (used[j]) continue;
      const d = strokeDistance(user[i], tmpl[j]);
      if (d < bestD) {
        bestD = d;
        bestJ = j;
      }
    }
    if (bestJ >= 0) {
      used[bestJ] = 1;
      bagCost += bestD;
    } else {
      bagCost += 0.55;
    }
  }
  bagCost = n > 0 ? bagCost / n : 1;

  // Blend ordered (65%) + order-tolerant (35%) + stroke count penalty
  const countPenalty = countDiff * 0.24;
  return orderedCost * 0.65 + bagCost * 0.35 + countPenalty;
}

// ============================================================================
// 4. Unified Index Initialization & Public Engine API
// ============================================================================

export class HanziLookupEngine {
  private radicalIndex: Map<string, RadicalCharEntry[]> = new Map();
  private charMeta: Map<string, RadicalCharEntry> = new Map();
  private templates: Map<string, NormalizedTemplate> = new Map();
  private radicalMetaMap: Map<string, RadicalInfo> = new Map();

  constructor() {
    for (let i = 0; i < RADICAL_CATALOG.length; i++) {
      this.radicalMetaMap.set(RADICAL_CATALOG[i].radical, RADICAL_CATALOG[i]);
    }
    this.buildInitialIndex();
  }

  private addCharEntry(entry: RadicalCharEntry) {
    const existing = this.charMeta.get(entry.char);
    if (!existing) {
      this.charMeta.set(entry.char, entry);
    } else if (existing.strokesCount === 0 && entry.strokesCount > 0) {
      this.charMeta.set(entry.char, { ...existing, strokesCount: entry.strokesCount });
    }

    let bucket = this.radicalIndex.get(entry.radical);
    if (!bucket) {
      bucket = [];
      this.radicalIndex.set(entry.radical, bucket);
    }
    if (!bucket.some((item) => item.char === entry.char)) {
      bucket.push(entry);
    }
  }

  private buildInitialIndex() {
    // 1. Ingest curated HSK 1–6 radical map
    for (const [radical, rawList] of Object.entries(CURATED_RADICAL_CHAR_MAP)) {
      const pairs = rawList.trim().split(/\s+/);
      for (let i = 0; i < pairs.length; i++) {
        const [ch, strokeStr] = pairs[i].split(':');
        if (!ch || !isHanziChar(ch)) continue;
        const strokesCount = Number(strokeStr) || 0;
        const hsk = resolveTokenHskLevel(ch);
        this.addCharEntry({ char: ch, radical, strokesCount, hsk });
      }
    }

    // 2. Merge all entries + stroke polylines from characterBreakdown.ts
    const analyzed = getAllAnalyzedCharacters();
    for (let i = 0; i < analyzed.length; i++) {
      const item = analyzed[i];
      if (!isHanziChar(item.char)) continue;
      const hsk = resolveTokenHskLevel(item.char);
      this.addCharEntry({
        char: item.char,
        radical: item.radical,
        strokesCount: item.strokesCount,
        hsk
      });

      if (item.strokePaths && item.strokePaths.length > 0) {
        const unitPolys = item.strokePaths.map((poly) =>
          poly.map(([x, y]) => [x / 100, y / 100] as StrokePoint)
        );
        this.upsertTemplate(item.char, unitPolys, item.radical, hsk);
      }
    }

    // 3. Register all core stroke templates (takes precedence for crisp beginner forms like 一/人/大/木/中/水/心/火)
    for (const [char, polys100] of Object.entries(CORE_STROKE_TEMPLATES_100)) {
      const unitPolys = polys100.map((poly) =>
        poly.map(([x, y]) => [x / 100, y / 100] as StrokePoint)
      );
      const meta = this.charMeta.get(char);
      const radical = meta?.radical || char;
      const hsk = meta?.hsk ?? resolveTokenHskLevel(char);
      if (!meta) {
        this.addCharEntry({ char, radical, strokesCount: polys100.length, hsk });
      }
      this.upsertTemplate(char, unitPolys, radical, hsk);
    }
  }

  private upsertTemplate(
    char: string,
    unitStrokes: StrokePolyline[],
    radical: string,
    hsk?: number
  ) {
    const normalized = normalizeStrokeSet(unitStrokes);
    if (normalized.length === 0) return;
    const features = extractStrokeFeatures(normalized);
    this.templates.set(char, {
      char,
      radical,
      strokesCount: features.length,
      hsk,
      features
    });
  }

  /**
   * Registers additional character stroke templates (e.g. from IndexedDB-cached hanziStrokeLoader medians)
   * without overwriting curated core templates.
   */
  registerExternalStrokeTemplates(items: ExternalStrokeTemplate[]): number {
    let added = 0;
    for (let i = 0; i < items.length; i++) {
      const item = items[i];
      if (!item?.char || !isHanziChar(item.char)) continue;
      if (!Array.isArray(item.medians) || item.medians.length === 0) continue;
      if (this.templates.has(item.char)) continue;

      const space = item.coordinateSpace || 'mmah-yup';
      const unitPolys: StrokePolyline[] = item.medians
        .filter((m) => Array.isArray(m) && m.length >= 2)
        .map((poly) =>
          poly.map(([x, y]) =>
            space === 'mmah-yup'
              ? ([x / 1024, (900 - y) / 1024] as StrokePoint)
              : ([x, y] as StrokePoint)
          )
        );

      if (unitPolys.length === 0) continue;
      const meta = this.charMeta.get(item.char);
      const radical = meta?.radical || item.char;
      const hsk = meta?.hsk ?? resolveTokenHskLevel(item.char);
      this.upsertTemplate(item.char, unitPolys, radical, hsk);
      added += 1;
    }
    return added;
  }

  getTemplateCount(): number {
    return this.templates.size;
  }

  /**
   * Returns all Kangxi radicals grouped cleanly by radical stroke count (1, 2, 3, 4, 5+).
   */
  getRadicalGroups(): RadicalGroup[] {
    const buckets = new Map<number, Array<RadicalInfo & { charCount: number }>>();
    for (let i = 0; i < RADICAL_CATALOG.length; i++) {
      const rad = RADICAL_CATALOG[i];
      const count = this.radicalIndex.get(rad.radical)?.length || 0;
      if (count === 0) continue;
      const groupStroke = Math.min(5, rad.strokeCount);
      let arr = buckets.get(groupStroke);
      if (!arr) {
        arr = [];
        buckets.set(groupStroke, arr);
      }
      arr.push({ ...rad, charCount: count });
    }

    const strokeKeys = Array.from(buckets.keys()).sort((a, b) => a - b);
    return strokeKeys.map((k) => ({
      strokeCount: k,
      label: k >= 5 ? '5+ strokes' : `${k} ${k === 1 ? 'stroke' : 'strokes'}`,
      radicals: buckets.get(k) || []
    }));
  }

  /**
   * Filters characters by radical and optional total/additional stroke count,
   * ranked deterministically by HSK level (HSK 1 -> 6 -> other), stroke count, and codepoint.
   */
  lookupByRadical(query: RadicalLookupQuery): RadicalLookupResult {
    const cleanRad = (query.radical || '').trim().slice(0, 1);
    const meta = this.radicalMetaMap.get(cleanRad) || null;
    const rawEntries = this.radicalIndex.get(cleanRad) || [];

    const strokeSet = new Set<number>();
    for (let i = 0; i < rawEntries.length; i++) {
      if (rawEntries[i].strokesCount > 0) strokeSet.add(rawEntries[i].strokesCount);
    }
    const availableStrokeCounts = Array.from(strokeSet).sort((a, b) => a - b);

    const radStrokes = meta?.strokeCount || 0;
    const filtered = rawEntries.filter((entry) => {
      if (typeof query.totalStrokes === 'number' && query.totalStrokes > 0) {
        return entry.strokesCount === query.totalStrokes;
      }
      if (typeof query.additionalStrokes === 'number' && query.additionalStrokes >= 0) {
        return entry.strokesCount === radStrokes + query.additionalStrokes;
      }
      return true;
    });

    const sorted = [...filtered].sort((a, b) => {
      const hskA = a.hsk ?? 99;
      const hskB = b.hsk ?? 99;
      if (hskA !== hskB) return hskA - hskB;
      if (a.strokesCount !== b.strokesCount) return a.strokesCount - b.strokesCount;
      return a.char.localeCompare(b.char);
    });

    const limit = query.limit ?? 60;
    return {
      radical: meta,
      availableStrokeCounts,
      candidates: sorted.slice(0, limit)
    };
  }

  /**
   * Matches normalized user-drawn stroke polylines (`[0..1]` space) deterministically
   * against local & cached templates with stroke-count tolerance (±1) and returns top candidates.
   */
  matchHandwritingStrokes(
    userStrokes: StrokePolyline[],
    options: HandwritingMatchOptions = {}
  ): HandwritingCandidate[] {
    const limit = options.limit ?? 12;
    const tolerance = options.strokeTolerance ?? 1;

    const cleanStrokes = userStrokes.filter((s) => Array.isArray(s) && s.length >= 2);
    if (cleanStrokes.length === 0) return [];

    const normalizedUser = normalizeStrokeSet(cleanStrokes);
    const userFeatures = extractStrokeFeatures(normalizedUser);
    const uCount = userFeatures.length;

    const scored: Array<{ candidate: HandwritingCandidate; cost: number }> = [];

    this.templates.forEach((tmpl) => {
      const diff = Math.abs(tmpl.strokesCount - uCount);
      if (diff > tolerance) return;

      const baseCost = compareStrokeSequences(userFeatures, tmpl.features);
      // Small HSK frequency tie-breaker so high-utility characters rank above rare ties
      const hskBias = tmpl.hsk ? (tmpl.hsk - 1) * 0.008 : 0.06;
      const totalCost = baseCost + hskBias;
      const score = Math.max(0, Math.min(1, Number((1 / (1 + totalCost * 1.45)).toFixed(4))));

      scored.push({
        cost: totalCost,
        candidate: {
          char: tmpl.char,
          score,
          strokesCount: tmpl.strokesCount,
          radical: tmpl.radical,
          hsk: tmpl.hsk
        }
      });
    });

    scored.sort((a, b) => {
      if (Math.abs(a.cost - b.cost) > 1e-6) return a.cost - b.cost;
      const hskA = a.candidate.hsk ?? 99;
      const hskB = b.candidate.hsk ?? 99;
      if (hskA !== hskB) return hskA - hskB;
      return a.candidate.char.localeCompare(b.candidate.char);
    });

    return scored.slice(0, limit).map((item) => item.candidate);
  }
}

export function createHanziLookupEngine(): HanziLookupEngine {
  return new HanziLookupEngine();
}

export const hanziLookupEngine = new HanziLookupEngine();
