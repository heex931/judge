import 'dotenv/config';
import express from 'express';
import type { Request, Response, NextFunction } from 'express';
import Database from 'better-sqlite3';
import crypto from 'crypto';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import multer from 'multer';
import { PDFDocument, StandardFonts, rgb } from 'pdf-lib';
import ExcelJS from 'exceljs';
import {
  DEFAULT_OBJECTIVE_SCORES,
  DEFAULT_OBJECTIVE_SOURCE_NAME,
  matchObjectiveScore,
  normalizeApplicantNameKey,
} from './src/data/defaultObjectiveScores';
import type { ObjectiveScoreEntry, ObjectiveScoreSheetMeta } from './src/types';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT) || 3000;
const DATA_DIR = path.resolve(__dirname, 'data');
const UPLOAD_DIR = path.resolve(DATA_DIR, 'uploads');
const DB_PATH = path.resolve(DATA_DIR, 'pocheon_eval.db');

fs.mkdirSync(UPLOAD_DIR, { recursive: true });

// ─────────────────────────────────────────────────────────────────────────────
// Database Setup & Schema (PRD Section 11)
// ─────────────────────────────────────────────────────────────────────────────
const db = new Database(DB_PATH);
db.pragma('journal_mode = WAL');
db.pragma('foreign_keys = ON');

db.exec(`
  CREATE TABLE IF NOT EXISTS users (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    username TEXT NOT NULL UNIQUE,
    password_hash TEXT NOT NULL,
    name TEXT NOT NULL,
    role TEXT NOT NULL CHECK(role IN ('admin', 'judge')),
    judge_order INTEGER,
    is_active INTEGER NOT NULL DEFAULT 1,
    created_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime')),
    updated_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime'))
  );

  CREATE TABLE IF NOT EXISTS sessions (
    token_hash TEXT PRIMARY KEY,
    user_id INTEGER NOT NULL,
    created_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime')),
    expires_at TEXT NOT NULL,
    FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
  );

  CREATE TABLE IF NOT EXISTS applicants (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    receipt_number TEXT NOT NULL UNIQUE,
    name TEXT NOT NULL,
    registered_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime')),
    pdf_filename TEXT,
    pdf_original_name TEXT,
    pdf_size INTEGER,
    sns_pdf_filename TEXT,
    sns_pdf_original_name TEXT,
    sns_pdf_size INTEGER,
    status TEXT NOT NULL DEFAULT 'active',
    memo TEXT NOT NULL DEFAULT ''
  );

  CREATE TABLE IF NOT EXISTS sns_contents (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    applicant_id INTEGER NOT NULL,
    title TEXT NOT NULL,
    platform TEXT NOT NULL DEFAULT '웹페이지',
    url TEXT NOT NULL,
    sort_order INTEGER NOT NULL DEFAULT 1,
    FOREIGN KEY (applicant_id) REFERENCES applicants(id) ON DELETE CASCADE
  );

  CREATE TABLE IF NOT EXISTS evaluation_criteria (
    id INTEGER PRIMARY KEY,
    criterion_key TEXT NOT NULL UNIQUE,
    name TEXT NOT NULL,
    max_score INTEGER NOT NULL,
    rubric_json TEXT NOT NULL,
    sort_order INTEGER NOT NULL
  );

  CREATE TABLE IF NOT EXISTS evaluations (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    applicant_id INTEGER NOT NULL,
    judge_id INTEGER NOT NULL,
    content_score INTEGER CHECK(content_score IS NULL OR (content_score >= 0 AND content_score <= 30)),
    motivation_score INTEGER CHECK(motivation_score IS NULL OR (motivation_score >= 0 AND motivation_score <= 20)),
    total_score INTEGER CHECK(total_score IS NULL OR (total_score >= 0 AND total_score <= 50)),
    status TEXT NOT NULL DEFAULT 'pending' CHECK(status IN ('pending', 'in_progress', 'completed')),
    comment TEXT NOT NULL DEFAULT '',
    saved_at TEXT,
    updated_at TEXT,
    submitted_at TEXT,
    UNIQUE(applicant_id, judge_id),
    FOREIGN KEY (applicant_id) REFERENCES applicants(id) ON DELETE CASCADE,
    FOREIGN KEY (judge_id) REFERENCES users(id) ON DELETE CASCADE
  );

  CREATE TABLE IF NOT EXISTS evaluation_history (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    applicant_id INTEGER NOT NULL,
    judge_id INTEGER NOT NULL,
    before_content_score INTEGER,
    before_motivation_score INTEGER,
    before_total_score INTEGER,
    after_content_score INTEGER,
    after_motivation_score INTEGER,
    after_total_score INTEGER,
    changed_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime')),
    changed_by_user_id INTEGER NOT NULL,
    changed_by_name TEXT NOT NULL,
    changed_by_role TEXT NOT NULL,
    change_reason TEXT NOT NULL DEFAULT '',
    FOREIGN KEY (applicant_id) REFERENCES applicants(id) ON DELETE CASCADE,
    FOREIGN KEY (judge_id) REFERENCES users(id) ON DELETE CASCADE
  );

  CREATE TABLE IF NOT EXISTS objective_scores (
    seq INTEGER PRIMARY KEY,
    name TEXT NOT NULL,
    region_score INTEGER NOT NULL DEFAULT 0,
    career_score INTEGER NOT NULL DEFAULT 0,
    channel_score INTEGER NOT NULL DEFAULT 0,
    subscriber_score INTEGER NOT NULL DEFAULT 0,
    excellent_bonus INTEGER NOT NULL DEFAULT 0,
    objective_total INTEGER NOT NULL DEFAULT 0
  );

  CREATE TABLE IF NOT EXISTS objective_sheet_meta (
    id INTEGER PRIMARY KEY CHECK(id = 1),
    source_name TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );
`);

// Safe migration for existing databases missing sns_pdf_* columns
const applicantCols = db.prepare(`PRAGMA table_info(applicants)`).all() as Array<{ name: string }>;
const applicantColSet = new Set(applicantCols.map((c) => c.name));
if (!applicantColSet.has('sns_pdf_filename')) {
  db.exec(`ALTER TABLE applicants ADD COLUMN sns_pdf_filename TEXT`);
}
if (!applicantColSet.has('sns_pdf_original_name')) {
  db.exec(`ALTER TABLE applicants ADD COLUMN sns_pdf_original_name TEXT`);
}
if (!applicantColSet.has('sns_pdf_size')) {
  db.exec(`ALTER TABLE applicants ADD COLUMN sns_pdf_size INTEGER`);
}

// Seed fixed evaluation criteria (PRD Section 6 - immutable 2 items, 50 pts total)
const FIXED_CRITERIA = [
  {
    id: 1,
    criterion_key: 'content',
    name: '콘텐츠 제작 능력',
    max_score: 30,
    sort_order: 1,
    rubric_json: JSON.stringify([
      { grade: '①', label: '완성도·전달력 매우 우수', range: '26~30점', min: 26, max: 30 },
      { grade: '②', label: '기본적인 완성도 및 전달력 확보', range: '21~25점', min: 21, max: 25 },
      { grade: '③', label: '콘텐츠는 있으나 완성도 다소 미흡', range: '11~20점', min: 11, max: 20 },
      { grade: '④', label: '콘텐츠 제작 경험 부족', range: '0~10점', min: 0, max: 10 },
    ]),
  },
  {
    id: 2,
    criterion_key: 'motivation',
    name: '지원동기 및 활동계획',
    max_score: 20,
    sort_order: 2,
    rubric_json: JSON.stringify([
      { grade: '①', label: '활동 목적 명확, 계획 구체적', range: '16~20점', min: 16, max: 20 },
      { grade: '②', label: '활동 의지는 있으나 계획이 다소 추상적', range: '11~15점', min: 11, max: 15 },
      { grade: '③', label: '활동 동기 불분명 또는 계획 제시 미흡', range: '0~10점', min: 0, max: 10 },
    ]),
  },
];

const upsertCriterion = db.prepare(`
  INSERT INTO evaluation_criteria (id, criterion_key, name, max_score, rubric_json, sort_order)
  VALUES (@id, @criterion_key, @name, @max_score, @rubric_json, @sort_order)
  ON CONFLICT(id) DO UPDATE SET
    name = excluded.name,
    max_score = excluded.max_score,
    rubric_json = excluded.rubric_json,
    sort_order = excluded.sort_order
`);
for (const c of FIXED_CRITERIA) {
  upsertCriterion.run(c);
}

// If ADMIN_PASSWORD env var is set and no admin row exists yet, ensure default 'admin' row exists
function ensureEnvAdminExists(): void {
  const envPass = process.env.ADMIN_PASSWORD?.trim();
  if (!envPass) return;
  const existingAdmin = db.prepare(`SELECT id FROM users WHERE role = 'admin' LIMIT 1`).get();
  if (!existingAdmin) {
    db.prepare(`
      INSERT INTO users (username, password_hash, name, role, is_active)
      VALUES ('admin', ?, '총괄 관리자', 'admin', 1)
    `).run(hashPassword(envPass));
  }
}

// ─────────────────────────────────────────────────────────────────────────────
// Security Utilities (scrypt hashing, constant-time compare, URL & path checks)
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

