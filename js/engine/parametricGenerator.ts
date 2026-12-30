/**
 * PURPOSE: Phase 63 — Dual-Mode Parametric Content Generator & Deterministic Offline Composer (Zero DOM).
 * WHY THIS EXISTS: Orchestrates live Gemini generation (`POST /api/content-generate`) paired with
 *                  the automated 4-check `contentTestGate` and up to 2 targeted auto-repair passes,
 *                  and provides a rock-solid Deterministic Offline Mandarin Composer fallback so
 *                  learners can generate PG-13 HSK-graded stories, dialogues, micro-news briefs,
 *                  and timed `.lrc` vocabulary songs 100% offline or without an API key.
 */

import {
  evaluateContentTestGate,
  type GeneratedContentDraft,
  type GeneratedLine,
  type TestGateReport
} from './contentTestGate.ts';
import {
  CONTENT_FORMAT_LABELS,
  CONTENT_SETTING_LABELS,
  getTargetLineRange,
  type ContentBrief,
  type ContentSetting,
  type HskLevelNumber
} from './parametricBriefEngine.ts';
import {
  createReadingDocId,
  type ReadingDocument
} from './readingTypes.ts';
import type { AnalyzeStudyFitOptions } from './studyFitAnalyzer.ts';
import { HANZI_RE } from './sharedUtils.ts';

export type GenerationSource = 'live-ai' | 'offline-composer';

export interface ParametricGenerationOptions {
  mode?: 'auto' | 'offline' | 'live-only';
  maxRepairs?: number;
  endpoint?: string;
  fetchImpl?: typeof fetch;
  signal?: AbortSignal;
  liveGenerator?: (
    brief: ContentBrief,
    repairFeedback: string[]
  ) => Promise<GeneratedContentDraft | null>;
  studyFitOptions?: AnalyzeStudyFitOptions;
}

export interface ParametricGenerationResult {
  draft: GeneratedContentDraft;
  report: TestGateReport;
  brief: ContentBrief;
  source: GenerationSource;
  fallbackReason?: string;
  lrc: string;
  srt: string;
}

interface SettingSceneMeta {
  titleZh: string;
  titleEn: string;
  placeZh: string;
  placeEn: string;
  moodZh: string;
  moodEn: string;
}

const SETTING_SCENES: Record<ContentSetting, SettingSceneMeta> = {
  'daily-life': {
    titleZh: '生活中的小发现',
    titleEn: 'Small Discoveries in Daily Life',
    placeZh: '小区公园',
    placeEn: 'the neighborhood park',
    moodZh: '轻松开心',
    moodEn: 'relaxed and cheerful'
  },
  cafe: {
    titleZh: '街角咖啡馆的下午',
    titleEn: 'Afternoon at the Corner Café',
    placeZh: '街角咖啡馆',
    placeEn: 'the corner café',
    moodZh: '温暖安静',
    moodEn: 'warm and calm'
  },
  travel: {
    titleZh: '城市漫步记',
    titleEn: 'A Walk Through the City',
    placeZh: '地铁站旁边的新街区',
    placeEn: 'the new neighborhood by the subway station',
    moodZh: '充满期待',
    moodEn: 'full of excitement'
  },
  mystery: {
    titleZh: '图书馆里的字条',
    titleEn: 'The Note in the Library',
    placeZh: '安静的图书馆',
    placeEn: 'the quiet library',
    moodZh: '有点好奇',
    moodEn: 'a little curious'
  },
  'upbeat-pop': {
    titleZh: '节奏词汇之歌',
    titleEn: 'Upbeat Vocabulary Song',
    placeZh: '阳光满满的早晨',
    placeEn: 'a sunny morning',
    moodZh: '轻快有节奏',
    moodEn: 'bright and rhythmic'
  },
  'calm-ballad': {
    titleZh: '慢板中文小调',
    titleEn: 'Calm Mandarin Ballad',
    placeZh: '夜晚的窗边',
    placeEn: 'by the evening window',
    moodZh: '温柔平静',
    moodEn: 'gentle and peaceful'
  }
};

