import express from 'express';
import type { Request, Response, NextFunction } from 'express';
import crypto from 'crypto';
import path from 'path';
import zlib from 'zlib';
import multer from 'multer';
import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import {
  PDFDocument,
  PDFName,
  PDFDict,
  PDFArray,
  PDFString,
  PDFHexString,
  StandardFonts,
  rgb,
} from 'pdf-lib';
import ExcelJS from 'exceljs';
interface ObjectiveScoreEntry {
  seq: number;
  name: string;
  regionScore: number;
  careerScore: number;
  channelScore: number;
  subscriberScore: number;
  excellentBonus: number;
  objectiveTotal: number;
}

interface ObjectiveScoreSheetMeta {
  sourceName: string;
  updatedAt: string | null;
  count: number;
}

const DEFAULT_OBJECTIVE_SOURCE_NAME =
  '포천시 제10기 SNS서포터즈 지원 현황 및 배점표.pdf';

type RawObjectiveTuple = [
  seq: number,
  name: string,
  regionScore: number,
  careerScore: number,
  channelScore: number,
  subscriberScore: number,
  excellentBonus: number,
];

const RAW_OBJECTIVE_ROWS: RawObjectiveTuple[] = [
  [1, '정숙정', 10, 10, 5, 5, 0],
  [2, '김고은', 7, 3, 10, 15, 0],
  [3, '이정엽', 7, 7, 7, 15, 0],
  [4, '최가은', 10, 7, 10, 10, 0],
  [5, '김정남', 7, 3, 7, 5, 0],
  [6, '한규호', 7, 10, 5, 7, 0],
  [7, '김대성', 7, 10, 5, 15, 0],
  [8, '김경미', 10, 7, 10, 5, 0],
  [9, '박혜림', 7, 7, 10, 10, 0],
  [10, '정태호', 3, 10, 10, 10, 0],
  [11, '정찬송', 7, 10, 10, 15, 0],
  [12, '이병욱', 10, 3, 7, 7, 0],
  [13, '신동훈', 7, 7, 5, 7, 0],
  [14, '이황준', 3, 10, 10, 15, 0],
  [15, '남보라', 10, 3, 7, 5, 0],
  [16, '조수현', 10, 3, 10, 5, 0],
  [17, '엄정우', 10, 10, 10, 10, 0],
  [18, '남철우', 10, 10, 10, 15, 0],
  [19, '김주연', 7, 10, 7, 7, 0],
  [20, '김현우', 7, 10, 5, 15, 0],
  [21, '박희도', 7, 7, 5, 3, 0],
  [22, '배기호', 7, 7, 10, 15, 0],
  [23, '신은경', 7, 3, 10, 15, 0],
  [24, '김경화', 10, 3, 7, 5, 0],
  [25, '임수영', 7, 10, 10, 7, 5],
  [26, '박훈', 7, 7, 10, 15, 0],
  [27, '이은진', 7, 10, 10, 15, 0],
  [28, '곽민정', 7, 10, 7, 15, 0],
  [29, '최은경', 10, 3, 10, 5, 0],
  [30, '이수진', 7, 10, 7, 10, 0],
  [31, '엄준엽', 3, 7, 10, 7, 0],
  [32, '박의영', 7, 10, 5, 10, 0],
  [33, '김대현', 10, 7, 5, 5, 0],
  [34, '이은별', 7, 3, 7, 10, 0],
  [35, '이돈출', 3, 3, 10, 10, 0],
  [36, '이순영', 7, 3, 10, 7, 0],
  [37, '박지원', 7, 3, 7, 7, 0],
  [38, '주선아', 3, 3, 5, 5, 0],
  [39, 'KATO KIYOSHI', 7, 10, 10, 10, 0],
  [40, '김승연', 7, 10, 7, 15, 0],
  [41, '김세은', 7, 3, 5, 5, 0],
  [42, '김민규', 7, 3, 5, 3, 0],
  [43, '우민제', 7, 10, 7, 7, 0],
  [44, '김나경', 10, 10, 10, 15, 0],
  [45, '최주호', 7, 3, 10, 5, 0],
  [46, '양근원', 10, 10, 7, 5, 0],
  [47, '박충실', 7, 10, 10, 15, 0],
  [48, '한아름', 7, 10, 5, 5, 0],
  [49, '김서하', 10, 7, 7, 7, 0],
  [50, '방정수', 7, 7, 10, 7, 0],
  [51, '차준호', 7, 10, 10, 15, 0],
  [52, '최진호', 7, 3, 10, 7, 0],
  [53, '김문환', 7, 3, 10, 15, 0],
  [54, '정아영', 7, 7, 7, 15, 0],
  [55, '양슬희', 10, 3, 3, 5, 0],
  [56, '유현석', 7, 7, 7, 7, 5],
  [57, '이민숙', 7, 10, 10, 15, 5],
  [58, '송윤주', 7, 3, 7, 15, 0],
  [59, '이영진', 7, 10, 10, 7, 0],
  [60, '이난희', 7, 10, 10, 15, 5],
  [61, '김진영', 7, 10, 5, 7, 0],
  [62, '이정윤', 7, 10, 10, 7, 0],
  [63, '주선영', 10, 3, 7, 15, 0],
  [64, '이명옥', 7, 10, 10, 15, 0],
  [65, '주마샬리예바굴샤이르', 10, 3, 10, 5, 0],
  [66, '황주찬', 7, 3, 10, 10, 0],
  [67, '손진현', 7, 10, 5, 5, 0],
  [68, '황익수', 7, 3, 10, 15, 0],
  [69, '허민아', 7, 3, 5, 7, 0],
  [70, '박성혜', 7, 3, 7, 15, 0],
  [71, '정민두', 7, 3, 5, 10, 0],
  [72, '이시원', 7, 3, 10, 15, 0],
  [73, '한제우', 7, 10, 5, 7, 0],
  [74, '이정선', 10, 7, 5, 5, 0],
  [75, '김성옥', 7, 7, 10, 5, 0],
  [76, '한혜원', 7, 10, 10, 7, 0],
  [77, '임보람', 7, 10, 7, 7, 0],
  [78, '박진원', 10, 3, 5, 15, 0],
  [79, '강은진', 7, 3, 5, 15, 0],
  [80, '김수연', 7, 3, 5, 5, 0],
  [81, '정원우', 7, 10, 5, 7, 0],
  [82, '최용석', 7, 10, 3, 15, 0],
  [83, '허송희', 7, 3, 10, 7, 0],
  [84, '천수진', 7, 7, 10, 15, 0],
  [85, '홍승우', 7, 10, 10, 7, 0],
  [86, '김시옥', 7, 10, 10, 15, 0],
  [87, '이효은', 3, 7, 7, 5, 0],
  [88, '이민혜', 7, 7, 7, 15, 0],
  [89, '우재훈', 7, 7, 5, 7, 0],
  [90, '한아림', 7, 3, 3, 5, 0],
  [91, '최종선', 7, 7, 10, 5, 0],
  [92, '양태주', 7, 3, 3, 5, 0],
  [93, '김정희', 7, 10, 10, 15, 0],
  [94, '이시현', 7, 10, 7, 15, 0],
  [95, '윤애리', 10, 3, 10, 7, 0],
  [96, '윤서연', 7, 3, 3, 5, 0],
  [97, '박혜은', 7, 7, 7, 5, 0],
  [98, '김해구', 7, 10, 10, 15, 0],
  [99, '이정은', 10, 3, 10, 7, 0],
  [100, '김채완', 7, 7, 7, 10, 0],
  [101, '최진혁', 3, 7, 5, 3, 0],
  [102, '김진흥', 3, 10, 3, 3, 0],
];

const DEFAULT_OBJECTIVE_SCORES: ObjectiveScoreEntry[] = RAW_OBJECTIVE_ROWS.map(
  ([seq, name, regionScore, careerScore, channelScore, subscriberScore, excellentBonus]) => ({
    seq,
    name,
    regionScore,
    careerScore,
    channelScore,
    subscriberScore,
    excellentBonus,
    objectiveTotal: regionScore + careerScore + channelScore + subscriberScore + excellentBonus,
  })
);

function normalizeApplicantNameKey(name: string): string {
  return name.trim().replace(/\s+/g, ' ').toLowerCase();
}

function matchObjectiveScore(
  applicantName: string,
  receiptNumber: string,
  entries: ObjectiveScoreEntry[]
): ObjectiveScoreEntry | null {
  const targetKey = normalizeApplicantNameKey(applicantName);
  if (!targetKey) return null;

  const matches = entries.filter((e) => normalizeApplicantNameKey(e.name) === targetKey);
  if (matches.length === 1) return matches[0];
  if (matches.length > 1) {
    const numMatch = receiptNumber.match(/(\d+)\s*$/);
    if (numMatch) {
      const seqNum = Number(numMatch[1]);
      const bySeq = matches.find((m) => m.seq === seqNum);
      if (bySeq) return bySeq;
    }
    return matches[0];
  }
  return null;
}

const PDF_BUCKET = 'applicant-pdfs';
const OBJECTIVE_SCORES_STORAGE_PATH = 'system/objective_scores.json';

// ─────────────────────────────────────────────────────────────────────────────
// Fixed Qualitative Evaluation Criteria (PRD Section 6 - 50 pts total)
// ─────────────────────────────────────────────────────────────────────────────
const FIXED_CRITERIA = [
  {
    id: 1,
    key: 'content' as const,
    name: '콘텐츠 제작 능력',
    maxScore: 30,
    sortOrder: 1,
    bands: [
      { grade: '①', label: '완성도·전달력 매우 우수', range: '26~30점', min: 26, max: 30 },
      { grade: '②', label: '기본적인 완성도 및 전달력 확보', range: '21~25점', min: 21, max: 25 },
      { grade: '③', label: '콘텐츠는 있으나 완성도 다소 미흡', range: '11~20점', min: 11, max: 20 },
      { grade: '④', label: '콘텐츠 제작 경험 부족', range: '0~10점', min: 0, max: 10 },
    ],
  },
  {
    id: 2,
    key: 'motivation' as const,
    name: '지원동기 및 활동계획',
    maxScore: 20,
    sortOrder: 2,
    bands: [
      { grade: '①', label: '활동 목적 명확, 계획 구체적', range: '16~20점', min: 16, max: 20 },
      { grade: '②', label: '활동 의지는 있으나 계획이 다소 추상적', range: '11~15점', min: 11, max: 15 },
      { grade: '③', label: '활동 동기 불분명 또는 계획 제시 미흡', range: '0~10점', min: 0, max: 10 },
    ],
  },
];

// ─────────────────────────────────────────────────────────────────────────────
// Lazy Supabase Admin Client (Service Role Key stays strictly server-side)
// ─────────────────────────────────────────────────────────────────────────────
let cachedSupabase: SupabaseClient | null = null;

function isSupabaseConfigured(): boolean {
  return Boolean(process.env.SUPABASE_URL?.trim() && process.env.SUPABASE_SERVICE_ROLE_KEY?.trim());
}

function getSupabase(): SupabaseClient {
  if (cachedSupabase) return cachedSupabase;
  const url = process.env.SUPABASE_URL?.trim();
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY?.trim();
  if (!url || !serviceKey) {
    throw new Error('Supabase 환경변수(SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY)가 설정되지 않았습니다.');
  }
  cachedSupabase = createClient(url, serviceKey, {
    auth: {
      persistSession: false,
      autoRefreshToken: false,
    },
  });
  return cachedSupabase;
}

// ─────────────────────────────────────────────────────────────────────────────
// Security, Formatting & Validation Utilities
// ─────────────────────────────────────────────────────────────────────────────
function hashPassword(password: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(password, salt, 64).toString('hex');
  return `${salt}:${derived}`;
}

function verifyPassword(password: string, storedHash: string): boolean {
  const parts = storedHash.split(':');
  if (parts.length !== 2) return false;
  const [salt, keyHex] = parts;
  const derived = crypto.scryptSync(password, salt, 64);
  const storedBuf = Buffer.from(keyHex, 'hex');
  if (derived.length !== storedBuf.length) return false;
  return crypto.timingSafeEqual(derived, storedBuf);
}

