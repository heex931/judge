import * as pdfjsLib from 'pdfjs-dist';
import { PDFDocument, PDFName, PDFDict, PDFArray, PDFString, PDFHexString } from 'pdf-lib';

if (!pdfjsLib.GlobalWorkerOptions.workerSrc) {
  pdfjsLib.GlobalWorkerOptions.workerSrc = new URL(
    'pdfjs-dist/build/pdf.worker.min.mjs',
    import.meta.url
  ).toString();
}

export interface ExtractedPdfUrl {
  url: string;
  platform: string;
  title: string;
}

const KNOWN_SNS_HOST_REGEX =
  /(?:^|\.)(?:blog\.naver\.com|m\.blog\.naver\.com|cafe\.naver\.com|post\.naver\.com|naver\.me|instagram\.com|instagr\.am|facebook\.com|fb\.watch|fb\.com|youtube\.com|youtu\.be|tiktok\.com|vt\.tiktok\.com|threads\.net|threads\.com|x\.com|twitter\.com|tistory\.com|brunch\.co\.kr|blog\.daum\.net|band\.us|pf\.kakao\.com|story\.kakao\.com|velog\.io|notion\.site|linktr\.ee|litt\.ly|bit\.ly|vo\.la|me2\.do|han\.gl)$/i;

// PDF/Word/HWP creator, XML schema, and software vendor domains that must never be extracted
const IGNORED_DOMAIN_SUFFIXES = [
  'microsoft.com',
  'adobe.com',
  'w3.org',
  'w3c.org',
  'openxmlformats.org',
  'purl.org',
  'aiim.org',
  'pdfa.org',
  'hancom.com',
  'iptc.org',
  'xml.org',
  'color.org',
  'iec.ch',
  'iso.org',
  'dublincore.org',
  'oasis-open.org',
  'verypdf.com',
  'foxitsoftware.com',
  'ghostscript.com',
  'libreoffice.org',
  'documentfoundation.org',
  'apache.org',
  'iana.org',
  'ietf.org',
  'xmlns.com',
  'example.com',
  'localhost',
];

export function isIgnoredMetadataHost(hostname: string): boolean {
  const host = hostname.toLowerCase().replace(/\.+$/, '');
  if (host.startsWith('schemas.')) return true;
  return IGNORED_DOMAIN_SUFFIXES.some((suffix) => host === suffix || host.endsWith(`.${suffix}`));
}

export function detectPlatform(rawUrl: string): string {
  try {
    const parsed = new URL(rawUrl);
    const host = parsed.hostname.toLowerCase();
    const full = rawUrl.toLowerCase();
    if (host.includes('blog.naver.com') || host.includes('naver.me')) return '네이버 블로그';
    if (host.includes('cafe.naver.com')) return '네이버 카페';
    if (host.includes('post.naver.com')) return '네이버 포스트';
    if (host.includes('instagram.com') || host.includes('instagr.am')) {
      return full.includes('/reel') ? '인스타그램 릴스' : '인스타그램 게시물';
    }
    if (host.includes('facebook.com') || host.includes('fb.watch') || host.includes('fb.com')) {
      return '페이스북 게시물';
    }
    if (host.includes('youtube.com') || host.includes('youtu.be')) return '유튜브';
    if (host.includes('tiktok.com')) return '틱톡';
    if (host.includes('threads.net') || host.includes('threads.com')) return '스레드';
    if (host === 'x.com' || host.endsWith('.x.com') || host.includes('twitter.com')) return 'X(트위터)';
    if (host.includes('tistory.com')) return '티스토리';
    if (host.includes('brunch.co.kr')) return '브런치';
    return '웹페이지';
  } catch {
    return '웹페이지';
  }
}