function formatLrcTimestamp(seconds: number): string {
  const safe = Math.max(0, seconds);
  const mins = Math.floor(safe / 60);
  const secs = safe - mins * 60;
  return `${String(mins).padStart(2, '0')}:${secs.toFixed(2).padStart(5, '0')}`;
}

function formatSrtTimestamp(seconds: number): string {
  const safe = Math.max(0, seconds);
  const hrs = Math.floor(safe / 3600);
  const mins = Math.floor((safe % 3600) / 60);
  const secs = Math.floor(safe % 60);
  const ms = Math.round((safe - Math.floor(safe)) * 1000);
  return `${String(hrs).padStart(2, '0')}:${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')},${String(ms).padStart(3, '0')}`;
}

/**
 * Formats any generated draft into synced bilingual `.lrc` lyrics.
 */
export function draftToLrc(draft: GeneratedContentDraft): string {
  const header = [
    `[ti:${draft.title}]`,
    `[ar:LinguaPlay AI Studio]`,
    `[al:${CONTENT_FORMAT_LABELS[draft.format]}]`
  ];
  let cursor = 0;
  const body = draft.lines.map((line) => {
    const start =
      typeof line.startSec === 'number' && Number.isFinite(line.startSec)
        ? line.startSec
        : cursor;
    cursor =
      typeof line.endSec === 'number' && Number.isFinite(line.endSec) && line.endSec > start
        ? line.endSec
        : start + (draft.format === 'song' ? 3.5 : 4.0);
    const prefix = line.speaker ? `${line.speaker}：` : '';
    return `[${formatLrcTimestamp(start)}]${prefix}${line.zh} | ${line.en}`;
  });
  return [...header, ...body].join('\n');
}

/**
 * Formats any generated draft into bilingual UTF-8 `.srt` subtitles for Audio Stage playback.
 */
export function draftToSrt(draft: GeneratedContentDraft): string {
  let cursor = 0;
  return draft.lines
    .map((line, idx) => {
      const start =
        typeof line.startSec === 'number' && Number.isFinite(line.startSec)
          ? line.startSec
          : cursor;
      const end =
        typeof line.endSec === 'number' && Number.isFinite(line.endSec) && line.endSec > start
          ? line.endSec
          : start + (draft.format === 'song' ? 3.5 : 4.0);
      cursor = end;
      const prefix = line.speaker ? `${line.speaker}：` : '';
      return `${idx + 1}\n${formatSrtTimestamp(start)} --> ${formatSrtTimestamp(end)}\n${prefix}${line.zh}\n${line.en}`;
    })
    .join('\n\n');
}

/**
 * Converts a generated draft into a ReadingDocument for 1-tap Reading Studio handoff.
 */
export function draftToReadingDocument(
  draft: GeneratedContentDraft,
  brief: ContentBrief,
  report: TestGateReport
): ReadingDocument {
  const now = new Date().toISOString();
  const paragraphs = draft.lines.map((line) =>
    line.speaker ? `${line.speaker}：${line.zh}` : line.zh
  );
  const fullText = paragraphs.join('\n');
  let hanziCount = 0;
  for (let i = 0; i < fullText.length; i++) {
    if (HANZI_RE.test(fullText[i])) hanziCount += 1;
  }

  return {
    id: createReadingDocId('ai'),
    title: draft.titleEn ? `${draft.title} · ${draft.titleEn}` : draft.title,
    author: `LinguaPlay AI Studio · ${CONTENT_FORMAT_LABELS[brief.format]} (HSK ${brief.resolvedHsk})`,
    sourceKind: 'text',
    createdAt: now,
    updatedAt: now,
    chapters: [
      {
        id: 'ch_1',
        title: draft.title,
        paragraphs
      }
    ],
    progress: {
      chapterIndex: 0,
      paragraphIndex: 0,
      scrollRatio: 0,
      lastReadAt: now
    },
    stats: {
      totalChars: fullText.length,
      hanziCount,
      uniqueWords: report.studyFit.uniqueLexicalTokens,
      hskBand: report.studyFit.estimatedHskBand,
      estimatedMinutes: Math.max(1, Math.ceil(hanziCount / 180))
    }
  };
}