function safeStringEqual(a: string, b: string): boolean {
  const bufA = Buffer.from(a, 'utf8');
  const bufB = Buffer.from(b, 'utf8');
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

function hashSessionToken(token: string): string {
  return crypto.createHash('sha256').update(token).digest('hex');
}

function formatKstTimestamp(iso: string | null | undefined): string | null {
  if (!iso) return null;
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  const kst = new Date(d.getTime() + 9 * 60 * 60 * 1000);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${kst.getUTCFullYear()}-${pad(kst.getUTCMonth() + 1)}-${pad(kst.getUTCDate())} ${pad(
    kst.getUTCHours()
  )}:${pad(kst.getUTCMinutes())}:${pad(kst.getUTCSeconds())}`;
}

function isValidHttpUrl(raw: string): boolean {
  try {
    const parsed = new URL(raw.trim());
    return parsed.protocol === 'http:' || parsed.protocol === 'https:';
  } catch {
    return false;
  }
}

function detectPlatform(rawUrl: string): string {
  try {
    const host = new URL(rawUrl).hostname.toLowerCase();
    if (host.includes('blog.naver.com') || host.includes('m.blog.naver.com') || host.includes('naver.me')) {
      return '네이버 블로그';
    }
    if (host.includes('instagram.com') || host.includes('instagr.am')) {
      return rawUrl.includes('/reel') ? '인스타그램 릴스' : '인스타그램 게시물';
    }
    if (host.includes('facebook.com') || host.includes('fb.watch') || host.includes('fb.com')) {
      return '페이스북 게시물';
    }
    if (host.includes('youtube.com') || host.includes('youtu.be')) return '유튜브';
    if (host.includes('tiktok.com')) return '틱톡';
    return '웹페이지';
  } catch {
    return '웹페이지';
  }
}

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

function isIgnoredMetadataHost(hostname: string): boolean {
  const host = hostname.toLowerCase().replace(/\.+$/, '');
  if (host.startsWith('schemas.')) return true;
  return IGNORED_DOMAIN_SUFFIXES.some((suffix) => host === suffix || host.endsWith(`.${suffix}`));
}

function normalizeCandidateUrl(raw: string): string | null {
  let candidate = raw.trim();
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

function parseStrictIntegerScore(
  value: unknown,
  max: number
): { valid: boolean; value: number | null; error?: string } {
  if (value === null || value === undefined || value === '') {
    return { valid: true, value: null };
  }
  if (typeof value === 'boolean') {
    return { valid: false, value: null, error: '유효한 정수를 입력해 주세요.' };
  }
  const num = typeof value === 'number' ? value : Number(String(value).trim());
  if (!Number.isFinite(num) || !Number.isInteger(num)) {
    return { valid: false, value: null, error: '소수점 없이 정수 점수만 입력할 수 있습니다.' };
  }
  if (num < 0) {
    return { valid: false, value: null, error: '0점 미만은 입력할 수 없습니다.' };
  }
  if (num > max) {
    return { valid: false, value: null, error: `최대 배점(${max}점)을 초과할 수 없습니다.` };
  }
  return { valid: true, value: num };
}

function isValidStoragePathForApplicant(
  storagePath: string,
  applicantId: number,
  docType: 'intro' | 'sns'
): boolean {
  const pattern = new RegExp(`^applicants/${applicantId}/${docType}/[0-9a-f-]{36}\\.pdf$`, 'i');
  return pattern.test(storagePath);
}

// ─────────────────────────────────────────────────────────────────────────────
// Pure-JS Serverless PDF URL Extractor (zero worker/DOM dependency for Vercel)
// Scans: (1) pdf-lib /Annots -> /A -> /URI, (2) raw /URI dicts & hex strings,
//        (3) zlib-decompressed PDF content streams, (4) optional pdfjs fallback
// ─────────────────────────────────────────────────────────────────────────────
function extractUrlsFromTextBlock(text: string, addCandidate: (raw: string) => void): void {
  const explicitRegex = /https?:\/\/[^\s<>"{}|\\^`()[\]]+/gi;
  for (const match of text.matchAll(explicitRegex)) {
    addCandidate(match[0]);
  }
  const bareSnsRegex =
    /(?<![A-Za-z0-9@/_-])(?:(?:www\.|m\.)?(?:blog\.naver\.com|cafe\.naver\.com|post\.naver\.com|instagram\.com|instagr\.am|facebook\.com|fb\.watch|youtube\.com|youtu\.be|tiktok\.com|vt\.tiktok\.com|threads\.net|threads\.com|x\.com|twitter\.com|naver\.me|brunch\.co\.kr|blog\.daum\.net|band\.us|pf\.kakao\.com|story\.kakao\.com|velog\.io|notion\.site|linktr\.ee|litt\.ly|bit\.ly|vo\.la|me2\.do|han\.gl)|[a-z0-9-]+\.tistory\.com)\/[^\s<>"{}|\\^`()[\]]*/gi;
  for (const match of text.matchAll(bareSnsRegex)) {
    addCandidate(match[0]);
  }
}

function sanitizeClientExtractedUrls(
  rawList: unknown
): Array<{ url: string; platform: string; title: string }> {
  if (!Array.isArray(rawList)) return [];
  const results: Array<{ url: string; platform: string; title: string }> = [];
  const seen = new Set<string>();
  const platformCounter = new Map<string, number>();

  for (const item of rawList.slice(0, 100)) {
    const rawUrl =
      typeof item === 'string'
        ? item
        : item && typeof item === 'object' && 'url' in item
        ? String((item as { url?: unknown }).url || '')
        : '';
    const normalized = normalizeCandidateUrl(rawUrl);
    if (!normalized) continue;
    const key = normalized.replace(/\/+$/, '').toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);

    const platform = detectPlatform(normalized);
    const nextIdx = (platformCounter.get(platform) ?? 0) + 1;
    platformCounter.set(platform, nextIdx);
    const rawTitle =
      item && typeof item === 'object' && 'title' in item
        ? String((item as { title?: unknown }).title || '').trim()
        : '';
    results.push({
      url: normalized,
      platform,
      title: (rawTitle || `${platform} 콘텐츠 ${nextIdx} (PDF 추출)`).slice(0, 200),
    });
  }
  return results;
}

async function extractUrlsFromPdfBuffer(
  buffer: Buffer
): Promise<Array<{ url: string; platform: string; title: string }>> {
  const foundUrls: string[] = [];
  const seen = new Set<string>();

  const addCandidate = (raw: string) => {
    const normalized = normalizeCandidateUrl(raw);
    if (!normalized) return;
    const dedupKey = normalized.replace(/\/+$/, '').toLowerCase();
    if (!seen.has(dedupKey)) {
      seen.add(dedupKey);
      foundUrls.push(normalized);
    }
  };

  // 1) Pure-JS pdf-lib annotation /URI inspection (100% safe on Vercel Lambda)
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
  } catch (e) {
    console.error('pdf-lib URI scan warning:', e);
  }

  // 2) Only inflate FlateDecode page content streams (skip XMP/XML metadata streams completely!)
  try {
    const latin = buffer.toString('latin1');
    const streamRegex = /stream\r?\n([\s\S]*?)\r?\nendstream/g;
    let streamMatch: RegExpExecArray | null;
    let inflatedCount = 0;
    while ((streamMatch = streamRegex.exec(latin)) !== null && inflatedCount < 120) {
      const rawChunk = Buffer.from(streamMatch[1], 'latin1');
      if (rawChunk.length < 8 || rawChunk.length > 2 * 1024 * 1024) continue;
      try {
        const inflated = zlib.inflateSync(rawChunk);
        inflatedCount++;
        const streamText = inflated.toString('latin1');
        // Skip XMP/XML metadata blocks (Word/Adobe/HWP internal schemas)
        if (
          streamText.includes('<?xpacket') ||
          streamText.includes('<x:xmpmeta') ||
          streamText.includes('xmlns:') ||
          !streamText.includes('BT')
        ) {
          continue;
        }
        const tjText = streamText
          .replace(/\)\s*-?\d+(?:\.\d+)?\s*\(/g, '')
          .replace(/\\([()\\])/g, '$1');
        extractUrlsFromTextBlock(tjText, addCandidate);
      } catch {
        // Not a zlib stream
      }
    }
  } catch (e) {
    console.error('PDF stream scan warning:', e);
  }

  const platformCounter = new Map<string, number>();
  return foundUrls.map((url) => {
    const platform = detectPlatform(url);
    const nextIdx = (platformCounter.get(platform) ?? 0) + 1;
    platformCounter.set(platform, nextIdx);
    return {
      url,
      platform,
      title: `${platform} 콘텐츠 ${nextIdx} (PDF 추출)`,
    };
  });
}

async function mergeExtractedUrlsForApplicant(
  supabase: SupabaseClient,
  applicantId: number,
  extracted: Array<{ url: string; platform: string; title: string }>
) {
  const { data: existing, error: exErr } = await supabase
    .from('sns_contents')
    .select('id, url, sort_order')
    .eq('applicant_id', applicantId)
    .order('sort_order', { ascending: true })
    .order('id', { ascending: true });
  if (exErr) throw exErr;

  const existingKeys = new Set(
    (existing || []).map((e) => String(e.url).trim().replace(/\/+$/, '').toLowerCase())
  );
  let maxOrder = (existing || []).reduce((m, e) => Math.max(m, Number(e.sort_order) || 0), 0);

  const toInsert: Array<{
    applicant_id: number;
    title: string;
    platform: string;
    url: string;
    sort_order: number;
  }> = [];

  for (const item of extracted) {
    const key = item.url.trim().replace(/\/+$/, '').toLowerCase();
    if (existingKeys.has(key)) continue;
    existingKeys.add(key);
    maxOrder += 1;
    toInsert.push({
      applicant_id: applicantId,
      title: item.title.slice(0, 200),
      platform: item.platform.slice(0, 50),
      url: item.url,
      sort_order: maxOrder,
    });
  }

  if (toInsert.length > 0) {
    const { error: insErr } = await supabase.from('sns_contents').insert(toInsert);
    if (insErr) throw insErr;
  }

  const { data: updated, error: upErr } = await supabase
    .from('sns_contents')
    .select('id, applicant_id, title, platform, url, sort_order')
    .eq('applicant_id', applicantId)
    .order('sort_order', { ascending: true })
    .order('id', { ascending: true });
  if (upErr) throw upErr;

  return {
    addedCount: toInsert.length,
    snsContents: (updated || []).map((s) => ({
      id: Number(s.id),
      applicantId: Number(s.applicant_id),
      title: String(s.title),
      platform: String(s.platform),
      url: String(s.url),
      sortOrder: Number(s.sort_order),
    })),
  };
}

// ─────────────────────────────────────────────────────────────────────────────
// Sample PDF Generator for optional first-run demo data
// ─────────────────────────────────────────────────────────────────────────────
async function buildSamplePdfBytes(params: {
  receiptNumber: string;
  applicantNameRom: string;
  regionRom: string;
  channelSummary: string;
  introLines: string[];
  planLines: string[];
  snsItems: Array<{ title: string; platform: string; url: string }>;
}): Promise<Uint8Array> {
  const pdfDoc = await PDFDocument.create();
  const fontRegular = await pdfDoc.embedFont(StandardFonts.Helvetica);
  const fontBold = await pdfDoc.embedFont(StandardFonts.HelveticaBold);

  const navy = rgb(0.11, 0.23, 0.36);
  const slate900 = rgb(0.06, 0.09, 0.16);
  const slate600 = rgb(0.28, 0.33, 0.41);
  const borderCol = rgb(0.82, 0.85, 0.9);
  const bgLight = rgb(0.96, 0.97, 0.99);

  const page1 = pdfDoc.addPage([595.28, 841.89]);
  const { width, height } = page1.getSize();

  page1.drawRectangle({ x: 40, y: height - 110, width: width - 80, height: 68, color: navy });
  page1.drawText('POCHEON CITY SNS SUPPORTERS 2026', {
    x: 56,
    y: height - 72,
    size: 16,
    font: fontBold,
    color: rgb(1, 1, 1),
  });
  page1.drawText('Official Applicant Submission Package (Self-Introduction & Content Portfolio)', {
    x: 56,
    y: height - 92,
    size: 9.5,
    font: fontRegular,
    color: rgb(0.85, 0.91, 0.97),
  });

  let y = height - 140;
  page1.drawRectangle({
    x: 40,
    y: y - 72,
    width: width - 80,
    height: 72,
    borderColor: borderCol,
    borderWidth: 1,
    color: bgLight,
  });
  page1.drawLine({ start: { x: 40, y: y - 36 }, end: { x: width - 40, y: y - 36 }, color: borderCol, thickness: 1 });
  page1.drawLine({ start: { x: 295, y }, end: { x: 295, y: y - 72 }, color: borderCol, thickness: 1 });

  page1.drawText('Receipt No.', { x: 52, y: y - 22, size: 9, font: fontBold, color: slate600 });
  page1.drawText(params.receiptNumber, { x: 135, y: y - 22, size: 10, font: fontBold, color: slate900 });
  page1.drawText('Applicant', { x: 308, y: y - 22, size: 9, font: fontBold, color: slate600 });
  page1.drawText(params.applicantNameRom, { x: 380, y: y - 22, size: 10, font: fontBold, color: slate900 });
  page1.drawText('Activity Base', { x: 52, y: y - 58, size: 9, font: fontBold, color: slate600 });
  page1.drawText(params.regionRom, { x: 135, y: y - 58, size: 9.5, font: fontRegular, color: slate900 });
  page1.drawText('Main Channels', { x: 308, y: y - 58, size: 9, font: fontBold, color: slate600 });
  page1.drawText(params.channelSummary, { x: 380, y: y - 58, size: 9.5, font: fontRegular, color: slate900 });

  y -= 108;
  page1.drawText('1. Self-Introduction & Local Storytelling Background', {
    x: 40,
    y,
    size: 12,
    font: fontBold,
    color: navy,
  });
  page1.drawLine({ start: { x: 40, y: y - 8 }, end: { x: width - 40, y: y - 8 }, color: navy, thickness: 1.2 });
  y -= 28;
  for (const line of params.introLines) {
    page1.drawText(line, { x: 44, y, size: 10, font: fontRegular, color: slate900 });
    y -= 18;
  }

  y -= 22;
  page1.drawText('2. Application Motivation & 2026 Pocheon Activity Plan', {
    x: 40,
    y,
    size: 12,
    font: fontBold,
    color: navy,
  });
  page1.drawLine({ start: { x: 40, y: y - 8 }, end: { x: width - 40, y: y - 8 }, color: navy, thickness: 1.2 });
  y -= 28;
  for (const line of params.planLines) {
    page1.drawText(line, { x: 44, y, size: 10, font: fontRegular, color: slate900 });
    y -= 18;
  }

  page1.drawText('Page 1 / 2', { x: width - 85, y: 38, size: 8.5, font: fontBold, color: slate600 });

  const page2 = pdfDoc.addPage([595.28, 841.89]);
  page2.drawText('3. Pocheon-Related SNS Content Portfolio', {
    x: 40,
    y: height - 64,
    size: 13,
    font: fontBold,
    color: navy,
  });
  page2.drawLine({
    start: { x: 40, y: height - 74 },
    end: { x: width - 40, y: height - 74 },
    color: navy,
    thickness: 1.2,
  });

  let y2 = height - 120;
  params.snsItems.forEach((item, idx) => {
    page2.drawRectangle({
      x: 40,
      y: y2 - 58,
      width: width - 80,
      height: 66,
      borderColor: borderCol,
      borderWidth: 1,
      color: idx % 2 === 0 ? bgLight : rgb(1, 1, 1),
    });
    page2.drawText(`Portfolio #${idx + 1}`, { x: 54, y: y2 - 16, size: 10, font: fontBold, color: navy });
    page2.drawText(`URL: ${item.url}`, {
      x: 54,
      y: y2 - 38,
      size: 9.5,
      font: fontRegular,
      color: rgb(0.11, 0.31, 0.65),
    });
    y2 -= 84;
  });

  page2.drawText('Page 2 / 2', { x: width - 85, y: 38, size: 8.5, font: fontBold, color: slate600 });
  return pdfDoc.save();
}

// ─────────────────────────────────────────────────────────────────────────────
// Auth Middleware & Session Helpers
// ─────────────────────────────────────────────────────────────────────────────
interface AuthenticatedUser {
  id: number;
  username: string;
  name: string;
  role: 'admin' | 'judge';
  judgeOrder: number | null;
  isActive: boolean;
}

interface AuthedRequest extends Request {
  user?: AuthenticatedUser;
  sessionTokenHash?: string;
}

async function ensureEnvAdminExists(supabase: SupabaseClient): Promise<void> {
  const envPass = process.env.ADMIN_PASSWORD?.trim();
  if (!envPass) return;
  const { data } = await supabase.from('users').select('id').eq('role', 'admin').limit(1);
  if (!data || data.length === 0) {
    await supabase.from('users').insert({
      username: 'admin',
      password_hash: hashPassword(envPass),
      name: '총괄 관리자',
      role: 'admin',
      is_active: true,
    });
  }
}

async function createSession(
  supabase: SupabaseClient,
  userId: number,
  singleSessionForJudge: boolean
): Promise<string> {
  if (singleSessionForJudge) {
    await supabase.from('sessions').delete().eq('user_id', userId);
  }
  const rawToken = crypto.randomBytes(32).toString('hex');
  const tokenHash = hashSessionToken(rawToken);
  const expiresAt = new Date(Date.now() + 1000 * 60 * 60 * 12).toISOString();
  const { error } = await supabase.from('sessions').insert({
    token_hash: tokenHash,
    user_id: userId,
    expires_at: expiresAt,
  });
  if (error) throw error;
  return rawToken;
}

