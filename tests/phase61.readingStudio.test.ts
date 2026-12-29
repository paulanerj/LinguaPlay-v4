import fs from 'node:fs';
import path from 'node:path';
import { zipSync, strToU8 } from 'fflate';
import {
  analyzeReadingStudyFit,
  computeReadingStats,
  splitParagraphIntoSentences,
  tokenizeReadingChapter,
  tokenizeReadingSentence
} from '../js/engine/readingTokenizer.ts';
import {
  buildReadingDocumentFromText,
  extractParagraphsFromXhtml,
  parseEpubBytes
} from '../js/engine/epubImporter.ts';
import {
  buildReadingDocumentFromOcr,
  cleanMandarinOcrText,
  resetOcrProvider,
  runImageOcr,
  setOcrProvider
} from '../js/engine/ocrEngine.ts';
import {
  ReadingLibraryStore,
  validateReadingDocument
} from '../js/engine/readingLibraryStore.ts';
import articleHandler, {
  extractCleanArticleFromHtml,
  extractWebArticle,
  isBlockedIpAddress,
  validatePublicArticleUrl,
  type ArticleExtractError
} from '../api/article-extract.ts';
import { wordStatusStore } from '../js/engine/wordStatusStore.ts';
import type { VercelLikeRequest, VercelLikeResponse } from '../api/youtube-inspect.ts';

function createMemoryStorage() {
  const map = new Map<string, string>();
  return {
    getItem: (key: string) => (map.has(key) ? map.get(key)! : null),
    setItem: (key: string, val: string) => {
      map.set(key, String(val));
    },
    removeItem: (key: string) => {
      map.delete(key);
    },
    clear: () => map.clear()
  };
}

function createMockRes() {
  const headers: Record<string, string> = {};
  let statusCode = 200;
  let body: unknown = null;
  const res: VercelLikeResponse = {
    setHeader(name: string, value: string) {
      headers[name.toLowerCase()] = value;
    },
    status(code: number) {
      statusCode = code;
      return res;
    },
    json(payload: unknown) {
      body = payload;
    }
  };
  return {
    res,
    getStatus: () => statusCode,
    getHeaders: () => headers,
    getBody: () => body as Record<string, unknown>
  };
}