/**
 * Builds an HSK-appropriate Mandarin sentence weaving in 1–2 target words.
 * Critically keeps surrounding scaffold words at or below `hskLevel` so HSK 1–2
 * drafts always evaluate cleanly within the requested HSK ceiling!
 */
function buildTargetLine(
  format: ContentBrief['format'],
  hskLevel: HskLevelNumber,
  w1: string,
  w2: string | undefined,
  lineIdx: number,
  scene: SettingSceneMeta
): GeneratedLine {
  const pairZh = w2 ? `“${w1}”和“${w2}”` : `“${w1}”`;
  const pairEn = w2 ? `"${w1}" and "${w2}"` : `"${w1}"`;

  if (format === 'song') {
    const songPatternsLow: Array<() => { zh: string; en: string }> = [
      () => ({
        zh: w2 ? `听着节拍记${w1}，一起大声说${w2}。` : `听着节拍记${w1}，每天开心多一点。`,
        en: w2
          ? `Follow the beat and remember ${w1}, say ${w2} out loud together.`
          : `Follow the beat and remember ${w1}, feel a little happier every day.`
      }),
      () => ({
        zh: w2 ? `今天学会新词${w1}，明天继续练${w2}。` : `今天学会新词${w1}，开口说话真自在。`,
        en: w2
          ? `Today we learn the new word ${w1}, tomorrow we keep practicing ${w2}.`
          : `Today we learn the new word ${w1}, speaking out loud feels so natural.`
      }),
      () => ({
        zh: w2 ? `心里默念着${w1}，朋友笑着聊${w2}。` : `心里默念着${w1}，中文越听越明白。`,
        en: w2
          ? `Whispering ${w1} in my mind, friends smile and talk about ${w2}.`
          : `Whispering ${w1} in my mind, Chinese gets clearer as I listen.`
      }),
      () => ({
        zh: w2 ? `一二三四唱${w1}，轻松记住这${w2}。` : `一二三四唱${w1}，跟着音乐不忘记。`,
        en: w2
          ? `One two three four, sing ${w1}, easily remember ${w2}.`
          : `One two three four, sing ${w1}, follow the music and never forget.`
      })
    ];
    const picked = songPatternsLow[lineIdx % songPatternsLow.length]();
    return { zh: picked.zh, en: picked.en };
  }

  if (format === 'dialogue') {
    const speaker = lineIdx % 2 === 0 ? '小美' : '阿明';
    if (hskLevel <= 2) {
      const patterns: Array<() => { zh: string; en: string }> = [
        () => ({
          zh: w2 ? `你今天说到${w1}，我也想到${w2}。` : `你刚才说到${w1}，我也很想听一听。`,
          en: w2
            ? `You mentioned ${w1} today, and I thought of ${w2} too.`
            : `You just mentioned ${w1}, and I really want to hear about it.`
        }),
        () => ({
          zh: w2 ? `对呀，我觉得${w1}和${w2}都很有意思。` : `对呀，我觉得${w1}真的很有意思。`,
          en: w2
            ? `Yes, I think both ${w1} and ${w2} are really interesting.`
            : `Yes, I think ${w1} is genuinely interesting.`
        }),
        () => ({
          zh: w2 ? `我们在聊天的时候，常常会用到${w1}和${w2}。` : `我们在聊天的时候，常常会说到${w1}。`,
          en: w2
            ? `When we chat, we often use ${w1} and ${w2}.`
            : `When we chat, we often talk about ${w1}.`
        }),
        () => ({
          zh: w2 ? `太好了，下一次见面我们再一起看看${w1}和${w2}吧。` : `太好了，明天我们再一起说说${w1}吧。`,
          en: w2
            ? `Great, next time we meet let's explore ${w1} and ${w2} together.`
            : `Great, tomorrow let's talk more about ${w1} together.`
        })
      ];
      const p = patterns[lineIdx % patterns.length]();
      return { speaker, zh: p.zh, en: p.en };
    }

    const midPatterns: Array<() => { zh: string; en: string }> = [
      () => ({
        zh: w2 ? `其实最近我对${w1}很感兴趣，也顺便查了${w2}。` : `其实最近我对${w1}特别感兴趣，一直在慢慢了解。`,
        en: w2
          ? `Actually, I've been really interested in ${w1} lately and looked into ${w2} as well.`
          : `Actually, I've been especially interested in ${w1} lately and learning about it bit by bit.`
      }),
      () => ({
        zh: w2 ? `难怪呢，把${w1}和${w2}联系起来看，思路就清楚多了。` : `难怪呢，换个角度去理解${w1}，确实会清楚很多。`,
        en: w2
          ? `No wonder—connecting ${w1} with ${w2} makes the whole idea much clearer.`
          : `No wonder—looking at ${w1} from a fresh angle really makes it clearer.`
      }),
      () => ({
        zh: w2 ? `如果我们多聊几句${w1}和${w2}，很快就能用得很自然。` : `只要在真实场景里多用几次${w1}，很快就会变自然。`,
        en: w2
          ? `If we talk a bit more using ${w1} and ${w2}, they'll feel natural very soon.`
          : `As long as we use ${w1} a few times in real situations, it'll feel natural fast.`
      }),
      () => ({
        zh: w2 ? `完全同意，那今天就把${w1}和${w2}记在我们的笔记里吧。` : `完全同意，那我们今天就重点练一练${w1}吧。`,
        en: w2
          ? `Totally agree—let's write ${w1} and ${w2} into our notes today.`
          : `Totally agree—let's focus on practicing ${w1} today.`
      })
    ];
    const p = midPatterns[lineIdx % midPatterns.length]();
    return { speaker, zh: p.zh, en: p.en };
  }

  if (format === 'micro_news') {
    const speaker = '主播';
    const newsPatterns: Array<() => { zh: string; en: string }> = [
      () => ({
        zh: w2 ? `今天的新闻里，大家都很关心${w1}和${w2}。` : `今天的新闻里，很多市民都在关心${w1}。`,
        en: w2
          ? `In today's brief, people are paying close attention to ${w1} and ${w2}.`
          : `In today's brief, many residents are paying close attention to ${w1}.`
      }),
      () => ({
        zh: w2 ? `不少年轻朋友分享了自己关于${w1}和${w2}的新想法。` : `不少年轻朋友分享了自己关于${w1}的新想法。`,
        en: w2
          ? `Many young friends shared their fresh thoughts on ${w1} and ${w2}.`
          : `Many young friends shared their fresh thoughts on ${w1}.`
      }),
      () => ({
        zh: w2 ? `老师和居民都说，重视${w1}和${w2}让城市生活更好。` : `老师和居民都说，重视${w1}让每天的生活更好。`,
        en: w2
          ? `Teachers and residents say focusing on ${w1} and ${w2} makes city life better.`
          : `Teachers and residents say focusing on ${w1} makes everyday life better.`
      }),
      () => ({
        zh: w2 ? `接下来这个周末，社区还会围绕${w1}和${w2}举办小活动。` : `接下来这个周末，社区还会围绕${w1}举办小活动。`,
        en: w2
          ? `This coming weekend, the community will host a small event centered on ${w1} and ${w2}.`
          : `This coming weekend, the community will host a small event centered on ${w1}.`
      })
    ];
    const p = newsPatterns[lineIdx % newsPatterns.length]();
    return { speaker, zh: p.zh, en: p.en };
  }

  // Default: Graded Story
  if (hskLevel <= 2) {
    const storyLow: Array<() => { zh: string; en: string }> = [
      () => ({
        zh: w2 ? `走在路上，我先想到了${w1}，然后又看到了${w2}。` : `走在路上，我一边看风景，一边想着${w1}。`,
        en: w2
          ? `Walking along the way, I first thought of ${w1}, and then noticed ${w2}.`
          : `Walking along the way, I took in the view while thinking about ${w1}.`
      }),
      () => ({
        zh: w2 ? `我的好朋友笑着说，今天一起聊聊${w1}和${w2}吧。` : `我的好朋友笑着说，今天我们一起聊聊${w1}吧。`,
        en: w2
          ? `My good friend smiled and said, let's chat about ${w1} and ${w2} today.`
          : `My good friend smiled and said, let's chat about ${w1} today.`
      }),
      () => ({
        zh: w2 ? `我们慢慢坐下来，把${w1}和${w2}的故事说得很清楚。` : `我们慢慢坐下来，把关于${w1}的小事说得很清楚。`,
        en: w2
          ? `We sat down calmly and talked clearly about ${w1} and ${w2}.`
          : `We sat down calmly and talked clearly about the little story behind ${w1}.`
      }),
      () => ({
        zh: w2 ? `听完以后，我才明白${w1}和${w2}原来这么简单。` : `听完以后，我才明白${w1}原来这么有意思。`,
        en: w2
          ? `After listening, I realized ${w1} and ${w2} were actually so clear.`
          : `After listening, I realized ${w1} was actually so interesting.`
      })
    ];
    const p = storyLow[lineIdx % storyLow.length]();
    return { zh: p.zh, en: p.en };
  }

  const storyHigher: Array<() => { zh: string; en: string }> = [
    () => ({
      zh: w2 ? `在${scene.placeZh}里，我们聊起了${pairZh}，越说越投机。` : `在${scene.placeZh}里，我们自然地聊起了${pairZh}。`,
      en: w2
        ? `At ${scene.placeEn}, we began talking about ${pairEn} and got more absorbed as we spoke.`
        : `At ${scene.placeEn}, our conversation naturally turned to ${pairEn}.`
    }),
    () => ({
      zh: w2 ? `仔细想想，${w1}其实和${w2}一直有着微妙的联系。` : `仔细想想，${w1}在日常生活里总是悄悄发挥作用。`,
      en: w2
        ? `Thinking carefully, ${w1} and ${w2} have always shared a subtle connection.`
        : `Thinking carefully, ${w1} is always quietly making a difference in daily life.`
    }),
    () => ({
      zh: w2 ? `朋友把${w1}的例子讲完后，又顺手补充了${w2}的细节。` : `朋友讲完关于${w1}的小经历后，大家都点头微笑。`,
      en: w2
        ? `After my friend finished the example about ${w1}, they added details about ${w2}.`
        : `After my friend finished sharing that experience about ${w1}, everyone nodded with a smile.`
    }),
    () => ({
      zh: w2 ? `记录下${w1}和${w2}以后，这趟小旅程变得格外充实。` : `把${w1}写进今天的笔记后，心里踏实了不少。`,
      en: w2
        ? `After noting down ${w1} and ${w2}, this little outing felt especially rewarding.`
        : `After writing ${w1} into today's notes, I felt much more grounded.`
    })
  ];
  const p = storyHigher[lineIdx % storyHigher.length]();
  return { zh: p.zh, en: p.en };
}