async function requireAuth(req: AuthedRequest, res: Response, next: NextFunction): Promise<void> {
  if (!isSupabaseConfigured()) {
    res.status(503).json({ error: 'Supabase 환경변수가 설정되지 않았습니다.' });
    return;
  }
  const header = req.headers.authorization;
  if (!header || !header.startsWith('Bearer ')) {
    res.status(401).json({ error: '로그인이 필요합니다.' });
    return;
  }
  const rawToken = header.slice('Bearer '.length).trim();
  if (!rawToken) {
    res.status(401).json({ error: '유효하지 않은 인증 토큰입니다.' });
    return;
  }

  try {
    const supabase = getSupabase();
    const tokenHash = hashSessionToken(rawToken);
    const { data: sessionRow, error: sErr } = await supabase
      .from('sessions')
      .select('token_hash, user_id, expires_at')
      .eq('token_hash', tokenHash)
      .maybeSingle();

    if (sErr || !sessionRow) {
      res
        .status(401)
        .json({ error: '세션이 만료되었거나 다른 기기에서 로그인되었습니다. 다시 로그인해 주세요.' });
      return;
    }

    if (new Date(sessionRow.expires_at).getTime() < Date.now()) {
      await supabase.from('sessions').delete().eq('token_hash', tokenHash);
      res.status(401).json({ error: '세션이 만료되었습니다. 다시 로그인해 주세요.' });
      return;
    }

    const { data: userRow, error: uErr } = await supabase
      .from('users')
      .select('id, username, name, role, judge_order, is_active')
      .eq('id', sessionRow.user_id)
      .maybeSingle();

    if (uErr || !userRow) {
      res.status(401).json({ error: '계정 정보를 찾을 수 없습니다.' });
      return;
    }

    if (!userRow.is_active) {
      await supabase.from('sessions').delete().eq('token_hash', tokenHash);
      res.status(403).json({ error: '비활성화된 계정입니다. 관리자에게 문의하세요.' });
      return;
    }

    req.user = {
      id: Number(userRow.id),
      username: String(userRow.username),
      name: String(userRow.name),
      role: userRow.role as 'admin' | 'judge',
      judgeOrder: userRow.judge_order !== null ? Number(userRow.judge_order) : null,
      isActive: Boolean(userRow.is_active),
    };
    req.sessionTokenHash = tokenHash;
    next();
  } catch (err) {
    console.error('Auth error:', err);
    res.status(500).json({ error: '인증 확인 중 오류가 발생했습니다.' });
  }
}

function requireAdmin(req: AuthedRequest, res: Response, next: NextFunction): void {
  if (!req.user || req.user.role !== 'admin') {
    res.status(403).json({ error: '관리자 권한이 필요합니다.' });
    return;
  }
  next();
}

function requireJudge(req: AuthedRequest, res: Response, next: NextFunction): void {
  if (!req.user || req.user.role !== 'judge') {
    res.status(403).json({ error: '심사위원 계정으로만 접근할 수 있습니다.' });
    return;
  }
  next();
}

// ─────────────────────────────────────────────────────────────────────────────
// 5-Judge Results Calculation Engine (PRD Section 8)
// ─────────────────────────────────────────────────────────────────────────────
async function getFiveJudges(supabase: SupabaseClient) {
  const { data, error } = await supabase
    .from('users')
    .select('id, username, name, judge_order, is_active')
    .eq('role', 'judge')
    .eq('is_active', true)
    .order('judge_order', { ascending: true, nullsFirst: false })
    .order('id', { ascending: true })
    .limit(5);
  if (error) throw error;
  return (data || []).map((j) => ({
    id: Number(j.id),
    username: String(j.username),
    name: String(j.name),
    judge_order: j.judge_order !== null ? Number(j.judge_order) : null,
    is_active: Boolean(j.is_active),
  }));
}

function sanitizeObjectiveEntry(
  raw: Partial<ObjectiveScoreEntry>,
  fallbackSeq: number
): ObjectiveScoreEntry | null {
  const name = String(raw.name ?? '').trim();
  if (!name) return null;
  const seqNum = Number(raw.seq);
  const seq = Number.isInteger(seqNum) && seqNum > 0 ? seqNum : fallbackSeq;
  const clamp = (v: unknown, max: number) => {
    const n = Number(v);
    if (!Number.isFinite(n)) return 0;
    return Math.max(0, Math.min(max, Math.round(n)));
  };
  const regionScore = clamp(raw.regionScore, 10);
  const careerScore = clamp(raw.careerScore, 10);
  const channelScore = clamp(raw.channelScore, 10);
  const subscriberScore = clamp(raw.subscriberScore, 15);
  const excellentBonus = clamp(raw.excellentBonus, 5);
  return {
    seq,
    name: name.slice(0, 80),
    regionScore,
    careerScore,
    channelScore,
    subscriberScore,
    excellentBonus,
    objectiveTotal: regionScore + careerScore + channelScore + subscriberScore + excellentBonus,
  };
}

async function loadObjectiveSheetFromSupabase(supabase: SupabaseClient): Promise<{
  meta: ObjectiveScoreSheetMeta;
  entries: ObjectiveScoreEntry[];
}> {
  try {
    const { data, error } = await supabase.storage
      .from(PDF_BUCKET)
      .download(OBJECTIVE_SCORES_STORAGE_PATH);
    if (!error && data) {
      const text = await data.text();
      const parsed = JSON.parse(text) as {
        meta?: Partial<ObjectiveScoreSheetMeta>;
        entries?: Array<Partial<ObjectiveScoreEntry>>;
      };
      if (Array.isArray(parsed.entries) && parsed.entries.length > 0) {
        const cleanEntries: ObjectiveScoreEntry[] = [];
        parsed.entries.forEach((item, idx) => {
          const clean = sanitizeObjectiveEntry(item, idx + 1);
          if (clean) cleanEntries.push(clean);
        });
        cleanEntries.sort((a, b) => a.seq - b.seq);
        if (cleanEntries.length > 0) {
          return {
            meta: {
              sourceName: String(parsed.meta?.sourceName || DEFAULT_OBJECTIVE_SOURCE_NAME),
              updatedAt: parsed.meta?.updatedAt ? String(parsed.meta.updatedAt) : null,
              count: cleanEntries.length,
            },
            entries: cleanEntries,
          };
        }
      }
    }
  } catch {
    // Fallback cleanly to bundled 제10기 배점표 (102명)
  }

  return {
    meta: {
      sourceName: DEFAULT_OBJECTIVE_SOURCE_NAME,
      updatedAt: null,
      count: DEFAULT_OBJECTIVE_SCORES.length,
    },
    entries: DEFAULT_OBJECTIVE_SCORES,
  };
}

async function saveObjectiveSheetToSupabase(
  supabase: SupabaseClient,
  sourceName: string,
  entries: ObjectiveScoreEntry[]
): Promise<{ meta: ObjectiveScoreSheetMeta; entries: ObjectiveScoreEntry[] }> {
  const updatedAt = formatKstTimestamp(new Date().toISOString()) || new Date().toISOString();
  const payload = {
    meta: {
      sourceName: sourceName || DEFAULT_OBJECTIVE_SOURCE_NAME,
      updatedAt,
      count: entries.length,
    },
    entries,
  };
  const { error } = await supabase.storage
    .from(PDF_BUCKET)
    .upload(OBJECTIVE_SCORES_STORAGE_PATH, Buffer.from(JSON.stringify(payload), 'utf-8'), {
      contentType: 'application/json',
      upsert: true,
    });
  if (error) throw error;
  return payload;
}

async function computeResultsMatrix(supabase: SupabaseClient) {
  const [judges, appsRes, evalsRes, objectiveSheet] = await Promise.all([
    getFiveJudges(supabase),
    supabase
      .from('applicants')
      .select('id, receipt_number, name, pdf_filename')
      .eq('status', 'active')
      .order('receipt_number', { ascending: true })
      .order('id', { ascending: true }),
    supabase
      .from('evaluations')
      .select('applicant_id, judge_id, content_score, motivation_score, total_score, status, submitted_at, updated_at'),
    loadObjectiveSheetFromSupabase(supabase),
  ]);

  if (appsRes.error) throw appsRes.error;
  if (evalsRes.error) throw evalsRes.error;

  const applicants = appsRes.data || [];
  const evaluations = evalsRes.data || [];

  const evalMap = new Map<string, (typeof evaluations)[number]>();
  for (const ev of evaluations) {
    evalMap.set(`${ev.applicant_id}:${ev.judge_id}`, ev);
  }

  const rows = applicants.map((app) => {
    const appId = Number(app.id);
    const judgeScores = judges.map((j, idx) => {
      const ev = evalMap.get(`${appId}:${j.id}`);
      return {
        judgeId: j.id,
        judgeName: j.name,
        judgeOrder: j.judge_order ?? idx + 1,
        contentScore: ev?.content_score ?? null,
        motivationScore: ev?.motivation_score ?? null,
        totalScore: ev?.total_score ?? null,
        status: (ev?.status ?? 'pending') as 'pending' | 'in_progress' | 'completed',
        submittedAt: formatKstTimestamp(ev?.submitted_at),
        updatedAt: formatKstTimestamp(ev?.updated_at),
      };
    });

    const completedCells = judgeScores.filter(
      (c) =>
        c.status === 'completed' &&
        c.contentScore !== null &&
        c.motivationScore !== null &&
        c.totalScore !== null
    );
    const completedCount = completedCells.length;
    const allCompleted = judges.length === 5 && completedCount === 5;

    let contentAverage: number | null = null;
    let motivationAverage: number | null = null;
    let finalAverage: number | null = null;
    let exactTotalSum: number | null = null;

    if (allCompleted) {
      const sumContent = completedCells.reduce((acc, c) => acc + (c.contentScore ?? 0), 0);
      const sumMotivation = completedCells.reduce((acc, c) => acc + (c.motivationScore ?? 0), 0);
      const sumTotal = completedCells.reduce((acc, c) => acc + (c.totalScore ?? 0), 0);
      exactTotalSum = sumTotal;
      contentAverage = Number((sumContent / 5).toFixed(1));
      motivationAverage = Number((sumMotivation / 5).toFixed(1));
      finalAverage = Number((sumTotal / 5).toFixed(1));
    }

    const receiptStr = String(app.receipt_number);
    const nameStr = String(app.name);
    const objectiveScore = matchObjectiveScore(nameStr, receiptStr, objectiveSheet.entries);
    const exactCombinedSum =
      allCompleted && exactTotalSum !== null && objectiveScore !== null
        ? objectiveScore.objectiveTotal * 5 + exactTotalSum
        : null;
    const combinedTotal =
      exactCombinedSum !== null ? Number((exactCombinedSum / 5).toFixed(1)) : null;

    return {
      applicantId: appId,
      receiptNumber: receiptStr,
      applicantName: nameStr,
      hasPdf: Boolean(app.pdf_filename),
      judgeScores,
      completedCount,
      allCompleted,
      contentAverage,
      motivationAverage,
      finalAverage,
      objectiveScore,
      combinedTotal,
      subjectiveRank: null as number | null,
      subjectiveIsTied: false,
      combinedRank: null as number | null,
      combinedIsTied: false,
      rank: null as number | null,
      isTied: false,
      _exactTotalSum: exactTotalSum,
      _exactCombinedSum: exactCombinedSum,
    };
  });

  // 1) Subjective (50pt) tie-aware competition ranking
  const subjCompleted = rows
    .filter((r) => r.allCompleted && r._exactTotalSum !== null)
    .sort((a, b) => (b._exactTotalSum ?? 0) - (a._exactTotalSum ?? 0));
  const subjFreq = new Map<number, number>();
  for (const r of subjCompleted) {
    const key = r._exactTotalSum as number;
    subjFreq.set(key, (subjFreq.get(key) ?? 0) + 1);
  }
  let curSubjRank = 0;
  let prevSubj: number | null = null;
  subjCompleted.forEach((r, idx) => {
    const sum = r._exactTotalSum as number;
    if (prevSubj === null || sum < prevSubj) {
      curSubjRank = idx + 1;
      prevSubj = sum;
    }
    r.subjectiveRank = curSubjRank;
    r.subjectiveIsTied = (subjFreq.get(sum) ?? 0) > 1;
  });

  // 2) Combined (100pt) tie-aware competition ranking
  const combCompleted = rows
    .filter((r) => r._exactCombinedSum !== null)
    .sort((a, b) => (b._exactCombinedSum ?? 0) - (a._exactCombinedSum ?? 0));
  const combFreq = new Map<number, number>();
  for (const r of combCompleted) {
    const key = r._exactCombinedSum as number;
    combFreq.set(key, (combFreq.get(key) ?? 0) + 1);
  }
  let curCombRank = 0;
  let prevComb: number | null = null;
  combCompleted.forEach((r, idx) => {
    const sum = r._exactCombinedSum as number;
    if (prevComb === null || sum < prevComb) {
      curCombRank = idx + 1;
      prevComb = sum;
    }
    r.combinedRank = curCombRank;
    r.combinedIsTied = (combFreq.get(sum) ?? 0) > 1;
  });

  const hasAnyCombined = combCompleted.length > 0;
  for (const r of rows) {
    if (hasAnyCombined) {
      r.rank = r.combinedRank;
      r.isTied = r.combinedIsTied;
    } else {
      r.rank = r.subjectiveRank;
      r.isTied = r.subjectiveIsTied;
    }
  }

  const sortedRows = [...rows].sort((a, b) => {
    if (a.rank !== null && b.rank !== null) {
      if (a.rank !== b.rank) return a.rank - b.rank;
      return a.receiptNumber.localeCompare(b.receiptNumber);
    }
    if (a.rank !== null) return -1;
    if (b.rank !== null) return 1;
    if (a.subjectiveRank !== null && b.subjectiveRank !== null && a.subjectiveRank !== b.subjectiveRank) {
      return a.subjectiveRank - b.subjectiveRank;
    }
    return a.receiptNumber.localeCompare(b.receiptNumber);
  });

  return {
    judges: judges.map((j, idx) => ({
      id: j.id,
      username: j.username,
      name: j.name,
      judgeOrder: j.judge_order ?? idx + 1,
    })),
    rows: sortedRows.map(({ _exactTotalSum: _omit1, _exactCombinedSum: _omit2, ...rest }) => rest),
    objectiveSheet,
  };
}

// ─────────────────────────────────────────────────────────────────────────────
// Multer Upload Configuration (for small direct uploads; large PDFs use signed upload)
// ─────────────────────────────────────────────────────────────────────────────
const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 30 * 1024 * 1024 },
  fileFilter: (_req, file, cb) => {
    const ext = path.extname(file.originalname).toLowerCase();
    if (file.mimetype === 'application/pdf' || ext === '.pdf') {
      cb(null, true);
    } else {
      cb(new Error('PDF 파일(.pdf)만 업로드할 수 있습니다.'));
    }
  },
});