function nowTimestamp(): string {
  const d = new Date();
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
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
  // Strip common enclosing/trailing punctuation and CJK punctuation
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

async function extractUrlsFromPdfBuffer(
  buffer: Buffer
): Promise<Array<{ url: string; platform: string; title: string }>> {
  const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs');
  const loadingTask = pdfjs.getDocument({
    data: new Uint8Array(buffer),
    useSystemFonts: true,
    disableFontFace: true,
  });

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

  try {
    const doc = await loadingTask.promise;
    for (let pageNum = 1; pageNum <= doc.numPages; pageNum++) {
      const page = await doc.getPage(pageNum);

      // 1) Extract embedded hyperlink annotations (catches clickable links behind text/images)
      try {
        const annotations = await page.getAnnotations();
        for (const ann of annotations) {
          if (ann && ann.subtype === 'Link') {
            if (typeof ann.url === 'string' && ann.url.trim()) {
              addCandidate(ann.url);
            } else if (typeof ann.unsafeUrl === 'string' && ann.unsafeUrl.trim()) {
              addCandidate(ann.unsafeUrl);
            }
          }
        }
      } catch {
        // continue with text extraction
      }

      // 2) Extract visible text content (reconstructing line-wrapped URLs in tables/forms)
      try {
        const textContent = await page.getTextContent();
        const lines: string[] = [];
        let currentLine = '';

        for (const item of textContent.items) {
          if (!('str' in item)) continue;
          const str = String(item.str || '');
          const hasEol = Boolean((item as { hasEOL?: boolean }).hasEOL);
          currentLine += str;
          if (hasEol) {
            lines.push(currentLine.trim());
            currentLine = '';
          }
        }
        if (currentLine.trim()) {
          lines.push(currentLine.trim());
        }

        // Rejoin lines where a URL wrapped across consecutive lines in a PDF table cell
        const mergedLines: string[] = [];
        for (const line of lines) {
          if (
            mergedLines.length > 0 &&
            /(?:https?:\/\/|blog\.naver\.com|instagram\.com|facebook\.com|youtu\.be|youtube\.com|naver\.me)[^\s]*$/i.test(
              mergedLines[mergedLines.length - 1]
            ) &&
            /^[A-Za-z0-9\-._~:/?#[\]@!$&'()*+,;=%]+$/.test(line) &&
            !/^https?:\/\//i.test(line)
          ) {
            mergedLines[mergedLines.length - 1] = mergedLines[mergedLines.length - 1] + line;
          } else {
            mergedLines.push(line);
          }
        }

        const fullText = mergedLines.join('\n');

        // Match explicit http(s):// URLs
        const explicitUrlRegex = /https?:\/\/[^\s<>"{}|\\^`가-힣ㄱ-ㅎㅏ-ㅣ]+/gi;
        for (const match of fullText.matchAll(explicitUrlRegex)) {
          addCandidate(match[0]);
        }

        // Match bare SNS / blog domain URLs without scheme
        const bareSnsRegex =
          /(?<![A-Za-z0-9@/_-])(?:(?:www\.|m\.)?(?:blog\.naver\.com|instagram\.com|instagr\.am|facebook\.com|fb\.watch|youtube\.com|youtu\.be|tiktok\.com|vt\.tiktok\.com|naver\.me|brunch\.co\.kr|blog\.daum\.net)|[a-z0-9-]+\.tistory\.com)\/[^\s<>"{}|\\^`가-힣ㄱ-ㅎㅏ-ㅣ]*/gi;
        for (const match of fullText.matchAll(bareSnsRegex)) {
          addCandidate(match[0]);
        }
      } catch {
        // ignore page text error
      }
    }
  } finally {
    await loadingTask.destroy();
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

function mergeExtractedUrlsForApplicant(
  applicantId: number,
  extracted: Array<{ url: string; platform: string; title: string }>
): { addedCount: number; snsContents: Array<{ id: number; applicantId: number; title: string; platform: string; url: string; sortOrder: number }> } {
  const existing = db
    .prepare(`SELECT id, url, sort_order FROM sns_contents WHERE applicant_id = ? ORDER BY sort_order ASC, id ASC`)
    .all(applicantId) as Array<{ id: number; url: string; sort_order: number }>;

  const existingKeys = new Set(existing.map((e) => e.url.trim().replace(/\/+$/, '').toLowerCase()));
  let maxOrder = existing.reduce((m, e) => Math.max(m, e.sort_order), 0);
  let addedCount = 0;

  const insertStmt = db.prepare(
    `INSERT INTO sns_contents (applicant_id, title, platform, url, sort_order) VALUES (?, ?, ?, ?, ?)`
  );

  const tx = db.transaction(() => {
    for (const item of extracted) {
      const key = item.url.trim().replace(/\/+$/, '').toLowerCase();
      if (existingKeys.has(key)) continue;
      existingKeys.add(key);
      maxOrder += 1;
      insertStmt.run(applicantId, item.title.slice(0, 200), item.platform.slice(0, 50), item.url, maxOrder);
      addedCount += 1;
    }
  });
  tx();

  const updated = db
    .prepare(
      `SELECT id, applicant_id, title, platform, url, sort_order
       FROM sns_contents
       WHERE applicant_id = ?
       ORDER BY sort_order ASC, id ASC`
    )
    .all(applicantId) as Array<{
    id: number;
    applicant_id: number;
    title: string;
    platform: string;
    url: string;
    sort_order: number;
  }>;

  return {
    addedCount,
    snsContents: updated.map((s) => ({
      id: s.id,
      applicantId: s.applicant_id,
      title: s.title,
      platform: s.platform,
      url: s.url,
      sortOrder: s.sort_order,
    })),
  };
}

function resolveSafeUploadPath(filename: string): string | null {
  if (!filename || filename.includes('/') || filename.includes('\\') || filename.includes('..')) {
    return null;
  }
  const resolved = path.resolve(UPLOAD_DIR, filename);
  if (!resolved.startsWith(UPLOAD_DIR + path.sep)) {
    return null;
  }
  return resolved;
}

function parseStrictIntegerScore(value: unknown, max: number): { valid: boolean; value: number | null; error?: string } {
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

ensureEnvAdminExists();

// ─────────────────────────────────────────────────────────────────────────────
// Sample PDF Generator (for optional first-run demo data)
// ─────────────────────────────────────────────────────────────────────────────
async function generateSampleApplicantPdf(params: {
  receiptNumber: string;
  applicantNameRom: string;
  regionRom: string;
  channelSummary: string;
  introLines: string[];
  planLines: string[];
  snsItems: Array<{ title: string; platform: string; url: string }>;
}): Promise<{ filename: string; size: number }> {
  const pdfDoc = await PDFDocument.create();
  const fontRegular = await pdfDoc.embedFont(StandardFonts.Helvetica);
  const fontBold = await pdfDoc.embedFont(StandardFonts.HelveticaBold);

  const navy = rgb(0.11, 0.23, 0.36);
  const slate900 = rgb(0.06, 0.09, 0.16);
  const slate600 = rgb(0.28, 0.33, 0.41);
  const borderCol = rgb(0.82, 0.85, 0.9);
  const bgLight = rgb(0.96, 0.97, 0.99);

  // Page 1: Application Form & Self-Introduction
  const page1 = pdfDoc.addPage([595.28, 841.89]);
  const { width, height } = page1.getSize();

  // Header Banner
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

  // Metadata Table
  let y = height - 140;
  page1.drawRectangle({ x: 40, y: y - 72, width: width - 80, height: 72, borderColor: borderCol, borderWidth: 1, color: bgLight });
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

  // Section 1: Self-Introduction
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

  // Section 2: Motivation & Activity Plan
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

  // Footer page 1
  page1.drawLine({ start: { x: 40, y: 54 }, end: { x: width - 40, y: 54 }, color: borderCol, thickness: 0.8 });
  page1.drawText(`Pocheon City Hall Public Relations Division  |  ${params.receiptNumber}`, {
    x: 40,
    y: 38,
    size: 8.5,
    font: fontRegular,
    color: slate600,
  });
  page1.drawText('Page 1 / 2', { x: width - 85, y: 38, size: 8.5, font: fontBold, color: slate600 });

  // Page 2: Submitted Pocheon SNS Portfolio URLs & Editorial Notes
  const page2 = pdfDoc.addPage([595.28, 841.89]);
  page2.drawText('3. Pocheon-Related SNS Content Portfolio', {
    x: 40,
    y: height - 64,
    size: 13,
    font: fontBold,
    color: navy,
  });
  page2.drawLine({ start: { x: 40, y: height - 74 }, end: { x: width - 40, y: height - 74 }, color: navy, thickness: 1.2 });

  page2.drawText(
    'Note: Original published SNS links are listed below and registered in the review workspace for one-click inspection.',
    { x: 40, y: height - 96, size: 9, font: fontRegular, color: slate600 }
  );

  let y2 = height - 132;
  params.snsItems.forEach((item, idx) => {
    page2.drawRectangle({
      x: 40,
      y: y2 - 68,
      width: width - 80,
      height: 76,
      borderColor: borderCol,
      borderWidth: 1,
      color: idx % 2 === 0 ? bgLight : rgb(1, 1, 1),
    });
    page2.drawText(`Portfolio #${idx + 1}  |  ${item.platform}`, {
      x: 54,
      y: y2 - 14,
      size: 10,
      font: fontBold,
      color: navy,
    });
    page2.drawText(`Topic: ${item.title}`, {
      x: 54,
      y: y2 - 34,
      size: 9.5,
      font: fontRegular,
      color: slate900,
    });
    page2.drawText(`URL: ${item.url}`, {
      x: 54,
      y: y2 - 52,
      size: 9,
      font: fontRegular,
      color: rgb(0.11, 0.31, 0.65),
    });
    y2 -= 94;
  });

  // Monthly roadmap table on page 2
  y2 -= 12;
  page2.drawText('4. Proposed Quarterly Publishing Schedule', {
    x: 40,
    y: y2,
    size: 12,
    font: fontBold,
    color: navy,
  });
  page2.drawLine({ start: { x: 40, y: y2 - 8 }, end: { x: width - 40, y: y2 - 8 }, color: navy, thickness: 1.2 });

  const quarters = [
    ['Q1 (Spring)', 'Pocheon Art Valley, Hantan River Y-Bridge bloom trail & local cafe tour'],
    ['Q2 (Summer)', 'Sanjeong Lake water activities, Baegun Valley family retreat & festival'],
    ['Q3 (Autumn)', 'Myeongseongsan Silver Grass Festival, Herb Island night light reels'],
    ['Q4 (Winter)', 'Pocheon Idong Galbi culinary heritage, winter glamping & policy guide'],
  ];
  y2 -= 32;
  for (const [q, desc] of quarters) {
    page2.drawRectangle({ x: 40, y: y2 - 10, width: width - 80, height: 28, borderColor: borderCol, borderWidth: 0.75 });
    page2.drawText(q, { x: 52, y: y2, size: 9.5, font: fontBold, color: slate900 });
    page2.drawText(desc, { x: 145, y: y2, size: 9.5, font: fontRegular, color: slate600 });
    y2 -= 28;
  }

  page2.drawLine({ start: { x: 40, y: 54 }, end: { x: width - 40, y: 54 }, color: borderCol, thickness: 0.8 });
  page2.drawText(`Pocheon City Hall Public Relations Division  |  ${params.receiptNumber}`, {
    x: 40,
    y: 38,
    size: 8.5,
    font: fontRegular,
    color: slate600,
  });
  page2.drawText('Page 2 / 2', { x: width - 85, y: 38, size: 8.5, font: fontBold, color: slate600 });

  const bytes = await pdfDoc.save();
  const filename = `${crypto.randomUUID()}.pdf`;
  const targetPath = resolveSafeUploadPath(filename);
  if (!targetPath) throw new Error('Invalid sample upload path');
  fs.writeFileSync(targetPath, Buffer.from(bytes));
  return { filename, size: bytes.length };
}

// ─────────────────────────────────────────────────────────────────────────────
// Auth Middleware & Helpers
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

function createSession(userId: number, singleSessionForJudge: boolean): string {
  if (singleSessionForJudge) {
    db.prepare(`DELETE FROM sessions WHERE user_id = ?`).run(userId);
  }
  const rawToken = crypto.randomBytes(32).toString('hex');
  const tokenHash = hashSessionToken(rawToken);
  const expiresAt = new Date(Date.now() + 1000 * 60 * 60 * 12).toISOString(); // 12h
  db.prepare(`INSERT INTO sessions (token_hash, user_id, expires_at) VALUES (?, ?, ?)`).run(
    tokenHash,
    userId,
    expiresAt
  );
  return rawToken;
}

function requireAuth(req: AuthedRequest, res: Response, next: NextFunction): void {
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
  const tokenHash = hashSessionToken(rawToken);
  const row = db
    .prepare(
      `SELECT s.token_hash, s.expires_at, u.id, u.username, u.name, u.role, u.judge_order, u.is_active
       FROM sessions s
       JOIN users u ON u.id = s.user_id
       WHERE s.token_hash = ?`
    )
    .get(tokenHash) as
    | {
        token_hash: string;
        expires_at: string;
        id: number;
        username: string;
        name: string;
        role: 'admin' | 'judge';
        judge_order: number | null;
        is_active: number;
      }
    | undefined;

  if (!row) {
    res.status(401).json({ error: '세션이 만료되었거나 다른 기기에서 로그인되었습니다. 다시 로그인해 주세요.' });
    return;
  }
  if (new Date(row.expires_at).getTime() < Date.now()) {
    db.prepare(`DELETE FROM sessions WHERE token_hash = ?`).run(tokenHash);
    res.status(401).json({ error: '세션이 만료되었습니다. 다시 로그인해 주세요.' });
    return;
  }
  if (!row.is_active) {
    db.prepare(`DELETE FROM sessions WHERE token_hash = ?`).run(tokenHash);
    res.status(403).json({ error: '비활성화된 계정입니다. 관리자에게 문의하세요.' });
    return;
  }

  req.user = {
    id: row.id,
    username: row.username,
    name: row.name,
    role: row.role,
    judgeOrder: row.judge_order,
    isActive: Boolean(row.is_active),
  };
  req.sessionTokenHash = tokenHash;
  next();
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
interface ActiveJudgeRow {
  id: number;
  username: string;
  name: string;
  judge_order: number | null;
  is_active: number;
}

function getFiveJudges(): ActiveJudgeRow[] {
  const active = db
    .prepare(
      `SELECT id, username, name, judge_order, is_active
       FROM users
       WHERE role = 'judge' AND is_active = 1
       ORDER BY COALESCE(judge_order, 999) ASC, id ASC
       LIMIT 5`
    )
    .all() as ActiveJudgeRow[];
  return active;
}

function sanitizeObjectiveEntry(raw: Partial<ObjectiveScoreEntry>, fallbackSeq: number): ObjectiveScoreEntry | null {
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

function loadObjectiveSheetFromDb(): { meta: ObjectiveScoreSheetMeta; entries: ObjectiveScoreEntry[] } {
  const rows = db
    .prepare(
      `SELECT seq, name, region_score, career_score, channel_score, subscriber_score, excellent_bonus, objective_total
       FROM objective_scores
       ORDER BY seq ASC`
    )
    .all() as Array<{
    seq: number;
    name: string;
    region_score: number;
    career_score: number;
    channel_score: number;
    subscriber_score: number;
    excellent_bonus: number;
    objective_total: number;
  }>;

  const metaRow = db
    .prepare(`SELECT source_name, updated_at FROM objective_sheet_meta WHERE id = 1`)
    .get() as { source_name: string; updated_at: string } | undefined;

  if (rows.length === 0 && !metaRow) {
    return {
      meta: {
        sourceName: DEFAULT_OBJECTIVE_SOURCE_NAME,
        updatedAt: null,
        count: DEFAULT_OBJECTIVE_SCORES.length,
      },
      entries: DEFAULT_OBJECTIVE_SCORES,
    };
  }

  const entries: ObjectiveScoreEntry[] = rows.map((r) => ({
    seq: r.seq,
    name: r.name,
    regionScore: r.region_score,
    careerScore: r.career_score,
    channelScore: r.channel_score,
    subscriberScore: r.subscriber_score,
    excellentBonus: r.excellent_bonus,
    objectiveTotal: r.objective_total,
  }));

  return {
    meta: {
      sourceName: metaRow?.source_name ?? DEFAULT_OBJECTIVE_SOURCE_NAME,
      updatedAt: metaRow?.updated_at ?? null,
      count: entries.length,
    },
    entries,
  };
}

function saveObjectiveSheetToDb(sourceName: string, entries: ObjectiveScoreEntry[]): {
  meta: ObjectiveScoreSheetMeta;
  entries: ObjectiveScoreEntry[];
} {
  const ts = nowTimestamp();
  const tx = db.transaction(() => {
    db.prepare(`DELETE FROM objective_scores`).run();
    const insert = db.prepare(`
      INSERT INTO objective_scores
        (seq, name, region_score, career_score, channel_score, subscriber_score, excellent_bonus, objective_total)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)
    `);
    for (const e of entries) {
      insert.run(
        e.seq,
        e.name,
        e.regionScore,
        e.careerScore,
        e.channelScore,
        e.subscriberScore,
        e.excellentBonus,
        e.objectiveTotal
      );
    }
    db.prepare(`
      INSERT INTO objective_sheet_meta (id, source_name, updated_at)
      VALUES (1, ?, ?)
      ON CONFLICT(id) DO UPDATE SET source_name = excluded.source_name, updated_at = excluded.updated_at
    `).run(sourceName, ts);
  });
  tx();
  return loadObjectiveSheetFromDb();
}

function computeResultsMatrix() {
  const judges = getFiveJudges();
  const objectiveSheet = loadObjectiveSheetFromDb();
  const applicants = db
    .prepare(
      `SELECT id, receipt_number, name, pdf_filename
       FROM applicants
       WHERE status = 'active'
       ORDER BY receipt_number ASC, id ASC`
    )
    .all() as Array<{ id: number; receipt_number: string; name: string; pdf_filename: string | null }>;

  const evaluations = db
    .prepare(
      `SELECT applicant_id, judge_id, content_score, motivation_score, total_score, status, submitted_at, updated_at
       FROM evaluations`
    )
    .all() as Array<{
    applicant_id: number;
    judge_id: number;
    content_score: number | null;
    motivation_score: number | null;
    total_score: number | null;
    status: 'pending' | 'in_progress' | 'completed';
    submitted_at: string | null;
    updated_at: string | null;
  }>;

  const evalMap = new Map<string, (typeof evaluations)[number]>();
  for (const ev of evaluations) {
    evalMap.set(`${ev.applicant_id}:${ev.judge_id}`, ev);
  }

  const rows = applicants.map((app) => {
    const judgeScores = judges.map((j, idx) => {
      const ev = evalMap.get(`${app.id}:${j.id}`);
      return {
        judgeId: j.id,
        judgeName: j.name,
        judgeOrder: j.judge_order ?? idx + 1,
        contentScore: ev?.content_score ?? null,
        motivationScore: ev?.motivation_score ?? null,
        totalScore: ev?.total_score ?? null,
        status: ev?.status ?? ('pending' as const),
        submittedAt: ev?.submitted_at ?? null,
        updatedAt: ev?.updated_at ?? null,
      };
    });

    const completedCells = judgeScores.filter(
      (c) => c.status === 'completed' && c.contentScore !== null && c.motivationScore !== null && c.totalScore !== null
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

    const objectiveScore = matchObjectiveScore(app.name, app.receipt_number, objectiveSheet.entries);
    const exactCombinedSum =
      allCompleted && exactTotalSum !== null && objectiveScore !== null
        ? objectiveScore.objectiveTotal * 5 + exactTotalSum
        : null;
    const combinedTotal =
      exactCombinedSum !== null ? Number((exactCombinedSum / 5).toFixed(1)) : null;

    return {
      applicantId: app.id,
      receiptNumber: app.receipt_number,
      applicantName: app.name,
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
    const s = r._exactTotalSum as number;
    subjFreq.set(s, (subjFreq.get(s) ?? 0) + 1);
  }
  let curSubjRank = 0;
  let prevSubj: number | null = null;
  subjCompleted.forEach((r, idx) => {
    const s = r._exactTotalSum as number;
    if (prevSubj === null || s < prevSubj) {
      curSubjRank = idx + 1;
      prevSubj = s;
    }
    r.subjectiveRank = curSubjRank;
    r.subjectiveIsTied = (subjFreq.get(s) ?? 0) > 1;
  });

  // 2) Combined (100pt = Objective 50 + Subjective 50) tie-aware competition ranking
  const combCompleted = rows
    .filter((r) => r._exactCombinedSum !== null)
    .sort((a, b) => (b._exactCombinedSum ?? 0) - (a._exactCombinedSum ?? 0));
  const combFreq = new Map<number, number>();
  for (const r of combCompleted) {
    const s = r._exactCombinedSum as number;
    combFreq.set(s, (combFreq.get(s) ?? 0) + 1);
  }
  let curCombRank = 0;
  let prevComb: number | null = null;
  combCompleted.forEach((r, idx) => {
    const s = r._exactCombinedSum as number;
    if (prevComb === null || s < prevComb) {
      curCombRank = idx + 1;
      prevComb = s;
    }
    r.combinedRank = curCombRank;
    r.combinedIsTied = (combFreq.get(s) ?? 0) > 1;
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
// Multer Upload Configuration (PDF only, 30MB max, memory buffer for magic-byte check)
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
// Express Application
// ─────────────────────────────────────────────────────────────────────────────
const app = express();
app.use(express.json({ limit: '2mb' }));

// Optional explicit CORS allowlist for cross-origin static frontend (e.g. GitHub Pages)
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

// Health check
app.get('/api/health', (_req, res) => {
  res.json({ ok: true });
});

// 1. Auth & Initial Setup Routes
app.get('/api/auth/setup-status', (_req, res) => {
  const adminRow = db.prepare(`SELECT id FROM users WHERE role = 'admin' LIMIT 1`).get();
  const envAdminOverride = Boolean(process.env.ADMIN_PASSWORD?.trim());
  res.json({
    needsSetup: !adminRow && !envAdminOverride,
    envAdminOverride,
  });
});

app.post('/api/auth/bootstrap', async (req, res) => {
  try {
    const existingAdmin = db.prepare(`SELECT id FROM users WHERE role = 'admin' LIMIT 1`).get();
    if (existingAdmin || process.env.ADMIN_PASSWORD?.trim()) {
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

    const insertAdmin = db
      .prepare(
        `INSERT INTO users (username, password_hash, name, role, is_active)
         VALUES ('admin', ?, ?, 'admin', 1)`
      )
      .run(hashPassword(adminPassword), adminName || '총괄 관리자');

    const adminId = Number(insertAdmin.lastInsertRowid);

    if (seedSampleData) {
      const judgeHash = hashPassword(sampleJudgePassword);
      const insertJudge = db.prepare(
        `INSERT INTO users (username, password_hash, name, role, judge_order, is_active)
         VALUES (?, ?, ?, 'judge', ?, 1)`
      );
      const judgeNames = ['김현수 위원', '이정민 위원', '박서연 위원', '최도현 위원', '정유진 위원'];
      for (let i = 0; i < 5; i++) {
        insertJudge.run(`judge${i + 1}`, judgeHash, judgeNames[i], i + 1);
      }

      const sampleSpecs = [
        {
          receiptNumber: 'PC-2026-001',
          name: '김민서',
          applicantNameRom: 'Kim Min-seo (PC-2026-001)',
          regionRom: 'Pocheon-si Soheul-eup, Gyeonggi-do',
          channelSummary: 'Naver Blog / Instagram Reels',
          memo: '포천 지역 로컬 여행·카페 전문 크리에이터',
          introLines: [
            'Hello. I have been documenting hidden scenic spots and local culinary heritage across',
            'Northern Gyeonggi for the past 4 years through photography, short-form reels, and',
            'long-form Naver Blog guides averaging 18,000 monthly readers.',
            'Living in Soheul-eup, Pocheon, I regularly visit Pocheon Art Valley, Hantan River',
            'Geopark, and local traditional markets to create citizen-friendly travel itineraries.',
          ],
          planLines: [
            '1. Publish 2 high-resolution Naver Blog field guides per month covering seasonal courses.',
            '2. Produce 45-second vertical Instagram Reels highlighting Pocheon festivals & policy tips.',
            '3. Collaborate with local small business owners in Idong and Sanjeong Lake districts.',
            '4. Deliver practical transit, parking, and accessibility notes for family visitors.',
          ],
          snsItems: [
            {
              title: '포천 아트밸리 천주호 사계절 출사 코스 정리',
              platform: '네이버 블로그',
              url: 'https://blog.naver.com/pocheon_city',
            },
            {
              title: '한탄강 Y자 출렁다리 주말 나들이 릴스',
              platform: '인스타그램 릴스',
              url: 'https://www.instagram.com/pocheon_city/',
            },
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
            'As an outdoor photographer and weekend backpacker, I specialize in mountain trekking',
            'routes, valley camping etiquette, and drone-assisted landscape storytelling.',
            'Over the past 2 years, my Myeongseongsan Autumn Silver Grass hiking guide reached',
            'over 42,000 organic saves on Instagram and drove weekend trail visitors to Pocheon.',
          ],
          planLines: [
            '1. Curate a 12-part Pocheon Eco-Trail & Geopark trekking series with GPX route tips.',
            '2. Highlight safe summer valley tourism at Baegun Valley and Bidulginang Cascade.',
            '3. Promote Pocheon municipal youth & cultural welfare programs via card-news graphics.',
          ],
          snsItems: [
            {
              title: '명성산 억새꽃 축제 등산 코스 및 주차 정보',
              platform: '인스타그램 게시물',
              url: 'https://www.instagram.com/pocheon_city/',
            },
            {
              title: '포천 비둘기낭 폭포 지질공원 현장 기록',
              platform: '페이스북 게시물',
              url: 'https://www.facebook.com/pocheoncity/',
            },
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
            'I am a Pocheon resident and parent of two elementary school children, writing practical',
            'municipal policy reviews, library program recaps, and weekend family outing guides.',
            'My strength lies in translating complex city announcements into clear, step-by-step',
            'visual summaries that local residents can immediately apply to daily life.',
          ],
          planLines: [
            '1. Cover Pocheon public libraries, Herb Island seasonal programs, and kids experience centers.',
            '2. Create monthly easy-to-read citizen benefit checklists (education, childcare, healthcare).',
            '3. Engage actively in comment Q&A to deliver accurate civic information quickly.',
          ],
          snsItems: [
            {
              title: '포천 허브아일랜드 불빛동화축제 가족 방문 후기',
              platform: '네이버 블로그',
              url: 'https://blog.naver.com/pocheon_city',
            },
            {
              title: '포천시 시민 생활혜택 한눈에 보기 카드뉴스',
              platform: '인스타그램 게시물',
              url: 'https://www.instagram.com/pocheon_city/',
            },
          ],
        },
      ];

      const insertApplicant = db.prepare(`
        INSERT INTO applicants (
          receipt_number, name,
          pdf_filename, pdf_original_name, pdf_size,
          sns_pdf_filename, sns_pdf_original_name, sns_pdf_size,
          status, memo
        )
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'active', ?)
      `);
      const insertSns = db.prepare(`
        INSERT INTO sns_contents (applicant_id, title, platform, url, sort_order)
        VALUES (?, ?, ?, ?, ?)
      `);

      for (const spec of sampleSpecs) {
        const introPdfInfo = await generateSampleApplicantPdf(spec);
        const snsPdfInfo = await generateSampleApplicantPdf(spec);
        const appRes = insertApplicant.run(
          spec.receiptNumber,
          spec.name,
          introPdfInfo.filename,
          `${spec.receiptNumber}_${spec.name}_자기소개서.pdf`,
          introPdfInfo.size,
          snsPdfInfo.filename,
          `${spec.receiptNumber}_${spec.name}_SNS콘텐츠.pdf`,
          snsPdfInfo.size,
          spec.memo
        );
        const appId = Number(appRes.lastInsertRowid);
        spec.snsItems.forEach((s, idx) => {
          insertSns.run(appId, s.title, s.platform, s.url, idx + 1);
        });
      }
    }

    const token = createSession(adminId, false);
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

app.post('/api/auth/login', (req, res) => {
  const username = String(req.body?.username || '').trim();
  const password = String(req.body?.password || '');

  if (!username || !password) {
    res.status(400).json({ error: '아이디와 비밀번호를 모두 입력해 주세요.' });
    return;
  }

  const envAdminPass = process.env.ADMIN_PASSWORD?.trim();
  if (username === 'admin' && envAdminPass) {
    ensureEnvAdminExists();
  }

  const user = db
    .prepare(
      `SELECT id, username, password_hash, name, role, judge_order, is_active
       FROM users
       WHERE username = ?`
    )
    .get(username) as
    | {
        id: number;
        username: string;
        password_hash: string;
        name: string;
        role: 'admin' | 'judge';
        judge_order: number | null;
        is_active: number;
      }
    | undefined;

  if (!user) {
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
    passwordValid = verifyPassword(password, user.password_hash);
  }

  if (!passwordValid) {
    res.status(401).json({ error: '아이디 또는 비밀번호가 올바르지 않습니다.' });
    return;
  }

  // Enforce single active session for judge accounts (PRD Section 13 duplicate login policy)
  const token = createSession(user.id, user.role === 'judge');
  res.json({
    token,
    user: {
      id: user.id,
      username: user.username,
      name: user.name,
      role: user.role,
      judgeOrder: user.judge_order,
      isActive: Boolean(user.is_active),
    },
  });
});

app.post('/api/auth/logout', requireAuth, (req: AuthedRequest, res) => {
  if (req.sessionTokenHash) {
    db.prepare(`DELETE FROM sessions WHERE token_hash = ?`).run(req.sessionTokenHash);
  }
  res.json({ ok: true });
});

app.get('/api/auth/me', requireAuth, (req: AuthedRequest, res) => {
  res.json({ user: req.user });
});

// 2. Criteria Route
app.get('/api/criteria', requireAuth, (_req, res) => {
  const rows = db
    .prepare(`SELECT id, criterion_key, name, max_score, rubric_json, sort_order FROM evaluation_criteria ORDER BY sort_order ASC`)
    .all() as Array<{
    id: number;
    criterion_key: string;
    name: string;
    max_score: number;
    rubric_json: string;
    sort_order: number;
  }>;
  res.json({
    criteria: rows.map((r) => ({
      id: r.id,
      key: r.criterion_key,
      name: r.name,
      maxScore: r.max_score,
      sortOrder: r.sort_order,
      bands: JSON.parse(r.rubric_json),
    })),
  });
});

// 3. Authenticated PDF Streaming Route (Admin & Active Judges, supports docType=intro|sns)
app.get('/api/applicants/:id/pdf', requireAuth, (req: AuthedRequest, res) => {
  const applicantId = Number(req.params.id);
  if (!Number.isInteger(applicantId) || applicantId <= 0) {
    res.status(400).json({ error: '잘못된 지원자 ID입니다.' });
    return;
  }

  const docType = req.query.docType === 'sns' ? 'sns' : 'intro';

  const applicant = db
    .prepare(
      `SELECT pdf_filename, pdf_original_name, sns_pdf_filename, sns_pdf_original_name
       FROM applicants WHERE id = ?`
    )
    .get(applicantId) as
    | {
        pdf_filename: string | null;
        pdf_original_name: string | null;
        sns_pdf_filename: string | null;
        sns_pdf_original_name: string | null;
      }
    | undefined;

  const targetFilename = docType === 'sns' ? applicant?.sns_pdf_filename : applicant?.pdf_filename;
  const targetOriginalName =
    docType === 'sns' ? applicant?.sns_pdf_original_name : applicant?.pdf_original_name;

  if (!applicant || !targetFilename) {
    res.status(404).json({
      error:
        docType === 'sns'
          ? '등록된 SNS 콘텐츠 PDF가 없습니다.'
          : '등록된 자기소개서 PDF가 없습니다.',
    });
    return;
  }

  const filePath = resolveSafeUploadPath(targetFilename);
  if (!filePath || !fs.existsSync(filePath)) {
    res.status(404).json({ error: 'PDF 파일을 찾을 수 없습니다.' });
    return;
  }

  const safeDisplayName = encodeURIComponent(targetOriginalName || 'submission.pdf');
  res.setHeader('Content-Type', 'application/pdf');
  res.setHeader('Content-Disposition', `inline; filename*=UTF-8''${safeDisplayName}`);
  res.setHeader('Cache-Control', 'private, no-store');
  fs.createReadStream(filePath).pipe(res);
});

// 4. Judge Routes (STRICT BLIND ISOLATION: ONLY req.user.id scores)
app.get('/api/judge/applicants', requireAuth, requireJudge, (req: AuthedRequest, res) => {
  const judgeId = req.user!.id;
  const rows = db
    .prepare(
      `SELECT
         a.id,
         a.receipt_number,
         a.name,
         a.registered_at,
         a.pdf_filename,
         a.pdf_original_name,
         a.sns_pdf_filename,
         a.sns_pdf_original_name,
         (SELECT COUNT(*) FROM sns_contents s WHERE s.applicant_id = a.id) AS sns_count,
         e.status AS eval_status,
         e.content_score,
         e.motivation_score,
         e.total_score,
         e.updated_at,
         e.submitted_at
       FROM applicants a
       LEFT JOIN evaluations e ON e.applicant_id = a.id AND e.judge_id = ?
       WHERE a.status = 'active'
       ORDER BY a.receipt_number ASC, a.id ASC`
    )
    .all(judgeId) as Array<{
    id: number;
    receipt_number: string;
    name: string;
    registered_at: string;
    pdf_filename: string | null;
    pdf_original_name: string | null;
    sns_pdf_filename: string | null;
    sns_pdf_original_name: string | null;
    sns_count: number;
    eval_status: 'pending' | 'in_progress' | 'completed' | null;
    content_score: number | null;
    motivation_score: number | null;
    total_score: number | null;
    updated_at: string | null;
    submitted_at: string | null;
  }>;

  res.json({
    applicants: rows.map((r) => ({
      id: r.id,
      receiptNumber: r.receipt_number,
      name: r.name,
      registeredAt: r.registered_at,
      hasPdf: Boolean(r.pdf_filename),
      pdfOriginalName: r.pdf_original_name,
      hasSnsPdf: Boolean(r.sns_pdf_filename),
      snsPdfOriginalName: r.sns_pdf_original_name,
      snsCount: r.sns_count,
      evaluationStatus: r.eval_status ?? 'pending',
      contentScore: r.content_score,
      motivationScore: r.motivation_score,
      totalScore: r.total_score,
      updatedAt: r.updated_at,
      submittedAt: r.submitted_at,
    })),
  });
});

app.get('/api/judge/applicants/:id', requireAuth, requireJudge, (req: AuthedRequest, res) => {
  const judgeId = req.user!.id;
  const applicantId = Number(req.params.id);
  if (!Number.isInteger(applicantId) || applicantId <= 0) {
    res.status(400).json({ error: '잘못된 지원자 ID입니다.' });
    return;
  }

  const applicant = db
    .prepare(
      `SELECT id, receipt_number, name, registered_at,
              pdf_filename, pdf_original_name, pdf_size,
              sns_pdf_filename, sns_pdf_original_name, sns_pdf_size, memo
       FROM applicants
       WHERE id = ? AND status = 'active'`
    )
    .get(applicantId) as
    | {
        id: number;
        receipt_number: string;
        name: string;
        registered_at: string;
        pdf_filename: string | null;
        pdf_original_name: string | null;
        pdf_size: number | null;
        sns_pdf_filename: string | null;
        sns_pdf_original_name: string | null;
        sns_pdf_size: number | null;
        memo: string;
      }
    | undefined;

  if (!applicant) {
    res.status(404).json({ error: '지원자를 찾을 수 없습니다.' });
    return;
  }

  const snsRows = db
    .prepare(
      `SELECT id, applicant_id, title, platform, url, sort_order
       FROM sns_contents
       WHERE applicant_id = ?
       ORDER BY sort_order ASC, id ASC`
    )
    .all(applicantId) as Array<{
    id: number;
    applicant_id: number;
    title: string;
    platform: string;
    url: string;
    sort_order: number;
  }>;

  const ev = db
    .prepare(
      `SELECT id, applicant_id, judge_id, content_score, motivation_score, total_score, status, comment, saved_at, updated_at, submitted_at
       FROM evaluations
       WHERE applicant_id = ? AND judge_id = ?`
    )
    .get(applicantId, judgeId) as
    | {
        id: number;
        applicant_id: number;
        judge_id: number;
        content_score: number | null;
        motivation_score: number | null;
        total_score: number | null;
        status: 'pending' | 'in_progress' | 'completed';
        comment: string;
        saved_at: string | null;
        updated_at: string | null;
        submitted_at: string | null;
      }
    | undefined;

  res.json({
    applicant: {
      id: applicant.id,
      receiptNumber: applicant.receipt_number,
      name: applicant.name,
      registeredAt: applicant.registered_at,
      hasPdf: Boolean(applicant.pdf_filename),
      pdfOriginalName: applicant.pdf_original_name,
      pdfSize: applicant.pdf_size,
      hasSnsPdf: Boolean(applicant.sns_pdf_filename),
      snsPdfOriginalName: applicant.sns_pdf_original_name,
      snsPdfSize: applicant.sns_pdf_size,
      memo: applicant.memo,
      snsContents: snsRows.map((s) => ({
        id: s.id,
        applicantId: s.applicant_id,
        title: s.title,
        platform: s.platform,
        url: s.url,
        sortOrder: s.sort_order,
      })),
      evaluation: ev
        ? {
            id: ev.id,
            applicantId: ev.applicant_id,
            judgeId: ev.judge_id,
            contentScore: ev.content_score,
            motivationScore: ev.motivation_score,
            totalScore: ev.total_score,
            status: ev.status,
            comment: ev.comment,
            savedAt: ev.saved_at,
            updatedAt: ev.updated_at,
            submittedAt: ev.submitted_at,
          }
        : {
            id: null,
            applicantId: applicant.id,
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
});

app.put('/api/judge/evaluations/:applicantId', requireAuth, requireJudge, (req: AuthedRequest, res) => {
  const judge = req.user!;
  const applicantId = Number(req.params.applicantId);
  if (!Number.isInteger(applicantId) || applicantId <= 0) {
    res.status(400).json({ error: '잘못된 지원자 ID입니다.' });
    return;
  }

  const applicant = db.prepare(`SELECT id FROM applicants WHERE id = ? AND status = 'active'`).get(applicantId);
  if (!applicant) {
    res.status(404).json({ error: '지원자를 찾을 수 없습니다.' });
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

  if (requestedStatus === 'completed') {
    if (contentParsed.value === null || motivationParsed.value === null) {
      res.status(400).json({ error: '모든 평가 항목의 점수를 입력해야 심사 완료 처리할 수 있습니다.' });
      return;
    }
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

  const ts = nowTimestamp();

  const existing = db
    .prepare(
      `SELECT id, content_score, motivation_score, total_score, status, saved_at, submitted_at
       FROM evaluations
       WHERE applicant_id = ? AND judge_id = ?`
    )
    .get(applicantId, judge.id) as
    | {
        id: number;
        content_score: number | null;
        motivation_score: number | null;
        total_score: number | null;
        status: string;
        saved_at: string | null;
        submitted_at: string | null;
      }
    | undefined;

  const saveTx = db.transaction(() => {
    const submittedAt =
      finalStatus === 'completed' ? ts : existing?.submitted_at ?? null;

    if (existing) {
      db.prepare(
        `UPDATE evaluations
         SET content_score = ?, motivation_score = ?, total_score = ?, status = ?, comment = ?, updated_at = ?, submitted_at = ?
         WHERE id = ?`
      ).run(
        contentParsed.value,
        motivationParsed.value,
        totalScore,
        finalStatus,
        comment,
        ts,
        submittedAt,
        existing.id
      );
    } else {
      db.prepare(
        `INSERT INTO evaluations
           (applicant_id, judge_id, content_score, motivation_score, total_score, status, comment, saved_at, updated_at, submitted_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      ).run(
        applicantId,
        judge.id,
        contentParsed.value,
        motivationParsed.value,
        totalScore,
        finalStatus,
        comment,
        ts,
        ts,
        submittedAt
      );
    }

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

      db.prepare(
        `INSERT INTO evaluation_history
           (applicant_id, judge_id, before_content_score, before_motivation_score, before_total_score,
            after_content_score, after_motivation_score, after_total_score,
            changed_at, changed_by_user_id, changed_by_name, changed_by_role, change_reason)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      ).run(
        applicantId,
        judge.id,
        existing?.content_score ?? null,
        existing?.motivation_score ?? null,
        existing?.total_score ?? null,
        contentParsed.value,
        motivationParsed.value,
        totalScore,
        ts,
        judge.id,
        judge.name,
        judge.role,
        reason
      );
    }
  });

  saveTx();

  const updated = db
    .prepare(
      `SELECT id, applicant_id, judge_id, content_score, motivation_score, total_score, status, comment, saved_at, updated_at, submitted_at
       FROM evaluations
       WHERE applicant_id = ? AND judge_id = ?`
    )
    .get(applicantId, judge.id) as {
    id: number;
    applicant_id: number;
    judge_id: number;
    content_score: number | null;
    motivation_score: number | null;
    total_score: number | null;
    status: 'pending' | 'in_progress' | 'completed';
    comment: string;
    saved_at: string | null;
    updated_at: string | null;
    submitted_at: string | null;
  };

  res.json({
    evaluation: {
      id: updated.id,
      applicantId: updated.applicant_id,
      judgeId: updated.judge_id,
      contentScore: updated.content_score,
      motivationScore: updated.motivation_score,
      totalScore: updated.total_score,
      status: updated.status,
      comment: updated.comment,
      savedAt: updated.saved_at,
      updatedAt: updated.updated_at,
      submittedAt: updated.submitted_at,
    },
  });
});

// 5. Admin Routes
app.get('/api/admin/dashboard', requireAuth, requireAdmin, (_req, res) => {
  const activeApplicants = db
    .prepare(`SELECT id FROM applicants WHERE status = 'active'`)
    .all() as Array<{ id: number }>;
  const allJudges = db
    .prepare(
      `SELECT id, username, name, judge_order, is_active, created_at
       FROM users
       WHERE role = 'judge'
       ORDER BY COALESCE(judge_order, 999) ASC, id ASC`
    )
    .all() as Array<{
    id: number;
    username: string;
    name: string;
    judge_order: number | null;
    is_active: number;
    created_at: string;
  }>;

  const fiveJudges = getFiveJudges();
  const fiveJudgeIds = new Set(fiveJudges.map((j) => j.id));

  const evals = db
    .prepare(`SELECT applicant_id, judge_id, status FROM evaluations`)
    .all() as Array<{ applicant_id: number; judge_id: number; status: string }>;

  let completedApplicants = 0;
  let inProgressApplicants = 0;
  let pendingApplicants = 0;

  for (const appRow of activeApplicants) {
    const appEvals = evals.filter((e) => e.applicant_id === appRow.id && fiveJudgeIds.has(e.judge_id));
    const done = appEvals.filter((e) => e.status === 'completed').length;
    const started = appEvals.filter((e) => e.status === 'in_progress' || e.status === 'completed').length;

    if (fiveJudges.length === 5 && done === 5) {
      completedApplicants += 1;
    } else if (started > 0) {
      inProgressApplicants += 1;
    } else {
      pendingApplicants += 1;
    }
  }

  const activeApplicantIds = new Set(activeApplicants.map((a) => a.id));
  const judgeProgress = allJudges.map((j) => {
    const jEvals = evals.filter((e) => e.judge_id === j.id && activeApplicantIds.has(e.applicant_id));
    const completedCount = jEvals.filter((e) => e.status === 'completed').length;
    const inProgressCount = jEvals.filter((e) => e.status === 'in_progress').length;
    const totalApplicants = activeApplicants.length;
    const pendingCount = Math.max(0, totalApplicants - completedCount - inProgressCount);

    return {
      id: j.id,
      username: j.username,
      name: j.name,
      judgeOrder: j.judge_order,
      isActive: Boolean(j.is_active),
      createdAt: j.created_at,
      completedCount,
      inProgressCount,
      pendingCount,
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
});

app.get('/api/admin/applicants', requireAuth, requireAdmin, (_req, res) => {
  const applicants = db
    .prepare(
      `SELECT id, receipt_number, name, registered_at,
              pdf_filename, pdf_original_name, pdf_size,
              sns_pdf_filename, sns_pdf_original_name, sns_pdf_size,
              status, memo
       FROM applicants
       WHERE status = 'active'
       ORDER BY receipt_number ASC, id ASC`
    )
    .all() as Array<{
    id: number;
    receipt_number: string;
    name: string;
    registered_at: string;
    pdf_filename: string | null;
    pdf_original_name: string | null;
    pdf_size: number | null;
    sns_pdf_filename: string | null;
    sns_pdf_original_name: string | null;
    sns_pdf_size: number | null;
    status: string;
    memo: string;
  }>;

  const snsRows = db
    .prepare(`SELECT id, applicant_id, title, platform, url, sort_order FROM sns_contents ORDER BY sort_order ASC, id ASC`)
    .all() as Array<{
    id: number;
    applicant_id: number;
    title: string;
    platform: string;
    url: string;
    sort_order: number;
  }>;

  const fiveJudges = getFiveJudges();
  const fiveJudgeIds = new Set(fiveJudges.map((j) => j.id));
  const evalRows = db
    .prepare(`SELECT applicant_id, judge_id, status FROM evaluations`)
    .all() as Array<{ applicant_id: number; judge_id: number; status: string }>;

  const result = applicants.map((a) => {
    const sns = snsRows
      .filter((s) => s.applicant_id === a.id)
      .map((s) => ({
        id: s.id,
        applicantId: s.applicant_id,
        title: s.title,
        platform: s.platform,
        url: s.url,
        sortOrder: s.sort_order,
      }));
    const appEvals = evalRows.filter((e) => e.applicant_id === a.id && fiveJudgeIds.has(e.judge_id));
    const completedJudgeCount = appEvals.filter((e) => e.status === 'completed').length;
    const inProgressJudgeCount = appEvals.filter((e) => e.status === 'in_progress').length;
    const overallStatus =
      fiveJudges.length === 5 && completedJudgeCount === 5
        ? 'completed'
        : completedJudgeCount > 0 || inProgressJudgeCount > 0
        ? 'in_progress'
        : 'pending';

    return {
      id: a.id,
      receiptNumber: a.receipt_number,
      name: a.name,
      registeredAt: a.registered_at,
      hasPdf: Boolean(a.pdf_filename),
      pdfOriginalName: a.pdf_original_name,
      pdfSize: a.pdf_size,
      hasSnsPdf: Boolean(a.sns_pdf_filename),
      snsPdfOriginalName: a.sns_pdf_original_name,
      snsPdfSize: a.sns_pdf_size,
      status: a.status,
      memo: a.memo,
      snsContents: sns,
      completedJudgeCount,
      inProgressJudgeCount,
      totalRequiredJudges: 5,
      overallStatus,
    };
  });

  res.json({ applicants: result });
});

app.post('/api/admin/applicants', requireAuth, requireAdmin, (req, res) => {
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
    const tx = db.transaction(() => {
      const appRes = db
        .prepare(`INSERT INTO applicants (receipt_number, name, memo, status) VALUES (?, ?, ?, 'active')`)
        .run(receiptNumber, name, memo);
      const appId = Number(appRes.lastInsertRowid);
      const insertSns = db.prepare(
        `INSERT INTO sns_contents (applicant_id, title, platform, url, sort_order) VALUES (?, ?, ?, ?, ?)`
      );
      sanitizedSns.forEach((s, idx) => {
        insertSns.run(appId, s.title, s.platform, s.url, idx + 1);
      });
      return appId;
    });
    const id = tx();
    res.status(201).json({ id });
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : '';
    if (msg.includes('UNIQUE')) {
      res.status(409).json({ error: '이미 등록된 접수번호입니다.' });
      return;
    }
    res.status(500).json({ error: '지원자 등록에 실패했습니다.' });
  }
});

app.put('/api/admin/applicants/:id', requireAuth, requireAdmin, (req, res) => {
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
    const tx = db.transaction(() => {
      const updated = db
        .prepare(`UPDATE applicants SET receipt_number = ?, name = ?, memo = ? WHERE id = ?`)
        .run(receiptNumber, name, memo, applicantId);
      if (updated.changes === 0) {
        throw new Error('NOT_FOUND');
      }
      db.prepare(`DELETE FROM sns_contents WHERE applicant_id = ?`).run(applicantId);
      const insertSns = db.prepare(
        `INSERT INTO sns_contents (applicant_id, title, platform, url, sort_order) VALUES (?, ?, ?, ?, ?)`
      );
      sanitizedSns.forEach((s, idx) => {
        insertSns.run(applicantId, s.title, s.platform, s.url, idx + 1);
      });
    });
    tx();
    res.json({ ok: true });
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : '';
    if (msg === 'NOT_FOUND') {
      res.status(404).json({ error: '지원자를 찾을 수 없습니다.' });
      return;
    }
    if (msg.includes('UNIQUE')) {
      res.status(409).json({ error: '이미 사용 중인 접수번호입니다.' });
      return;
    }
    res.status(500).json({ error: '지원자 수정에 실패했습니다.' });
  }
});

app.delete('/api/admin/applicants/:id', requireAuth, requireAdmin, (req, res) => {
  const applicantId = Number(req.params.id);
  if (!Number.isInteger(applicantId) || applicantId <= 0) {
    res.status(400).json({ error: '잘못된 지원자 ID입니다.' });
    return;
  }

  const existing = db
    .prepare(`SELECT pdf_filename, sns_pdf_filename FROM applicants WHERE id = ?`)
    .get(applicantId) as { pdf_filename: string | null; sns_pdf_filename: string | null } | undefined;

  if (!existing) {
    res.status(404).json({ error: '지원자를 찾을 수 없습니다.' });
    return;
  }

  db.prepare(`DELETE FROM applicants WHERE id = ?`).run(applicantId);

  for (const fn of [existing.pdf_filename, existing.sns_pdf_filename]) {
    if (fn) {
      const safePath = resolveSafeUploadPath(fn);
      if (safePath && fs.existsSync(safePath)) {
        fs.unlinkSync(safePath);
      }
    }
  }

  res.json({ ok: true });
});

app.post('/api/admin/applicants/:id/pdf', requireAuth, requireAdmin, (req, res) => {
  upload.single('file')(req, res, async (err: unknown) => {
    if (err) {
      const msg = err instanceof Error ? err.message : 'PDF 업로드에 실패했습니다.';
      res.status(400).json({ error: msg });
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

    // Validate PDF magic header (%PDF-)
    const headerStr = req.file.buffer.subarray(0, 5).toString('ascii');
    if (headerStr !== '%PDF-') {
      res.status(400).json({ error: '올바른 PDF 형식의 파일이 아닙니다. 원본 PDF 파일을 업로드해 주세요.' });
      return;
    }

    const docType = req.query.docType === 'sns' ? 'sns' : 'intro';
    const autoExtract = req.query.autoExtract !== 'false';

    const existing = db
      .prepare(`SELECT pdf_filename, sns_pdf_filename FROM applicants WHERE id = ?`)
      .get(applicantId) as { pdf_filename: string | null; sns_pdf_filename: string | null } | undefined;
    if (!existing) {
      res.status(404).json({ error: '지원자를 찾을 수 없습니다.' });
      return;
    }

    const storedName = `${crypto.randomUUID()}.pdf`;
    const targetPath = resolveSafeUploadPath(storedName);
    if (!targetPath) {
      res.status(500).json({ error: '파일 저장 경로 오류가 발생했습니다.' });
      return;
    }

    // Decode UTF-8 original filename cleanly from multipart Latin-1 header if needed
    let originalName = req.file.originalname || 'submission.pdf';
    try {
      const decoded = Buffer.from(originalName, 'latin1').toString('utf8');
      if (!decoded.includes('\uFFFD')) {
        originalName = decoded;
      }
    } catch {
      // keep original
    }

    fs.writeFileSync(targetPath, req.file.buffer);

    if (docType === 'sns') {
      db.prepare(
        `UPDATE applicants SET sns_pdf_filename = ?, sns_pdf_original_name = ?, sns_pdf_size = ? WHERE id = ?`
      ).run(storedName, originalName, req.file.size, applicantId);
    } else {
      db.prepare(
        `UPDATE applicants SET pdf_filename = ?, pdf_original_name = ?, pdf_size = ? WHERE id = ?`
      ).run(storedName, originalName, req.file.size, applicantId);
    }

    // Clean up previous file for this slot if replacing
    const prevFilename = docType === 'sns' ? existing.sns_pdf_filename : existing.pdf_filename;
    if (prevFilename) {
      const oldPath = resolveSafeUploadPath(prevFilename);
      if (oldPath && fs.existsSync(oldPath)) {
        fs.unlinkSync(oldPath);
      }
    }

    // Automatically extract SNS content URLs from uploaded PDF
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
        const merged = mergeExtractedUrlsForApplicant(applicantId, extracted);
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
  });
});

app.delete('/api/admin/applicants/:id/pdf', requireAuth, requireAdmin, (req, res) => {
  const applicantId = Number(req.params.id);
  const docType = req.query.docType === 'sns' ? 'sns' : 'intro';

  const existing = db
    .prepare(`SELECT pdf_filename, sns_pdf_filename FROM applicants WHERE id = ?`)
    .get(applicantId) as { pdf_filename: string | null; sns_pdf_filename: string | null } | undefined;
  if (!existing) {
    res.status(404).json({ error: '지원자를 찾을 수 없습니다.' });
    return;
  }

  const targetFn = docType === 'sns' ? existing.sns_pdf_filename : existing.pdf_filename;
  if (targetFn) {
    const oldPath = resolveSafeUploadPath(targetFn);
    if (oldPath && fs.existsSync(oldPath)) {
      fs.unlinkSync(oldPath);
    }
  }

  if (docType === 'sns') {
    db.prepare(
      `UPDATE applicants SET sns_pdf_filename = NULL, sns_pdf_original_name = NULL, sns_pdf_size = NULL WHERE id = ?`
    ).run(applicantId);
  } else {
    db.prepare(
      `UPDATE applicants SET pdf_filename = NULL, pdf_original_name = NULL, pdf_size = NULL WHERE id = ?`
    ).run(applicantId);
  }
  res.json({ ok: true });
});

app.post('/api/admin/applicants/:id/extract-urls', requireAuth, requireAdmin, async (req, res) => {
  const applicantId = Number(req.params.id);
  if (!Number.isInteger(applicantId) || applicantId <= 0) {
    res.status(400).json({ error: '잘못된 지원자 ID입니다.' });
    return;
  }

  const existing = db
    .prepare(`SELECT pdf_filename, sns_pdf_filename FROM applicants WHERE id = ?`)
    .get(applicantId) as { pdf_filename: string | null; sns_pdf_filename: string | null } | undefined;

  if (!existing) {
    res.status(404).json({ error: '지원자를 찾을 수 없습니다.' });
    return;
  }

  if (!existing.sns_pdf_filename && !existing.pdf_filename) {
    res.status(400).json({ error: '업로드된 PDF 파일이 없어 URL을 추출할 수 없습니다.' });
    return;
  }

  try {
    const combined: Array<{ url: string; platform: string; title: string }> = [];
    const scannedDocs: string[] = [];

    if (Array.isArray(req.body?.extractedUrls)) {
      const pCounter = new Map<string, number>();
      for (const item of req.body.extractedUrls.slice(0, 100)) {
        const rawUrl =
          typeof item === 'string'
            ? item
            : item && typeof item === 'object' && 'url' in item
            ? String((item as { url?: unknown }).url || '')
            : '';
        const normalized = normalizeCandidateUrl(rawUrl);
        if (!normalized) continue;
        const platform = detectPlatform(normalized);
        const idx = (pCounter.get(platform) ?? 0) + 1;
        pCounter.set(platform, idx);
        const rawTitle =
          item && typeof item === 'object' && 'title' in item
            ? String((item as { title?: unknown }).title || '').trim()
            : '';
        combined.push({
          url: normalized,
          platform,
          title: (rawTitle || `${platform} 콘텐츠 ${idx} (PDF 추출)`).slice(0, 200),
        });
      }
    }

    // Prioritize SNS 콘텐츠 PDF first, then 자기소개서 PDF
    const targets: Array<{ label: string; filename: string | null }> = [
      { label: 'SNS 콘텐츠 PDF', filename: existing.sns_pdf_filename },
      { label: '자기소개서 PDF', filename: existing.pdf_filename },
    ];

    for (const t of targets) {
      if (!t.filename) continue;
      const safePath = resolveSafeUploadPath(t.filename);
      if (!safePath || !fs.existsSync(safePath)) continue;
      scannedDocs.push(t.label);
    }

    // Prefer browser's section-scoped extraction ("포천시 관련 콘텐츠 1건 제출" table);
    // fall back to server-side extraction only if client found nothing.
    if (combined.length === 0) {
      for (const t of targets) {
        if (!t.filename) continue;
        const safePath = resolveSafeUploadPath(t.filename);
        if (!safePath || !fs.existsSync(safePath)) continue;
        try {
          const buf = fs.readFileSync(safePath);
          const urls = await extractUrlsFromPdfBuffer(buf);
          combined.push(...urls);
        } catch (scanErr) {
          console.error('Server PDF scan warning:', scanErr);
        }
      }
    }

    const uniqueKeys = new Set(combined.map((u) => u.url.replace(/\/+$/, '').toLowerCase()));
    const merged = mergeExtractedUrlsForApplicant(applicantId, combined);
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
app.get('/api/admin/judges', requireAuth, requireAdmin, (_req, res) => {
  const activeApplicants = db
    .prepare(`SELECT id FROM applicants WHERE status = 'active'`)
    .all() as Array<{ id: number }>;
  const activeAppIds = new Set(activeApplicants.map((a) => a.id));

  const judges = db
    .prepare(
      `SELECT id, username, name, judge_order, is_active, created_at
       FROM users
       WHERE role = 'judge'
       ORDER BY COALESCE(judge_order, 999) ASC, id ASC`
    )
    .all() as Array<{
    id: number;
    username: string;
    name: string;
    judge_order: number | null;
    is_active: number;
    created_at: string;
  }>;

  const evals = db
    .prepare(`SELECT applicant_id, judge_id, status FROM evaluations`)
    .all() as Array<{ applicant_id: number; judge_id: number; status: string }>;

  res.json({
    judges: judges.map((j) => {
      const jEvals = evals.filter((e) => e.judge_id === j.id && activeAppIds.has(e.applicant_id));
      const completedCount = jEvals.filter((e) => e.status === 'completed').length;
      const inProgressCount = jEvals.filter((e) => e.status === 'in_progress').length;
      const totalApplicants = activeApplicants.length;
      return {
        id: j.id,
        username: j.username,
        name: j.name,
        judgeOrder: j.judge_order,
        isActive: Boolean(j.is_active),
        createdAt: j.created_at,
        completedCount,
        inProgressCount,
        pendingCount: Math.max(0, totalApplicants - completedCount - inProgressCount),
        totalApplicants,
      };
    }),
  });
});

app.post('/api/admin/judges', requireAuth, requireAdmin, (req, res) => {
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
    const result = db
      .prepare(
        `INSERT INTO users (username, password_hash, name, role, judge_order, is_active)
         VALUES (?, ?, ?, 'judge', ?, 1)`
      )
      .run(username, hashPassword(password), name, Number.isInteger(judgeOrder) ? judgeOrder : null);
    res.status(201).json({ id: Number(result.lastInsertRowid) });
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : '';
    if (msg.includes('UNIQUE')) {
      res.status(409).json({ error: '이미 존재하는 로그인 계정입니다.' });
      return;
    }
    res.status(500).json({ error: '심사위원 계정 생성에 실패했습니다.' });
  }
});

app.put('/api/admin/judges/:id', requireAuth, requireAdmin, (req, res) => {
  const judgeId = Number(req.params.id);
  if (!Number.isInteger(judgeId) || judgeId <= 0) {
    res.status(400).json({ error: '잘못된 심사위원 ID입니다.' });
    return;
  }

  const name = String(req.body?.name || '').trim();
  const isActive = req.body?.isActive ? 1 : 0;
  const judgeOrderRaw = req.body?.judgeOrder;
  const judgeOrder =
    judgeOrderRaw !== undefined && judgeOrderRaw !== null && judgeOrderRaw !== ''
      ? Number(judgeOrderRaw)
      : null;

  if (!name) {
    res.status(400).json({ error: '심사위원 이름을 입력해 주세요.' });
    return;
  }

  const updated = db
    .prepare(
      `UPDATE users
       SET name = ?, judge_order = ?, is_active = ?, updated_at = ?
       WHERE id = ? AND role = 'judge'`
    )
    .run(name, Number.isInteger(judgeOrder) ? judgeOrder : null, isActive, nowTimestamp(), judgeId);

  if (updated.changes === 0) {
    res.status(404).json({ error: '심사위원 계정을 찾을 수 없습니다.' });
    return;
  }

  if (!isActive) {
    db.prepare(`DELETE FROM sessions WHERE user_id = ?`).run(judgeId);
  }

  res.json({ ok: true });
});

app.post('/api/admin/judges/:id/reset-password', requireAuth, requireAdmin, (req, res) => {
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

  const updated = db
    .prepare(`UPDATE users SET password_hash = ?, updated_at = ? WHERE id = ? AND role = 'judge'`)
    .run(hashPassword(newPassword), nowTimestamp(), judgeId);

  if (updated.changes === 0) {
    res.status(404).json({ error: '심사위원 계정을 찾을 수 없습니다.' });
    return;
  }

  // Force re-login with new password
  db.prepare(`DELETE FROM sessions WHERE user_id = ?`).run(judgeId);
  res.json({ ok: true });
});

// Admin Results Matrix & Admin Score Modification with Audit Log
app.get('/api/admin/results', requireAuth, requireAdmin, (_req, res) => {
  res.json(computeResultsMatrix());
});

app.put('/api/admin/objective-scores', requireAuth, requireAdmin, (req, res) => {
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

  const saved = saveObjectiveSheetToDb(sourceName || DEFAULT_OBJECTIVE_SOURCE_NAME, entries);
  res.json({ ok: true, objectiveSheet: saved });
});

app.put('/api/admin/objective-scores/entry', requireAuth, requireAdmin, (req, res) => {
  const current = loadObjectiveSheetFromDb();
  const entries = [...current.entries];
  const rawSeq = Number(req.body?.seq);
  const name = String(req.body?.name || '').trim();
  if (!name) {
    res.status(400).json({ error: '지원자 이름을 입력해 주세요.' });
    return;
  }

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

  const saved = saveObjectiveSheetToDb(current.meta.sourceName, entries);
  res.json({ ok: true, entry: clean, objectiveSheet: saved });
});

app.put('/api/admin/evaluations', requireAuth, requireAdmin, (req: AuthedRequest, res) => {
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
  const ts = nowTimestamp();

  const existing = db
    .prepare(
      `SELECT id, content_score, motivation_score, total_score
       FROM evaluations
       WHERE applicant_id = ? AND judge_id = ?`
    )
    .get(applicantId, judgeId) as
    | { id: number; content_score: number | null; motivation_score: number | null; total_score: number | null }
    | undefined;

  const tx = db.transaction(() => {
    if (existing) {
      db.prepare(
        `UPDATE evaluations
         SET content_score = ?, motivation_score = ?, total_score = ?, status = 'completed', updated_at = ?, submitted_at = COALESCE(submitted_at, ?)
         WHERE id = ?`
      ).run(contentParsed.value, motivationParsed.value, totalScore, ts, ts, existing.id);
    } else {
      db.prepare(
        `INSERT INTO evaluations
           (applicant_id, judge_id, content_score, motivation_score, total_score, status, comment, saved_at, updated_at, submitted_at)
         VALUES (?, ?, ?, ?, ?, 'completed', '', ?, ?, ?)`
      ).run(applicantId, judgeId, contentParsed.value, motivationParsed.value, totalScore, ts, ts, ts);
    }

    db.prepare(
      `INSERT INTO evaluation_history
         (applicant_id, judge_id, before_content_score, before_motivation_score, before_total_score,
          after_content_score, after_motivation_score, after_total_score,
          changed_at, changed_by_user_id, changed_by_name, changed_by_role, change_reason)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(
      applicantId,
      judgeId,
      existing?.content_score ?? null,
      existing?.motivation_score ?? null,
      existing?.total_score ?? null,
      contentParsed.value,
      motivationParsed.value,
      totalScore,
      ts,
      admin.id,
      admin.name,
      admin.role,
      changeReason.slice(0, 300)
    );
  });

  tx();
  res.json({ ok: true });
});

app.get('/api/admin/history', requireAuth, requireAdmin, (req, res) => {
  const applicantIdParam = req.query.applicantId ? Number(req.query.applicantId) : null;
  const baseQuery = `
    SELECT
      h.id,
      h.applicant_id,
      a.receipt_number,
      a.name AS applicant_name,
      h.judge_id,
      u.name AS judge_name,
      u.judge_order,
      h.before_content_score,
      h.before_motivation_score,
      h.before_total_score,
      h.after_content_score,
      h.after_motivation_score,
      h.after_total_score,
      h.changed_at,
      h.changed_by_user_id,
      h.changed_by_name,
      h.changed_by_role,
      h.change_reason
    FROM evaluation_history h
    JOIN applicants a ON a.id = h.applicant_id
    JOIN users u ON u.id = h.judge_id
    ${applicantIdParam && Number.isInteger(applicantIdParam) ? 'WHERE h.applicant_id = ?' : ''}
    ORDER BY h.id DESC
    LIMIT 300
  `;

  const rows = (
    applicantIdParam && Number.isInteger(applicantIdParam)
      ? db.prepare(baseQuery).all(applicantIdParam)
      : db.prepare(baseQuery).all()
  ) as Array<{
    id: number;
    applicant_id: number;
    receipt_number: string;
    applicant_name: string;
    judge_id: number;
    judge_name: string;
    judge_order: number | null;
    before_content_score: number | null;
    before_motivation_score: number | null;
    before_total_score: number | null;
    after_content_score: number | null;
    after_motivation_score: number | null;
    after_total_score: number | null;
    changed_at: string;
    changed_by_user_id: number;
    changed_by_name: string;
    changed_by_role: 'admin' | 'judge';
    change_reason: string;
  }>;

  res.json({
    history: rows.map((r) => ({
      id: r.id,
      applicantId: r.applicant_id,
      receiptNumber: r.receipt_number,
      applicantName: r.applicant_name,
      judgeId: r.judge_id,
      judgeName: r.judge_name,
      judgeOrder: r.judge_order,
      beforeContentScore: r.before_content_score,
      beforeMotivationScore: r.before_motivation_score,
      beforeTotalScore: r.before_total_score,
      afterContentScore: r.after_content_score,
      afterMotivationScore: r.after_motivation_score,
      afterTotalScore: r.after_total_score,
      changedAt: r.changed_at,
      changedByUserId: r.changed_by_user_id,
      changedByName: r.changed_by_name,
      changedByRole: r.changed_by_role,
      changeReason: r.change_reason,
    })),
  });
});

// Excel Download (100pt Integrated: Objective 50 + Subjective 50)
app.get('/api/admin/export-excel', requireAuth, requireAdmin, async (_req, res) => {
  try {
    const { judges, rows, objectiveSheet } = computeResultsMatrix();
    const workbook = new ExcelJS.Workbook();
    workbook.creator = '포천시 SNS 서포터즈 심사 관리 시스템';
    workbook.created = new Date();

    // Sheet 1: Integrated 100pt Results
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

    // Sheet 2: Detailed per-judge criterion breakdown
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

    // Sheet 3: Full Objective Evaluation Table (from PDF)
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

// ─────────────────────────────────────────────────────────────────────────────
// Vite Dev Middleware or Static Production Build
// ─────────────────────────────────────────────────────────────────────────────
async function startServer() {
  if (process.env.NODE_ENV !== 'production') {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(__dirname, 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.resolve(distDir, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`Pocheon SNS Supporters Evaluation System listening on http://localhost:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