/**
 * Deterministic Offline Mandarin Composer.
 * Produces natural, PG-13, HSK-matched Mandarin content weaving 100% of requested target words
 * across all 4 formats (`story`, `dialogue`, `micro_news`, `song`) with clean timing metadata.
 */
export function composeOfflineMandarinDraft(brief: ContentBrief): GeneratedContentDraft {
  const scene = SETTING_SCENES[brief.setting] || SETTING_SCENES['daily-life'];
  const range = getTargetLineRange(brief.format, brief.length);
  const words = brief.targetWords.length > 0 ? brief.targetWords : ['朋友', '今天', '学习', '中文', '开心'];
  const lines: GeneratedLine[] = [];

  // Opening line
  if (brief.format === 'dialogue') {
    lines.push({
      speaker: '小美',
      zh: `阿明，今天在${scene.placeZh}见到你真高兴！`,
      en: `Aming, I'm so glad to see you at ${scene.placeEn} today!`
    });
    lines.push({
      speaker: '阿明',
      zh: `小美你好！这里气氛${scene.moodZh}，很适合聊聊中文。`,
      en: `Hi Xiaomei! The atmosphere here is ${scene.moodEn}—perfect for practicing Chinese.`
    });
  } else if (brief.format === 'micro_news') {
    lines.push({
      speaker: '主播',
      zh: `大家好，欢迎收听今天的中文简讯，今天我们关注${scene.placeZh}的新故事。`,
      en: `Hello everyone, welcome to today's Mandarin brief—today we look at fresh stories from ${scene.placeEn}.`
    });
  } else if (brief.format === 'song') {
    lines.push({
      zh: `欢迎来到${scene.placeZh}，跟着音乐开口唱中文！`,
      en: `Welcome to ${scene.placeEn}, follow the music and sing in Chinese!`
    });
    lines.push({
      zh: `节拍轻轻响起来，今天心情${scene.moodZh}。`,
      en: `The beat gently starts to play, today the mood is ${scene.moodEn}.`
    });
  } else {
    lines.push({
      zh: `今天天气很好，我来到${scene.placeZh}散步。`,
      en: `The weather was lovely today, so I came to ${scene.placeEn} for a walk.`
    });
    lines.push({
      zh: `这里让人觉得${scene.moodZh}，正是练习中文的好时候。`,
      en: `This place feels ${scene.moodEn}—just the right moment to practice Chinese.`
    });
  }

  // Body lines weaving 100% of target words verbatim
  const remainingSlots = Math.max(2, range.ideal - lines.length - 2);
  const wordsPerLine = words.length > remainingSlots ? 2 : 1;
  let wordCursor = 0;
  let bodyIdx = 0;

  while (wordCursor < words.length) {
    const w1 = words[wordCursor++];
    const w2 = wordsPerLine === 2 && wordCursor < words.length ? words[wordCursor++] : undefined;
    lines.push(buildTargetLine(brief.format, brief.resolvedHsk, w1, w2, bodyIdx++, scene));
  }

  // Pad gently if brief asked for medium/long and we have fewer than range.min lines
  const fillerLines: GeneratedLine[] =
    brief.format === 'song'
      ? [
          {
            zh: '每个词语都很清，一遍两遍记在心。',
            en: 'Every word is crisp and clear, once and twice it stays right here.'
          },
          {
            zh: '不怕慢来慢慢走，中文天天在进步。',
            en: 'No rush at all, step by step, my Chinese improves every day.'
          },
          {
            zh: '微笑跟着旋律动，说话自然又轻松。',
            en: 'Smiling along with the melody, speaking feels natural and easy.'
          }
        ]
      : brief.format === 'dialogue'
        ? [
            {
              speaker: lines.length % 2 === 0 ? '小美' : '阿明',
              zh: '这样把生词放进句子里练习，真的容易记住多了。',
              en: 'Practicing new words inside real sentences like this makes them so much easier to remember.'
            },
            {
              speaker: lines.length % 2 === 0 ? '阿明' : '小美',
              zh: '没错，明天我们还可以换一个新话题继续聊。',
              en: 'Exactly—tomorrow we can pick another fresh topic and keep talking.'
            }
          ]
        : brief.format === 'micro_news'
          ? [
              {
                speaker: '主播',
                zh: '不少听众留言表示，这样短小清楚的内容很方便每天收听。',
                en: 'Many listeners commented that short, clear briefs like this are easy to follow daily.'
              },
              {
                speaker: '主播',
                zh: '明天同一时间，我们将继续为您带来更多贴近生活的中文消息。',
                en: 'At the same time tomorrow, we will bring you more everyday Mandarin updates.'
              }
            ]
          : [
              {
                zh: '阳光慢慢照在桌子上，大家聊得非常开心。',
                en: 'Sunlight gently fell across the table, and everyone chatted happily.'
              },
              {
                zh: '原来只要每天听一点、说一点，中文就会越来越亲切。',
                en: 'As long as you listen and speak a little each day, Chinese feels warmer and closer.'
              }
            ];

  let fillerIdx = 0;
  while (lines.length < range.ideal - 1 && fillerIdx < fillerLines.length) {
    lines.push(fillerLines[fillerIdx++]);
  }

  // Closing line
  if (brief.format === 'dialogue') {
    const lastSpeaker = lines[lines.length - 1]?.speaker === '小美' ? '阿明' : '小美';
    lines.push({
      speaker: lastSpeaker,
      zh: '今天聊得很愉快，我们明天再见吧！',
      en: 'Today was such a pleasant chat—see you tomorrow!'
    });
  } else if (brief.format === 'micro_news') {
    lines.push({
      speaker: '主播',
      zh: '感谢收听今天的中文简讯，祝您今天顺利愉快。',
      en: "Thank you for listening to today's Mandarin brief, and have a wonderful day."
    });
  } else if (brief.format === 'song') {
    lines.push({
      zh: '唱完这首词汇歌，今天收获满满的！',
      en: 'After singing this vocabulary song, today feels full of progress!'
    });
  } else {
    lines.push({
      zh: '回家的时候，我心里很高兴，期待明天的新故事。',
      en: 'On my way home, I felt happy and looked forward to tomorrow’s new story.'
    });
  }

  // Assign deterministic monotonic timestamps (synced to BPM for songs)
  const bpm =
    brief.format === 'song'
      ? brief.setting === 'calm-ballad'
        ? 84
        : brief.setting === 'upbeat-pop'
          ? 104
          : 96
      : undefined;
  const lineSpanSec =
    brief.format === 'song' && bpm ? Number(((60 / bpm) * 8).toFixed(2)) : 3.8;

  const timedLines: GeneratedLine[] = lines.map((line, i) => ({
    ...line,
    startSec: Number((i * lineSpanSec).toFixed(2)),
    endSec: Number(((i + 1) * lineSpanSec).toFixed(2))
  }));

  const formatPrefix =
    brief.format === 'song'
      ? ''
      : brief.format === 'dialogue'
        ? '对话：'
        : brief.format === 'micro_news'
          ? '简讯：'
          : '';

  return {
    title: `${formatPrefix}${scene.titleZh}`,
    titleEn: `${scene.titleEn} (${CONTENT_SETTING_LABELS[brief.setting]})`,
    format: brief.format,
    ...(bpm !== undefined ? { bpm } : {}),
    lines: timedLines
  };
}