// ─────────────────────────────────────────────────────────────────────────────
// Express Application (Vercel Serverless Function Entry)
// ─────────────────────────────────────────────────────────────────────────────
const app = express();
app.use(express.json({ limit: '2mb' }));

const ALLOWED_CORS_ORIGINS = new Set(
  (process.env.CORS_ORIGINS || '')
    .split(',')
    .map((o) => o.trim().replace(/\/+$/, ''))
    .filter((o) => /^https?:\/\//i.test(o))
);

app.use((req, res, next) => {
  const origin = req.headers.origin;
  if (origin && ALLOWED_CORS_ORIGINS.has(origin.replace(/\/+$/, ''))) {
    res.setHeader('Access-Control-Allow-Origin', origin);
    res.setHeader('Vary', 'Origin');
    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PUT, DELETE, OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Authorization, Content-Type');
    if (req.method === 'OPTIONS') {
      res.status(204).end();
      return;
    }
  }
  next();
});

// Health Check (verifies Supabase env vars and table readiness)
app.get('/api/health', async (_req, res) => {
  if (!isSupabaseConfigured()) {
    res.status(503).json({ ok: false, reason: 'supabase_not_configured' });
    return;
  }
  try {
    const supabase = getSupabase();
    const { error } = await supabase.from('users').select('id').limit(1);
    if (error) {
      console.error('Supabase health check error:', error.message);
      res.status(503).json({ ok: false, reason: 'schema_not_initialized' });
      return;
    }
    res.json({ ok: true, storage: 'supabase' });
  } catch (err) {
    console.error('Health check failed:', err);
    res.status(503).json({ ok: false, reason: 'connection_error' });
  }
});

// 1. Auth & Initial Setup
app.get('/api/auth/setup-status', async (_req, res) => {
  try {
    const supabase = getSupabase();
    const { data, error } = await supabase.from('users').select('id').eq('role', 'admin').limit(1);
    if (error) throw error;
    const envAdminOverride = Boolean(process.env.ADMIN_PASSWORD?.trim());
    res.json({
      needsSetup: (!data || data.length === 0) && !envAdminOverride,
      envAdminOverride,
    });
  } catch (err) {
    console.error('Setup status error:', err);
    res.status(500).json({ error: '시스템 상태 확인 중 오류가 발생했습니다.' });
  }
});

app.post('/api/auth/bootstrap', async (req, res) => {
  try {
    const supabase = getSupabase();
    const { data: existingAdmin } = await supabase.from('users').select('id').eq('role', 'admin').limit(1);
    if ((existingAdmin && existingAdmin.length > 0) || process.env.ADMIN_PASSWORD?.trim()) {
      res.status(409).json({ error: '초기 관리자 설정이 이미 완료되었습니다.' });
      return;
    }

    const adminName = String(req.body?.adminName || '총괄 관리자').trim();
    const adminPassword = String(req.body?.adminPassword || '');
    const seedSampleData = Boolean(req.body?.seedSampleData);
    const sampleJudgePassword = String(req.body?.sampleJudgePassword || '');

    if (adminPassword.length < 6) {
      res.status(400).json({ error: '관리자 비밀번호는 6자 이상 입력해 주세요.' });
      return;
    }
    if (seedSampleData && sampleJudgePassword.length < 6) {
      res.status(400).json({ error: '심사위원 초기 비밀번호는 6자 이상 입력해 주세요.' });
      return;
    }

    const { data: adminRow, error: adminErr } = await supabase
      .from('users')
      .insert({
        username: 'admin',
        password_hash: hashPassword(adminPassword),
        name: adminName || '총괄 관리자',
        role: 'admin',
        is_active: true,
      })
      .select('id, username, name, role, judge_order, is_active')
      .single();

    if (adminErr || !adminRow) throw adminErr || new Error('관리자 생성 실패');
    const adminId = Number(adminRow.id);

    if (seedSampleData) {
      const judgeHash = hashPassword(sampleJudgePassword);
      const judgeNames = ['김현수 위원', '이정민 위원', '박서연 위원', '최도현 위원', '정유진 위원'];
      await supabase.from('users').insert(
        judgeNames.map((name, i) => ({
          username: `judge${i + 1}`,
          password_hash: judgeHash,
          name,
          role: 'judge',
          judge_order: i + 1,
          is_active: true,
        }))
      );

      const sampleSpecs = [
        {
          receiptNumber: 'PC-2026-001',
          name: '김민서',
          applicantNameRom: 'Kim Min-seo (PC-2026-001)',
          regionRom: 'Pocheon-si Soheul-eup, Gyeonggi-do',
          channelSummary: 'Naver Blog / Instagram Reels',
          memo: '포천 지역 로컬 여행·카페 전문 크리에이터',
          introLines: [
            'Documenting hidden scenic spots and local culinary heritage across Northern Gyeonggi.',
            'Regularly visiting Pocheon Art Valley, Hantan River Geopark, and local markets.',
          ],
          planLines: [
            '1. Publish 2 high-resolution Naver Blog field guides per month covering seasonal courses.',
            '2. Produce 45-second vertical Instagram Reels highlighting Pocheon festivals & policy tips.',
          ],
          snsItems: [
            { title: '포천 아트밸리 천주호 사계절 출사 코스 정리', platform: '네이버 블로그', url: 'https://blog.naver.com/pocheon_city' },
            { title: '한탄강 Y자 출렁다리 주말 나들이 릴스', platform: '인스타그램 릴스', url: 'https://www.instagram.com/pocheon_city/' },
          ],
        },
        {
          receiptNumber: 'PC-2026-002',
          name: '박준호',
          applicantNameRom: 'Park Jun-ho (PC-2026-002)',
          regionRom: 'Uijeongbu / Pocheon Commuter',
          channelSummary: 'Instagram / Facebook / Blog',
          memo: '아웃도어·캠핑·트레킹 영상 콘텐츠 제작자',
          introLines: [
            'Outdoor photographer specializing in mountain trekking routes and landscape storytelling.',
            'Myeongseongsan Autumn Silver Grass hiking guide reached 42,000+ organic saves.',
          ],
          planLines: [
            '1. Curate a 12-part Pocheon Eco-Trail & Geopark trekking series with route tips.',
            '2. Highlight safe summer valley tourism at Baegun Valley and Bidulginang Cascade.',
          ],
          snsItems: [
            { title: '명성산 억새꽃 축제 등산 코스 및 주차 정보', platform: '인스타그램 게시물', url: 'https://www.instagram.com/pocheon_city/' },
            { title: '포천 비둘기낭 폭포 지질공원 현장 기록', platform: '페이스북 게시물', url: 'https://www.facebook.com/pocheoncity/' },
          ],
        },
        {
          receiptNumber: 'PC-2026-003',
          name: '이수진',
          applicantNameRom: 'Lee Su-jin (PC-2026-003)',
          regionRom: 'Pocheon-si Sinbuk-myeon, Gyeonggi-do',
          channelSummary: 'Naver Blog / Instagram',
          memo: '가족 육아·생활정책·문화행사 전문 블로거',
          introLines: [
            'Pocheon resident writing practical municipal policy reviews and weekend family guides.',
            'Translating complex city announcements into clear step-by-step visual summaries.',
          ],
          planLines: [
            '1. Cover Pocheon public libraries, Herb Island seasonal programs, and kids centers.',
            '2. Create monthly easy-to-read citizen benefit checklists.',
          ],
          snsItems: [
            { title: '포천 허브아일랜드 불빛동화축제 가족 방문 후기', platform: '네이버 블로그', url: 'https://blog.naver.com/pocheon_city' },
            { title: '포천시 시민 생활혜택 한눈에 보기 카드뉴스', platform: '인스타그램 게시물', url: 'https://www.instagram.com/pocheon_city/' },
          ],
        },
      ];

      for (const spec of sampleSpecs) {
        const { data: appRow, error: aErr } = await supabase
          .from('applicants')
          .insert({
            receipt_number: spec.receiptNumber,
            name: spec.name,
            memo: spec.memo,
            status: 'active',
          })
          .select('id')
          .single();
        if (aErr || !appRow) continue;
        const appId = Number(appRow.id);

        try {
          const pdfBytes = await buildSamplePdfBytes(spec);
          const introPath = `applicants/${appId}/intro/${crypto.randomUUID()}.pdf`;
          const snsPath = `applicants/${appId}/sns/${crypto.randomUUID()}.pdf`;

          const [up1, up2] = await Promise.all([
            supabase.storage.from(PDF_BUCKET).upload(introPath, Buffer.from(pdfBytes), {
              contentType: 'application/pdf',
              upsert: false,
            }),
            supabase.storage.from(PDF_BUCKET).upload(snsPath, Buffer.from(pdfBytes), {
              contentType: 'application/pdf',
              upsert: false,
            }),
          ]);

          if (!up1.error && !up2.error) {
            await supabase
              .from('applicants')
              .update({
                pdf_filename: introPath,
                pdf_original_name: `${spec.receiptNumber}_${spec.name}_자기소개서.pdf`,
                pdf_size: pdfBytes.length,
                sns_pdf_filename: snsPath,
                sns_pdf_original_name: `${spec.receiptNumber}_${spec.name}_SNS콘텐츠.pdf`,
                sns_pdf_size: pdfBytes.length,
              })
              .eq('id', appId);
          }
        } catch (pdfErr) {
          console.error('Sample PDF upload warning:', pdfErr);
        }

        await supabase.from('sns_contents').insert(
          spec.snsItems.map((s, idx) => ({
            applicant_id: appId,
            title: s.title,
            platform: s.platform,
            url: s.url,
            sort_order: idx + 1,
          }))
        );
      }
    }

    const token = await createSession(supabase, adminId, false);
    res.status(201).json({
      token,
      user: {
        id: adminId,
        username: 'admin',
        name: adminName || '총괄 관리자',
        role: 'admin',
        judgeOrder: null,
        isActive: true,
      },
    });
  } catch (err) {
    console.error('Bootstrap error:', err);
    res.status(500).json({ error: '초기 설정 중 오류가 발생했습니다.' });
  }
});

app.post('/api/auth/login', async (req, res) => {
  try {
    const supabase = getSupabase();
    const username = String(req.body?.username || '').trim();
    const password = String(req.body?.password || '');

    if (!username || !password) {
      res.status(400).json({ error: '아이디와 비밀번호를 모두 입력해 주세요.' });
      return;
    }

    const envAdminPass = process.env.ADMIN_PASSWORD?.trim();
    if (username === 'admin' && envAdminPass) {
      await ensureEnvAdminExists(supabase);
    }

    const { data: user, error } = await supabase
      .from('users')
      .select('id, username, password_hash, name, role, judge_order, is_active')
      .eq('username', username)
      .maybeSingle();

    if (error || !user) {
      res.status(401).json({ error: '아이디 또는 비밀번호가 올바르지 않습니다.' });
      return;
    }

    if (!user.is_active) {
      res.status(403).json({ error: '비활성화된 계정입니다. 관리자에게 문의하세요.' });
      return;
    }

    let passwordValid = false;
    if (user.role === 'admin' && user.username === 'admin' && envAdminPass) {
      passwordValid = safeStringEqual(password, envAdminPass);
    } else {
      passwordValid = verifyPassword(password, String(user.password_hash));
    }

    if (!passwordValid) {
      res.status(401).json({ error: '아이디 또는 비밀번호가 올바르지 않습니다.' });
      return;
    }

    const token = await createSession(supabase, Number(user.id), user.role === 'judge');
    res.json({
      token,
      user: {
        id: Number(user.id),
        username: String(user.username),
        name: String(user.name),
        role: user.role as 'admin' | 'judge',
        judgeOrder: user.judge_order !== null ? Number(user.judge_order) : null,
        isActive: Boolean(user.is_active),
      },
    });
  } catch (err) {
    console.error('Login error:', err);
    res.status(500).json({ error: '로그인 처리 중 오류가 발생했습니다.' });
  }
});

app.post('/api/auth/logout', requireAuth, async (req: AuthedRequest, res) => {
  try {
    if (req.sessionTokenHash) {
      await getSupabase().from('sessions').delete().eq('token_hash', req.sessionTokenHash);
    }
    res.json({ ok: true });
  } catch {
    res.json({ ok: true });
  }
});

app.get('/api/auth/me', requireAuth, (req: AuthedRequest, res) => {
  res.json({ user: req.user });
});

// 2. Criteria
app.get('/api/criteria', requireAuth, (_req, res) => {
  res.json({ criteria: FIXED_CRITERIA });
});

// 3. Authenticated PDF Access (short-lived signed URL from private Supabase Storage bucket)
app.get('/api/applicants/:id/pdf', requireAuth, async (req: AuthedRequest, res) => {
  const applicantId = Number(req.params.id);
  if (!Number.isInteger(applicantId) || applicantId <= 0) {
    res.status(400).json({ error: '잘못된 지원자 ID입니다.' });
    return;
  }

  const docType = req.query.docType === 'sns' ? 'sns' : 'intro';

  try {
    const supabase = getSupabase();
    const { data: applicant, error } = await supabase
      .from('applicants')
      .select('pdf_filename, sns_pdf_filename')
      .eq('id', applicantId)
      .maybeSingle();

    if (error) throw error;
    const storagePath = docType === 'sns' ? applicant?.sns_pdf_filename : applicant?.pdf_filename;

    if (!applicant || !storagePath) {
      res.status(404).json({
        error:
          docType === 'sns'
            ? '등록된 SNS 콘텐츠 PDF가 없습니다.'
            : '등록된 자기소개서 PDF가 없습니다.',
      });
      return;
    }

    const { data: signed, error: signErr } = await supabase.storage
      .from(PDF_BUCKET)
      .createSignedUrl(String(storagePath), 120);

    if (signErr || !signed?.signedUrl) {
      res.status(404).json({ error: 'PDF 파일을 불러올 수 없습니다.' });
      return;
    }

    res.setHeader('Cache-Control', 'private, no-store');
    res.json({ signedUrl: signed.signedUrl });
  } catch (err) {
    console.error('PDF signed URL error:', err);
    res.status(500).json({ error: 'PDF 열람 링크 생성에 실패했습니다.' });
  }
});

// 4. Judge Routes (STRICT BLIND ISOLATION: ONLY req.user.id scores)
app.get('/api/judge/applicants', requireAuth, requireJudge, async (req: AuthedRequest, res) => {
  try {
    const judgeId = req.user!.id;
    const supabase = getSupabase();
    const [appsRes, snsRes, evalsRes] = await Promise.all([
      supabase
        .from('applicants')
        .select(
          'id, receipt_number, name, registered_at, pdf_filename, pdf_original_name, sns_pdf_filename, sns_pdf_original_name'
        )
        .eq('status', 'active')
        .order('receipt_number', { ascending: true })
        .order('id', { ascending: true }),
      supabase.from('sns_contents').select('applicant_id'),
      supabase
        .from('evaluations')
        .select('applicant_id, status, content_score, motivation_score, total_score, updated_at, submitted_at')
        .eq('judge_id', judgeId),
    ]);

    if (appsRes.error) throw appsRes.error;
    if (snsRes.error) throw snsRes.error;
    if (evalsRes.error) throw evalsRes.error;

    const snsCountMap = new Map<number, number>();
    for (const s of snsRes.data || []) {
      const aid = Number(s.applicant_id);
      snsCountMap.set(aid, (snsCountMap.get(aid) ?? 0) + 1);
    }

    const evalByApp = new Map<number, (typeof evalsRes.data)[number]>();
    for (const e of evalsRes.data || []) {
      evalByApp.set(Number(e.applicant_id), e);
    }

    res.json({
      applicants: (appsRes.data || []).map((a) => {
        const aid = Number(a.id);
        const ev = evalByApp.get(aid);
        return {
          id: aid,
          receiptNumber: String(a.receipt_number),
          name: String(a.name),
          registeredAt: formatKstTimestamp(a.registered_at) || '',
          hasPdf: Boolean(a.pdf_filename),
          pdfOriginalName: a.pdf_original_name ?? null,
          hasSnsPdf: Boolean(a.sns_pdf_filename),
          snsPdfOriginalName: a.sns_pdf_original_name ?? null,
          snsCount: snsCountMap.get(aid) ?? 0,
          evaluationStatus: (ev?.status ?? 'pending') as 'pending' | 'in_progress' | 'completed',
          contentScore: ev?.content_score ?? null,
          motivationScore: ev?.motivation_score ?? null,
          totalScore: ev?.total_score ?? null,
          updatedAt: formatKstTimestamp(ev?.updated_at),
          submittedAt: formatKstTimestamp(ev?.submitted_at),
        };
      }),
    });
  } catch (err) {
    console.error('Judge applicants error:', err);
    res.status(500).json({ error: '지원자 목록 조회에 실패했습니다.' });
  }
});

app.get('/api/judge/applicants/:id', requireAuth, requireJudge, async (req: AuthedRequest, res) => {
  const judgeId = req.user!.id;
  const applicantId = Number(req.params.id);
  if (!Number.isInteger(applicantId) || applicantId <= 0) {
    res.status(400).json({ error: '잘못된 지원자 ID입니다.' });
    return;
  }

  try {
    const supabase = getSupabase();
    const [appRes, snsRes, evalRes] = await Promise.all([
      supabase
        .from('applicants')
        .select(
          'id, receipt_number, name, registered_at, pdf_filename, pdf_original_name, pdf_size, sns_pdf_filename, sns_pdf_original_name, sns_pdf_size, memo'
        )
        .eq('id', applicantId)
        .eq('status', 'active')
        .maybeSingle(),
      supabase
        .from('sns_contents')
        .select('id, applicant_id, title, platform, url, sort_order')
        .eq('applicant_id', applicantId)
        .order('sort_order', { ascending: true })
        .order('id', { ascending: true }),
      supabase
        .from('evaluations')
        .select(
          'id, applicant_id, judge_id, content_score, motivation_score, total_score, status, comment, saved_at, updated_at, submitted_at'
        )
        .eq('applicant_id', applicantId)
        .eq('judge_id', judgeId)
        .maybeSingle(),
    ]);

    if (appRes.error) throw appRes.error;
    if (!appRes.data) {
      res.status(404).json({ error: '지원자를 찾을 수 없습니다.' });
      return;
    }
    if (snsRes.error) throw snsRes.error;
    if (evalRes.error) throw evalRes.error;

    const appData = appRes.data;
    const ev = evalRes.data;

    res.json({
      applicant: {
        id: Number(appData.id),
        receiptNumber: String(appData.receipt_number),
        name: String(appData.name),
        registeredAt: formatKstTimestamp(appData.registered_at) || '',
        hasPdf: Boolean(appData.pdf_filename),
        pdfOriginalName: appData.pdf_original_name ?? null,
        pdfSize: appData.pdf_size ?? null,
        hasSnsPdf: Boolean(appData.sns_pdf_filename),
        snsPdfOriginalName: appData.sns_pdf_original_name ?? null,
        snsPdfSize: appData.sns_pdf_size ?? null,
        memo: String(appData.memo || ''),
        snsContents: (snsRes.data || []).map((s) => ({
          id: Number(s.id),
          applicantId: Number(s.applicant_id),
          title: String(s.title),
          platform: String(s.platform),
          url: String(s.url),
          sortOrder: Number(s.sort_order),
        })),
        evaluation: ev
          ? {
              id: Number(ev.id),
              applicantId: Number(ev.applicant_id),
              judgeId: Number(ev.judge_id),
              contentScore: ev.content_score ?? null,
              motivationScore: ev.motivation_score ?? null,
              totalScore: ev.total_score ?? null,
              status: ev.status,
              comment: String(ev.comment || ''),
              savedAt: formatKstTimestamp(ev.saved_at),
              updatedAt: formatKstTimestamp(ev.updated_at),
              submittedAt: formatKstTimestamp(ev.submitted_at),
            }
          : {
              id: null,
              applicantId: Number(appData.id),
              judgeId,
              contentScore: null,
              motivationScore: null,
              totalScore: null,
              status: 'pending',
              comment: '',
              savedAt: null,
              updatedAt: null,
              submittedAt: null,
            },
      },
    });
  } catch (err) {
    console.error('Judge applicant detail error:', err);
    res.status(500).json({ error: '지원자 상세 조회에 실패했습니다.' });
  }
});

app.put('/api/judge/evaluations/:applicantId', requireAuth, requireJudge, async (req: AuthedRequest, res) => {
  const judge = req.user!;
  const applicantId = Number(req.params.applicantId);
  if (!Number.isInteger(applicantId) || applicantId <= 0) {
    res.status(400).json({ error: '잘못된 지원자 ID입니다.' });
    return;
  }

  const contentParsed = parseStrictIntegerScore(req.body?.contentScore, 30);
  if (!contentParsed.valid) {
    res.status(400).json({ error: `콘텐츠 제작 능력: ${contentParsed.error}` });
    return;
  }
  const motivationParsed = parseStrictIntegerScore(req.body?.motivationScore, 20);
  if (!motivationParsed.valid) {
    res.status(400).json({ error: `지원동기 및 활동계획: ${motivationParsed.error}` });
    return;
  }

  const requestedStatus = req.body?.status === 'completed' ? 'completed' : 'in_progress';
  const comment = String(req.body?.comment || '').slice(0, 1000);

  if (requestedStatus === 'completed' && (contentParsed.value === null || motivationParsed.value === null)) {
    res.status(400).json({ error: '모든 평가 항목의 점수를 입력해야 심사 완료 처리할 수 있습니다.' });
    return;
  }

  const finalStatus: 'pending' | 'in_progress' | 'completed' =
    requestedStatus === 'completed'
      ? 'completed'
      : contentParsed.value === null && motivationParsed.value === null
      ? 'pending'
      : 'in_progress';

  const totalScore =
    contentParsed.value !== null && motivationParsed.value !== null
      ? contentParsed.value + motivationParsed.value
      : null;

  try {
    const supabase = getSupabase();
    const { data: appRow } = await supabase
      .from('applicants')
      .select('id')
      .eq('id', applicantId)
      .eq('status', 'active')
      .maybeSingle();
    if (!appRow) {
      res.status(404).json({ error: '지원자를 찾을 수 없습니다.' });
      return;
    }

    const { data: existing } = await supabase
      .from('evaluations')
      .select('id, content_score, motivation_score, total_score, status, saved_at, submitted_at')
      .eq('applicant_id', applicantId)
      .eq('judge_id', judge.id)
      .maybeSingle();

    const nowIso = new Date().toISOString();
    const submittedAt = finalStatus === 'completed' ? nowIso : existing?.submitted_at ?? null;

    const { data: saved, error: upsertErr } = await supabase
      .from('evaluations')
      .upsert(
        {
          applicant_id: applicantId,
          judge_id: judge.id,
          content_score: contentParsed.value,
          motivation_score: motivationParsed.value,
          total_score: totalScore,
          status: finalStatus,
          comment,
          saved_at: existing?.saved_at ?? nowIso,
          updated_at: nowIso,
          submitted_at: submittedAt,
        },
        { onConflict: 'applicant_id,judge_id' }
      )
      .select(
        'id, applicant_id, judge_id, content_score, motivation_score, total_score, status, comment, saved_at, updated_at, submitted_at'
      )
      .single();

    if (upsertErr || !saved) throw upsertErr || new Error('저장 실패');

    const scoreChanged =
      !existing ||
      existing.content_score !== contentParsed.value ||
      existing.motivation_score !== motivationParsed.value ||
      existing.status !== finalStatus;

    if (scoreChanged) {
      const reason =
        finalStatus === 'completed'
          ? existing?.status === 'completed'
            ? '심사위원 완료 점수 수정'
            : '심사위원 평가 완료 제출'
          : '심사위원 임시 저장';

      await supabase.from('evaluation_history').insert({
        applicant_id: applicantId,
        judge_id: judge.id,
        before_content_score: existing?.content_score ?? null,
        before_motivation_score: existing?.motivation_score ?? null,
        before_total_score: existing?.total_score ?? null,
        after_content_score: contentParsed.value,
        after_motivation_score: motivationParsed.value,
        after_total_score: totalScore,
        changed_at: nowIso,
        changed_by_user_id: judge.id,
        changed_by_name: judge.name,
        changed_by_role: judge.role,
        change_reason: reason,
      });
    }

    res.json({
      evaluation: {
        id: Number(saved.id),
        applicantId: Number(saved.applicant_id),
        judgeId: Number(saved.judge_id),
        contentScore: saved.content_score ?? null,
        motivationScore: saved.motivation_score ?? null,
        totalScore: saved.total_score ?? null,
        status: saved.status,
        comment: String(saved.comment || ''),
        savedAt: formatKstTimestamp(saved.saved_at),
        updatedAt: formatKstTimestamp(saved.updated_at),
        submittedAt: formatKstTimestamp(saved.submitted_at),
      },
    });
  } catch (err) {
    console.error('Save judge evaluation error:', err);
    res.status(500).json({ error: '심사 점수 저장에 실패했습니다.' });
  }
});

// 5. Admin Routes
app.get('/api/admin/dashboard', requireAuth, requireAdmin, async (_req, res) => {
  try {
    const supabase = getSupabase();
    const [appsRes, allJudgesRes, fiveJudges, evalsRes] = await Promise.all([
      supabase.from('applicants').select('id').eq('status', 'active'),
      supabase
        .from('users')
        .select('id, username, name, judge_order, is_active, created_at')
        .eq('role', 'judge')
        .order('judge_order', { ascending: true, nullsFirst: false })
        .order('id', { ascending: true }),
      getFiveJudges(supabase),
      supabase.from('evaluations').select('applicant_id, judge_id, status'),
    ]);

    if (appsRes.error) throw appsRes.error;
    if (allJudgesRes.error) throw allJudgesRes.error;
    if (evalsRes.error) throw evalsRes.error;

    const activeApplicants = appsRes.data || [];
    const allJudges = allJudgesRes.data || [];
    const evals = evalsRes.data || [];
    const fiveJudgeIds = new Set(fiveJudges.map((j) => j.id));

    let completedApplicants = 0;
    let inProgressApplicants = 0;
    let pendingApplicants = 0;

    for (const appRow of activeApplicants) {
      const aid = Number(appRow.id);
      const appEvals = evals.filter((e) => Number(e.applicant_id) === aid && fiveJudgeIds.has(Number(e.judge_id)));
      const done = appEvals.filter((e) => e.status === 'completed').length;
      const started = appEvals.filter((e) => e.status === 'in_progress' || e.status === 'completed').length;

      if (fiveJudges.length === 5 && done === 5) completedApplicants += 1;
      else if (started > 0) inProgressApplicants += 1;
      else pendingApplicants += 1;
    }

    const activeApplicantIds = new Set(activeApplicants.map((a) => Number(a.id)));
    const judgeProgress = allJudges.map((j) => {
      const jid = Number(j.id);
      const jEvals = evals.filter(
        (e) => Number(e.judge_id) === jid && activeApplicantIds.has(Number(e.applicant_id))
      );
      const completedCount = jEvals.filter((e) => e.status === 'completed').length;
      const inProgressCount = jEvals.filter((e) => e.status === 'in_progress').length;
      const totalApplicants = activeApplicants.length;
      return {
        id: jid,
        username: String(j.username),
        name: String(j.name),
        judgeOrder: j.judge_order !== null ? Number(j.judge_order) : null,
        isActive: Boolean(j.is_active),
        createdAt: formatKstTimestamp(j.created_at) || '',
        completedCount,
        inProgressCount,
        pendingCount: Math.max(0, totalApplicants - completedCount - inProgressCount),
        totalApplicants,
      };
    });

    res.json({
      stats: {
        totalApplicants: activeApplicants.length,
        totalJudges: allJudges.length,
        activeJudges: allJudges.filter((j) => j.is_active).length,
        completedApplicants,
        inProgressApplicants,
        pendingApplicants,
        judgeProgress,
      },
    });
  } catch (err) {
    console.error('Admin dashboard error:', err);
    res.status(500).json({ error: '대시보드 현황 조회에 실패했습니다.' });
  }
});

app.get('/api/admin/applicants', requireAuth, requireAdmin, async (_req, res) => {
  try {
    const supabase = getSupabase();
    const [appsRes, snsRes, fiveJudges, evalsRes] = await Promise.all([
      supabase
        .from('applicants')
        .select(
          'id, receipt_number, name, registered_at, pdf_filename, pdf_original_name, pdf_size, sns_pdf_filename, sns_pdf_original_name, sns_pdf_size, status, memo'
        )
        .eq('status', 'active')
        .order('receipt_number', { ascending: true })
        .order('id', { ascending: true }),
      supabase
        .from('sns_contents')
        .select('id, applicant_id, title, platform, url, sort_order')
        .order('sort_order', { ascending: true })
        .order('id', { ascending: true }),
      getFiveJudges(supabase),
      supabase.from('evaluations').select('applicant_id, judge_id, status'),
    ]);

    if (appsRes.error) throw appsRes.error;
    if (snsRes.error) throw snsRes.error;
    if (evalsRes.error) throw evalsRes.error;

    const snsRows = snsRes.data || [];
    const evalRows = evalsRes.data || [];
    const fiveJudgeIds = new Set(fiveJudges.map((j) => j.id));

    const applicants = (appsRes.data || []).map((a) => {
      const aid = Number(a.id);
      const sns = snsRows
        .filter((s) => Number(s.applicant_id) === aid)
        .map((s) => ({
          id: Number(s.id),
          applicantId: Number(s.applicant_id),
          title: String(s.title),
          platform: String(s.platform),
          url: String(s.url),
          sortOrder: Number(s.sort_order),
        }));
      const appEvals = evalRows.filter(
        (e) => Number(e.applicant_id) === aid && fiveJudgeIds.has(Number(e.judge_id))
      );
      const completedJudgeCount = appEvals.filter((e) => e.status === 'completed').length;
      const inProgressJudgeCount = appEvals.filter((e) => e.status === 'in_progress').length;
      const overallStatus =
        fiveJudges.length === 5 && completedJudgeCount === 5
          ? 'completed'
          : completedJudgeCount > 0 || inProgressJudgeCount > 0
          ? 'in_progress'
          : 'pending';

      return {
        id: aid,
        receiptNumber: String(a.receipt_number),
        name: String(a.name),
        registeredAt: formatKstTimestamp(a.registered_at) || '',
        hasPdf: Boolean(a.pdf_filename),
        pdfOriginalName: a.pdf_original_name ?? null,
        pdfSize: a.pdf_size ?? null,
        hasSnsPdf: Boolean(a.sns_pdf_filename),
        snsPdfOriginalName: a.sns_pdf_original_name ?? null,
        snsPdfSize: a.sns_pdf_size ?? null,
        status: String(a.status),
        memo: String(a.memo || ''),
        snsContents: sns,
        completedJudgeCount,
        inProgressJudgeCount,
        totalRequiredJudges: 5,
        overallStatus,
      };
    });

    res.json({ applicants });
  } catch (err) {
    console.error('Admin applicants error:', err);
    res.status(500).json({ error: '지원자 목록 조회에 실패했습니다.' });
  }
});

app.post('/api/admin/applicants', requireAuth, requireAdmin, async (req, res) => {
  const receiptNumber = String(req.body?.receiptNumber || '').trim();
  const name = String(req.body?.name || '').trim();
  const memo = String(req.body?.memo || '').trim().slice(0, 500);
  const rawSns: unknown[] = Array.isArray(req.body?.snsContents) ? req.body.snsContents : [];

  if (!receiptNumber || !name) {
    res.status(400).json({ error: '접수번호와 지원자 이름을 입력해 주세요.' });
    return;
  }

  const sanitizedSns: Array<{ title: string; platform: string; url: string }> = [];
  for (let i = 0; i < rawSns.length; i++) {
    const item = rawSns[i] as Record<string, unknown>;
    const url = String(item?.url || '').trim();
    if (!url) continue;
    if (!isValidHttpUrl(url)) {
      res.status(400).json({ error: `유효한 http:// 또는 https:// URL만 등록할 수 있습니다: ${url}` });
      return;
    }
    const platform = String(item?.platform || '').trim() || detectPlatform(url);
    const title = String(item?.title || '').trim() || `${platform} 콘텐츠 ${i + 1}`;
    sanitizedSns.push({ title: title.slice(0, 200), platform: platform.slice(0, 50), url });
  }

  try {
    const supabase = getSupabase();
    const { data: appRow, error } = await supabase
      .from('applicants')
      .insert({ receipt_number: receiptNumber, name, memo, status: 'active' })
      .select('id')
      .single();

    if (error) {
      if (error.code === '23505') {
        res.status(409).json({ error: '이미 등록된 접수번호입니다.' });
        return;
      }
      throw error;
    }

    const appId = Number(appRow.id);
    if (sanitizedSns.length > 0) {
      const { error: snsErr } = await supabase.from('sns_contents').insert(
        sanitizedSns.map((s, idx) => ({
          applicant_id: appId,
          title: s.title,
          platform: s.platform,
          url: s.url,
          sort_order: idx + 1,
        }))
      );
      if (snsErr) throw snsErr;
    }

    res.status(201).json({ id: appId });
  } catch (err) {
    console.error('Create applicant error:', err);
    res.status(500).json({ error: '지원자 등록에 실패했습니다.' });
  }
});

app.put('/api/admin/applicants/:id', requireAuth, requireAdmin, async (req, res) => {
  const applicantId = Number(req.params.id);
  if (!Number.isInteger(applicantId) || applicantId <= 0) {
    res.status(400).json({ error: '잘못된 지원자 ID입니다.' });
    return;
  }

  const receiptNumber = String(req.body?.receiptNumber || '').trim();
  const name = String(req.body?.name || '').trim();
  const memo = String(req.body?.memo || '').trim().slice(0, 500);
  const rawSns: unknown[] = Array.isArray(req.body?.snsContents) ? req.body.snsContents : [];

  if (!receiptNumber || !name) {
    res.status(400).json({ error: '접수번호와 지원자 이름을 입력해 주세요.' });
    return;
  }

  const sanitizedSns: Array<{ title: string; platform: string; url: string }> = [];
  for (let i = 0; i < rawSns.length; i++) {
    const item = rawSns[i] as Record<string, unknown>;
    const url = String(item?.url || '').trim();
    if (!url) continue;
    if (!isValidHttpUrl(url)) {
      res.status(400).json({ error: `유효한 http:// 또는 https:// URL만 등록할 수 있습니다: ${url}` });
      return;
    }
    const platform = String(item?.platform || '').trim() || detectPlatform(url);
    const title = String(item?.title || '').trim() || `${platform} 콘텐츠 ${i + 1}`;
    sanitizedSns.push({ title: title.slice(0, 200), platform: platform.slice(0, 50), url });
  }

  try {
    const supabase = getSupabase();
    const { data: updated, error } = await supabase
      .from('applicants')
      .update({ receipt_number: receiptNumber, name, memo })
      .eq('id', applicantId)
      .select('id');

    if (error) {
      if (error.code === '23505') {
        res.status(409).json({ error: '이미 사용 중인 접수번호입니다.' });
        return;
      }
      throw error;
    }
    if (!updated || updated.length === 0) {
      res.status(404).json({ error: '지원자를 찾을 수 없습니다.' });
      return;
    }

    await supabase.from('sns_contents').delete().eq('applicant_id', applicantId);
    if (sanitizedSns.length > 0) {
      await supabase.from('sns_contents').insert(
        sanitizedSns.map((s, idx) => ({
          applicant_id: applicantId,
          title: s.title,
          platform: s.platform,
          url: s.url,
          sort_order: idx + 1,
        }))
      );
    }

    res.json({ ok: true });
  } catch (err) {
    console.error('Update applicant error:', err);
    res.status(500).json({ error: '지원자 수정에 실패했습니다.' });
  }
});

app.delete('/api/admin/applicants/:id', requireAuth, requireAdmin, async (req, res) => {
  const applicantId = Number(req.params.id);
  if (!Number.isInteger(applicantId) || applicantId <= 0) {
    res.status(400).json({ error: '잘못된 지원자 ID입니다.' });
    return;
  }

  try {
    const supabase = getSupabase();
    const { data: existing, error: fErr } = await supabase
      .from('applicants')
      .select('pdf_filename, sns_pdf_filename')
      .eq('id', applicantId)
      .maybeSingle();

    if (fErr) throw fErr;
    if (!existing) {
      res.status(404).json({ error: '지원자를 찾을 수 없습니다.' });
      return;
    }

    const { error: delErr } = await supabase.from('applicants').delete().eq('id', applicantId);
    if (delErr) throw delErr;

    const toRemove = [existing.pdf_filename, existing.sns_pdf_filename].filter(Boolean) as string[];
    if (toRemove.length > 0) {
      await supabase.storage.from(PDF_BUCKET).remove(toRemove);
    }

    res.json({ ok: true });
  } catch (err) {
    console.error('Delete applicant error:', err);
    res.status(500).json({ error: '지원자 삭제에 실패했습니다.' });
  }
});

// Signed PDF Upload URL (supports up to 30MB PDFs on Vercel without hitting 4.5MB serverless body limit)
app.post('/api/admin/applicants/:id/pdf-upload-url', requireAuth, requireAdmin, async (req, res) => {
  const applicantId = Number(req.params.id);
  if (!Number.isInteger(applicantId) || applicantId <= 0) {
    res.status(400).json({ error: '잘못된 지원자 ID입니다.' });
    return;
  }
  const docType: 'intro' | 'sns' = req.body?.docType === 'sns' ? 'sns' : 'intro';

  try {
    const supabase = getSupabase();
    const { data: appRow } = await supabase
      .from('applicants')
      .select('id')
      .eq('id', applicantId)
      .maybeSingle();
    if (!appRow) {
      res.status(404).json({ error: '지원자를 찾을 수 없습니다.' });
      return;
    }

    const storagePath = `applicants/${applicantId}/${docType}/${crypto.randomUUID()}.pdf`;
    const { data, error } = await supabase.storage
      .from(PDF_BUCKET)
      .createSignedUploadUrl(storagePath);

    if (error || !data?.signedUrl) {
      console.error('Signed upload URL error:', error);
      res.status(500).json({ error: 'PDF 업로드 URL 생성에 실패했습니다. Storage 버킷(applicant-pdfs)을 확인해 주세요.' });
      return;
    }

    res.json({ signedUrl: data.signedUrl, storagePath });
  } catch (err) {
    console.error('Create signed upload URL failed:', err);
    res.status(500).json({ error: 'PDF 업로드 준비에 실패했습니다.' });
  }
});

app.post('/api/admin/applicants/:id/pdf-confirm', requireAuth, requireAdmin, async (req, res) => {
  const applicantId = Number(req.params.id);
  if (!Number.isInteger(applicantId) || applicantId <= 0) {
    res.status(400).json({ error: '잘못된 지원자 ID입니다.' });
    return;
  }

  const docType: 'intro' | 'sns' = req.body?.docType === 'sns' ? 'sns' : 'intro';
  const storagePath = String(req.body?.storagePath || '').trim();
  const originalName = String(req.body?.originalName || 'submission.pdf').slice(0, 255);
  const autoExtract = req.body?.autoExtract !== false;

  if (!isValidStoragePathForApplicant(storagePath, applicantId, docType)) {
    res.status(400).json({ error: '유효하지 않은 파일 경로입니다.' });
    return;
  }

  try {
    const supabase = getSupabase();
    const { data: existing } = await supabase
      .from('applicants')
      .select('pdf_filename, sns_pdf_filename')
      .eq('id', applicantId)
      .maybeSingle();

    if (!existing) {
      await supabase.storage.from(PDF_BUCKET).remove([storagePath]);
      res.status(404).json({ error: '지원자를 찾을 수 없습니다.' });
      return;
    }

    const { data: blob, error: dlErr } = await supabase.storage.from(PDF_BUCKET).download(storagePath);
    if (dlErr || !blob) {
      res.status(400).json({ error: '업로드된 PDF 파일을 확인할 수 없습니다.' });
      return;
    }

    const buffer = Buffer.from(await blob.arrayBuffer());
    const headerStr = buffer.subarray(0, 5).toString('ascii');
    if (headerStr !== '%PDF-') {
      await supabase.storage.from(PDF_BUCKET).remove([storagePath]);
      res.status(400).json({ error: '올바른 PDF 형식의 파일이 아닙니다. 원본 PDF 파일을 업로드해 주세요.' });
      return;
    }

    const updatePayload =
      docType === 'sns'
        ? { sns_pdf_filename: storagePath, sns_pdf_original_name: originalName, sns_pdf_size: buffer.length }
        : { pdf_filename: storagePath, pdf_original_name: originalName, pdf_size: buffer.length };

    const { error: upErr } = await supabase.from('applicants').update(updatePayload).eq('id', applicantId);
    if (upErr) throw upErr;

    const prevPath = docType === 'sns' ? existing.sns_pdf_filename : existing.pdf_filename;
    if (prevPath && prevPath !== storagePath) {
      await supabase.storage.from(PDF_BUCKET).remove([String(prevPath)]);
    }

    let extractedCount = 0;
    let addedCount = 0;
    let snsContents: Array<{
      id: number;
      applicantId: number;
      title: string;
      platform: string;
      url: string;
      sortOrder: number;
    }> = [];

    if (autoExtract) {
      try {
        const clientUrls = sanitizeClientExtractedUrls(req.body?.extractedUrls);
        // Prefer browser's section-scoped extraction ("포천시 관련 콘텐츠 1건 제출" table);
        // only fall back to server-side extraction when client sent no URLs.
        const finalUrls =
          clientUrls.length > 0 ? clientUrls : await extractUrlsFromPdfBuffer(buffer);
        const uniqueKeys = new Set(finalUrls.map((u) => u.url.replace(/\/+$/, '').toLowerCase()));
        extractedCount = uniqueKeys.size;
        const merged = await mergeExtractedUrlsForApplicant(supabase, applicantId, finalUrls);
        addedCount = merged.addedCount;
        snsContents = merged.snsContents;
      } catch (extractErr) {
        console.error('Auto URL extraction warning:', extractErr);
      }
    }

    res.json({
      ok: true,
      docType,
      pdfOriginalName: originalName,
      pdfSize: buffer.length,
      extractedCount,
      addedCount,
      snsContents,
    });
  } catch (err) {
    console.error('Confirm PDF upload error:', err);
    res.status(500).json({ error: 'PDF 등록 완료 처리에 실패했습니다.' });
  }
});

// Fallback Direct Multipart PDF Upload (<= 4MB on Vercel)
app.post('/api/admin/applicants/:id/pdf', requireAuth, requireAdmin, (req, res) => {
  upload.single('file')(req, res, async (err: unknown) => {
    if (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'PDF 업로드에 실패했습니다.' });
      return;
    }

    const applicantId = Number(req.params.id);
    if (!Number.isInteger(applicantId) || applicantId <= 0) {
      res.status(400).json({ error: '잘못된 지원자 ID입니다.' });
      return;
    }
    if (!req.file || !req.file.buffer) {
      res.status(400).json({ error: '업로드할 PDF 파일을 선택해 주세요.' });
      return;
    }

    const headerStr = req.file.buffer.subarray(0, 5).toString('ascii');
    if (headerStr !== '%PDF-') {
      res.status(400).json({ error: '올바른 PDF 형식의 파일이 아닙니다. 원본 PDF 파일을 업로드해 주세요.' });
      return;
    }

    const docType: 'intro' | 'sns' = req.query.docType === 'sns' ? 'sns' : 'intro';
    const autoExtract = req.query.autoExtract !== 'false';

    try {
      const supabase = getSupabase();
      const { data: existing } = await supabase
        .from('applicants')
        .select('pdf_filename, sns_pdf_filename')
        .eq('id', applicantId)
        .maybeSingle();
      if (!existing) {
        res.status(404).json({ error: '지원자를 찾을 수 없습니다.' });
        return;
      }

      let originalName = req.file.originalname || 'submission.pdf';
      try {
        const decoded = Buffer.from(originalName, 'latin1').toString('utf8');
        if (!decoded.includes('\uFFFD')) originalName = decoded;
      } catch {
        // keep original
      }

      const storagePath = `applicants/${applicantId}/${docType}/${crypto.randomUUID()}.pdf`;
      const { error: upErr } = await supabase.storage
        .from(PDF_BUCKET)
        .upload(storagePath, req.file.buffer, { contentType: 'application/pdf', upsert: false });
      if (upErr) throw upErr;

      const updatePayload =
        docType === 'sns'
          ? { sns_pdf_filename: storagePath, sns_pdf_original_name: originalName, sns_pdf_size: req.file.size }
          : { pdf_filename: storagePath, pdf_original_name: originalName, pdf_size: req.file.size };

      await supabase.from('applicants').update(updatePayload).eq('id', applicantId);

      const prevPath = docType === 'sns' ? existing.sns_pdf_filename : existing.pdf_filename;
      if (prevPath) {
        await supabase.storage.from(PDF_BUCKET).remove([String(prevPath)]);
      }

      let extractedCount = 0;
      let addedCount = 0;
      let snsContents: Array<{
        id: number;
        applicantId: number;
        title: string;
        platform: string;
        url: string;
        sortOrder: number;
      }> = [];

      if (autoExtract) {
        try {
          const extracted = await extractUrlsFromPdfBuffer(req.file.buffer);
          extractedCount = extracted.length;
          const merged = await mergeExtractedUrlsForApplicant(supabase, applicantId, extracted);
          addedCount = merged.addedCount;
          snsContents = merged.snsContents;
        } catch (extractErr) {
          console.error('Auto URL extraction warning:', extractErr);
        }
      }

      res.json({
        ok: true,
        docType,
        pdfOriginalName: originalName,
        pdfSize: req.file.size,
        extractedCount,
        addedCount,
        snsContents,
      });
    } catch (uploadErr) {
      console.error('Multipart PDF upload error:', uploadErr);
      res.status(500).json({ error: 'PDF 파일 업로드 중 오류가 발생했습니다.' });
    }
  });
});

