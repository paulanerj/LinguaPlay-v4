/**
 * PURPOSE: Mandarin Character Decomposition, Radical Analysis & Stroke-Order Engine (Phase 12).
 * WHY THIS EXISTS: Gives learners radical/component decomposition, phonetic vs. semantic clues,
 *                  and normalized stroke polylines for interactive Tianzige writing practice.
 */

import { extractHanziChars, HANZI_RE, isHanziChar } from './sharedUtils.ts';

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
  },
  铁: {
    radical: '钅',
    radicalMeaning: 'metal / gold',
    structure: 'Left–Right (⿰)',
    strokesCount: 10,
    etymology: 'Metal (钅) + phonetic 失 (shī) — forged iron, metal, or iron-willed resolve.',
    components: [
      { glyph: '钅', role: 'radical', meaning: 'metal / gold' },
      { glyph: '失', role: 'phonetic', meaning: 'lose / slip (shī)' }
    ],
    strokePaths: []
  },
  扇: {
    radical: '户',
    radicalMeaning: 'door / shutter',
    structure: 'Upper-Left Wrap (⿸)',
    strokesCount: 10,
    etymology: 'A hinged door panel (户) paired with feathers/wings (羽) — a hand fan or swinging leaf of a door.',
    components: [
      { glyph: '户', role: 'radical', meaning: 'door / household' },
      { glyph: '羽', role: 'semantic', meaning: 'feathers / wings' }
    ],
    strokePaths: []
  },
  公: {
    radical: '八',
    radicalMeaning: 'divide / open',
    structure: 'Top–Bottom (⿱)',
    strokesCount: 4,
    etymology: 'Dividing equally (八) over private share (厶) — what is shared fairly in public ("public / duke / lord").',
    components: [
      { glyph: '八', role: 'radical', meaning: 'divide / open' },
      { glyph: '厶', role: 'semantic', meaning: 'private / self' }
    ],
    strokePaths: []
  },
  主: {
    radical: '丶',
    radicalMeaning: 'flame / dot',
    structure: 'Single Component',
    strokesCount: 5,
    etymology: 'A glowing flame (丶) burning atop an oil-lamp stand (王) — the guiding center, host, or ruler ("master / princess 公主").',
    components: [
      { glyph: '丶', role: 'radical', meaning: 'lamp flame' },
      { glyph: '王', role: 'component', meaning: 'lamp stand / king' }
    ],
    strokePaths: []
  },
  片: {
    radical: '片',
    radicalMeaning: 'slice / wood slab',
    structure: 'Single Component',
    strokesCount: 4,
    etymology: 'Right half of a split tree trunk (木) — a thin flat slice, film reel, or sheet.',
    components: [{ glyph: '片', role: 'radical', meaning: 'thin slice / film' }],
    strokePaths: []
  },
  名: {
    radical: '口',
    radicalMeaning: 'mouth',
    structure: 'Top–Bottom (⿱)',
    strokesCount: 6,
    etymology: 'Dusk/evening (夕) + mouth (口) — calling out your name in the dark so others recognize you.',
    components: [
      { glyph: '夕', role: 'semantic', meaning: 'evening / dusk' },
      { glyph: '口', role: 'radical', meaning: 'mouth / call out' }
    ],
    strokePaths: []
  },
  歇: {
    radical: '欠',
    radicalMeaning: 'yawn / exhale',
    structure: 'Left–Right (⿰)',
    strokesCount: 13,
    etymology: 'Phonetic 曷 (hé) + exhaling/yawning person (欠) — pausing to catch one’s breath and rest.',
    components: [
      { glyph: '曷', role: 'phonetic', meaning: 'why / halt (hé)' },
      { glyph: '欠', role: 'radical', meaning: 'exhale / yawn' }
    ],
    strokePaths: []
  },
  息: {
    radical: '心',
    radicalMeaning: 'heart',
    structure: 'Top–Bottom (⿱)',
    strokesCount: 10,
    etymology: 'Nose/self (自) above heart (心) — steady breath rising from the heart ("breath / rest / news").',
    components: [
      { glyph: '自', role: 'semantic', meaning: 'nose / self' },
      { glyph: '心', role: 'radical', meaning: 'heart / breath' }
    ],
    strokePaths: []
  },
  去: {
    radical: '厶',
    radicalMeaning: 'private / vessel',
    structure: 'Top–Bottom (⿱)',
    strokesCount: 5,
    etymology: 'A person leaving a dwelling — now the core verb "to go / depart".',
    components: [
      { glyph: '土', role: 'component', meaning: 'earth / ground' },
      { glyph: '厶', role: 'radical', meaning: 'enclosure / departure' }
    ],
    strokePaths: []
  },
  会: {
    radical: '人',
    radicalMeaning: 'person / roof',
    structure: 'Top–Bottom (⿱)',
    strokesCount: 6,
    etymology: 'People gathered beneath a roof (人) + cloud/speech (云) — meeting together, or knowing how ("can / will / meeting").',
    components: [
      { glyph: '人', role: 'radical', meaning: 'gathering roof' },
      { glyph: '云', role: 'semantic', meaning: 'speak / clouds' }
    ],
    strokePaths: []
  },
  儿: {
    radical: '儿',
    radicalMeaning: 'legs / child',
    structure: 'Single Component',
    strokesCount: 2,
    etymology: 'Simplified from 兒 — a child’s legs; also serves as the Mandarin erhua (-r) suffix.',
    components: [{ glyph: '儿', role: 'radical', meaning: 'child / legs' }],
    strokePaths: []
  },
  吧: {
    radical: '口',
    radicalMeaning: 'mouth',
    structure: 'Left–Right (⿰)',
    strokesCount: 7,
    etymology: 'Mouth (口) + phonetic 巴 (bā) — softens suggestions or seeks gentle agreement at sentence end.',
    components: [
      { glyph: '口', role: 'radical', meaning: 'mouth / speech' },
      { glyph: '巴', role: 'phonetic', meaning: 'cling / hope (bā)' }
    ],
    strokePaths: []
  },
  这: {
    radical: '辶',
    radicalMeaning: 'walk / road',
    structure: 'Lower-Left Wrap (⿺)',
    strokesCount: 7,
    etymology: 'Road (辶) + script/mark (文) — pointing to what is right here ("this").',
    components: [
      { glyph: '辶', role: 'radical', meaning: 'walk / road' },
      { glyph: '文', role: 'component', meaning: 'script / pattern' }
    ],
    strokePaths: []
  },
  那: {
    radical: '阝',
    radicalMeaning: 'city / region',
    structure: 'Left–Right (⿰)',
    strokesCount: 6,
    etymology: 'Originally a distant state name with city radical 阝 on the right — now means "that / there".',
    components: [
      { glyph: '冄', role: 'component', meaning: 'ancient phonetic' },
      { glyph: '阝', role: 'radical', meaning: 'city / place (right)' }
    ],
    strokePaths: []
  },
  是: {
    radical: '日',
    radicalMeaning: 'sun',
    structure: 'Top–Bottom (⿱)',
    strokesCount: 9,
    etymology: 'Sun (日) standing straight and true (正) — what is clear and upright ("to be / correct").',
    components: [
      { glyph: '日', role: 'radical', meaning: 'sun / clarity' },
      { glyph: '疋', role: 'semantic', meaning: 'straight / foot' }
    ],
    strokePaths: []
  },
  有: {
    radical: '月',
    radicalMeaning: 'meat / moon',
    structure: 'Upper-Left Wrap (⿸)',
    strokesCount: 6,
    etymology: 'A hand holding meat (月/肉) — concrete symbol of possession ("to have / there is").',
    components: [
      { glyph: '𠂇', role: 'semantic', meaning: 'hand' },
      { glyph: '月', role: 'radical', meaning: 'meat / flesh' }
    ],
    strokePaths: []
  },
  在: {
    radical: '土',
    radicalMeaning: 'earth',
    structure: 'Upper-Left Wrap (⿸)',
    strokesCount: 6,
    etymology: 'A sprout rooted firmly in earth (土) — marks location or ongoing presence ("at / in / exist").',
    components: [
      { glyph: '𠂇', role: 'component', meaning: 'sprout / timber' },
      { glyph: '土', role: 'radical', meaning: 'earth / ground' }
    ],
    strokePaths: []
  },
  的: {
    radical: '白',
    radicalMeaning: 'white / bright',
    structure: 'Left–Right (⿰)',
    strokesCount: 8,
    etymology: 'White/bright (白) + ladle/target (勺) — originally "bright bullseye", now the universal possessive/modifier particle.',
    components: [
      { glyph: '白', role: 'radical', meaning: 'white / clear' },
      { glyph: '勺', role: 'phonetic', meaning: 'spoon / target (sháo)' }
    ],
    strokePaths: []
  },
  说: {
    radical: '讠',
    radicalMeaning: 'speech',
    structure: 'Left–Right (⿰)',
    strokesCount: 9,
    etymology: 'Speech (讠) + exchange/joy (兑) — sharing thoughts aloud ("to speak / say / explain").',
    components: [
      { glyph: '讠', role: 'radical', meaning: 'speech / words' },
      { glyph: '兑', role: 'phonetic', meaning: 'exchange / open (duì)' }
    ],
    strokePaths: []
  },
  话: {
    radical: '讠',
    radicalMeaning: 'speech',
    structure: 'Left–Right (⿰)',
    strokesCount: 8,
    etymology: 'Speech (讠) + tongue (舌) — spoken words, dialect, or conversation.',
    components: [
      { glyph: '讠', role: 'radical', meaning: 'speech / words' },
      { glyph: '舌', role: 'semantic', meaning: 'tongue' }
    ],
    strokePaths: []
  },
  听: {
    radical: '口',
    radicalMeaning: 'mouth',
    structure: 'Left–Right (⿰)',
    strokesCount: 7,
    etymology: 'Mouth (口) + axe/weight (斤, phonetic) — attentive listening ("to listen / hear").',
    components: [
      { glyph: '口', role: 'radical', meaning: 'mouth / voice' },
      { glyph: '斤', role: 'phonetic', meaning: 'axe / catty (jīn)' }
    ],
    strokePaths: []
  },
  想: {
    radical: '心',
    radicalMeaning: 'heart',
    structure: 'Top–Bottom (⿱)',
    strokesCount: 13,
    etymology: 'Mutual/image (相, tree + eye) above heart (心) — holding a mental image in your heart ("think / want / miss").',
    components: [
      { glyph: '相', role: 'phonetic', meaning: 'appearance / mutual (xiāng)' },
      { glyph: '心', role: 'radical', meaning: 'heart / mind' }
    ],
    strokePaths: []
  },
  知: {
    radical: '矢',
    radicalMeaning: 'arrow',
    structure: 'Left–Right (⿰)',
    strokesCount: 8,
    etymology: 'Arrow (矢) + mouth (口) — speaking straight to the mark like an arrow ("to know").',
    components: [
      { glyph: '矢', role: 'radical', meaning: 'arrow / swift' },
      { glyph: '口', role: 'semantic', meaning: 'mouth / speech' }
    ],
    strokePaths: []
  },
  道: {
    radical: '辶',
    radicalMeaning: 'walk / road',
    structure: 'Lower-Left Wrap (⿺)',
    strokesCount: 12,
    etymology: 'Walking road (辶) + head (首) — leading the way forward ("way / path / principle / Dao").',
    components: [
      { glyph: '辶', role: 'radical', meaning: 'road / walk' },
      { glyph: '首', role: 'semantic', meaning: 'head / lead' }
    ],
    strokePaths: []
  },
  要: {
    radical: '女',
    radicalMeaning: 'woman',
    structure: 'Top–Bottom (⿱)',
    strokesCount: 9,
    etymology: 'Originally depicted hands on one’s waist (vital center) — evolved to mean "essential / want / will".',
    components: [
      { glyph: '西', role: 'component', meaning: 'cover / west shape' },
      { glyph: '女', role: 'radical', meaning: 'woman / figure' }
    ],
    strokePaths: []
  },
  房: {
    radical: '户',
    radicalMeaning: 'door / house',
    structure: 'Upper-Left Wrap (⿸)',
    strokesCount: 8,
    etymology: 'Door/household (户) + phonetic 方 (fāng, square) — a walled room or house.',
    components: [
      { glyph: '户', role: 'radical', meaning: 'door / dwelling' },
      { glyph: '方', role: 'phonetic', meaning: 'square / side (fāng)' }
    ],
    strokePaths: []
  },
  前: {
    radical: '刂',
    radicalMeaning: 'knife',
    structure: 'Top–Bottom (⿱)',
    strokesCount: 9,
    etymology: 'Originally a foot stepping onto a boat moving forward — "in front / ahead / before".',
    components: [
      { glyph: '月', role: 'component', meaning: 'boat (original form)' },
      { glyph: '刂', role: 'radical', meaning: 'standing knife' }
    ],
    strokePaths: []
  },
  面: {
    radical: '面',
    radicalMeaning: 'face / surface',
    structure: 'Single Component',
    strokesCount: 9,
    etymology: 'An eye framed inside the outline of a head — "face / surface / side / noodles".',
    components: [{ glyph: '面', role: 'radical', meaning: 'face / surface' }],
    strokePaths: []
  },
  山: {
    radical: '山',
    radicalMeaning: 'mountain',
    structure: 'Single Component',
    strokesCount: 3,
    etymology: 'Classic pictogram of three jagged mountain peaks rising against the horizon.',
    components: [{ glyph: '山', role: 'radical', meaning: 'mountain peaks' }],
    strokePaths: []
  },
  风: {
    radical: '风',
    radicalMeaning: 'wind',
    structure: 'Enclosure (几)',
    strokesCount: 4,
    etymology: 'Simplified from 風 — billowing sails catching the wind.',
    components: [
      { glyph: '几', role: 'radical', meaning: 'wind frame' },
      { glyph: '乂', role: 'component', meaning: 'swirling gusts' }
    ],
    strokePaths: []
  },
  王: {
    radical: '王',
    radicalMeaning: 'king / jade',
    structure: 'Single Component',
    strokesCount: 4,
    etymology: 'Three horizontal bars (heaven, humanity, earth) unified by one vertical sovereign axis — "king".',
    components: [{ glyph: '王', role: 'radical', meaning: 'king / sovereign' }],
    strokePaths: []
  },
  牛: {
    radical: '牛',
    radicalMeaning: 'ox / cow',
    structure: 'Single Component',
    strokesCount: 4,
    etymology: 'Pictogram of an ox’s head and curved horns seen from the front.',
    components: [{ glyph: '牛', role: 'radical', meaning: 'ox / bull' }],
    strokePaths: []
  },
  借: {
    radical: '亻',
    radicalMeaning: 'person',
    structure: 'Left–Right (⿰)',
    strokesCount: 10,
    etymology: 'Person (亻) + phonetic 昔 (xī, past/stacked) — borrowing or lending between people.',
    components: [
      { glyph: '亻', role: 'radical', meaning: 'person' },
      { glyph: '昔', role: 'phonetic', meaning: 'formerly (xī)' }
    ],
    strokePaths: []
  },
  给: {
    radical: '纟',
    radicalMeaning: 'silk / thread',
    structure: 'Left–Right (⿰)',
    strokesCount: 9,
    etymology: 'Silk thread (纟) + join/fit (合) — supplying and handing over ("to give / for").',
    components: [
      { glyph: '纟', role: 'radical', meaning: 'silk / supply' },
      { glyph: '合', role: 'phonetic', meaning: 'join / fit (hé)' }
    ],
    strokePaths: []
  },
  走: {
    radical: '走',
    radicalMeaning: 'walk / run',
    structure: 'Top–Bottom (⿱)',
    strokesCount: 7,
    etymology: 'A figure swinging arms over a striding foot (止) — "to walk / leave".',
    components: [
      { glyph: '土', role: 'component', meaning: 'striding upper body' },
      { glyph: '止', role: 'semantic', meaning: 'foot / step' }
    ],
    strokePaths: []
  },
  回: {
    radical: '囗',
    radicalMeaning: 'enclosure',
    structure: 'Full Enclosure (⿴)',
    strokesCount: 6,
    etymology: 'A spiral whirlpool turning back on itself — "to return / circle back / answer".',
    components: [
      { glyph: '囗', role: 'radical', meaning: 'outer loop' },
      { glyph: '口', role: 'component', meaning: 'inner center' }
    ],
    strokePaths: []
  },
  一: {
    radical: '一',
    radicalMeaning: 'one',
    structure: 'Single Component',
    strokesCount: 1,
    etymology: 'A single horizontal bar — unity, the number one, and the foundational brush stroke.',
    components: [{ glyph: '一', role: 'radical', meaning: 'one / unity' }],
    strokePaths: [[[14, 50], [86, 50]]]
  }
};