async function callLiveEndpoint(
  brief: ContentBrief,
  repairFeedback: string[],
  options: ParametricGenerationOptions
): Promise<{ available: boolean; draft: GeneratedContentDraft | null; reason?: string }> {
  if (options.liveGenerator) {
    const draft = await options.liveGenerator(brief, repairFeedback);
    return { available: Boolean(draft), draft };
  }

  const fetchFn = options.fetchImpl ?? (typeof fetch !== 'undefined' ? fetch : undefined);
  if (!fetchFn) {
    return { available: false, draft: null, reason: 'offline' };
  }

  const endpoint = options.endpoint ?? '/api/content-generate';
  try {
    const res = await fetchFn(endpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ brief, repairFeedback }),
      signal: options.signal
    });

    if (!res.ok) {
      return { available: false, draft: null, reason: `http_${res.status}` };
    }

    const ct = res.headers?.get?.('content-type') || '';
    if (/\btext\/html\b/i.test(ct)) {
      return { available: false, draft: null, reason: 'unavailable' };
    }

    const json = (await res.json()) as {
      ok?: boolean;
      available?: boolean;
      reason?: string;
      draft?: GeneratedContentDraft;
    };

    if (!json || json.ok !== true || json.available === false || !json.draft) {
      return {
        available: false,
        draft: null,
        reason: json?.reason || 'unavailable'
      };
    }

    return { available: true, draft: json.draft };
  } catch {
    return { available: false, draft: null, reason: 'network_unavailable' };
  }
}