describe('Phase 61: Reading & OCR Studio — Tokenizer, EPUB, Article Guard, OCR & Store', () => {
  beforeEach(() => {
    const mem = createMemoryStorage();
    (globalThis as unknown as Record<string, unknown>).window = { localStorage: mem };
    wordStatusStore.restoreSnapshot({});
    resetOcrProvider();
  });

  afterEach(() => {
    resetOcrProvider();
  });

  test('readingTokenizer splits Mandarin sentences, flags exact i+1 sentences, and updates % Known live', () => {
    const paragraph = '今天天气很好。我和朋友一起去公园散步！';
    const sentences = splitParagraphIntoSentences(paragraph);
    expect(sentences).toEqual(['今天天气很好。', '我和朋友一起去公园散步！']);

    // Tokenize first sentence with all words unknown first
    const sBefore = tokenizeReadingSentence('今天天气很好。', 0);
    expect(sBefore.tokens.filter((t) => t.isHanzi).length).toBeGreaterThanOrEqual(2);
    expect(sBefore.unknownUniqueWords.length).toBeGreaterThan(1);
    expect(sBefore.isIPlusOne).toBe(false);

    // Mark all unique words EXCEPT one as Known -> sentence becomes exact i+1
    const keepUnknown = sBefore.unknownUniqueWords[sBefore.unknownUniqueWords.length - 1];
    for (const w of sBefore.unknownUniqueWords) {
      if (w !== keepUnknown) {
        wordStatusStore.setStatus(w, 3);
      }
    }

    const sIPlusOne = tokenizeReadingSentence('今天天气很好。', 0);
    expect(sIPlusOne.unknownUniqueWords).toEqual([keepUnknown]);
    expect(sIPlusOne.isIPlusOne).toBe(true);

    // Analyze Study Fit before and after marking final word Known
    const chapters = [{ id: 'ch1', title: '第一章', paragraphs: [paragraph] }];
    const fitBefore = analyzeReadingStudyFit(chapters);
    wordStatusStore.setStatus(keepUnknown, 3);
    const fitAfter = analyzeReadingStudyFit(chapters);
    expect(fitAfter.knownPercent).toBeGreaterThan(fitBefore.knownPercent);

    const tokenizedChapter = tokenizeReadingChapter(chapters[0]);
    expect(tokenizedChapter).toHaveLength(1);
    expect(tokenizedChapter[0].sentences).toHaveLength(2);
    const stats = computeReadingStats(chapters);
    expect(stats.hanziCount).toBeGreaterThan(10);
    expect(stats.estimatedMinutes).toBeGreaterThanOrEqual(1);
  });

  test('epubImporter parses an in-memory .epub ZIP cleanly and strips scripts without DOM', () => {
    const containerXml = `<?xml version="1.0" encoding="UTF-8"?>
<container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container">
  <rootfiles>
    <rootfile full-path="OEBPS/content.opf" media-type="application/oebps-package+xml"/>
  </rootfiles>
</container>`;

    const contentOpf = `<?xml version="1.0" encoding="UTF-8"?>
<package xmlns="http://www.idpf.org/2007/opf" version="2.0">
  <metadata xmlns:dc="http://purl.org/dc/elements/1.1/">
    <dc:title>北京茶馆漫记</dc:title>
    <dc:creator>林青</dc:creator>
  </metadata>
  <manifest>
    <item id="ch1" href="ch1.xhtml" media-type="application/xhtml+xml"/>
    <item id="ch2" href="ch2.xhtml" media-type="application/xhtml+xml"/>
  </manifest>
  <spine>
    <itemref idref="ch1"/>
    <itemref idref="ch2"/>
  </spine>
</package>`;

    const ch1Xhtml = `<?xml version="1.0" encoding="UTF-8"?>
<html xmlns="http://www.w3.org/1999/xhtml">
  <head><title>第一章 早茶</title><style>.hidden{display:none}</style></head>
  <body>
    <h1>第一章 早茶</h1>
    <script>alert("xss")</script>
    <p>清晨的北京胡同十分安静，老茶馆刚烧好一壶热茶。</p>
    <p>客人们三三两两地坐下来，慢慢聊天。</p>
  </body>
</html>`;

    const ch2Xhtml = `<?xml version="1.0" encoding="UTF-8"?>
<html xmlns="http://www.w3.org/1999/xhtml">
  <head><title>第二章 午后</title></head>
  <body>
    <h2>第二章 午后</h2>
    <p>下午阳光照在窗台上，书页轻轻翻动。</p>
  </body>
</html>`;

    const epubZip = zipSync({
      'META-INF/container.xml': strToU8(containerXml),
      'OEBPS/content.opf': strToU8(contentOpf),
      'OEBPS/ch1.xhtml': strToU8(ch1Xhtml),
      'OEBPS/ch2.xhtml': strToU8(ch2Xhtml)
    });

    const doc = parseEpubBytes(epubZip, 'teahouse.epub');
    expect(doc.sourceKind).toBe('epub');
    expect(doc.title).toBe('北京茶馆漫记');
    expect(doc.author).toBe('林青');
    expect(doc.chapters).toHaveLength(2);
    expect(doc.chapters[0].title).toBe('第一章 早茶');
    expect(doc.chapters[0].paragraphs.join(' ')).toContain('老茶馆刚烧好一壶热茶');
    expect(doc.chapters[0].paragraphs.join(' ')).not.toContain('alert');
    expect(doc.chapters[0].paragraphs.join(' ')).not.toContain('display:none');
    expect(doc.chapters[1].title).toBe('第二章 午后');

    // Direct XHTML sanitization check
    const cleaned = extractParagraphsFromXhtml('<p>你好</p><script>window.evil=1</script><p>世界</p>');
    expect(cleaned.paragraphs).toEqual(['你好', '世界']);
  });

  test('buildReadingDocumentFromText splits Markdown and Chinese chapter headings cleanly', () => {
    const rawText = [
      '# 第一章 初见北京',
      '我第一次来到北京的时候，正值秋天。',
      '天很蓝，街上的银杏叶一片金黄。',
      '',
      '第二章 老胡同',
      '胡同里的老邻居热情地邀请我们喝茶。'
    ].join('\n');

    const doc = buildReadingDocumentFromText(rawText, { title: '秋天日记' });
    expect(doc.sourceKind).toBe('text');
    expect(doc.title).toBe('秋天日记');
    expect(doc.chapters).toHaveLength(2);
    expect(doc.chapters[0].title).toBe('第一章 初见北京');
    expect(doc.chapters[1].title).toBe('第二章 老胡同');
  });

  test('article-extract blocks loopback, private-network, link-local, metadata, non-HTTPS, and non-GET requests', async () => {
    const blockedUrls = [
      'https://127.0.0.1/secret',
      'https://localhost/admin',
      'https://169.254.169.254/latest/meta-data/',
      'https://10.0.0.1/internal',
      'https://192.168.1.1/router',
      'https://172.16.0.5/app',
      'https://[::1]/loopback',
      'file:///etc/passwd',
      'http://example.com/article',
      'https://user:pass@example.com/private',
      'https://example.com:8443/custom-port'
    ];

    for (const url of blockedUrls) {
      const check = validatePublicArticleUrl(url);
      expect(check.ok).toBe(false);
    }

    expect(isBlockedIpAddress('127.0.0.1')).toBe(true);
    expect(isBlockedIpAddress('169.254.169.254')).toBe(true);
    expect(isBlockedIpAddress('10.1.2.3')).toBe(true);
    expect(isBlockedIpAddress('::ffff:127.0.0.1')).toBe(true);
    expect(isBlockedIpAddress('93.184.216.34')).toBe(false);

    // DNS resolution to private IP must be blocked before fetching
    const dnsBlocked = await extractWebArticle('https://public-example.org/story', {
      lookupIp: async () => ['10.0.0.42'],
      fetchImpl: (async () => {
        throw new Error('fetch should not be called for private DNS resolution');
      }) as unknown as typeof fetch
    });
    expect(dnsBlocked.ok).toBe(false);
    expect((dnsBlocked as ArticleExtractError).statusCode).toBe(400);

    // Redirect to loopback must be blocked
    const redirectBlocked = await extractWebArticle('https://public-example.org/redirect', {
      lookupIp: async () => ['93.184.216.34'],
      fetchImpl: (async () =>
        new Response(null, {
          status: 302,
          headers: { location: 'https://127.0.0.1/internal' }
        })) as unknown as typeof fetch
    });
    expect(redirectBlocked.ok).toBe(false);
    expect((redirectBlocked as ArticleExtractError).statusCode).toBe(400);

    // Non-GET returns 405 + Cache-Control: no-store + X-Content-Type-Options: nosniff
    const { res, getStatus, getHeaders } = createMockRes();
    await articleHandler({ method: 'POST', query: { url: 'https://example.com' } } as VercelLikeRequest, res);
    expect(getStatus()).toBe(405);
    expect(getHeaders()['allow']).toBe('GET');
    expect(getHeaders()['cache-control']).toBe('no-store');
    expect(getHeaders()['x-content-type-options']).toBe('nosniff');
  });

  test('article-extract strips scripts/nav/footer/aside and extracts clean Mandarin paragraphs', () => {
    const sampleHtml = `<!doctype html>
<html>
  <head>
    <title>江南春雨 — 文化专栏</title>
    <style>body { color: black; }</style>
  </head>
  <body>
    <header><nav>首页 分类 登录</nav></header>
    <article>
      <h1>江南春雨</h1>
      <script>console.log("ignore me")</script>
      <p>春天的江南总是细雨蒙蒙，青石板路被雨水洗得发亮。</p>
      <p>小巷深处飘来一阵淡淡的桂花茶香，让人忍不住放慢脚步。</p>
      <aside>相关推荐广告内容</aside>
    </article>
    <footer>版权所有 2026</footer>
  </body>
</html>`;

    const extracted = extractCleanArticleFromHtml(sampleHtml, 'https://example.org/rain');
    expect(extracted.title).toBe('江南春雨');
    expect(extracted.paragraphs).toHaveLength(2);
    expect(extracted.paragraphs[0]).toContain('青石板路');
    expect(extracted.paragraphs.join(' ')).not.toContain('ignore me');
    expect(extracted.paragraphs.join(' ')).not.toContain('相关推荐广告');
    expect(extracted.paragraphs.join(' ')).not.toContain('版权所有');
    expect(extracted.hanziCount).toBeGreaterThan(30);
  });

  test('ocrEngine provider contract cleans CJK spacing and builds canonical ReadingDocument', async () => {
    expect(cleanMandarinOcrText('今 天 天 气 真 好 ，\n我 们 一 起 去 看 书 。')).toBe(
      '今天天气真好，\n我们一起去看书。'
    );

    const progressEvents: number[] = [];
    setOcrProvider({
      name: 'unit-test-ocr',
      async runOcr(_image, opts) {
        opts.onProgress?.(40, 'Analyzing characters...');
        opts.onProgress?.(100, 'Done');
        const cleaned = cleanMandarinOcrText('漫 画 对 话 ： 你 今 天 吃 饭 了 吗 ？\n\n我 刚 吃 完 午 饭 。');
        return {
          text: cleaned,
          confidence: 94,
          hanziCount: 16,
          lang: opts.lang,
          providerName: 'unit-test-ocr'
        };
      }
    });

    const blob = new Blob(['fake-image'], { type: 'image/png' });
    const res = await runImageOcr(blob, {
      lang: 'chi_sim',
      onProgress: (pct) => progressEvents.push(pct)
    });
    expect(progressEvents).toEqual([40, 100]);
    expect(res.confidence).toBe(94);
    expect(res.text).toContain('漫画对话：你今天吃饭了吗？');
    expect(res.text).toContain('我刚吃完午饭。');

    const doc = buildReadingDocumentFromOcr(res.text, '漫画第一页');
    expect(doc.sourceKind).toBe('ocr');
    expect(doc.title).toBe('漫画第一页');
    expect(doc.chapters[0].paragraphs).toHaveLength(2);
  });

  test('readingLibraryStore validates documents, falls back gracefully without IndexedDB, and loads starter samples', async () => {
    expect(validateReadingDocument(null)).toBeNull();
    expect(validateReadingDocument({ id: 'x', title: 'Missing chapters', sourceKind: 'text', chapters: [] })).toBeNull();

    const sanitized = validateReadingDocument({
      id: 'safe_1',
      title: '测试文章',
      sourceKind: 'article',
      sourceUrl: 'javascript:alert(1)',
      chapters: [{ id: 'c1', title: '正文', paragraphs: ['你好世界。'] }]
    });
    expect(sanitized).not.toBeNull();
    expect(sanitized?.sourceUrl).toBeUndefined();

    // Load actual public/data/reading-samples.json via injected fetchImpl
    const samplesPath = path.resolve(process.cwd(), 'public', 'data', 'reading-samples.json');
    const samplesRaw = fs.readFileSync(samplesPath, 'utf-8');

    const store = new ReadingLibraryStore({
      fetchImpl: (async () =>
        new Response(samplesRaw, {
          status: 200,
          headers: { 'Content-Type': 'application/json' }
        })) as unknown as typeof fetch
    });

    await store.hydrate();
    const starters = store.getDocuments();
    expect(starters.length).toBe(3);
    expect(starters.map((d) => d.id)).toContain('starter_weekend_teahouse');

    // Save custom doc in fallback mode (no IndexedDB in Node) and confirm it persists in localStorage
    const customDoc = buildReadingDocumentFromText('今天我在图书馆读了一本有趣的中文小说。', {
      title: '图书馆笔记'
    });
    const savedRes = await store.saveDocument(customDoc);
    expect(savedRes.persisted).toBe('localStorage');
    expect(store.getDocumentById(customDoc.id)?.title).toBe('图书馆笔记');

    // Re-hydrate fresh store against same localStorage -> document survives reload
    const reloadedStore = new ReadingLibraryStore({
      fetchImpl: (async () =>
        new Response(samplesRaw, {
          status: 200,
          headers: { 'Content-Type': 'application/json' }
        })) as unknown as typeof fetch
    });
    await reloadedStore.hydrate();
    expect(reloadedStore.getDocumentById(customDoc.id)?.title).toBe('图书馆笔记');
  });
});
