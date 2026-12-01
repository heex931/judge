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

const IGNORED_SCHEMA_HOSTS = new Set([
  'schemas.openxmlformats.org',
  'www.w3.org',
  'w3.org',
  'purl.org',
  'ns.adobe.com',
  'www.adobe.com',
  'adobe.com',
  'pdfa.org',
  'www.pdfa.org',
  'iptc.org',
  'www.iptc.org',
  'xml.org',
  'www.xml.org',
  'oasis-open.org',
  'www.oasis-open.org',
  'hancom.com',
  'www.hancom.com',
  'schemas.microsoft.com',
  'dublincore.org',
]);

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

  // Fix spaces accidentally introduced around scheme/slashes by PDF kerning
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

    const lowerHost = parsed.hostname.toLowerCase();
    if (IGNORED_SCHEMA_HOSTS.has(lowerHost)) return null;
    // Ignore bare image/font/xml metadata URLs often embedded inside PDF XMP headers
    if (/\.(?:xsd|dtd|rdf|xml|icc)$/i.test(parsed.pathname)) return null;

    return parsed.toString();
  } catch {
    return null;
  }
}

function extractUrlsFromText(fullText: string, addCandidate: (raw: string) => void): void {
  // 1) Explicit http:// or https:// URLs (allow percent-encoding & Korean path chars like /@포천시)
  const explicitRegex = /https?:\/\/[^\s<>"{}|\\^`「」『』【】()[\]]+/gi;
  for (const match of fullText.matchAll(explicitRegex)) {
    addCandidate(match[0]);
  }

  // 2) Kerning-broken scheme: "https:// blog.naver.com/..." or "https: // ..."
  const brokenSchemeRegex = /https?\s*:\s*\/\s*\/\s*[A-Za-z0-9.-]+\.[A-Za-z]{2,}[^\s<>"{}|\\^`「」『』【】()[\]]*/gi;
  for (const match of fullText.matchAll(brokenSchemeRegex)) {
    const compact = match[0].replace(/\s+/g, '');
    addCandidate(compact);
  }

  // 3) Bare domain URLs without scheme (blog.naver.com/..., instagram.com/..., etc.)
  const bareSnsRegex =
    /(?<![A-Za-z0-9@/_-])(?:(?:www\.|m\.)?(?:blog\.naver\.com|cafe\.naver\.com|post\.naver\.com|instagram\.com|instagr\.am|facebook\.com|fb\.watch|youtube\.com|youtu\.be|tiktok\.com|vt\.tiktok\.com|threads\.net|threads\.com|x\.com|twitter\.com|naver\.me|brunch\.co\.kr|blog\.daum\.net|band\.us|pf\.kakao\.com|story\.kakao\.com|velog\.io|notion\.site|linktr\.ee|litt\.ly|bit\.ly|vo\.la|me2\.do|han\.gl)|[a-z0-9-]+\.tistory\.com)\/[^\s<>"{}|\\^`「」『』【】()[\]]*/gi;
  for (const match of fullText.matchAll(bareSnsRegex)) {
    addCandidate(match[0]);
  }
}

async function extractUrisViaPdfLib(
  buffer: ArrayBuffer,
  addCandidate: (raw: string) => void
): Promise<void> {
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
          addCandidate(uriVal.decodeText());
        }
      }
    }
  } catch {
    // Ignore malformed PDF structure; pdf.js pass still handles it
  }
}

function extractRawPdfUris(buffer: ArrayBuffer, addCandidate: (raw: string) => void): void {
  try {
    const latin = new TextDecoder('latin1').decode(new Uint8Array(buffer));
    // Match PDF dictionary URI entries: /URI (https://...)
    const uriDictRegex = /\/URI\s*\(([^()\\]*(?:\\.[^()\\]*)*)\)/g;
    for (const match of latin.matchAll(uriDictRegex)) {
      const unescaped = match[1].replace(/\\([()\\])/g, '$1');
      addCandidate(unescaped);
    }
    // Match hex-encoded PDF URI entries: /URI <68747470...>
    const hexUriRegex = /\/URI\s*<([0-9A-Fa-f\s]+)>/g;
    for (const match of latin.matchAll(hexUriRegex)) {
      const hex = match[1].replace(/\s+/g, '');
      if (hex.length >= 14 && hex.length % 2 === 0) {
        let decoded = '';
        for (let i = 0; i < hex.length; i += 2) {
          decoded += String.fromCharCode(parseInt(hex.slice(i, i + 2), 16));
        }
        addCandidate(decoded);
      }
    }
  } catch {
    // Ignore
  }
}