export interface ComponentDetail {
  glyph: string;
  pinyin: string;
  meaning: string;
  mnemonic: string;
  isTraceableHanzi: boolean;
}

const COMPONENT_DETAILS: Record<string, { pinyin: string; meaning: string; mnemonic: string }> = {
  亻: { pinyin: 'rén', meaning: 'person (standing left)', mnemonic: 'Side-form of 人; almost always signals people, actions, or human relationships (你, 们, 他, 借).' },
  人: { pinyin: 'rén', meaning: 'person', mnemonic: 'Two legs striding upright; appears as a roof or core in human concepts (大, 会, 从).' },
  女: { pinyin: 'nǚ', meaning: 'woman / mother', mnemonic: 'Traditional kneeling figure; appears in family and relational words (好, 妈, 她, 要).' },
  子: { pinyin: 'zǐ', meaning: 'child / seed', mnemonic: 'A swaddled infant with outstretched arms; also a common noun suffix (好, 学, 房子).' },
  口: { pinyin: 'kǒu', meaning: 'mouth / opening', mnemonic: 'An open mouth; signals speaking, eating, sound particles, or doorways (吃, 喝, 听, 吧, 名).' },
  讠: { pinyin: 'yán', meaning: 'speech / words', mnemonic: 'Simplified form of 言; marks verbs and nouns of language and thought (请, 说, 话, 谢).' },
  辶: { pinyin: 'chuò', meaning: 'walk / road', mnemonic: 'A winding road under a foot; signals motion, distance, or arrival (进, 迎, 这, 道, 还).' },
  钅: { pinyin: 'jīn', meaning: 'metal / gold', mnemonic: 'Simplified left form of 金; marks metals, tools, and forged objects (铁, 钱, 银, 钟).' },
  户: { pinyin: 'hù', meaning: 'door / household', mnemonic: 'One leaf of a double door; signals houses, rooms, and hinged objects (房, 扇, 所).' },
  羽: { pinyin: 'yǔ', meaning: 'feathers / wings', mnemonic: 'Two feathered wings side by side; evokes flight, lightness, and fanning air (扇, 习/習).' },
  心: { pinyin: 'xīn', meaning: 'heart / mind', mnemonic: 'Seat of emotion and cognition; appears at the base of feelings and thoughts (想, 息, 思).' },
  忄: { pinyin: 'xīn', meaning: 'heart (left form)', mnemonic: 'Standing heart radical on the left; marks emotions and mental states (快, 慢, 情, 忙).' },
  手: { pinyin: 'shǒu', meaning: 'hand', mnemonic: 'Five fingers spread; marks manual actions (看, 我, 拿).' },
  扌: { pinyin: 'shǒu', meaning: 'hand (left form)', mnemonic: 'Side form of 手; appears on hundreds of physical action verbs (把, 找, 打, 拿).' },
  木: { pinyin: 'mù', meaning: 'tree / wood', mnemonic: 'Trunk with branches above and roots below; signals trees, timber, and plants (来, 茶, 树, 桌).' },
  艹: { pinyin: 'cǎo', meaning: 'grass / plant', mnemonic: 'Twin sprouts atop a character; signals herbs, leaves, flowers, and vegetation (茶, 花, 药).' },
  氵: { pinyin: 'shuǐ', meaning: 'water (three drops)', mnemonic: 'Three water droplets on the left; signals liquids, rivers, washing, and flow (没, 海, 汽, 汤).' },
  水: { pinyin: 'shuǐ', meaning: 'water / stream', mnemonic: 'Central river current with rippling droplets on both sides.' },
  火: { pinyin: 'huǒ', meaning: 'fire / flame', mnemonic: 'Sparks rising around a bright flame; signals heat, cooking, and light (烧, 热, 灯).' },
  日: { pinyin: 'rì', meaning: 'sun / day', mnemonic: 'Sun disc with a glowing core; signals light, clarity, and time (明, 时, 间, 是, 早).' },
  月: { pinyin: 'yuè', meaning: 'moon / flesh', mnemonic: 'Crescent moon — or on the left side, stylized 肉 (meat/body) in body parts and possession (明, 有, 朋).' },
  目: { pinyin: 'mù', meaning: 'eye', mnemonic: 'An eye turned vertically with pupils inside; signals seeing and attention (看, 真, 睡).' },
  门: { pinyin: 'mén', meaning: 'door / gate', mnemonic: 'Double saloon doors framing an entryway (间, 问, 们, 开).' },
  宀: { pinyin: 'mián', meaning: 'roof / shelter', mnemonic: 'A pitched roof with chimney dot; shelters home, peace, and security (家, 安, 字, 完).' },
  土: { pinyin: 'tǔ', meaning: 'earth / soil', mnemonic: 'A mound of earth atop the ground line; signals land, places, and stability (在, 地, 坐, 城).' },
  囗: { pinyin: 'wéi', meaning: 'enclosure / border', mnemonic: 'Four surrounding walls; frames countries, gardens, and loops (国, 回, 园, 因).' },
  欠: { pinyin: 'qiàn', meaning: 'yawn / exhale', mnemonic: 'A person leaning back with open mouth exhaling; marks breath, joy, or resting (欢, 歇, 歌).' },
  糸: { pinyin: 'mì', meaning: 'fine silk', mnemonic: 'Twisted silk threads; evokes ties, textiles, and connections.' },
  纟: { pinyin: 'sī', meaning: 'silk / thread (left)', mnemonic: 'Simplified silk radical on the left; signals weaving, colors, and giving/tying (给, 红, 经, 结).' },
  阝: { pinyin: 'fù / yì', meaning: 'mound (left) / city (right)', mnemonic: 'On the left it means hill/steps (院, 阴); on the right it means town/district (那, 都, 邻).' },
  戈: { pinyin: 'gē', meaning: 'halberd / weapon', mnemonic: 'Ancient bronze spear with curved blade; evokes defense, battle, and self-assertion (我, 战, 成).' },
  八: { pinyin: 'bā', meaning: 'eight / divide', mnemonic: 'Two strokes parting outward; represents splitting or sharing fairly (公, 分, 六).' },
  厶: { pinyin: 'sī', meaning: 'private / cocoon', mnemonic: 'A coiled loop representing private possession or curving motion (公, 去, 私).' },
  寸: { pinyin: 'cùn', meaning: 'inch / hand pulse', mnemonic: 'A wrist marked one thumb-width from the hand; conveys precision, measure, or respect (时, 谢, 对).' },
  王: { pinyin: 'wáng', meaning: 'king / jade (left)', mnemonic: 'Stands alone as "king", and on the left side abbreviates 玉 (jade/gem) as in 玩, 现, 珍.' },
  玉: { pinyin: 'yù', meaning: 'jade / jewel', mnemonic: 'King (王) with a gleaming dot — precious jade treasured inside borders (国).' },
  田: { pinyin: 'tián', meaning: 'field / grid', mnemonic: 'Irrigated rice paddies divided into four quadrants; also the grid of our writing pad (备, 电, 男).' },
  夕: { pinyin: 'xī', meaning: 'evening / dusk', mnemonic: 'A half-visible crescent moon rising at twilight (名, 多, 外).' },
  自: { pinyin: 'zì', meaning: 'self / nose', mnemonic: 'Pictogram of a nose — in East Asia you point to your nose to mean "myself" (息, 自).' },
  矢: { pinyin: 'shǐ', meaning: 'arrow', mnemonic: 'An arrow with fletched tail and sharp point; signals swiftness or accuracy (知, 短).' },
  首: { pinyin: 'shǒu', meaning: 'head / first', mnemonic: 'A head topped with tufts of hair; means leader, beginning, or classifier for poems (道).' },
  舌: { pinyin: 'shé', meaning: 'tongue', mnemonic: 'A tongue darting out of a mouth (口); drives speech and taste (话, 甜, 乱).' },
  青: { pinyin: 'qīng', meaning: 'blue-green / young', mnemonic: 'Sprout above mineral well; super-productive phonetic family for qīng/qǐng/qíng (请, 清, 情, 晴).' },
  相: { pinyin: 'xiāng', meaning: 'observe / mutual', mnemonic: 'An eye (目) inspecting a tree (木); serves as phonetic in 想 (xiǎng) and 箱 (xiāng).' },
  方: { pinyin: 'fāng', meaning: 'square / direction', mnemonic: 'Compass directions and open squares; frequent phonetic for fāng/fáng (房, 放, 防).' },
  失: { pinyin: 'shī', meaning: 'slip / lose', mnemonic: 'Something slipping from a hand; serves as phonetic component in simplified 铁 (tiě).' },
  巴: { pinyin: 'bā', meaning: 'cling / hope', mnemonic: 'Frequent phonetic giving the "ba" sound in 吧, 把, 爸, 爬.' },
  合: { pinyin: 'hé', meaning: 'join / fit', mnemonic: 'A lid fitting snugly over a mouth/vessel; conveys joining together (给, 拿, 答).' },
  一: { pinyin: 'yī', meaning: 'one / horizon', mnemonic: 'The first stroke: unity, sky above (天), or ground beneath.' },
  大: { pinyin: 'dà', meaning: 'big / outstretched', mnemonic: 'Person (人) stretching both arms wide to show scale (天, 太, 夫).' },
  白: { pinyin: 'bái', meaning: 'white / bright', mnemonic: 'Bright gleam of sunrise; marks purity, clarity, and daylight (的, 百, 怕).' },
  止: { pinyin: 'zhǐ', meaning: 'foot / stop', mnemonic: 'Pictogram of toes and heel; signals stepping, walking, or halting (走, 正, 步).' },
  彡: { pinyin: 'shān', meaning: 'rays / bristles', mnemonic: 'Three slanting strokes representing light rays, hair, or decorative patterns (影, 形, 彩).' },
  冫: { pinyin: 'bīng', meaning: 'ice (two drops)', mnemonic: 'Two frozen droplets on the left; marks cold, ice, or precision leveling (准, 冷, 冰).' }
};