app.delete('/api/admin/applicants/:id/pdf', requireAuth, requireAdmin, async (req, res) => {
  const applicantId = Number(req.params.id);
  const docType = req.query.docType === 'sns' ? 'sns' : 'intro';

  try {
    const supabase = getSupabase();
    const { data: existing } = await supabase
      .from('applicants')
      .select('pdf_filename, sns_pdf_filename')
      .eq('id', applicantId)
      .maybeSingle();

    if (!existing) {
      res.status(404).json({ error: '지원자를 찾을 수 없습니다.' });
      return;
    }

    const targetPath = docType === 'sns' ? existing.sns_pdf_filename : existing.pdf_filename;
    if (targetPath) {
      await supabase.storage.from(PDF_BUCKET).remove([String(targetPath)]);
    }

    const updatePayload =
      docType === 'sns'
        ? { sns_pdf_filename: null, sns_pdf_original_name: null, sns_pdf_size: null }
        : { pdf_filename: null, pdf_original_name: null, pdf_size: null };

    await supabase.from('applicants').update(updatePayload).eq('id', applicantId);
    res.json({ ok: true });
  } catch (err) {
    console.error('Delete PDF error:', err);
    res.status(500).json({ error: 'PDF 삭제에 실패했습니다.' });
  }
});

app.post('/api/admin/applicants/:id/extract-urls', requireAuth, requireAdmin, async (req, res) => {
  const applicantId = Number(req.params.id);
  if (!Number.isInteger(applicantId) || applicantId <= 0) {
    res.status(400).json({ error: '잘못된 지원자 ID입니다.' });
    return;
  }

  try {
    const supabase = getSupabase();
    const { data: existing } = await supabase
      .from('applicants')
      .select('pdf_filename, sns_pdf_filename')
      .eq('id', applicantId)
      .maybeSingle();

    if (!existing) {
      res.status(404).json({ error: '지원자를 찾을 수 없습니다.' });
      return;
    }
    if (!existing.sns_pdf_filename && !existing.pdf_filename) {
      res.status(400).json({ error: '업로드된 PDF 파일이 없어 URL을 추출할 수 없습니다.' });
      return;
    }

    const clientUrls = sanitizeClientExtractedUrls(req.body?.extractedUrls);
    const scannedDocs: string[] = [];

    const targets: Array<{ label: string; key: string | null }> = [
      { label: 'SNS 콘텐츠 PDF', key: existing.sns_pdf_filename },
      { label: '자기소개서 PDF', key: existing.pdf_filename },
    ];

    for (const t of targets) {
      if (t.key) scannedDocs.push(t.label);
    }

    // Prefer browser's section-scoped extraction ("포천시 관련 콘텐츠 1건 제출" table);
    // fall back to server-side extraction only if client found nothing.
    let finalUrls = [...clientUrls];
    if (finalUrls.length === 0) {
      for (const t of targets) {
        if (!t.key) continue;
        try {
          const { data: blob, error: dlErr } = await supabase.storage.from(PDF_BUCKET).download(t.key);
          if (dlErr || !blob) continue;
          const buf = Buffer.from(await blob.arrayBuffer());
          const urls = await extractUrlsFromPdfBuffer(buf);
          finalUrls.push(...urls);
        } catch (scanErr) {
          console.error('Server PDF scan warning:', scanErr);
        }
      }
    }

    const uniqueKeys = new Set(finalUrls.map((u) => u.url.replace(/\/+$/, '').toLowerCase()));
    const merged = await mergeExtractedUrlsForApplicant(supabase, applicantId, finalUrls);
    res.json({
      ok: true,
      extractedCount: uniqueKeys.size,
      addedCount: merged.addedCount,
      scannedDocs,
      snsContents: merged.snsContents,
    });
  } catch (err) {
    console.error('Extract URLs error:', err);
    res.status(500).json({ error: 'PDF에서 URL을 추출하는 중 오류가 발생했습니다.' });
  }
});