/**
 * Generates and quality-gates a customized Mandarin piece:
 * 1. Tries live Gemini (`/api/content-generate`) unless `mode === 'offline'`.
 * 2. Runs all 4 automated checks in `evaluateContentTestGate`.
 * 3. Runs up to `maxRepairs` (default 2) targeted auto-repair passes feeding back exact failing reasons.
 * 4. Smoothly falls back to `composeOfflineMandarinDraft` (also verified through `evaluateContentTestGate`)
 *    whenever live AI is offline, unconfigured (`no_api_key`), or fails the quality gate after repairs.
 */
export async function generateParametricContent(
  brief: ContentBrief,
  options: ParametricGenerationOptions = {}
): Promise<ParametricGenerationResult> {
  const mode = options.mode ?? 'auto';
  const maxRepairs = Math.max(0, Math.min(2, options.maxRepairs ?? 2));
  let fallbackReason: string | undefined;

  if (mode !== 'offline') {
    let repairAttempts = 0;
    let feedback: string[] = [];
    let bestDraft: GeneratedContentDraft | null = null;
    let bestReport: TestGateReport | null = null;

    for (let attempt = 0; attempt <= maxRepairs; attempt++) {
      const liveRes = await callLiveEndpoint(brief, feedback, options);
      if (!liveRes.available || !liveRes.draft) {
        fallbackReason = liveRes.reason || 'live_unavailable';
        break;
      }

      const report = evaluateContentTestGate(liveRes.draft, brief, {
        repairAttempts,
        studyFitOptions: options.studyFitOptions
      });

      if (!bestReport || report.passedCount > bestReport.passedCount) {
        bestDraft = liveRes.draft;
        bestReport = report;
      }

      if (report.passed) {
        return {
          draft: liveRes.draft,
          report,
          brief,
          source: 'live-ai',
          lrc: draftToLrc(liveRes.draft),
          srt: draftToSrt(liveRes.draft)
        };
      }

      feedback = report.failureReasons;
      repairAttempts += 1;
    }

    if (mode === 'live-only' && bestDraft && bestReport) {
      return {
        draft: bestDraft,
        report: bestReport,
        brief,
        source: 'live-ai',
        lrc: draftToLrc(bestDraft),
        srt: draftToSrt(bestDraft)
      };
    }

    if (!fallbackReason && bestReport && !bestReport.passed) {
      fallbackReason = 'live_gate_fallback';
    }
  } else {
    fallbackReason = 'offline_mode';
  }

  const offlineDraft = composeOfflineMandarinDraft(brief);
  const offlineReport = evaluateContentTestGate(offlineDraft, brief, {
    repairAttempts: 0,
    studyFitOptions: options.studyFitOptions
  });

  return {
    draft: offlineDraft,
    report: offlineReport,
    brief,
    source: 'offline-composer',
    ...(fallbackReason ? { fallbackReason } : {}),
    lrc: draftToLrc(offlineDraft),
    srt: draftToSrt(offlineDraft)
  };
}