export function getComponentDetails(glyph: string): ComponentDetail {
  const clean = glyph.trim().slice(0, 1);
  const meta = COMPONENT_DETAILS[clean];
  const charEntry = CHARACTER_DB[clean];
  const isTraceableHanzi = isHanziChar(clean);

  if (meta) {
    return {
      glyph: clean,
      pinyin: meta.pinyin,
      meaning: meta.meaning,
      mnemonic: meta.mnemonic,
      isTraceableHanzi
    };
  }

  if (charEntry) {
    return {
      glyph: clean,
      pinyin: '',
      meaning: charEntry.radicalMeaning,
      mnemonic: charEntry.etymology,
      isTraceableHanzi
    };
  }

  return {
    glyph: clean,
    pinyin: '',
    meaning: isTraceableHanzi ? 'Character component' : 'Structural radical',
    mnemonic: isTraceableHanzi
      ? `“${clean}” functions as a building block here. Trace it on the canvas or explore other lesson words that share it.`
      : `“${clean}” is a recurring radical component that hints at meaning or character structure.`,
    isTraceableHanzi
  };
}

export interface SharedCharacterWord {
  word: string;
  pinyin: string;
  meaning: string;
  fromLesson: boolean;
}

export function extractChineseCharacters(text: string): string[] {
  return Array.from(new Set(extractHanziChars(text)));
}