// Admin Judge Management
app.get('/api/admin/judges', requireAuth, requireAdmin, async (_req, res) => {
  try {
    const supabase = getSupabase();
    const [appsRes, judgesRes, evalsRes] = await Promise.all([
      supabase.from('applicants').select('id').eq('status', 'active'),
      supabase
        .from('users')
        .select('id, username, name, judge_order, is_active, created_at')
        .eq('role', 'judge')
        .order('judge_order', { ascending: true, nullsFirst: false })
        .order('id', { ascending: true }),
      supabase.from('evaluations').select('applicant_id, judge_id, status'),
    ]);

    if (appsRes.error) throw appsRes.error;
    if (judgesRes.error) throw judgesRes.error;
    if (evalsRes.error) throw evalsRes.error;

    const activeAppIds = new Set((appsRes.data || []).map((a) => Number(a.id)));
    const totalApplicants = activeAppIds.size;
    const evals = evalsRes.data || [];

    res.json({
      judges: (judgesRes.data || []).map((j) => {
        const jid = Number(j.id);
        const jEvals = evals.filter(
          (e) => Number(e.judge_id) === jid && activeAppIds.has(Number(e.applicant_id))
        );
        const completedCount = jEvals.filter((e) => e.status === 'completed').length;
        const inProgressCount = jEvals.filter((e) => e.status === 'in_progress').length;
        return {
          id: jid,
          username: String(j.username),
          name: String(j.name),
          judgeOrder: j.judge_order !== null ? Number(j.judge_order) : null,
          isActive: Boolean(j.is_active),
          createdAt: formatKstTimestamp(j.created_at) || '',
          completedCount,
          inProgressCount,
          pendingCount: Math.max(0, totalApplicants - completedCount - inProgressCount),
          totalApplicants,
        };
      }),
    });
  } catch (err) {
    console.error('Admin judges error:', err);
    res.status(500).json({ error: '심사위원 목록 조회에 실패했습니다.' });
  }
});

