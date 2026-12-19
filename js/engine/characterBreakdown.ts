/**
 * PURPOSE: Mandarin Character Decomposition, Radical Analysis & Stroke-Order Engine (Phase 12).
 * WHY THIS EXISTS: Gives learners radical/component decomposition, phonetic vs. semantic clues,
 *                  and normalized stroke polylines for interactive Tianzige writing practice.
 */

export interface CharacterComponent {
  glyph: string;
  role: 'radical' | 'semantic' | 'phonetic' | 'component';
  meaning: string;
}

export interface CharacterAnalysis {
  char: string;
  radical: string;
  radicalMeaning: string;
  structure: string;
  strokesCount: number;
  etymology: string;
  components: CharacterComponent[];
  /** Normalized 0..100 coordinate polylines for animated stroke preview */
  strokePaths: Array<Array<[number, number]>>;
}

const CHARACTER_DB: Record<string, Omit<CharacterAnalysis, 'char'>> = {
  你: {
    radical: '亻',
    radicalMeaning: 'person',
    structure: 'Left–Right (⿰)',
    strokesCount: 7,
    etymology: 'Person (亻) + phonetic 尔 (ěr) — refers directly to the person you are addressing.',
    components: [
      { glyph: '亻', role: 'radical', meaning: 'person' },
      { glyph: '尔', role: 'phonetic', meaning: 'you / thus (archaic)' }
    ],
    strokePaths: [
      [[30, 14], [14, 48]],
      [[24, 38], [24, 86]],
      [[54, 14], [40, 40]],
      [[48, 28], [84, 28], [76, 42]],
      [[63, 36], [63, 84], [54, 76]],
      [[48, 52], [38, 72]],
      [[75, 52], [88, 74]]
    ]
  },
  好: {
    radical: '女',
    radicalMeaning: 'woman',
    structure: 'Left–Right (⿰)',
    strokesCount: 6,
    etymology: 'A woman (女) with a child (子) — classically symbolizing harmony, warmth, and goodness.',
    components: [
      { glyph: '女', role: 'radical', meaning: 'woman / mother' },
      { glyph: '子', role: 'semantic', meaning: 'child' }
    ],
    strokePaths: [
      [[29, 16], [19, 58], [41, 74]],
      [[41, 36], [30, 68], [14, 84]],
      [[11, 44], [47, 39]],
      [[53, 21], [82, 21], [67, 38]],
      [[67, 38], [67, 84], [57, 76]],
      [[47, 52], [90, 52]]
    ]
  },
  我: {
    radical: '戈',
    radicalMeaning: 'halberd / weapon',
    structure: 'Single Compound',
    strokesCount: 7,
    etymology: 'Originally depicted a serrated bronze halberd (戈) held in hand; borrowed early as the first-person pronoun.',
    components: [
      { glyph: '手', role: 'semantic', meaning: 'hand (left side)' },
      { glyph: '戈', role: 'radical', meaning: 'halberd / spear' }
    ],
    strokePaths: [
      [[44, 16], [20, 26]],
      [[14, 44], [86, 36]],
      [[34, 25], [34, 84], [24, 76]],
      [[13, 66], [46, 54]],
      [[56, 12], [66, 62], [84, 86], [89, 72]],
      [[78, 48], [50, 78]],
      [[68, 16], [79, 25]]
    ]
  },
  们: {
    radical: '亻',
    radicalMeaning: 'person',
    structure: 'Left–Right (⿰)',
    strokesCount: 5,
    etymology: 'Person (亻) + phonetic 门 (mén, door) — marks plural for people.',
    components: [
      { glyph: '亻', role: 'radical', meaning: 'person' },
      { glyph: '门', role: 'phonetic', meaning: 'door / gate (mén)' }
    ],
    strokePaths: [
      [[32, 16], [14, 52]],
      [[24, 40], [24, 86]],
      [[44, 18], [52, 28]],
      [[42, 34], [42, 84]],
      [[56, 22], [84, 22], [84, 84], [74, 76]]
    ]
  },
  欢: {
    radical: '欠',
    radicalMeaning: 'yawn / open mouth',
    structure: 'Left–Right (⿰)',
    strokesCount: 6,
    etymology: 'Right hand (又) + person opening mouth in joy (欠) — expresses warm cheer and welcome.',
    components: [
      { glyph: '又', role: 'component', meaning: 'hand (simplified left)' },
      { glyph: '欠', role: 'radical', meaning: 'breath / open mouth' }
    ],
    strokePaths: [
      [[16, 28], [41, 28], [16, 74]],
      [[20, 42], [42, 68]],
      [[60, 14], [46, 44]],
      [[54, 34], [84, 34], [76, 48]],
      [[64, 44], [46, 84]],
      [[64, 54], [88, 84]]
    ]
  },
  迎: {
    radical: '辶',
    radicalMeaning: 'walk / road',
    structure: 'Lower-Left Wrap (⿺)',
    strokesCount: 7,
    etymology: 'Walking road (辶) + turning to face someone (卬) — stepping forward to greet a guest.',
    components: [
      { glyph: '辶', role: 'radical', meaning: 'walking / movement' },
      { glyph: '卬', role: 'phonetic', meaning: 'look up / face' }
    ],
    strokePaths: [
      [[54, 18], [42, 26]],
      [[42, 26], [42, 66], [58, 56]],
      [[64, 26], [84, 26], [84, 62], [76, 56]],
      [[64, 26], [64, 78]],
      [[18, 20], [26, 28]],
      [[14, 46], [26, 46], [22, 68]],
      [[12, 74], [34, 72], [58, 84], [90, 84]]
    ]
  },
  请: {
    radical: '讠',
    radicalMeaning: 'speech',
    structure: 'Left–Right (⿰)',
    strokesCount: 10,
    etymology: 'Speech (讠) + phonetic 青 (qīng) — polite verbal request ("please / invite").',
    components: [
      { glyph: '讠', role: 'radical', meaning: 'speech / words' },
      { glyph: '青', role: 'phonetic', meaning: 'blue-green (qīng)' }
    ],
    strokePaths: [
      [[20, 18], [28, 28]],
      [[12, 44], [26, 44], [26, 78], [36, 68]],
      [[44, 22], [84, 22]],
      [[64, 12], [64, 46]],
      [[48, 34], [80, 34]],
      [[38, 46], [90, 46]],
      [[50, 56], [50, 86]],
      [[50, 56], [78, 56], [78, 86], [70, 80]],
      [[52, 66], [76, 66]],
      [[52, 75], [76, 75]]
    ]
  },
  进: {
    radical: '辶',
    radicalMeaning: 'walk / road',
    structure: 'Lower-Left Wrap (⿺)',
    strokesCount: 7,
    etymology: 'Walking road (辶) + well-grid phonetic 井 (jǐng) — stepping forward or entering.',
    components: [
      { glyph: '辶', role: 'radical', meaning: 'movement / road' },
      { glyph: '井', role: 'phonetic', meaning: 'well (jǐng)' }
    ],
    strokePaths: [
      [[44, 28], [82, 28]],
      [[38, 48], [88, 48]],
      [[54, 16], [54, 52], [44, 72]],
      [[72, 14], [72, 74]],
      [[18, 20], [26, 28]],
      [[14, 46], [26, 46], [22, 68]],
      [[12, 74], [34, 72], [58, 84], [90, 84]]
    ]
  },
  来: {
    radical: '木',
    radicalMeaning: 'tree / wheat stalk',
    structure: 'Single Component',
    strokesCount: 7,
    etymology: 'Originally a pictogram of a bearded wheat plant; loaned early for "to come".',
    components: [
      { glyph: '木', role: 'radical', meaning: 'plant / stalk' },
      { glyph: '丷', role: 'component', meaning: 'grain shoots' }
    ],
    strokePaths: [
      [[24, 24], [76, 24]],
      [[28, 34], [36, 46]],
      [[72, 32], [62, 46]],
      [[14, 54], [86, 54]],
      [[50, 12], [50, 88]],
      [[48, 56], [16, 82]],
      [[52, 56], [84, 82]]
    ]
  },
  家: {
    radical: '宀',
    radicalMeaning: 'roof',
    structure: 'Top–Bottom (⿱)',
    strokesCount: 10,
    etymology: 'A roof (宀) sheltering livestock (豕, pig) — in ancient agrarian China, a home with a pig meant settled prosperity.',
    components: [
      { glyph: '宀', role: 'radical', meaning: 'roof / house' },
      { glyph: '豕', role: 'semantic', meaning: 'pig / livestock' }
    ],
    strokePaths: [
      [[48, 11], [53, 20]],
      [[20, 22], [16, 35]],
      [[20, 24], [84, 24], [77, 34]],
      [[28, 38], [72, 38]],
      [[49, 40], [24, 55]],
      [[46, 48], [58, 68], [50, 88], [40, 81]],
      [[46, 54], [22, 70]],
      [[50, 64], [20, 84]],
      [[76, 46], [58, 60]],
      [[56, 58], [86, 84]]
    ]
  },
  不: {
    radical: '一',
    radicalMeaning: 'one / ground',
    structure: 'Single Component',
    strokesCount: 4,
    etymology: 'Originally depicted the calyx of a flower; borrowed early as the universal negation adverb "not".',
    components: [{ glyph: '一', role: 'radical', meaning: 'horizontal bar' }],
    strokePaths: [
      [[18, 22], [82, 22]],
      [[54, 24], [18, 66]],
      [[50, 38], [50, 88]],
      [[60, 48], [84, 68]]
    ]
  },
  用: {
    radical: '用',
    radicalMeaning: 'use',
    structure: 'Single Component',
    strokesCount: 5,
    etymology: 'Pictogram of a wooden bucket or divination vessel — conveys practical utility ("to use / need").',
    components: [{ glyph: '用', role: 'radical', meaning: 'use / utility' }],
    strokePaths: [
      [[24, 18], [24, 62], [16, 86]],
      [[24, 20], [78, 20], [78, 86], [68, 78]],
      [[26, 42], [76, 42]],
      [[26, 62], [76, 62]],
      [[51, 22], [51, 82]]
    ]
  },
  学: {
    radical: '子',
    radicalMeaning: 'child',
    structure: 'Top–Bottom (⿱)',
    strokesCount: 8,
    etymology: 'Two hands passing knowledge over a roof (冖) to a child (子) — the essence of learning.',
    components: [
      { glyph: '⺌', role: 'component', meaning: 'simplified two hands' },
      { glyph: '冖', role: 'component', meaning: 'schoolhouse cover' },
      { glyph: '子', role: 'radical', meaning: 'child / student' }
    ],
    strokePaths: [
      [[28, 14], [35, 26]],
      [[48, 11], [54, 24]],
      [[74, 14], [64, 28]],
      [[18, 32], [14, 46]],
      [[18, 34], [84, 34], [76, 44]],
      [[32, 48], [66, 48], [52, 60]],
      [[52, 60], [52, 88], [41, 80]],
      [[16, 68], [86, 68]]
    ]
  },
  习: {
    radical: '乙',
    radicalMeaning: 'second / wing stroke',
    structure: 'Single Component',
    strokesCount: 3,
    etymology: 'Simplified from 習 (feathers flapping repeatedly) — a young bird practicing flight.',
    components: [{ glyph: '乙', role: 'radical', meaning: 'wing curve' }],
    strokePaths: [
      [[24, 20], [80, 20], [76, 84], [64, 74]],
      [[34, 38], [46, 48]],
      [[22, 74], [58, 56]]
    ]
  },
  准: {
    radical: '冫',
    radicalMeaning: 'ice',
    structure: 'Left–Right (⿰)',
    strokesCount: 10,
    etymology: 'Water/ice level (冫) + phonetic 隹 (zhuī, bird) — originally a water-level gauge for accuracy ("accurate / prepare").',
    components: [
      { glyph: '冫', role: 'radical', meaning: 'ice / level' },
      { glyph: '隹', role: 'phonetic', meaning: 'short-tailed bird' }
    ],
    strokePaths: [
      [[18, 22], [28, 32]],
      [[14, 72], [30, 50]],
      [[48, 14], [34, 48]],
      [[42, 34], [42, 86]],
      [[64, 14], [70, 26]],
      [[44, 32], [84, 32]],
      [[64, 34], [64, 80]],
      [[44, 48], [80, 48]],
      [[44, 64], [80, 64]],
      [[44, 80], [88, 80]]
    ]
  },
  备: {
    radical: '夂',
    radicalMeaning: 'go slowly',
    structure: 'Top–Bottom (⿱)',
    strokesCount: 8,
    etymology: 'Simplified form combining 夂 over field (田) — preparing provisions in advance.',
    components: [
      { glyph: '夂', role: 'radical', meaning: 'stride' },
      { glyph: '田', role: 'semantic', meaning: 'field / provisions' }
    ],
    strokePaths: [
      [[44, 12], [24, 36]],
      [[40, 22], [68, 22], [22, 54]],
      [[36, 30], [86, 54]],
      [[28, 58], [28, 86]],
      [[28, 58], [74, 58], [74, 86]],
      [[51, 60], [51, 84]],
      [[30, 72], [72, 72]],
      [[30, 84], [72, 84]]
    ]
  },
  看: {
    radical: '目',
    radicalMeaning: 'eye',
    structure: 'Top–Bottom (⿱)',
    strokesCount: 9,
    etymology: 'A hand (手) shading an eye (目) to peer into the distance — literally "to look / watch".',
    components: [
      { glyph: '手', role: 'semantic', meaning: 'shading hand' },
      { glyph: '目', role: 'radical', meaning: 'eye' }
    ],
    strokePaths: [
      [[68, 12], [28, 22]],
      [[22, 34], [78, 30]],
      [[14, 48], [86, 44]],
      [[50, 20], [30, 64], [14, 78]],
      [[36, 54], [36, 88]],
      [[36, 54], [72, 54], [72, 88]],
      [[38, 65], [70, 65]],
      [[38, 75], [70, 75]],
      [[38, 86], [70, 86]]
    ]
  },
  吃: {
    radical: '口',
    radicalMeaning: 'mouth',
    structure: 'Left–Right (⿰)',
    strokesCount: 6,
    etymology: 'Mouth (口) + phonetic 乞 (qǐ) — action of eating.',
    components: [
      { glyph: '口', role: 'radical', meaning: 'mouth' },
      { glyph: '乞', role: 'phonetic', meaning: 'beg / ask (qǐ)' }
    ],
    strokePaths: [
      [[16, 28], [16, 66]],
      [[16, 28], [36, 28], [34, 62]],
      [[18, 62], [35, 62]],
      [[56, 14], [42, 44]],
      [[52, 32], [84, 32]],
      [[48, 50], [74, 50], [52, 78], [76, 84], [88, 84], [88, 70]]
    ]
  },
  喝: {
    radical: '口',
    radicalMeaning: 'mouth',
    structure: 'Left–Right (⿰)',
    strokesCount: 12,
    etymology: 'Mouth (口) + phonetic 曷 (hé) — action of drinking.',
    components: [
      { glyph: '口', role: 'radical', meaning: 'mouth' },
      { glyph: '曷', role: 'phonetic', meaning: 'why / thirst (hé)' }
    ],
    strokePaths: [
      [[14, 28], [14, 64]],
      [[14, 28], [32, 28], [30, 60]],
      [[16, 60], [31, 60]],
      [[46, 16], [46, 42]],
      [[46, 16], [78, 16], [78, 42]],
      [[48, 28], [76, 28]],
      [[48, 40], [76, 40]],
      [[54, 44], [38, 62]],
      [[50, 52], [86, 52], [82, 86], [72, 78]],
      [[66, 58], [50, 74]],
      [[56, 66], [70, 74]],
      [[44, 62], [44, 80], [70, 80]]
    ]
  },
  茶: {
    radical: '艹',
    radicalMeaning: 'grass / plant',
    structure: 'Top–Bottom (⿱)',
    strokesCount: 9,
    etymology: 'Grass/leaves (艹) + person (人) resting beneath a tree (木) — brewing leaves from the tea tree.',
    components: [
      { glyph: '艹', role: 'radical', meaning: 'plant / leaf' },
      { glyph: '人', role: 'component', meaning: 'person' },
      { glyph: '木', role: 'semantic', meaning: 'tree' }
    ],
    strokePaths: [
      [[16, 22], [84, 22]],
      [[34, 12], [34, 32]],
      [[66, 12], [66, 32]],
      [[50, 32], [14, 62]],
      [[50, 36], [86, 62]],
      [[26, 64], [74, 64]],
      [[50, 50], [50, 88], [42, 80]],
      [[36, 72], [20, 84]],
      [[64, 72], [80, 84]]
    ]
  },
  谢: {
    radical: '讠',
    radicalMeaning: 'speech',
    structure: 'Left–Right (⿰)',
    strokesCount: 12,
    etymology: 'Speech (讠) + phonetic 射 (shè, shoot/direct) — expressing gratitude in words.',
    components: [
      { glyph: '讠', role: 'radical', meaning: 'speech / words' },
      { glyph: '身', role: 'component', meaning: 'body / bow' },
      { glyph: '寸', role: 'component', meaning: 'hand / inch' }
    ],
    strokePaths: [
      [[16, 18], [24, 28]],
      [[10, 44], [22, 44], [22, 76], [30, 66]],
      [[48, 12], [42, 22]],
      [[36, 24], [36, 60]],
      [[36, 24], [56, 24], [56, 84], [48, 76]],
      [[38, 36], [54, 36]],
      [[38, 48], [54, 48]],
      [[30, 62], [60, 54]],
      [[60, 44], [32, 78]],
      [[64, 38], [90, 38]],
      [[80, 14], [80, 86], [70, 78]],
      [[66, 52], [74, 64]]
    ]
  },
  真: {
    radical: '目',
    radicalMeaning: 'eye',
    structure: 'Top–Bottom (⿱)',
    strokesCount: 10,
    etymology: 'Originally depicted transformation/uprightness — now means "true / genuine / really".',
    components: [
      { glyph: '十', role: 'component', meaning: 'ten / top cross' },
      { glyph: '目', role: 'radical', meaning: 'eye / inspect' },
      { glyph: '八', role: 'component', meaning: 'base legs' }
    ],
    strokePaths: [
      [[20, 20], [80, 20]],
      [[50, 10], [50, 30]],
      [[30, 30], [30, 72]],
      [[30, 30], [70, 30], [70, 72]],
      [[32, 42], [68, 42]],
      [[32, 52], [68, 52]],
      [[32, 62], [68, 62]],
      [[14, 72], [86, 72]],
      [[38, 78], [20, 90]],
      [[62, 78], [80, 90]]
    ]
  },
  明: {
    radical: '日',
    radicalMeaning: 'sun',
    structure: 'Left–Right (⿰)',
    strokesCount: 8,
    etymology: 'Sun (日) beside moon (月) — combined radiance meaning "bright / clear / tomorrow".',
    components: [
      { glyph: '日', role: 'radical', meaning: 'sun' },
      { glyph: '月', role: 'semantic', meaning: 'moon' }
    ],
    strokePaths: [
      [[18, 22], [18, 72]],
      [[18, 22], [40, 22], [40, 70]],
      [[20, 46], [38, 46]],
      [[20, 68], [38, 68]],
      [[56, 16], [56, 62], [46, 88]],
      [[56, 16], [82, 16], [82, 86], [72, 78]],
      [[58, 40], [80, 40]],
      [[58, 60], [80, 60]]
    ]
  },
  天: {
    radical: '大',
    radicalMeaning: 'big / person',
    structure: 'Single Component',
    strokesCount: 4,
    etymology: 'A horizontal line above a standing person (大) — what stretches above one’s head: "sky / day".',
    components: [
      { glyph: '一', role: 'semantic', meaning: 'sky line above' },
      { glyph: '大', role: 'radical', meaning: 'person with outstretched arms' }
    ],
    strokePaths: [
      [[24, 24], [76, 24]],
      [[16, 48], [84, 48]],
      [[50, 26], [46, 58], [16, 86]],
      [[48, 52], [84, 86]]
    ]
  },
  时: {
    radical: '日',
    radicalMeaning: 'sun',
    structure: 'Left–Right (⿰)',
    strokesCount: 7,
    etymology: 'Sun (日) + inch/measure (寸) — measuring the sun’s movement: "time / hour".',
    components: [
      { glyph: '日', role: 'radical', meaning: 'sun / day' },
      { glyph: '寸', role: 'semantic', meaning: 'measure / inch' }
    ],
    strokePaths: [
      [[16, 22], [16, 74]],
      [[16, 22], [38, 22], [38, 72]],
      [[18, 46], [36, 46]],
      [[18, 70], [36, 70]],
      [[46, 38], [88, 38]],
      [[72, 14], [72, 86], [60, 78]],
      [[50, 52], [60, 64]]
    ]
  },
  间: {
    radical: '门',
    radicalMeaning: 'door / gate',
    structure: 'Enclosure (⿵)',
    strokesCount: 7,
    etymology: 'Sunlight (日) shining through a doorway (门) — the space or interval between ("between / room / time").',
    components: [
      { glyph: '门', role: 'radical', meaning: 'doorway' },
      { glyph: '日', role: 'semantic', meaning: 'sunlight peeking through' }
    ],
    strokePaths: [
      [[22, 14], [30, 24]],
      [[18, 30], [18, 86]],
      [[38, 18], [82, 18], [82, 86], [72, 78]],
      [[36, 40], [36, 76]],
      [[36, 40], [64, 40], [64, 76]],
      [[38, 58], [62, 58]],
      [[38, 74], [62, 74]]
    ]
  },
  喜: {
    radical: '口',
    radicalMeaning: 'mouth',
    structure: 'Top–Bottom (⿱)',
    strokesCount: 12,
    etymology: 'Festive drum above a smiling mouth (口) — evokes celebration and delight.',
    components: [
      { glyph: '吉', role: 'semantic', meaning: 'auspicious / lucky' },
      { glyph: '口', role: 'radical', meaning: 'laughing mouth' }
    ],
    strokePaths: [
      [[24, 18], [76, 18]],
      [[50, 10], [50, 28]],
      [[30, 28], [70, 28]],
      [[32, 36], [32, 48]],
      [[32, 36], [68, 36], [68, 48]],
      [[34, 48], [66, 48]],
      [[34, 54], [40, 62]],
      [[66, 52], [60, 62]],
      [[14, 64], [86, 64]],
      [[30, 72], [30, 88]],
      [[30, 72], [70, 72], [70, 88]],
      [[32, 86], [68, 86]]
    ]
  },
  心: {
    radical: '心',
    radicalMeaning: 'heart',
    structure: 'Single Component',
    strokesCount: 4,
    etymology: 'Pictogram of a human heart — root of emotion, thought, and intention across hundreds of characters.',
    components: [{ glyph: '心', role: 'radical', meaning: 'heart / mind' }],
    strokePaths: [
      [[22, 52], [14, 72]],
      [[32, 46], [42, 76], [72, 78], [78, 62]],
      [[48, 30], [56, 46]],
      [[74, 44], [88, 62]]
    ]
  },
  中: {
    radical: '丨',
    radicalMeaning: 'vertical line',
    structure: 'Single Component',
    strokesCount: 4,
    etymology: 'A vertical staff piercing the exact center of a rectangle — "center / middle / China".',
    components: [
      { glyph: '口', role: 'component', meaning: 'frame / target' },
      { glyph: '丨', role: 'radical', meaning: 'center axis' }
    ],
    strokePaths: [
      [[20, 32], [24, 62]],
      [[20, 32], [80, 32], [76, 60]],
      [[24, 58], [76, 58]],
      [[50, 12], [50, 90]]
    ]
  },
  国: {
    radical: '囗',
    radicalMeaning: 'enclosure / border',
    structure: 'Full Enclosure (⿴)',
    strokesCount: 8,
    etymology: 'Jade/treasure (玉) safeguarded within national borders (囗) — "country / nation".',
    components: [
      { glyph: '囗', role: 'radical', meaning: 'borders / enclosure' },
      { glyph: '玉', role: 'semantic', meaning: 'jade / royal seal' }
    ],
    strokePaths: [
      [[18, 16], [18, 86]],
      [[18, 16], [82, 16], [82, 86]],
      [[32, 34], [68, 34]],
      [[50, 36], [50, 70]],
      [[36, 52], [64, 52]],
      [[28, 70], [72, 70]],
      [[60, 58], [67, 65]],
      [[20, 84], [80, 84]]
    ]
  },
  人: {
    radical: '人',
    radicalMeaning: 'person',
    structure: 'Single Component',
    strokesCount: 2,
    etymology: 'Pictogram of a person striding upright on two legs.',
    components: [{ glyph: '人', role: 'radical', meaning: 'person' }],
    strokePaths: [
      [[52, 16], [42, 54], [16, 86]],
      [[46, 44], [84, 86]]
    ]
  },
  大: {
    radical: '大',
    radicalMeaning: 'big',
    structure: 'Single Component',
    strokesCount: 3,
    etymology: 'A person standing tall with arms stretched wide — "big / great".',
    components: [{ glyph: '大', role: 'radical', meaning: 'big / wide' }],
    strokePaths: [
      [[16, 40], [84, 40]],
      [[50, 14], [46, 56], [16, 86]],
      [[48, 48], [84, 86]]
    ]
  },
  水: {
    radical: '水',
    radicalMeaning: 'water',
    structure: 'Single Component',
    strokesCount: 4,
    etymology: 'A flowing river channel flanked by ripples on both sides.',
    components: [{ glyph: '水', role: 'radical', meaning: 'water / stream' }],
    strokePaths: [
      [[50, 12], [50, 88], [38, 78]],
      [[18, 44], [38, 44], [16, 78]],
      [[80, 28], [56, 48]],
      [[54, 46], [86, 80]]
    ]
  },
  火: {
    radical: '火',
    radicalMeaning: 'fire',
    structure: 'Single Component',
    strokesCount: 4,
    etymology: 'Dancing sparks rising on either side of a central flame.',
    components: [{ glyph: '火', role: 'radical', meaning: 'fire / flame' }],
    strokePaths: [
      [[24, 38], [18, 56]],
      [[78, 34], [62, 50]],
      [[50, 14], [46, 58], [16, 86]],
      [[48, 52], [84, 86]]
    ]
  },
  电: {
    radical: '田',
    radicalMeaning: 'lightning field',
    structure: 'Single Component',
    strokesCount: 5,
    etymology: 'Simplified from 電 (rain + lightning bolt) — depicts a crackling streak of lightning ("electricity").',
    components: [{ glyph: '电', role: 'radical', meaning: 'lightning bolt' }],
    strokePaths: [
      [[22, 30], [26, 66]],
      [[22, 30], [76, 30], [72, 64]],
      [[26, 47], [72, 47]],
      [[28, 63], [70, 63]],
      [[48, 12], [48, 82], [58, 86], [84, 86], [84, 72]]
    ]
  },
  影: {
    radical: '彡',
    radicalMeaning: 'rays / bristles',
    structure: 'Left–Right (⿰)',
    strokesCount: 15,
    etymology: 'Scenery/light (景) + three light rays (彡) — cast shadows, reflections, and cinema ("shadow / film").',
    components: [
      { glyph: '景', role: 'phonetic', meaning: 'scenery / view (jǐng)' },
      { glyph: '彡', role: 'radical', meaning: 'rays of light / shadow' }
    ],
    strokePaths: [
      [[22, 14], [22, 36]],
      [[22, 14], [52, 14], [52, 36]],
      [[24, 25], [50, 25]],
      [[24, 35], [50, 35]],
      [[36, 40], [39, 46]],
      [[14, 48], [58, 48]],
      [[22, 56], [22, 70]],
      [[22, 56], [50, 56], [50, 70]],
      [[24, 68], [48, 68]],
      [[36, 70], [36, 88], [30, 82]],
      [[24, 74], [14, 84]],
      [[48, 74], [56, 82]],
      [[84, 18], [66, 38]],
      [[86, 44], [64, 64]],
      [[88, 68], [62, 88]]
    ]
  }
};

export function extractChineseCharacters(text: string): string[] {
  const matches = text.match(/[\u4e00-\u9fff]/g) || [];
  return Array.from(new Set(matches));
}

export function analyzeCharacter(char: string): CharacterAnalysis {
  const clean = char.trim().slice(0, 1);
  const found = CHARACTER_DB[clean];
  if (found) {
    return { char: clean, ...found };
  }

  return {
    char: clean,
    radical: clean,
    radicalMeaning: 'Core Hanzi glyph',
    structure: 'Standard Square Form',
    strokesCount: 0,
    etymology:
      'Trace this character inside the Tianzige (田字格) grid from top-to-bottom and left-to-right to reinforce visual muscle memory.',
    components: [{ glyph: clean, role: 'component', meaning: 'Primary character unit' }],
    strokePaths: []
  };
}