/**
 * Extracts clickable links and text URLs from a PDF in the browser using:
 * 1) pdf.js link annotations + visual-line text reconstruction (handles HWP/Word table line wraps)
 * 2) pdf-lib /Annots -> /A -> /URI dictionary inspection
 * 3) Raw PDF /URI byte scan fallback
 */
export async function extractUrlsFromPdfArrayBuffer(
  buffer: ArrayBuffer
): Promise<ExtractedPdfUrl[]> {
  const foundUrls: string[] = [];
  const seen = new Set<string>();

  const addCandidate = (raw: string) => {
    const normalized = normalizeCandidateUrl(raw);
    if (!normalized) return;
    const key = normalized.replace(/\/+$/, '').toLowerCase();
    if (!seen.has(key)) {
      seen.add(key);
      foundUrls.push(normalized);
    }
  };

  // Layer 1: pdf-lib annotation inspection + raw /URI scan (fast, immune to text-layer quirks)
  await extractUrisViaPdfLib(buffer, addCandidate);
  extractRawPdfUris(buffer, addCandidate);

  // Layer 2: Full pdf.js page annotations & coordinate-aware text reconstruction
  const loadingTask = pdfjsLib.getDocument({ data: new Uint8Array(buffer.slice(0)) });
  try {
    const doc = await loadingTask.promise;
    for (let pageNum = 1; pageNum <= doc.numPages; pageNum++) {
      const page = await doc.getPage(pageNum);

      // 2a) Link annotations
      try {
        const annotations = await page.getAnnotations();
        for (const ann of annotations) {
          if (!ann) continue;
          if (typeof ann.url === 'string' && ann.url.trim()) addCandidate(ann.url);
          if (typeof ann.unsafeUrl === 'string' && ann.unsafeUrl.trim()) addCandidate(ann.unsafeUrl);
        }
      } catch {
        // continue
      }

      // 2b) Visual line reconstruction from text items
      try {
        const textContent = await page.getTextContent();
        const visualLines: string[] = [];
        let currentLine = '';
        let prevY: number | null = null;
        let prevEndX: number | null = null;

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

          // Detect new visual line by Y coordinate delta (> 3pt)
          if (prevY !== null && y !== null && Math.abs(y - prevY) > 3) {
            if (currentLine.trim()) visualLines.push(currentLine.trim());
            currentLine = '';
            prevEndX = null;
          } else if (
            prevEndX !== null &&
            x !== null &&
            x - prevEndX > 6 &&
            currentLine.length > 0 &&
            !currentLine.endsWith(' ') &&
            !str.startsWith(' ')
          ) {
            // Preserve true word separation across distant columns
            currentLine += ' ';
          }

          currentLine += str;
          if (y !== null) prevY = y;
          if (x !== null) prevEndX = x + w;

          if (textItem.hasEOL) {
            if (currentLine.trim()) visualLines.push(currentLine.trim());
            currentLine = '';
            prevEndX = null;
            prevY = null;
          }
        }
        if (currentLine.trim()) visualLines.push(currentLine.trim());

        // Rejoin URLs wrapped across consecutive table lines (common in Korean HWP/Word PDFs)
        const mergedLines: string[] = [];
        for (const line of visualLines) {
          const prev = mergedLines[mergedLines.length - 1];
          const prevEndsWithUrl =
            prev !== undefined &&
            /(?:https?:\/\/|blog\.naver\.com|cafe\.naver\.com|instagram\.com|instagr\.am|facebook\.com|youtu\.be|youtube\.com|tiktok\.com|threads\.net|threads\.com|x\.com|twitter\.com|naver\.me|tistory\.com|brunch\.co\.kr)[^\s]*$/i.test(
              prev
            );
          const lineLooksLikeUrlContinuation =
            /^[A-Za-z0-9\-._~:/?#[\]@!$&'()*+,;=%]+$/.test(line) &&
            !/^https?:\/\//i.test(line) &&
            line.length <= 160;

          if (prevEndsWithUrl && lineLooksLikeUrlContinuation) {
            mergedLines[mergedLines.length - 1] = prev + line;
          } else {
            mergedLines.push(line);
          }
        }

        // Run extraction on BOTH merged lines AND original lines (in case merging over-joined)
        extractUrlsFromText(mergedLines.join('\n'), addCandidate);
        extractUrlsFromText(visualLines.join('\n'), addCandidate);
      } catch {
        // continue
      }
    }
  } catch {
    // If pdf.js fails on a quirky PDF, Layer 1 results are still returned
  } finally {
    await loadingTask.destroy().catch(() => undefined);
  }

  // Prioritize known SNS / blog URLs first, then other web URLs
  const sortedUrls = [...foundUrls].sort((a, b) => {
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