app.post('/api/admin/judges', requireAuth, requireAdmin, async (req, res) => {
  const username = String(req.body?.username || '').trim();
  const name = String(req.body?.name || '').trim();
  const password = String(req.body?.password || '');
  const judgeOrderRaw = req.body?.judgeOrder;
  const judgeOrder =
    judgeOrderRaw !== undefined && judgeOrderRaw !== null && judgeOrderRaw !== ''
      ? Number(judgeOrderRaw)
      : null;

  if (!username || !/^[a-zA-Z0-9._-]{3,32}$/.test(username)) {
    res.status(400).json({ error: '로그인 계정은 영문·숫자·._- 조합 3~32자로 입력해 주세요.' });
    return;
  }
  if (!name) {
    res.status(400).json({ error: '심사위원 이름을 입력해 주세요.' });
    return;
  }
  if (password.length < 6) {
    res.status(400).json({ error: '비밀번호는 6자 이상 입력해 주세요.' });
    return;
  }

  try {
    const supabase = getSupabase();
    const { data, error } = await supabase
      .from('users')
      .insert({
        username,
        password_hash: hashPassword(password),
        name,
        role: 'judge',
        judge_order: Number.isInteger(judgeOrder) ? judgeOrder : null,
        is_active: true,
      })
      .select('id')
      .single();

    if (error) {
      if (error.code === '23505') {
        res.status(409).json({ error: '이미 존재하는 로그인 계정입니다.' });
        return;
      }
      throw error;
    }

    res.status(201).json({ id: Number(data.id) });
  } catch (err) {
    console.error('Create judge error:', err);
    res.status(500).json({ error: '심사위원 계정 생성에 실패했습니다.' });
  }
});

app.put('/api/admin/judges/:id', requireAuth, requireAdmin, async (req, res) => {
  const judgeId = Number(req.params.id);
  if (!Number.isInteger(judgeId) || judgeId <= 0) {
    res.status(400).json({ error: '잘못된 심사위원 ID입니다.' });
    return;
  }

  const name = String(req.body?.name || '').trim();
  const isActive = Boolean(req.body?.isActive);
  const judgeOrderRaw = req.body?.judgeOrder;
  const judgeOrder =
    judgeOrderRaw !== undefined && judgeOrderRaw !== null && judgeOrderRaw !== ''
      ? Number(judgeOrderRaw)
      : null;

  if (!name) {
    res.status(400).json({ error: '심사위원 이름을 입력해 주세요.' });
    return;
  }

  try {
    const supabase = getSupabase();
    const { data, error } = await supabase
      .from('users')
      .update({
        name,
        judge_order: Number.isInteger(judgeOrder) ? judgeOrder : null,
        is_active: isActive,
        updated_at: new Date().toISOString(),
      })
      .eq('id', judgeId)
      .eq('role', 'judge')
      .select('id');

    if (error) throw error;
    if (!data || data.length === 0) {
      res.status(404).json({ error: '심사위원 계정을 찾을 수 없습니다.' });
      return;
    }

    if (!isActive) {
      await supabase.from('sessions').delete().eq('user_id', judgeId);
    }

    res.json({ ok: true });
  } catch (err) {
    console.error('Update judge error:', err);
    res.status(500).json({ error: '심사위원 수정에 실패했습니다.' });
  }
});

app.post('/api/admin/judges/:id/reset-password', requireAuth, requireAdmin, async (req, res) => {
  const judgeId = Number(req.params.id);
  const newPassword = String(req.body?.newPassword || '');
  if (!Number.isInteger(judgeId) || judgeId <= 0) {
    res.status(400).json({ error: '잘못된 심사위원 ID입니다.' });
    return;
  }
  if (newPassword.length < 6) {
    res.status(400).json({ error: '새 비밀번호는 6자 이상 입력해 주세요.' });
    return;
  }

  try {
    const supabase = getSupabase();
    const { data, error } = await supabase
      .from('users')
      .update({
        password_hash: hashPassword(newPassword),
        updated_at: new Date().toISOString(),
      })
      .eq('id', judgeId)
      .eq('role', 'judge')
      .select('id');

    if (error) throw error;
    if (!data || data.length === 0) {
      res.status(404).json({ error: '심사위원 계정을 찾을 수 없습니다.' });
      return;
    }

    await supabase.from('sessions').delete().eq('user_id', judgeId);
    res.json({ ok: true });
  } catch (err) {
    console.error('Reset judge password error:', err);
    res.status(500).json({ error: '비밀번호 초기화에 실패했습니다.' });
  }
});

// Admin Results Matrix & Score Override with Audit Log
app.get('/api/admin/results', requireAuth, requireAdmin, async (_req, res) => {
  try {
    const result = await computeResultsMatrix(getSupabase());
    res.json(result);
  } catch (err) {
    console.error('Admin results error:', err);
    res.status(500).json({ error: '평가 결과 집계에 실패했습니다.' });
  }
});

app.put('/api/admin/objective-scores', requireAuth, requireAdmin, async (req, res) => {
  const sourceName = String(req.body?.sourceName || DEFAULT_OBJECTIVE_SOURCE_NAME).trim().slice(0, 160);
  const rawEntries = Array.isArray(req.body?.entries) ? req.body.entries : [];
  if (rawEntries.length === 0) {
    res.status(400).json({ error: '저장할 객관적 평가 점수 데이터가 없습니다.' });
    return;
  }

  const bySeq = new Map<number, ObjectiveScoreEntry>();
  rawEntries.forEach((item: Partial<ObjectiveScoreEntry>, idx: number) => {
    const clean = sanitizeObjectiveEntry(item, idx + 1);
    if (clean) bySeq.set(clean.seq, clean);
  });

  const entries = Array.from(bySeq.values()).sort((a, b) => a.seq - b.seq);
  if (entries.length === 0) {
    res.status(400).json({ error: '유효한 객관적 평가 항목이 없습니다.' });
    return;
  }

  try {
    const saved = await saveObjectiveSheetToSupabase(
      getSupabase(),
      sourceName || DEFAULT_OBJECTIVE_SOURCE_NAME,
      entries
    );
    res.json({ ok: true, objectiveSheet: saved });
  } catch (err) {
    console.error('Save objective scores error:', err);
    res.status(500).json({ error: '객관적 평가 배점표 저장에 실패했습니다.' });
  }
});

app.put('/api/admin/objective-scores/entry', requireAuth, requireAdmin, async (req, res) => {
  const name = String(req.body?.name || '').trim();
  if (!name) {
    res.status(400).json({ error: '지원자 이름을 입력해 주세요.' });
    return;
  }

  try {
    const supabase = getSupabase();
    const current = await loadObjectiveSheetFromSupabase(supabase);
    const entries = [...current.entries];
    const rawSeq = Number(req.body?.seq);
    const targetKey = normalizeApplicantNameKey(name);

    let targetIdx = Number.isInteger(rawSeq) && rawSeq > 0 ? entries.findIndex((e) => e.seq === rawSeq) : -1;
    if (targetIdx === -1) {
      targetIdx = entries.findIndex((e) => normalizeApplicantNameKey(e.name) === targetKey);
    }

    const maxSeq = entries.reduce((m, e) => Math.max(m, e.seq), 0);
    const nextSeq = targetIdx >= 0 ? entries[targetIdx].seq : Number.isInteger(rawSeq) && rawSeq > 0 ? rawSeq : maxSeq + 1;
    const clean = sanitizeObjectiveEntry({ ...req.body, seq: nextSeq, name }, nextSeq);
    if (!clean) {
      res.status(400).json({ error: '객관적 평가 점수 형식이 올바르지 않습니다.' });
      return;
    }

    if (targetIdx >= 0) {
      entries[targetIdx] = clean;
    } else {
      entries.push(clean);
    }
    entries.sort((a, b) => a.seq - b.seq);

    const saved = await saveObjectiveSheetToSupabase(supabase, current.meta.sourceName, entries);
    res.json({ ok: true, entry: clean, objectiveSheet: saved });
  } catch (err) {
    console.error('Upsert objective score entry error:', err);
    res.status(500).json({ error: '객관적 평가 점수 수정에 실패했습니다.' });
  }
});