export function analyzeCharacter(char: string): CharacterAnalysis {
  const clean = char.trim().slice(0, 1);
  const found = CHARACTER_DB[clean];
  if (found) {
    return { char: clean, ...found };
  }

  // Fallback check if the character itself is a known radical/component
  const compMeta = COMPONENT_DETAILS[clean];
  if (compMeta) {
    return {
      char: clean,
      radical: clean,
      radicalMeaning: compMeta.meaning,
      structure: 'Core Component',
      strokesCount: 0,
      etymology: compMeta.mnemonic,
      components: [{ glyph: clean, role: 'radical', meaning: compMeta.meaning }],
      strokePaths: []
    };
  }

  return {
    char: clean,
    radical: clean,
    radicalMeaning: 'Core Hanzi glyph',
    structure: 'Standard Square Form',
    strokesCount: 0,
    etymology:
      'Follow the animated stroke order inside the Tianzige (田字格) grid from top-to-bottom and left-to-right to lock in visual muscle memory.',
    components: [{ glyph: clean, role: 'component', meaning: 'Primary character unit' }],
    strokePaths: []
  };
}

/**
 * Returns a read-only snapshot of all curated character decompositions and stroke paths.
 */
export function getAllAnalyzedCharacters(): CharacterAnalysis[] {
  return Object.entries(CHARACTER_DB).map(([char, data]) => ({
    char,
    ...data
  }));
}