export function normalizeCandidateUrl(raw: string): string | null {
  let candidate = raw
    .replace(/[\u200B-\u200D\uFEFF]/g, '')
    .trim();

  candidate = candidate.replace(/^h\s*t\s*t\s*p\s*(s?)\s*:\s*\/\s*\//i, 'http$1://');
  candidate = candidate.replace(/^[(<[{"'「『【〔〈《•·▶▷※-]+/, '');
  candidate = candidate.replace(/[)>\]}"'.,;:!?」』】〕〉》※·]+$/, '');

  if (!candidate) return null;
  if (!/^https?:\/\//i.test(candidate)) {
    candidate = `https://${candidate}`;
  }

  try {
    const parsed = new URL(candidate);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return null;
    if (!parsed.hostname || !parsed.hostname.includes('.')) return null;
    if (isIgnoredMetadataHost(parsed.hostname)) return null;
    if (/\.(?:xsd|dtd|rdf|xml|icc)$/i.test(parsed.pathname)) return null;
    return parsed.toString();
  } catch {
    return null;
  }
}

function extractUrlsFromText(fullText: string, addCandidate: (raw: string) => void): void {
  const explicitRegex = /https?:\/\/[^\s<>"{}|\\^`「」『』【】()[\]]+/gi;
  for (const match of fullText.matchAll(explicitRegex)) {
    addCandidate(match[0]);
  }

  const brokenSchemeRegex =
    /https?\s*:\s*\/\s*\/\s*[A-Za-z0-9.-]+\.[A-Za-z]{2,}[^\s<>"{}|\\^`「」『』【】()[\]]*/gi;
  for (const match of fullText.matchAll(brokenSchemeRegex)) {
    addCandidate(match[0].replace(/\s+/g, ''));
  }

  const bareSnsRegex =
    /(?<![A-Za-z0-9@/_-])(?:(?:www\.|m\.)?(?:blog\.naver\.com|cafe\.naver\.com|post\.naver\.com|instagram\.com|instagr\.am|facebook\.com|fb\.watch|youtube\.com|youtu\.be|tiktok\.com|vt\.tiktok\.com|threads\.net|threads\.com|x\.com|twitter\.com|naver\.me|brunch\.co\.kr|blog\.daum\.net|band\.us|pf\.kakao\.com|story\.kakao\.com|velog\.io|notion\.site|linktr\.ee|litt\.ly|bit\.ly|vo\.la|me2\.do|han\.gl)|[a-z0-9-]+\.tistory\.com)\/[^\s<>"{}|\\^`「」『』【】()[\]]*/gi;
  for (const match of fullText.matchAll(bareSnsRegex)) {
    addCandidate(match[0]);
  }
}

function mergeWrappedLines(lines: string[]): string[] {
  const merged: string[] = [];
  for (const line of lines) {
    const prev = merged[merged.length - 1];
    const prevEndsWithUrl =
      prev !== undefined &&
      /(?:https?:\/\/|blog\.naver\.com|cafe\.naver\.com|instagram\.com|instagr\.am|facebook\.com|youtu\.be|youtube\.com|tiktok\.com|threads\.net|threads\.com|x\.com|twitter\.com|naver\.me|tistory\.com|brunch\.co\.kr)[^\s]*$/i.test(
        prev
      );
    const lineLooksLikeContinuation =
      /^[A-Za-z0-9\-._~:/?#[\]@!$&'()*+,;=%]+$/.test(line) &&
      !/^https?:\/\//i.test(line) &&
      line.length <= 160;

    if (prevEndsWithUrl && lineLooksLikeContinuation) {
      merged[merged.length - 1] = prev + line;
    } else {
      merged.push(line);
    }
  }
  return merged;
}

// Target section heading matcher: "포천시 관련 콘텐츠 1건 제출" (whitespace-insensitive)
function isTargetContentSectionStart(lineText: string): boolean {
  const compact = lineText.replace(/\s+/g, '');
  return (
    /포천시?관련(?:SNS)?콘텐츠/.test(compact) ||
    /콘텐츠1건제출/.test(compact) ||
    /포천시?홍보콘텐츠/.test(compact)
  );
}

// Next major section boundary after the submitted content table
function isSectionEndBoundary(lineText: string): boolean {
  const compact = lineText.replace(/\s+/g, '');
  return (
    /개인정보수집/.test(compact) ||
    /개인정보제공/.test(compact) ||
    /개인정보활용/.test(compact) ||
    /위의내용은사실과/.test(compact) ||
    /위기재사항은사실과/.test(compact) ||
    /^(?:[0-9IVX①-⑤]+\.|[■□●▶◆])?(?:서약서|동의서|자기소개서|지원동기|활동계획)/.test(compact)
  );
}

interface PositionedLine {
  pageNum: number;
  y: number;
  text: string;
}

interface PositionedLink {
  pageNum: number;
  y: number;
  url: string;
}

function formatExtractedList(urls: string[]): ExtractedPdfUrl[] {
  const sortedUrls = [...urls].sort((a, b) => {
    const aKnown = KNOWN_SNS_HOST_REGEX.test(new URL(a).hostname) ? 0 : 1;
    const bKnown = KNOWN_SNS_HOST_REGEX.test(new URL(b).hostname) ? 0 : 1;
    return aKnown - bKnown;
  });

  const platformCounter = new Map<string, number>();
  return sortedUrls.map((url) => {
    const platform = detectPlatform(url);
    const idx = (platformCounter.get(platform) ?? 0) + 1;
    platformCounter.set(platform, idx);
    return {
      url,
      platform,
      title: `${platform} 콘텐츠 ${idx} (PDF 추출)`,
    };
  });
}

async function extractPageLinkAnnotsViaPdfLib(buffer: ArrayBuffer): Promise<string[]> {
  const found: string[] = [];
  try {
    const pdfDoc = await PDFDocument.load(buffer, { ignoreEncryption: true });
    const ctx = pdfDoc.context;
    for (const page of pdfDoc.getPages()) {
      const annotsObj = page.node.lookup(PDFName.of('Annots'));
      if (!(annotsObj instanceof PDFArray)) continue;
      for (let i = 0; i < annotsObj.size(); i++) {
        const annot = ctx.lookup(annotsObj.get(i));
        if (!(annot instanceof PDFDict)) continue;
        const action = annot.lookup(PDFName.of('A'));
        if (!(action instanceof PDFDict)) continue;
        const uriVal = action.lookup(PDFName.of('URI'));
        if (uriVal instanceof PDFString || uriVal instanceof PDFHexString) {
          const normalized = normalizeCandidateUrl(uriVal.decodeText());
          if (normalized) found.push(normalized);
        }
      }
    }
  } catch {
    // ignore
  }
  return found;
}

/**
 * Extracts SNS content URLs from a PDF in the browser:
 * 1) First looks specifically for the "포천시 관련 콘텐츠 1건 제출" table/section
 *    (matching both text lines and clickable link annotations by page & Y-coordinate)
 *    and returns ONLY URLs inside that table when found.
 * 2) Falls back to full-document extraction only if that heading is absent.
 * 3) Always filters out Microsoft/Adobe/W3C/HWP XML/creator metadata URLs.
 */
export async function extractUrlsFromPdfArrayBuffer(
  buffer: ArrayBuffer
): Promise<ExtractedPdfUrl[]> {
  const allLines: PositionedLine[] = [];
  const allLinks: PositionedLink[] = [];

  const loadingTask = pdfjsLib.getDocument({ data: new Uint8Array(buffer.slice(0)) });
  try {
    const doc = await loadingTask.promise;
    for (let pageNum = 1; pageNum <= doc.numPages; pageNum++) {
      const page = await doc.getPage(pageNum);

      // 1) Collect clickable link annotations with their exact Y coordinate
      try {
        const annotations = await page.getAnnotations();
        for (const ann of annotations) {
          if (!ann) continue;
          const rawUrl =
            typeof ann.url === 'string' && ann.url.trim()
              ? ann.url
              : typeof ann.unsafeUrl === 'string' && ann.unsafeUrl.trim()
              ? ann.unsafeUrl
              : null;
          if (!rawUrl) continue;
          const normalized = normalizeCandidateUrl(rawUrl);
          if (!normalized) continue;
          const rect = Array.isArray(ann.rect) ? ann.rect : null;
          const y = rect && typeof rect[3] === 'number' ? rect[3] : 0;
          allLinks.push({ pageNum, y, url: normalized });
        }
      } catch {
        // continue
      }

      // 2) Reconstruct visual lines with Y coordinates (sorted top-to-bottom per page)
      try {
        const textContent = await page.getTextContent();
        const pageLines: PositionedLine[] = [];
        let currentLine = '';
        let currentY: number | null = null;
        let prevEndX: number | null = null;

        const flushLine = () => {
          if (currentLine.trim()) {
            pageLines.push({
              pageNum,
              y: currentY ?? 0,
              text: currentLine.trim(),
            });
          }
          currentLine = '';
          prevEndX = null;
        };

        for (const item of textContent.items) {
          if (!('str' in item)) continue;
          const textItem = item as {
            str: string;
            hasEOL?: boolean;
            transform?: number[];
            width?: number;
          };
          const str = String(textItem.str || '');
          const x = textItem.transform?.[4] ?? null;
          const y = textItem.transform?.[5] ?? null;
          const w = textItem.width ?? 0;

          if (currentY !== null && y !== null && Math.abs(y - currentY) > 3) {
            flushLine();
            currentY = y;
          } else if (
            prevEndX !== null &&
            x !== null &&
            x - prevEndX > 6 &&
            currentLine.length > 0 &&
            !currentLine.endsWith(' ') &&
            !str.startsWith(' ')
          ) {
            currentLine += ' ';
          }

          if (currentY === null && y !== null) currentY = y;
          currentLine += str;
          if (x !== null) prevEndX = x + w;

          if (textItem.hasEOL) {
            flushLine();
            currentY = null;
          }
        }
        flushLine();

        // Sort page lines top-to-bottom (higher PDF Y = higher on page)
        pageLines.sort((a, b) => b.y - a.y);
        allLines.push(...pageLines);
      } catch {
        // continue
      }
    }
  } catch {
    // pdf.js failed; handled by fallback below
  } finally {
    await loadingTask.destroy().catch(() => undefined);
  }

  // ── PASS 1: Scoped extraction for "포천시 관련 콘텐츠 1건 제출" table ──
  const startIdx = allLines.findIndex((line) => isTargetContentSectionStart(line.text));
  if (startIdx !== -1) {
    const startLine = allLines[startIdx];
    let endIdx = allLines.length;
    for (let i = startIdx + 1; i < allLines.length; i++) {
      if (isSectionEndBoundary(allLines[i].text)) {
        endIdx = i;
        break;
      }
    }
    const endLine = endIdx < allLines.length ? allLines[endIdx] : null;

    const scopedUrls: string[] = [];
    const scopedSeen = new Set<string>();
    const addScoped = (raw: string) => {
      const normalized = normalizeCandidateUrl(raw);
      if (!normalized) return;
      const key = normalized.replace(/\/+$/, '').toLowerCase();
      if (!scopedSeen.has(key)) {
        scopedSeen.add(key);
        scopedUrls.push(normalized);
      }
    };

    // 1a) Clickable link annotations geometrically inside [startLine, endLine)
    for (const link of allLinks) {
      const afterStart =
        link.pageNum > startLine.pageNum ||
        (link.pageNum === startLine.pageNum && link.y <= startLine.y + 18);
      const beforeEnd =
        !endLine ||
        link.pageNum < endLine.pageNum ||
        (link.pageNum === endLine.pageNum && link.y >= endLine.y - 6);
      if (afterStart && beforeEnd) {
        addScoped(link.url);
      }
    }

    // 1b) Text lines inside [startIdx, endIdx)
    const scopedTexts = allLines.slice(startIdx, endIdx).map((l) => l.text);
    extractUrlsFromText(mergeWrappedLines(scopedTexts).join('\n'), addScoped);
    extractUrlsFromText(scopedTexts.join('\n'), addScoped);

    if (scopedUrls.length > 0) {
      return formatExtractedList(scopedUrls);
    }
  }

  // ── PASS 2: Fallback (when PDF has no "포천시 관련 콘텐츠 1건 제출" heading) ──
  const fallbackUrls: string[] = [];
  const fallbackSeen = new Set<string>();
  const addFallback = (raw: string) => {
    const normalized = normalizeCandidateUrl(raw);
    if (!normalized) return;
    const key = normalized.replace(/\/+$/, '').toLowerCase();
    if (!fallbackSeen.has(key)) {
      fallbackSeen.add(key);
      fallbackUrls.push(normalized);
    }
  };

  for (const link of allLinks) {
    addFallback(link.url);
  }
  const allTexts = allLines.map((l) => l.text);
  extractUrlsFromText(mergeWrappedLines(allTexts).join('\n'), addFallback);
  extractUrlsFromText(allTexts.join('\n'), addFallback);

  if (fallbackUrls.length === 0) {
    const libLinks = await extractPageLinkAnnotsViaPdfLib(buffer);
    for (const u of libLinks) addFallback(u);
  }

  return formatExtractedList(fallbackUrls);
}