app.put('/api/admin/evaluations', requireAuth, requireAdmin, async (req: AuthedRequest, res) => {
  const admin = req.user!;
  const applicantId = Number(req.body?.applicantId);
  const judgeId = Number(req.body?.judgeId);
  const changeReason = String(req.body?.changeReason || '').trim();

  if (!Number.isInteger(applicantId) || !Number.isInteger(judgeId)) {
    res.status(400).json({ error: '지원자 및 평가자 정보가 올바르지 않습니다.' });
    return;
  }
  if (!changeReason) {
    res.status(400).json({ error: '관리자 점수 수정 시 변경 사유를 반드시 입력해 주세요.' });
    return;
  }

  const contentParsed = parseStrictIntegerScore(req.body?.contentScore, 30);
  if (!contentParsed.valid) {
    res.status(400).json({ error: `콘텐츠 제작 능력: ${contentParsed.error}` });
    return;
  }
  const motivationParsed = parseStrictIntegerScore(req.body?.motivationScore, 20);
  if (!motivationParsed.valid) {
    res.status(400).json({ error: `지원동기 및 활동계획: ${motivationParsed.error}` });
    return;
  }
  if (contentParsed.value === null || motivationParsed.value === null) {
    res.status(400).json({ error: '두 평가 항목의 점수를 모두 정수로 입력해 주세요.' });
    return;
  }

  const totalScore = contentParsed.value + motivationParsed.value;
  const nowIso = new Date().toISOString();

  try {
    const supabase = getSupabase();
    const { data: existing } = await supabase
      .from('evaluations')
      .select('id, content_score, motivation_score, total_score, saved_at, submitted_at')
      .eq('applicant_id', applicantId)
      .eq('judge_id', judgeId)
      .maybeSingle();

    const { error: upErr } = await supabase.from('evaluations').upsert(
      {
        applicant_id: applicantId,
        judge_id: judgeId,
        content_score: contentParsed.value,
        motivation_score: motivationParsed.value,
        total_score: totalScore,
        status: 'completed',
        comment: '',
        saved_at: existing?.saved_at ?? nowIso,
        updated_at: nowIso,
        submitted_at: existing?.submitted_at ?? nowIso,
      },
      { onConflict: 'applicant_id,judge_id' }
    );
    if (upErr) throw upErr;

    await supabase.from('evaluation_history').insert({
      applicant_id: applicantId,
      judge_id: judgeId,
      before_content_score: existing?.content_score ?? null,
      before_motivation_score: existing?.motivation_score ?? null,
      before_total_score: existing?.total_score ?? null,
      after_content_score: contentParsed.value,
      after_motivation_score: motivationParsed.value,
      after_total_score: totalScore,
      changed_at: nowIso,
      changed_by_user_id: admin.id,
      changed_by_name: admin.name,
      changed_by_role: admin.role,
      change_reason: changeReason.slice(0, 300),
    });

    res.json({ ok: true });
  } catch (err) {
    console.error('Admin update evaluation error:', err);
    res.status(500).json({ error: '평가 점수 수정에 실패했습니다.' });
  }
});

app.get('/api/admin/history', requireAuth, requireAdmin, async (req, res) => {
  const applicantIdParam = req.query.applicantId ? Number(req.query.applicantId) : null;

  try {
    const supabase = getSupabase();
    let query = supabase
      .from('evaluation_history')
      .select(
        'id, applicant_id, judge_id, before_content_score, before_motivation_score, before_total_score, after_content_score, after_motivation_score, after_total_score, changed_at, changed_by_user_id, changed_by_name, changed_by_role, change_reason'
      )
      .order('id', { ascending: false })
      .limit(300);

    if (applicantIdParam && Number.isInteger(applicantIdParam)) {
      query = query.eq('applicant_id', applicantIdParam);
    }

    const [histRes, appsRes, usersRes] = await Promise.all([
      query,
      supabase.from('applicants').select('id, receipt_number, name'),
      supabase.from('users').select('id, name, judge_order'),
    ]);

    if (histRes.error) throw histRes.error;
    if (appsRes.error) throw appsRes.error;
    if (usersRes.error) throw usersRes.error;

    const appMap = new Map<number, { receipt_number: string; name: string }>();
    for (const a of appsRes.data || []) {
      appMap.set(Number(a.id), { receipt_number: String(a.receipt_number), name: String(a.name) });
    }
    const userMap = new Map<number, { name: string; judge_order: number | null }>();
    for (const u of usersRes.data || []) {
      userMap.set(Number(u.id), {
        name: String(u.name),
        judge_order: u.judge_order !== null ? Number(u.judge_order) : null,
      });
    }

    res.json({
      history: (histRes.data || []).map((r) => {
        const appInfo = appMap.get(Number(r.applicant_id));
        const judgeInfo = userMap.get(Number(r.judge_id));
        return {
          id: Number(r.id),
          applicantId: Number(r.applicant_id),
          receiptNumber: appInfo?.receipt_number ?? '',
          applicantName: appInfo?.name ?? '',
          judgeId: Number(r.judge_id),
          judgeName: judgeInfo?.name ?? '',
          judgeOrder: judgeInfo?.judge_order ?? null,
          beforeContentScore: r.before_content_score ?? null,
          beforeMotivationScore: r.before_motivation_score ?? null,
          beforeTotalScore: r.before_total_score ?? null,
          afterContentScore: r.after_content_score ?? null,
          afterMotivationScore: r.after_motivation_score ?? null,
          afterTotalScore: r.after_total_score ?? null,
          changedAt: formatKstTimestamp(r.changed_at) || '',
          changedByUserId: Number(r.changed_by_user_id),
          changedByName: String(r.changed_by_name),
          changedByRole: r.changed_by_role as 'admin' | 'judge',
          changeReason: String(r.change_reason || ''),
        };
      }),
    });
  } catch (err) {
    console.error('Admin history error:', err);
    res.status(500).json({ error: '수정 이력 조회에 실패했습니다.' });
  }
});

// Excel Export (3 sheets: 100pt integrated summary, judge detail, full objective table)
app.get('/api/admin/export-excel', requireAuth, requireAdmin, async (_req, res) => {
  try {
    const { judges, rows, objectiveSheet } = await computeResultsMatrix(getSupabase());
    const workbook = new ExcelJS.Workbook();
    workbook.creator = '포천시 SNS 서포터즈 심사 관리 시스템';
    workbook.created = new Date();

    const wsSummary = workbook.addWorksheet('최종 심사 결과(100점)');
    wsSummary.columns = [
      { header: '최종 순위(100점)', key: 'combinedRank', width: 16 },
      { header: '접수번호', key: 'receiptNumber', width: 16 },
      { header: '지원자 이름', key: 'applicantName', width: 16 },
      { header: '①지역성(10)', key: 'regionScore', width: 13 },
      { header: '②활동경력(10)', key: 'careerScore', width: 14 },
      { header: '③채널수(10)', key: 'channelScore', width: 13 },
      { header: '④구독자수(15)', key: 'subscriberScore', width: 14 },
      { header: '⑤우수서포터즈(5)', key: 'excellentBonus', width: 16 },
      { header: '객관적 합계(50)', key: 'objectiveTotal', width: 16 },
      { header: '평가자 1 점수', key: 'judge1', width: 13 },
      { header: '평가자 2 점수', key: 'judge2', width: 13 },
      { header: '평가자 3 점수', key: 'judge3', width: 13 },
      { header: '평가자 4 점수', key: 'judge4', width: 13 },
      { header: '평가자 5 점수', key: 'judge5', width: 13 },
      { header: '⑥자기소개서 평균(20)', key: 'motivationAvg', width: 20 },
      { header: '⑦콘텐츠 평균(30)', key: 'contentAvg', width: 18 },
      { header: '주관적 평균(50)', key: 'finalAvg', width: 16 },
      { header: '최종 합계(100점)', key: 'combinedTotal', width: 17 },
      { header: '주관적 순위(50점)', key: 'subjectiveRank', width: 16 },
      { header: '심사 완료 여부', key: 'completed', width: 16 },
    ];

    const headerRow1 = wsSummary.getRow(1);
    headerRow1.font = { bold: true, color: { argb: 'FF0F172A' } };
    headerRow1.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFF1F5F9' } };
    headerRow1.alignment = { vertical: 'middle', horizontal: 'center' };

    for (const r of rows) {
      const scoreAt = (index: number): number | string => {
        const cell = r.judgeScores[index];
        if (!cell || cell.status !== 'completed' || cell.totalScore === null) return '-';
        return cell.totalScore;
      };
      const obj = r.objectiveScore;
      wsSummary.addRow({
        combinedRank: r.combinedRank !== null ? (r.combinedIsTied ? `공동 ${r.combinedRank}위` : `${r.combinedRank}위`) : '-',
        receiptNumber: r.receiptNumber,
        applicantName: r.applicantName,
        regionScore: obj ? obj.regionScore : '-',
        careerScore: obj ? obj.careerScore : '-',
        channelScore: obj ? obj.channelScore : '-',
        subscriberScore: obj ? obj.subscriberScore : '-',
        excellentBonus: obj ? obj.excellentBonus : '-',
        objectiveTotal: obj ? obj.objectiveTotal : '-',
        judge1: scoreAt(0),
        judge2: scoreAt(1),
        judge3: scoreAt(2),
        judge4: scoreAt(3),
        judge5: scoreAt(4),
        motivationAvg: r.motivationAverage !== null ? Number(r.motivationAverage.toFixed(1)) : '-',
        contentAvg: r.contentAverage !== null ? Number(r.contentAverage.toFixed(1)) : '-',
        finalAvg: r.finalAverage !== null ? Number(r.finalAverage.toFixed(1)) : '-',
        combinedTotal: r.combinedTotal !== null ? Number(r.combinedTotal.toFixed(1)) : '-',
        subjectiveRank:
          r.subjectiveRank !== null ? (r.subjectiveIsTied ? `공동 ${r.subjectiveRank}위` : `${r.subjectiveRank}위`) : '-',
        completed: r.allCompleted ? '심사 완료' : `미완료 (${r.completedCount}/5)`,
      });
    }

    const wsDetail = workbook.addWorksheet('심사위원별 상세 점수');
    const detailColumns: Array<{ header: string; key: string; width: number }> = [
      { header: '접수번호', key: 'receiptNumber', width: 16 },
      { header: '지원자 이름', key: 'applicantName', width: 16 },
      { header: '객관적 합계(50)', key: 'objectiveTotal', width: 16 },
    ];
    for (let i = 0; i < 5; i++) {
      const label = judges[i] ? `${judges[i].name}(평가자${i + 1})` : `평가자 ${i + 1}`;
      detailColumns.push({ header: `${label} 콘텐츠(30)`, key: `j${i}_c`, width: 18 });
      detailColumns.push({ header: `${label} 지원동기(20)`, key: `j${i}_m`, width: 18 });
      detailColumns.push({ header: `${label} 총점(50)`, key: `j${i}_t`, width: 16 });
    }
    detailColumns.push({ header: '콘텐츠 평균(30)', key: 'contentAvg', width: 15 });
    detailColumns.push({ header: '지원동기 평균(20)', key: 'motivationAvg', width: 16 });
    detailColumns.push({ header: '주관적 평균(50)', key: 'finalAvg', width: 15 });
    detailColumns.push({ header: '최종 합계(100)', key: 'combinedTotal', width: 15 });
    wsDetail.columns = detailColumns;

    const headerRow2 = wsDetail.getRow(1);
    headerRow2.font = { bold: true, color: { argb: 'FF0F172A' } };
    headerRow2.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFF1F5F9' } };

    for (const r of rows) {
      const obj: Record<string, string | number> = {
        receiptNumber: r.receiptNumber,
        applicantName: r.applicantName,
        objectiveTotal: r.objectiveScore ? r.objectiveScore.objectiveTotal : '-',
      };
      for (let i = 0; i < 5; i++) {
        const cell = r.judgeScores[i];
        obj[`j${i}_c`] =
          cell && cell.status === 'completed' && cell.contentScore !== null ? cell.contentScore : '-';
        obj[`j${i}_m`] =
          cell && cell.status === 'completed' && cell.motivationScore !== null ? cell.motivationScore : '-';
        obj[`j${i}_t`] =
          cell && cell.status === 'completed' && cell.totalScore !== null ? cell.totalScore : '-';
      }
      obj.contentAvg = r.contentAverage !== null ? Number(r.contentAverage.toFixed(1)) : '-';
      obj.motivationAvg = r.motivationAverage !== null ? Number(r.motivationAverage.toFixed(1)) : '-';
      obj.finalAvg = r.finalAverage !== null ? Number(r.finalAverage.toFixed(1)) : '-';
      obj.combinedTotal = r.combinedTotal !== null ? Number(r.combinedTotal.toFixed(1)) : '-';
      wsDetail.addRow(obj);
    }

    const wsObj = workbook.addWorksheet('객관적 평가 배점표');
    wsObj.columns = [
      { header: '연번', key: 'seq', width: 10 },
      { header: '이름', key: 'name', width: 20 },
      { header: '①지역성(10점)', key: 'regionScore', width: 14 },
      { header: '②활동경력(10점)', key: 'careerScore', width: 16 },
      { header: '③SNS 운영채널 수(10점)', key: 'channelScore', width: 22 },
      { header: '④SNS 구독자 수(15점)', key: 'subscriberScore', width: 20 },
      { header: '⑤2026년 포천시 SNS 우수 서포터즈(5점)', key: 'excellentBonus', width: 32 },
      { header: '객관적 평가 합계(50점)', key: 'objectiveTotal', width: 20 },
    ];
    const headerRow3 = wsObj.getRow(1);
    headerRow3.font = { bold: true, color: { argb: 'FF0F172A' } };
    headerRow3.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFF1F5F9' } };
    headerRow3.alignment = { vertical: 'middle', horizontal: 'center' };
    for (const e of objectiveSheet.entries) {
      wsObj.addRow(e);
    }

    const buffer = await workbook.xlsx.writeBuffer();
    const dateStamp = new Date().toISOString().slice(0, 10).replace(/-/g, '');
    const fileName = encodeURIComponent(`포천시_SNS서포터즈_심사결과_${dateStamp}.xlsx`);

    res.setHeader('Content-Type', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
    res.setHeader('Content-Disposition', `attachment; filename*=UTF-8''${fileName}`);
    res.send(Buffer.from(buffer));
  } catch (err) {
    console.error('Excel export error:', err);
    res.status(500).json({ error: '엑셀 파일 생성 중 오류가 발생했습니다.' });
  }
});

export default app;