/**
 * Finds clickable words sharing a target character (or radical family), prioritizing
 * vocabulary that actually appears in the active lesson's subtitles first.
 */
export function findWordsSharingCharacter(
  targetChar: string,
  currentToken: string,
  lessonTokens: string[],
  lookupEntry: (word: string) => { pinyin: string; summary: string } | null,
  dictionaryFallbackWords: string[] = []
): SharedCharacterWord[] {
  const clean = targetChar.trim().slice(0, 1);
  if (!clean) return [];

  const results: SharedCharacterWord[] = [];
  const seen = new Set<string>([currentToken]);

  const matchesTarget = (word: string): boolean => {
    if (!word || seen.has(word) || !HANZI_RE.test(word)) return false;
    if (word.includes(clean)) return true;
    // Also check if any character inside `word` has `clean` as its known radical or component
    for (const ch of word) {
      const info = CHARACTER_DB[ch];
      if (info && (info.radical === clean || info.components.some((c) => c.glyph === clean))) {
        return true;
      }
    }
    return false;
  };

  // 1. Scan active lesson words first (highest relevance!)
  for (const word of lessonTokens) {
    if (results.length >= 6) break;
    if (!matchesTarget(word)) continue;
    const info = lookupEntry(word);
    if (!info) continue;
    seen.add(word);
    results.push({
      word,
      pinyin: info.pinyin,
      meaning: info.summary,
      fromLesson: true
    });
  }

  // 2. Fill remaining slots with common dictionary words sharing the character/radical
  if (results.length < 6) {
    for (const word of dictionaryFallbackWords) {
      if (results.length >= 6) break;
      if (word.length > 4 || !matchesTarget(word)) continue;
      const info = lookupEntry(word);
      if (!info) continue;
      seen.add(word);
      results.push({
        word,
        pinyin: info.pinyin,
        meaning: info.summary,
        fromLesson: false
      });
    }
  }

  return results;
}
