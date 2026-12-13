import { PDFDocument, StandardFonts, rgb } from 'pdf-lib';
import {
  detectPlatform,
  normalizeCandidateUrl,
  extractUrlsFromPdfArrayBuffer,
} from './pdfUrlExtractor';
import type {
  AdminApplicantItem,
  AdminDashboardStats,
  AdminJudgeSummary,
  AdminResultRow,
  AuthUser,
  EvaluationHistoryItem,
  EvaluationStatus,
  JudgeApplicantDetail,
  JudgeApplicantListItem,
  JudgeEvaluation,
  ObjectiveScoreEntry,
  ObjectiveScoreSheetMeta,
  PdfDocType,
  SnsContent,
  UserRole,
} from '../types';
import {
  DEFAULT_OBJECTIVE_SCORES,
  DEFAULT_OBJECTIVE_SOURCE_NAME,
  matchObjectiveScore,
  normalizeApplicantNameKey,
} from '../data/defaultObjectiveScores';

// ─────────────────────────────────────────────────────────────────────────────
// IndexedDB-backed Standalone Engine (used automatically on static GitHub Pages)
// ─────────────────────────────────────────────────────────────────────────────
const DB_NAME = 'pocheon_sns_eval_local_v1';
const DB_VERSION = 1;
const STATE_STORE = 'state';
const PDF_STORE = 'pdfs';
const STATE_KEY = 'db';

interface LocalUser {
  id: number;
  username: string;
  passwordHash: string;
  name: string;
  role: UserRole;
  judgeOrder: number | null;
  isActive: boolean;
  createdAt: string;
}

interface LocalApplicant {
  id: number;
  receiptNumber: string;
  name: string;
  registeredAt: string;
  introPdfKey: string | null;
  introPdfName: string | null;
  introPdfSize: number | null;
  snsPdfKey: string | null;
  snsPdfName: string | null;
  snsPdfSize: number | null;
  status: 'active';
  memo: string;
}

interface LocalEvaluation {
  id: number;
  applicantId: number;
  judgeId: number;
  contentScore: number | null;
  motivationScore: number | null;
  totalScore: number | null;
  status: EvaluationStatus;
  comment: string;
  savedAt: string | null;
  updatedAt: string | null;
  submittedAt: string | null;
}

interface LocalDbState {
  nextUserId: number;
  nextApplicantId: number;
  nextSnsId: number;
  nextEvalId: number;
  nextHistoryId: number;
  users: LocalUser[];
  applicants: LocalApplicant[];
  snsContents: SnsContent[];
  evaluations: LocalEvaluation[];
  history: EvaluationHistoryItem[];
  objectiveSheet?: {
    meta: ObjectiveScoreSheetMeta;
    entries: ObjectiveScoreEntry[];
  };
}

function emptyState(): LocalDbState {
  return {
    nextUserId: 1,
    nextApplicantId: 1,
    nextSnsId: 1,
    nextEvalId: 1,
    nextHistoryId: 1,
    users: [],
    applicants: [],
    snsContents: [],
    evaluations: [],
    history: [],
  };
}

let dbPromise: Promise<IDBDatabase> | null = null;
let currentLocalUser: LocalUser | null = null;

function openDb(): Promise<IDBDatabase> {
  if (!dbPromise) {
    dbPromise = new Promise((resolve, reject) => {
      const req = indexedDB.open(DB_NAME, DB_VERSION);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(STATE_STORE)) {
          db.createObjectStore(STATE_STORE);
        }
        if (!db.objectStoreNames.contains(PDF_STORE)) {
          db.createObjectStore(PDF_STORE);
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error || new Error('IndexedDB 초기화 실패'));
    });
  }
  return dbPromise;
}

async function readState(): Promise<LocalDbState> {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STATE_STORE, 'readonly');
    const req = tx.objectStore(STATE_STORE).get(STATE_KEY);
    req.onsuccess = () => {
      resolve((req.result as LocalDbState | undefined) ?? emptyState());
    };
    req.onerror = () => reject(req.error);
  });
}

async function writeState(state: LocalDbState): Promise<void> {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STATE_STORE, 'readwrite');
    tx.objectStore(STATE_STORE).put(state, STATE_KEY);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

async function putPdfBytes(key: string, data: ArrayBuffer): Promise<void> {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(PDF_STORE, 'readwrite');
    tx.objectStore(PDF_STORE).put(data, key);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

async function getPdfBytes(key: string): Promise<ArrayBuffer | null> {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(PDF_STORE, 'readonly');
    const req = tx.objectStore(PDF_STORE).get(key);
    req.onsuccess = () => resolve((req.result as ArrayBuffer | undefined) ?? null);
    req.onerror = () => reject(req.error);
  });
}

async function deletePdfBytes(key: string): Promise<void> {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(PDF_STORE, 'readwrite');
    tx.objectStore(PDF_STORE).delete(key);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

// WebCrypto PBKDF2 Password Hashing
function bytesToHex(bytes: Uint8Array): string {
  return Array.from(bytes)
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

function hexToBytes(hex: string): Uint8Array {
  const out = new Uint8Array(hex.length / 2);
  for (let i = 0; i < out.length; i++) {
    out[i] = parseInt(hex.slice(i * 2, i * 2 + 2), 16);
  }
  return out;
}

async function hashPasswordWeb(password: string): Promise<string> {
  const salt = crypto.getRandomValues(new Uint8Array(16));
  const enc = new TextEncoder();
  const baseKey = await crypto.subtle.importKey('raw', enc.encode(password), 'PBKDF2', false, [
    'deriveBits',
  ]);
  const derivedBits = await crypto.subtle.deriveBits(
    { name: 'PBKDF2', salt, iterations: 100000, hash: 'SHA-256' },
    baseKey,
    256
  );
  return `${bytesToHex(salt)}:${bytesToHex(new Uint8Array(derivedBits))}`;
}

async function verifyPasswordWeb(password: string, storedHash: string): Promise<boolean> {
  const parts = storedHash.split(':');
  if (parts.length !== 2) return false;
  const salt = hexToBytes(parts[0]);
  const expected = hexToBytes(parts[1]);
  const enc = new TextEncoder();
  const baseKey = await crypto.subtle.importKey('raw', enc.encode(password), 'PBKDF2', false, [
    'deriveBits',
  ]);
  const derivedBits = await crypto.subtle.deriveBits(
    { name: 'PBKDF2', salt: salt.buffer as ArrayBuffer, iterations: 100000, hash: 'SHA-256' },
    baseKey,
    256
  );
  const actual = new Uint8Array(derivedBits);
  if (actual.length !== expected.length) return false;
  let diff = 0;
  for (let i = 0; i < actual.length; i++) {
    diff |= actual[i] ^ expected[i];
  }
  return diff === 0;
}

function nowTimestamp(): string {
  const d = new Date();
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`;
}

function toAuthUser(u: LocalUser): AuthUser {
  return {
    id: u.id,
    username: u.username,
    name: u.name,
    role: u.role,
    judgeOrder: u.judgeOrder,
    isActive: u.isActive,
  };
}

async function buildSamplePdfBuffer(params: {
  receiptNumber: string;
  applicantNameRom: string;
  snsUrls: string[];
}): Promise<ArrayBuffer> {
  const pdfDoc = await PDFDocument.create();
  const fontRegular = await pdfDoc.embedFont(StandardFonts.Helvetica);
  const fontBold = await pdfDoc.embedFont(StandardFonts.HelveticaBold);
  const navy = rgb(0.11, 0.23, 0.36);

  const p1 = pdfDoc.addPage([595.28, 841.89]);
  const { width, height } = p1.getSize();
  p1.drawRectangle({ x: 40, y: height - 105, width: width - 80, height: 64, color: navy });
  p1.drawText('POCHEON CITY SNS SUPPORTERS 2026', {
    x: 56,
    y: height - 68,
    size: 15,
    font: fontBold,
    color: rgb(1, 1, 1),
  });
  p1.drawText(`Applicant: ${params.applicantNameRom} (${params.receiptNumber})`, {
    x: 56,
    y: height - 88,
    size: 10,
    font: fontRegular,
    color: rgb(0.86, 0.91, 0.97),
  });
  p1.drawText('1. Self-Introduction & Activity Plan', {
    x: 44,
    y: height - 145,
    size: 12,
    font: fontBold,
    color: navy,
  });
  p1.drawText(
    'Local creator producing photography, reels, and seasonal travel guides across Pocheon.',
    { x: 44, y: height - 170, size: 10, font: fontRegular, color: rgb(0.1, 0.14, 0.2) }
  );
  p1.drawText('2. Submitted SNS Content URLs', {
    x: 44,
    y: height - 220,
    size: 12,
    font: fontBold,
    color: navy,
  });
  let y = height - 248;
  for (const url of params.snsUrls) {
    p1.drawText(`- ${url}`, { x: 48, y, size: 10, font: fontRegular, color: rgb(0.1, 0.3, 0.65) });
    y -= 20;
  }

  const p2 = pdfDoc.addPage([595.28, 841.89]);
  p2.drawText('3. Quarterly Pocheon Content Plan (Page 2 / 2)', {
    x: 44,
    y: height - 64,
    size: 12,
    font: fontBold,
    color: navy,
  });
  p2.drawText('Q1: Pocheon Art Valley & Hantan River Y-Bridge bloom trail coverage', {
    x: 48,
    y: height - 98,
    size: 10,
    font: fontRegular,
  });
  p2.drawText('Q2: Sanjeong Lake & Baegun Valley family travel reels', {
    x: 48,
    y: height - 122,
    size: 10,
    font: fontRegular,
  });
  p2.drawText('Q3: Myeongseongsan Silver Grass Festival & Herb Island night tour', {
    x: 48,
    y: height - 146,
    size: 10,
    font: fontRegular,
  });
  p2.drawText('Q4: Idong Galbi heritage & municipal citizen policy summaries', {
    x: 48,
    y: height - 170,
    size: 10,
    font: fontRegular,
  });

  const bytes = await pdfDoc.save();
  return bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;
}

function getActiveFiveJudges(state: LocalDbState): LocalUser[] {
  return state.users
    .filter((u) => u.role === 'judge' && u.isActive)
    .sort((a, b) => (a.judgeOrder ?? 999) - (b.judgeOrder ?? 999) || a.id - b.id)
    .slice(0, 5);
}

function requireLocalUser(role?: UserRole): LocalUser {
  if (!currentLocalUser) {
    throw new Error('로그인이 필요합니다.');
  }
  if (role && currentLocalUser.role !== role) {
    throw new Error(role === 'admin' ? '관리자 권한이 필요합니다.' : '심사위원 권한이 필요합니다.');
  }
  return currentLocalUser;
}

function mergeUrlsIntoState(
  state: LocalDbState,
  applicantId: number,
  extracted: Array<{ url: string; platform: string; title: string }>
): { addedCount: number; snsContents: SnsContent[] } {
  const existing = state.snsContents.filter((s) => s.applicantId === applicantId);
  const existingKeys = new Set(existing.map((e) => e.url.trim().replace(/\/+$/, '').toLowerCase()));
  let maxOrder = existing.reduce((m, e) => Math.max(m, e.sortOrder), 0);
  let addedCount = 0;

  for (const item of extracted) {
    const key = item.url.trim().replace(/\/+$/, '').toLowerCase();
    if (existingKeys.has(key)) continue;
    existingKeys.add(key);
    maxOrder += 1;
    state.snsContents.push({
      id: state.nextSnsId++,
      applicantId,
      title: item.title.slice(0, 200),
      platform: item.platform.slice(0, 50),
      url: item.url,
      sortOrder: maxOrder,
    });
    addedCount += 1;
  }

  return {
    addedCount,
    snsContents: state.snsContents
      .filter((s) => s.applicantId === applicantId)
      .sort((a, b) => a.sortOrder - b.sortOrder || a.id - b.id),
  };
}

function getLocalObjectiveSheet(state: LocalDbState): {
  meta: ObjectiveScoreSheetMeta;
  entries: ObjectiveScoreEntry[];
} {
  if (state.objectiveSheet && state.objectiveSheet.entries.length > 0) {
    return state.objectiveSheet;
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

function sanitizeLocalObjectiveEntry(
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

function computeLocalResultsMatrix(state: LocalDbState): {
  judges: Array<{ id: number; username: string; name: string; judgeOrder: number }>;
  rows: AdminResultRow[];
  objectiveSheet: { meta: ObjectiveScoreSheetMeta; entries: ObjectiveScoreEntry[] };
} {
  const judges = getActiveFiveJudges(state);
  const objectiveSheet = getLocalObjectiveSheet(state);
  const applicants = [...state.applicants].sort(
    (a, b) => a.receiptNumber.localeCompare(b.receiptNumber) || a.id - b.id
  );

  const evalMap = new Map<string, LocalEvaluation>();
  for (const ev of state.evaluations) {
    evalMap.set(`${ev.applicantId}:${ev.judgeId}`, ev);
  }

  const rows = applicants.map((app) => {
    const judgeScores = judges.map((j, idx) => {
      const ev = evalMap.get(`${app.id}:${j.id}`);
      return {
        judgeId: j.id,
        judgeName: j.name,
        judgeOrder: j.judgeOrder ?? idx + 1,
        contentScore: ev?.contentScore ?? null,
        motivationScore: ev?.motivationScore ?? null,
        totalScore: ev?.totalScore ?? null,
        status: ev?.status ?? ('pending' as const),
        submittedAt: ev?.submittedAt ?? null,
        updatedAt: ev?.updatedAt ?? null,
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
    let exactSum: number | null = null;

    if (allCompleted) {
      const sumC = completedCells.reduce((acc, c) => acc + (c.contentScore ?? 0), 0);
      const sumM = completedCells.reduce((acc, c) => acc + (c.motivationScore ?? 0), 0);
      const sumT = completedCells.reduce((acc, c) => acc + (c.totalScore ?? 0), 0);
      exactSum = sumT;
      contentAverage = Number((sumC / 5).toFixed(1));
      motivationAverage = Number((sumM / 5).toFixed(1));
      finalAverage = Number((sumT / 5).toFixed(1));
    }

    const objectiveScore = matchObjectiveScore(app.name, app.receiptNumber, objectiveSheet.entries);
    const exactCombinedSum =
      allCompleted && exactSum !== null && objectiveScore !== null
        ? objectiveScore.objectiveTotal * 5 + exactSum
        : null;
    const combinedTotal =
      exactCombinedSum !== null ? Number((exactCombinedSum / 5).toFixed(1)) : null;

    return {
      applicantId: app.id,
      receiptNumber: app.receiptNumber,
      applicantName: app.name,
      hasPdf: Boolean(app.introPdfKey),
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
      _exactSum: exactSum,
      _exactCombinedSum: exactCombinedSum,
    };
  });

  const subjRows = rows
    .filter((r) => r.allCompleted && r._exactSum !== null)
    .sort((a, b) => (b._exactSum ?? 0) - (a._exactSum ?? 0));
  const subjFreq = new Map<number, number>();
  for (const r of subjRows) {
    const s = r._exactSum as number;
    subjFreq.set(s, (subjFreq.get(s) ?? 0) + 1);
  }
  let curSubjRank = 0;
  let prevSubj: number | null = null;
  subjRows.forEach((r, idx) => {
    const s = r._exactSum as number;
    if (prevSubj === null || s < prevSubj) {
      curSubjRank = idx + 1;
      prevSubj = s;
    }
    r.subjectiveRank = curSubjRank;
    r.subjectiveIsTied = (subjFreq.get(s) ?? 0) > 1;
  });

  const combRows = rows
    .filter((r) => r._exactCombinedSum !== null)
    .sort((a, b) => (b._exactCombinedSum ?? 0) - (a._exactCombinedSum ?? 0));
  const combFreq = new Map<number, number>();
  for (const r of combRows) {
    const s = r._exactCombinedSum as number;
    combFreq.set(s, (combFreq.get(s) ?? 0) + 1);
  }
  let curCombRank = 0;
  let prevComb: number | null = null;
  combRows.forEach((r, idx) => {
    const s = r._exactCombinedSum as number;
    if (prevComb === null || s < prevComb) {
      curCombRank = idx + 1;
      prevComb = s;
    }
    r.combinedRank = curCombRank;
    r.combinedIsTied = (combFreq.get(s) ?? 0) > 1;
  });

  const hasAnyCombined = combRows.length > 0;
  for (const r of rows) {
    if (hasAnyCombined) {
      r.rank = r.combinedRank;
      r.isTied = r.combinedIsTied;
    } else {
      r.rank = r.subjectiveRank;
      r.isTied = r.subjectiveIsTied;
    }
  }

  const sorted = [...rows].sort((a, b) => {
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
      judgeOrder: j.judgeOrder ?? idx + 1,
    })),
    rows: sorted.map(({ _exactSum: _omit1, _exactCombinedSum: _omit2, ...rest }) => rest),
    objectiveSheet,
  };
}

// ─────────────────────────────────────────────────────────────────────────────
// Pure-JS Genuine .xlsx Builder (STORE ZIP + OOXML XML, zero Node polyfills)
// ─────────────────────────────────────────────────────────────────────────────
function crc32(bytes: Uint8Array): number {
  let crc = 0xffffffff;
  for (let i = 0; i < bytes.length; i++) {
    crc ^= bytes[i];
    for (let j = 0; j < 8; j++) {
      crc = (crc >>> 1) ^ (0xedb88320 & -(crc & 1));
    }
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function createStoredZip(files: Array<{ name: string; content: string }>): Blob {
  const enc = new TextEncoder();
  const localParts: Uint8Array[] = [];
  const centralParts: Uint8Array[] = [];
  let offset = 0;

  for (const file of files) {
    const nameBytes = enc.encode(file.name);
    const dataBytes = enc.encode(file.content);
    const crc = crc32(dataBytes);

    const local = new Uint8Array(30 + nameBytes.length + dataBytes.length);
    const lv = new DataView(local.buffer);
    lv.setUint32(0, 0x04034b50, true);
    lv.setUint16(4, 20, true);
    lv.setUint16(6, 0x0800, true);
    lv.setUint16(8, 0, true);
    lv.setUint32(14, crc, true);
    lv.setUint32(18, dataBytes.length, true);
    lv.setUint32(22, dataBytes.length, true);
    lv.setUint16(26, nameBytes.length, true);
    local.set(nameBytes, 30);
    local.set(dataBytes, 30 + nameBytes.length);
    localParts.push(local);

    const central = new Uint8Array(46 + nameBytes.length);
    const cv = new DataView(central.buffer);
    cv.setUint32(0, 0x02014b50, true);
    cv.setUint16(4, 20, true);
    cv.setUint16(6, 20, true);
    cv.setUint16(8, 0x0800, true);
    cv.setUint16(10, 0, true);
    cv.setUint32(16, crc, true);
    cv.setUint32(20, dataBytes.length, true);
    cv.setUint32(24, dataBytes.length, true);
    cv.setUint16(28, nameBytes.length, true);
    cv.setUint32(42, offset, true);
    central.set(nameBytes, 46);
    centralParts.push(central);

    offset += local.length;
  }

  const centralSize = centralParts.reduce((acc, p) => acc + p.length, 0);
  const eocd = new Uint8Array(22);
  const ev = new DataView(eocd.buffer);
  ev.setUint32(0, 0x06054b50, true);
  ev.setUint16(8, files.length, true);
  ev.setUint16(10, files.length, true);
  ev.setUint32(12, centralSize, true);
  ev.setUint32(16, offset, true);

  return new Blob(
    [...localParts, ...centralParts, eocd].map((u) => u.buffer as ArrayBuffer),
    { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }
  );
}

function escapeXml(str: string): string {
  return str
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function buildWorksheetXml(headers: string[], rows: Array<Array<string | number>>): string {
  const allRows = [headers, ...rows];
  const rowsXml = allRows
    .map((cells, rIdx) => {
      const cellsXml = cells
        .map((val) => {
          if (typeof val === 'number' && Number.isFinite(val)) {
            return `<c t="n"><v>${val}</v></c>`;
          }
          return `<c t="inlineStr"><is><t>${escapeXml(String(val))}</t></is></c>`;
        })
        .join('');
      return `<row r="${rIdx + 1}">${cellsXml}</row>`;
    })
    .join('');

  return `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
    `<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">` +
    `<sheetData>${rowsXml}</sheetData></worksheet>`;
}

// ─────────────────────────────────────────────────────────────────────────────
// Exported Local Store API (mirrors Express routes 1:1)
// ─────────────────────────────────────────────────────────────────────────────
export const localStore = {
  async getSetupStatus(): Promise<{ needsSetup: boolean; envAdminOverride: boolean }> {
    const state = await readState();
    const hasAdmin = state.users.some((u) => u.role === 'admin');
    return { needsSetup: !hasAdmin, envAdminOverride: false };
  },

  async bootstrapSystem(payload: {
    adminName: string;
    adminPassword: string;
    seedSampleData: boolean;
    sampleJudgePassword: string;
  }): Promise<{ token: string; user: AuthUser }> {
    const state = await readState();
    if (state.users.some((u) => u.role === 'admin')) {
      throw new Error('초기 관리자 설정이 이미 완료되었습니다.');
    }
    if (payload.adminPassword.length < 6) {
      throw new Error('관리자 비밀번호는 6자 이상 입력해 주세요.');
    }
    if (payload.seedSampleData && payload.sampleJudgePassword.length < 6) {
      throw new Error('심사위원 초기 비밀번호는 6자 이상 입력해 주세요.');
    }

    const ts = nowTimestamp();
    const adminUser: LocalUser = {
      id: state.nextUserId++,
      username: 'admin',
      passwordHash: await hashPasswordWeb(payload.adminPassword),
      name: payload.adminName.trim() || '총괄 관리자',
      role: 'admin',
      judgeOrder: null,
      isActive: true,
      createdAt: ts,
    };
    state.users.push(adminUser);

    if (payload.seedSampleData) {
      const judgeHash = await hashPasswordWeb(payload.sampleJudgePassword);
      const judgeNames = ['김현수 위원', '이정민 위원', '박서연 위원', '최도현 위원', '정유진 위원'];
      for (let i = 0; i < 5; i++) {
        state.users.push({
          id: state.nextUserId++,
          username: `judge${i + 1}`,
          passwordHash: judgeHash,
          name: judgeNames[i],
          role: 'judge',
          judgeOrder: i + 1,
          isActive: true,
          createdAt: ts,
        });
      }

      const samples = [
        {
          receiptNumber: 'PC-2026-001',
          name: '김민서',
          rom: 'Kim Min-seo',
          memo: '포천 지역 로컬 여행·카페 전문 크리에이터',
          sns: [
            { title: '포천 아트밸리 천주호 사계절 출사 코스 정리', platform: '네이버 블로그', url: 'https://blog.naver.com/pocheon_city' },
            { title: '한탄강 Y자 출렁다리 주말 나들이 릴스', platform: '인스타그램 릴스', url: 'https://www.instagram.com/pocheon_city/' },
          ],
        },
        {
          receiptNumber: 'PC-2026-002',
          name: '박준호',
          rom: 'Park Jun-ho',
          memo: '아웃도어·캠핑·트레킹 영상 콘텐츠 제작자',
          sns: [
            { title: '명성산 억새꽃 축제 등산 코스 및 주차 정보', platform: '인스타그램 게시물', url: 'https://www.instagram.com/pocheon_city/' },
            { title: '포천 비둘기낭 폭포 지질공원 현장 기록', platform: '페이스북 게시물', url: 'https://www.facebook.com/pocheoncity/' },
          ],
        },
        {
          receiptNumber: 'PC-2026-003',
          name: '이수진',
          rom: 'Lee Su-jin',
          memo: '가족 육아·생활정책·문화행사 전문 블로거',
          sns: [
            { title: '포천 허브아일랜드 불빛동화축제 가족 방문 후기', platform: '네이버 블로그', url: 'https://blog.naver.com/pocheon_city' },
            { title: '포천시 시민 생활혜택 한눈에 보기 카드뉴스', platform: '인스타그램 게시물', url: 'https://www.instagram.com/pocheon_city/' },
          ],
        },
      ];

      for (const s of samples) {
        const appId = state.nextApplicantId++;
        const introKey = `pdf_${appId}_intro`;
        const snsKey = `pdf_${appId}_sns`;
        const buf1 = await buildSamplePdfBuffer({
          receiptNumber: s.receiptNumber,
          applicantNameRom: s.rom,
          snsUrls: s.sns.map((x) => x.url),
        });
        const buf2 = await buildSamplePdfBuffer({
          receiptNumber: s.receiptNumber,
          applicantNameRom: s.rom,
          snsUrls: s.sns.map((x) => x.url),
        });
        await putPdfBytes(introKey, buf1);
        await putPdfBytes(snsKey, buf2);

        state.applicants.push({
          id: appId,
          receiptNumber: s.receiptNumber,
          name: s.name,
          registeredAt: ts,
          introPdfKey: introKey,
          introPdfName: `${s.receiptNumber}_${s.name}_자기소개서.pdf`,
          introPdfSize: buf1.byteLength,
          snsPdfKey: snsKey,
          snsPdfName: `${s.receiptNumber}_${s.name}_SNS콘텐츠.pdf`,
          snsPdfSize: buf2.byteLength,
          status: 'active',
          memo: s.memo,
        });

        s.sns.forEach((item, idx) => {
          state.snsContents.push({
            id: state.nextSnsId++,
            applicantId: appId,
            title: item.title,
            platform: item.platform,
            url: item.url,
            sortOrder: idx + 1,
          });
        });
      }
    }

    await writeState(state);
    currentLocalUser = adminUser;
    return { token: `local-${crypto.randomUUID()}`, user: toAuthUser(adminUser) };
  },

  async login(username: string, password: string): Promise<{ token: string; user: AuthUser }> {
    const state = await readState();
    const user = state.users.find((u) => u.username === username.trim());
    if (!user) throw new Error('아이디 또는 비밀번호가 올바르지 않습니다.');
    if (!user.isActive) throw new Error('비활성화된 계정입니다. 관리자에게 문의하세요.');
    const ok = await verifyPasswordWeb(password, user.passwordHash);
    if (!ok) throw new Error('아이디 또는 비밀번호가 올바르지 않습니다.');
    currentLocalUser = user;
    return { token: `local-${crypto.randomUUID()}`, user: toAuthUser(user) };
  },

  async logout(): Promise<void> {
    currentLocalUser = null;
  },

  async fetchApplicantPdfBuffer(applicantId: number, docType: PdfDocType): Promise<ArrayBuffer> {
    requireLocalUser();
    const state = await readState();
    const app = state.applicants.find((a) => a.id === applicantId);
    const key = docType === 'sns' ? app?.snsPdfKey : app?.introPdfKey;
    if (!key) {
      throw new Error(docType === 'sns' ? '등록된 SNS 콘텐츠 PDF가 없습니다.' : '등록된 자기소개서 PDF가 없습니다.');
    }
    const bytes = await getPdfBytes(key);
    if (!bytes) throw new Error('PDF 파일을 찾을 수 없습니다.');
    return bytes.slice(0);
  },

  async fetchJudgeApplicants(): Promise<{ applicants: JudgeApplicantListItem[] }> {
    const judge = requireLocalUser('judge');
    const state = await readState();
    const sorted = [...state.applicants].sort(
      (a, b) => a.receiptNumber.localeCompare(b.receiptNumber) || a.id - b.id
    );
    return {
      applicants: sorted.map((a) => {
        const ev = state.evaluations.find((e) => e.applicantId === a.id && e.judgeId === judge.id);
        return {
          id: a.id,
          receiptNumber: a.receiptNumber,
          name: a.name,
          registeredAt: a.registeredAt,
          hasPdf: Boolean(a.introPdfKey),
          pdfOriginalName: a.introPdfName,
          hasSnsPdf: Boolean(a.snsPdfKey),
          snsPdfOriginalName: a.snsPdfName,
          snsCount: state.snsContents.filter((s) => s.applicantId === a.id).length,
          evaluationStatus: ev?.status ?? 'pending',
          contentScore: ev?.contentScore ?? null,
          motivationScore: ev?.motivationScore ?? null,
          totalScore: ev?.totalScore ?? null,
          updatedAt: ev?.updatedAt ?? null,
          submittedAt: ev?.submittedAt ?? null,
        };
      }),
    };
  },

  async fetchJudgeApplicantDetail(applicantId: number): Promise<{ applicant: JudgeApplicantDetail }> {
    const judge = requireLocalUser('judge');
    const state = await readState();
    const app = state.applicants.find((a) => a.id === applicantId);
    if (!app) throw new Error('지원자를 찾을 수 없습니다.');
    const ev = state.evaluations.find((e) => e.applicantId === app.id && e.judgeId === judge.id);
    return {
      applicant: {
        id: app.id,
        receiptNumber: app.receiptNumber,
        name: app.name,
        registeredAt: app.registeredAt,
        hasPdf: Boolean(app.introPdfKey),
        pdfOriginalName: app.introPdfName,
        pdfSize: app.introPdfSize,
        hasSnsPdf: Boolean(app.snsPdfKey),
        snsPdfOriginalName: app.snsPdfName,
        snsPdfSize: app.snsPdfSize,
        memo: app.memo,
        snsContents: state.snsContents
          .filter((s) => s.applicantId === app.id)
          .sort((a, b) => a.sortOrder - b.sortOrder || a.id - b.id),
        evaluation: ev
          ? { ...ev }
          : {
              id: null,
              applicantId: app.id,
              judgeId: judge.id,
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
    };
  },

  async saveJudgeEvaluation(
    applicantId: number,
    payload: { contentScore: number | null; motivationScore: number | null; status: 'in_progress' | 'completed'; comment: string }
  ): Promise<{ evaluation: JudgeEvaluation }> {
    const judge = requireLocalUser('judge');
    const state = await readState();
    const app = state.applicants.find((a) => a.id === applicantId);
    if (!app) throw new Error('지원자를 찾을 수 없습니다.');

    if (payload.contentScore !== null && (!Number.isInteger(payload.contentScore) || payload.contentScore < 0 || payload.contentScore > 30)) {
      throw new Error('콘텐츠 제작 능력은 0~30 정수만 입력할 수 있습니다.');
    }
    if (payload.motivationScore !== null && (!Number.isInteger(payload.motivationScore) || payload.motivationScore < 0 || payload.motivationScore > 20)) {
      throw new Error('지원동기 및 활동계획은 0~20 정수만 입력할 수 있습니다.');
    }
    if (payload.status === 'completed' && (payload.contentScore === null || payload.motivationScore === null)) {
      throw new Error('모든 평가 항목의 점수를 입력해야 심사 완료 처리할 수 있습니다.');
    }

    const finalStatus: EvaluationStatus =
      payload.status === 'completed'
        ? 'completed'
        : payload.contentScore === null && payload.motivationScore === null
        ? 'pending'
        : 'in_progress';
    const totalScore =
      payload.contentScore !== null && payload.motivationScore !== null
        ? payload.contentScore + payload.motivationScore
        : null;
    const ts = nowTimestamp();

    const existing = state.evaluations.find((e) => e.applicantId === applicantId && e.judgeId === judge.id);
    const beforeC = existing?.contentScore ?? null;
    const beforeM = existing?.motivationScore ?? null;
    const beforeT = existing?.totalScore ?? null;
    const beforeStatus = existing?.status ?? 'pending';

    let saved: LocalEvaluation;
    if (existing) {
      existing.contentScore = payload.contentScore;
      existing.motivationScore = payload.motivationScore;
      existing.totalScore = totalScore;
      existing.status = finalStatus;
      existing.comment = payload.comment.slice(0, 1000);
      existing.updatedAt = ts;
      if (finalStatus === 'completed') existing.submittedAt = ts;
      saved = existing;
    } else {
      saved = {
        id: state.nextEvalId++,
        applicantId,
        judgeId: judge.id,
        contentScore: payload.contentScore,
        motivationScore: payload.motivationScore,
        totalScore,
        status: finalStatus,
        comment: payload.comment.slice(0, 1000),
        savedAt: ts,
        updatedAt: ts,
        submittedAt: finalStatus === 'completed' ? ts : null,
      };
      state.evaluations.push(saved);
    }

    if (!existing || beforeC !== saved.contentScore || beforeM !== saved.motivationScore || beforeStatus !== saved.status) {
      state.history.unshift({
        id: state.nextHistoryId++,
        applicantId,
        receiptNumber: app.receiptNumber,
        applicantName: app.name,
        judgeId: judge.id,
        judgeName: judge.name,
        judgeOrder: judge.judgeOrder,
        beforeContentScore: beforeC,
        beforeMotivationScore: beforeM,
        beforeTotalScore: beforeT,
        afterContentScore: saved.contentScore,
        afterMotivationScore: saved.motivationScore,
        afterTotalScore: saved.totalScore,
        changedAt: ts,
        changedByUserId: judge.id,
        changedByName: judge.name,
        changedByRole: 'judge',
        changeReason:
          finalStatus === 'completed'
            ? beforeStatus === 'completed'
              ? '심사위원 완료 점수 수정'
              : '심사위원 평가 완료 제출'
            : '심사위원 임시 저장',
      });
    }

    await writeState(state);
    return { evaluation: { ...saved } };
  },

  async fetchAdminDashboard(): Promise<{ stats: AdminDashboardStats }> {
    requireLocalUser('admin');
    const state = await readState();
    const fiveJudges = getActiveFiveJudges(state);
    const fiveIds = new Set(fiveJudges.map((j) => j.id));
    let completedApplicants = 0;
    let inProgressApplicants = 0;
    let pendingApplicants = 0;

    for (const a of state.applicants) {
      const evs = state.evaluations.filter((e) => e.applicantId === a.id && fiveIds.has(e.judgeId));
      const done = evs.filter((e) => e.status === 'completed').length;
      const started = evs.filter((e) => e.status === 'completed' || e.status === 'in_progress').length;
      if (fiveJudges.length === 5 && done === 5) completedApplicants++;
      else if (started > 0) inProgressApplicants++;
      else pendingApplicants++;
    }

    const allJudges = state.users
      .filter((u) => u.role === 'judge')
      .sort((a, b) => (a.judgeOrder ?? 999) - (b.judgeOrder ?? 999) || a.id - b.id);

    const judgeProgress: AdminJudgeSummary[] = allJudges.map((j) => {
      const evs = state.evaluations.filter((e) => e.judgeId === j.id);
      const completedCount = evs.filter((e) => e.status === 'completed').length;
      const inProgressCount = evs.filter((e) => e.status === 'in_progress').length;
      return {
        id: j.id,
        username: j.username,
        name: j.name,
        judgeOrder: j.judgeOrder,
        isActive: j.isActive,
        createdAt: j.createdAt,
        completedCount,
        inProgressCount,
        pendingCount: Math.max(0, state.applicants.length - completedCount - inProgressCount),
        totalApplicants: state.applicants.length,
      };
    });

    return {
      stats: {
        totalApplicants: state.applicants.length,
        totalJudges: allJudges.length,
        activeJudges: allJudges.filter((j) => j.isActive).length,
        completedApplicants,
        inProgressApplicants,
        pendingApplicants,
        judgeProgress,
      },
    };
  },

  async fetchAdminApplicants(): Promise<{ applicants: AdminApplicantItem[] }> {
    requireLocalUser('admin');
    const state = await readState();
    const fiveJudges = getActiveFiveJudges(state);
    const fiveIds = new Set(fiveJudges.map((j) => j.id));
    const sorted = [...state.applicants].sort(
      (a, b) => a.receiptNumber.localeCompare(b.receiptNumber) || a.id - b.id
    );

    return {
      applicants: sorted.map((a) => {
        const evs = state.evaluations.filter((e) => e.applicantId === a.id && fiveIds.has(e.judgeId));
        const completedJudgeCount = evs.filter((e) => e.status === 'completed').length;
        const inProgressJudgeCount = evs.filter((e) => e.status === 'in_progress').length;
        const overallStatus: EvaluationStatus =
          fiveJudges.length === 5 && completedJudgeCount === 5
            ? 'completed'
            : completedJudgeCount > 0 || inProgressJudgeCount > 0
            ? 'in_progress'
            : 'pending';
        return {
          id: a.id,
          receiptNumber: a.receiptNumber,
          name: a.name,
          registeredAt: a.registeredAt,
          hasPdf: Boolean(a.introPdfKey),
          pdfOriginalName: a.introPdfName,
          pdfSize: a.introPdfSize,
          hasSnsPdf: Boolean(a.snsPdfKey),
          snsPdfOriginalName: a.snsPdfName,
          snsPdfSize: a.snsPdfSize,
          status: a.status,
          memo: a.memo,
          snsContents: state.snsContents
            .filter((s) => s.applicantId === a.id)
            .sort((x, y) => x.sortOrder - y.sortOrder || x.id - y.id),
          completedJudgeCount,
          inProgressJudgeCount,
          totalRequiredJudges: 5,
          overallStatus,
        };
      }),
    };
  },

  async createApplicant(payload: {
    receiptNumber: string;
    name: string;
    memo: string;
    snsContents: Array<{ title: string; platform: string; url: string }>;
  }): Promise<{ id: number }> {
    requireLocalUser('admin');
    const state = await readState();
    const rn = payload.receiptNumber.trim();
    if (state.applicants.some((a) => a.receiptNumber === rn)) {
      throw new Error('이미 등록된 접수번호입니다.');
    }
    const id = state.nextApplicantId++;
    state.applicants.push({
      id,
      receiptNumber: rn,
      name: payload.name.trim(),
      registeredAt: nowTimestamp(),
      introPdfKey: null,
      introPdfName: null,
      introPdfSize: null,
      snsPdfKey: null,
      snsPdfName: null,
      snsPdfSize: null,
      status: 'active',
      memo: payload.memo.trim().slice(0, 500),
    });
    payload.snsContents.forEach((s, idx) => {
      const normalized = normalizeCandidateUrl(s.url);
      if (!normalized) throw new Error(`유효한 http:// 또는 https:// URL만 등록할 수 있습니다: ${s.url}`);
      const platform = s.platform.trim() || detectPlatform(normalized);
      state.snsContents.push({
        id: state.nextSnsId++,
        applicantId: id,
        title: s.title.trim() || `${platform} 콘텐츠 ${idx + 1}`,
        platform,
        url: normalized,
        sortOrder: idx + 1,
      });
    });
    await writeState(state);
    return { id };
  },

  async updateApplicant(
    applicantId: number,
    payload: {
      receiptNumber: string;
      name: string;
      memo: string;
      snsContents: Array<{ title: string; platform: string; url: string }>;
    }
  ): Promise<{ ok: boolean }> {
    requireLocalUser('admin');
    const state = await readState();
    const app = state.applicants.find((a) => a.id === applicantId);
    if (!app) throw new Error('지원자를 찾을 수 없습니다.');
    const rn = payload.receiptNumber.trim();
    if (state.applicants.some((a) => a.id !== applicantId && a.receiptNumber === rn)) {
      throw new Error('이미 사용 중인 접수번호입니다.');
    }
    app.receiptNumber = rn;
    app.name = payload.name.trim();
    app.memo = payload.memo.trim().slice(0, 500);
    state.snsContents = state.snsContents.filter((s) => s.applicantId !== applicantId);
    payload.snsContents.forEach((s, idx) => {
      const normalized = normalizeCandidateUrl(s.url);
      if (!normalized) throw new Error(`유효한 http:// 또는 https:// URL만 등록할 수 있습니다: ${s.url}`);
      const platform = s.platform.trim() || detectPlatform(normalized);
      state.snsContents.push({
        id: state.nextSnsId++,
        applicantId,
        title: s.title.trim() || `${platform} 콘텐츠 ${idx + 1}`,
        platform,
        url: normalized,
        sortOrder: idx + 1,
      });
    });
    await writeState(state);
    return { ok: true };
  },

  async deleteApplicant(applicantId: number): Promise<{ ok: boolean }> {
    requireLocalUser('admin');
    const state = await readState();
    const app = state.applicants.find((a) => a.id === applicantId);
    if (!app) throw new Error('지원자를 찾을 수 없습니다.');
    if (app.introPdfKey) await deletePdfBytes(app.introPdfKey);
    if (app.snsPdfKey) await deletePdfBytes(app.snsPdfKey);
    state.applicants = state.applicants.filter((a) => a.id !== applicantId);
    state.snsContents = state.snsContents.filter((s) => s.applicantId !== applicantId);
    state.evaluations = state.evaluations.filter((e) => e.applicantId !== applicantId);
    state.history = state.history.filter((h) => h.applicantId !== applicantId);
    await writeState(state);
    return { ok: true };
  },

  async uploadApplicantPdf(
    applicantId: number,
    file: File,
    docType: PdfDocType,
    autoExtract: boolean
  ) {
    requireLocalUser('admin');
    const state = await readState();
    const app = state.applicants.find((a) => a.id === applicantId);
    if (!app) throw new Error('지원자를 찾을 수 없습니다.');

    const buffer = await file.arrayBuffer();
    const magic = new TextDecoder('ascii').decode(buffer.slice(0, 5));
    if (magic !== '%PDF-') {
      throw new Error('올바른 PDF 형식의 파일이 아닙니다. 원본 PDF 파일을 업로드해 주세요.');
    }

    const key = `pdf_${applicantId}_${docType}_${crypto.randomUUID()}`;
    await putPdfBytes(key, buffer);

    const prevKey = docType === 'sns' ? app.snsPdfKey : app.introPdfKey;
    if (prevKey) await deletePdfBytes(prevKey);

    if (docType === 'sns') {
      app.snsPdfKey = key;
      app.snsPdfName = file.name;
      app.snsPdfSize = file.size;
    } else {
      app.introPdfKey = key;
      app.introPdfName = file.name;
      app.introPdfSize = file.size;
    }

    let extractedCount = 0;
    let addedCount = 0;
    let snsContents: SnsContent[] = [];
    if (autoExtract) {
      try {
        const extracted = await extractUrlsFromPdfArrayBuffer(buffer);
        extractedCount = extracted.length;
        const merged = mergeUrlsIntoState(state, applicantId, extracted);
        addedCount = merged.addedCount;
        snsContents = merged.snsContents;
      } catch {
        // ignore extraction errors
      }
    }

    await writeState(state);
    return {
      ok: true,
      docType,
      pdfOriginalName: file.name,
      pdfSize: file.size,
      extractedCount,
      addedCount,
      snsContents,
    };
  },

  async deleteApplicantPdf(applicantId: number, docType: PdfDocType): Promise<{ ok: boolean }> {
    requireLocalUser('admin');
    const state = await readState();
    const app = state.applicants.find((a) => a.id === applicantId);
    if (!app) throw new Error('지원자를 찾을 수 없습니다.');
    const key = docType === 'sns' ? app.snsPdfKey : app.introPdfKey;
    if (key) await deletePdfBytes(key);
    if (docType === 'sns') {
      app.snsPdfKey = null;
      app.snsPdfName = null;
      app.snsPdfSize = null;
    } else {
      app.introPdfKey = null;
      app.introPdfName = null;
      app.introPdfSize = null;
    }
    await writeState(state);
    return { ok: true };
  },

  async extractApplicantUrlsFromPdf(applicantId: number) {
    requireLocalUser('admin');
    const state = await readState();
    const app = state.applicants.find((a) => a.id === applicantId);
    if (!app) throw new Error('지원자를 찾을 수 없습니다.');
    if (!app.snsPdfKey && !app.introPdfKey) {
      throw new Error('업로드된 PDF 파일이 없어 URL을 추출할 수 없습니다.');
    }

    const combined: Array<{ url: string; platform: string; title: string }> = [];
    const scannedDocs: string[] = [];

    if (app.snsPdfKey) {
      const buf = await getPdfBytes(app.snsPdfKey);
      if (buf) {
        combined.push(...(await extractUrlsFromPdfArrayBuffer(buf)));
        scannedDocs.push('SNS 콘텐츠 PDF');
      }
    }
    if (app.introPdfKey) {
      const buf = await getPdfBytes(app.introPdfKey);
      if (buf) {
        combined.push(...(await extractUrlsFromPdfArrayBuffer(buf)));
        scannedDocs.push('자기소개서 PDF');
      }
    }

    const merged = mergeUrlsIntoState(state, applicantId, combined);
    await writeState(state);
    return {
      ok: true,
      extractedCount: combined.length,
      addedCount: merged.addedCount,
      scannedDocs,
      snsContents: merged.snsContents,
    };
  },

  async fetchAdminJudges(): Promise<{ judges: AdminJudgeSummary[] }> {
    const { stats } = await this.fetchAdminDashboard();
    return { judges: stats.judgeProgress };
  },

  async createJudge(payload: {
    username: string;
    name: string;
    password: string;
    judgeOrder: number | null;
  }): Promise<{ id: number }> {
    requireLocalUser('admin');
    const state = await readState();
    const uname = payload.username.trim();
    if (!/^[a-zA-Z0-9._-]{3,32}$/.test(uname)) {
      throw new Error('로그인 계정은 영문·숫자·._- 조합 3~32자로 입력해 주세요.');
    }
    if (payload.password.length < 6) throw new Error('비밀번호는 6자 이상 입력해 주세요.');
    if (state.users.some((u) => u.username === uname)) throw new Error('이미 존재하는 로그인 계정입니다.');
    const id = state.nextUserId++;
    state.users.push({
      id,
      username: uname,
      passwordHash: await hashPasswordWeb(payload.password),
      name: payload.name.trim(),
      role: 'judge',
      judgeOrder: payload.judgeOrder,
      isActive: true,
      createdAt: nowTimestamp(),
    });
    await writeState(state);
    return { id };
  },

  async updateJudge(
    judgeId: number,
    payload: { name: string; judgeOrder: number | null; isActive: boolean }
  ): Promise<{ ok: boolean }> {
    requireLocalUser('admin');
    const state = await readState();
    const j = state.users.find((u) => u.id === judgeId && u.role === 'judge');
    if (!j) throw new Error('심사위원 계정을 찾을 수 없습니다.');
    j.name = payload.name.trim();
    j.judgeOrder = payload.judgeOrder;
    j.isActive = payload.isActive;
    await writeState(state);
    return { ok: true };
  },

  async resetJudgePassword(judgeId: number, newPassword: string): Promise<{ ok: boolean }> {
    requireLocalUser('admin');
    if (newPassword.length < 6) throw new Error('새 비밀번호는 6자 이상 입력해 주세요.');
    const state = await readState();
    const j = state.users.find((u) => u.id === judgeId && u.role === 'judge');
    if (!j) throw new Error('심사위원 계정을 찾을 수 없습니다.');
    j.passwordHash = await hashPasswordWeb(newPassword);
    await writeState(state);
    return { ok: true };
  },

  async fetchAdminResults() {
    requireLocalUser('admin');
    const state = await readState();
    return computeLocalResultsMatrix(state);
  },

  async saveObjectiveScoreSheet(payload: {
    sourceName: string;
    entries: ObjectiveScoreEntry[];
  }): Promise<{ ok: boolean; objectiveSheet: { meta: ObjectiveScoreSheetMeta; entries: ObjectiveScoreEntry[] } }> {
    requireLocalUser('admin');
    const state = await readState();
    const bySeq = new Map<number, ObjectiveScoreEntry>();
    payload.entries.forEach((item, idx) => {
      const clean = sanitizeLocalObjectiveEntry(item, idx + 1);
      if (clean) bySeq.set(clean.seq, clean);
    });
    const entries = Array.from(bySeq.values()).sort((a, b) => a.seq - b.seq);
    if (entries.length === 0) throw new Error('저장할 객관적 평가 점수가 없습니다.');
    state.objectiveSheet = {
      meta: {
        sourceName: payload.sourceName.trim() || DEFAULT_OBJECTIVE_SOURCE_NAME,
        updatedAt: nowTimestamp(),
        count: entries.length,
      },
      entries,
    };
    await writeState(state);
    return { ok: true, objectiveSheet: state.objectiveSheet };
  },

  async upsertObjectiveScoreEntry(payload: {
    seq?: number;
    name: string;
    regionScore: number;
    careerScore: number;
    channelScore: number;
    subscriberScore: number;
    excellentBonus: number;
  }): Promise<{
    ok: boolean;
    entry: ObjectiveScoreEntry;
    objectiveSheet: { meta: ObjectiveScoreSheetMeta; entries: ObjectiveScoreEntry[] };
  }> {
    requireLocalUser('admin');
    const state = await readState();
    const current = getLocalObjectiveSheet(state);
    const entries = [...current.entries];
    const targetKey = normalizeApplicantNameKey(payload.name);
    let idx = payload.seq ? entries.findIndex((e) => e.seq === payload.seq) : -1;
    if (idx === -1) {
      idx = entries.findIndex((e) => normalizeApplicantNameKey(e.name) === targetKey);
    }
    const maxSeq = entries.reduce((m, e) => Math.max(m, e.seq), 0);
    const nextSeq = idx >= 0 ? entries[idx].seq : payload.seq || maxSeq + 1;
    const clean = sanitizeLocalObjectiveEntry({ ...payload, seq: nextSeq }, nextSeq);
    if (!clean) throw new Error('유효한 이름과 점수를 입력해 주세요.');
    if (idx >= 0) entries[idx] = clean;
    else entries.push(clean);
    entries.sort((a, b) => a.seq - b.seq);
    state.objectiveSheet = {
      meta: {
        sourceName: current.meta.sourceName,
        updatedAt: nowTimestamp(),
        count: entries.length,
      },
      entries,
    };
    await writeState(state);
    return { ok: true, entry: clean, objectiveSheet: state.objectiveSheet };
  },

  async adminUpdateEvaluation(payload: {
    applicantId: number;
    judgeId: number;
    contentScore: number;
    motivationScore: number;
    changeReason: string;
  }): Promise<{ ok: boolean }> {
    const admin = requireLocalUser('admin');
    const state = await readState();
    const app = state.applicants.find((a) => a.id === payload.applicantId);
    const judge = state.users.find((u) => u.id === payload.judgeId);
    if (!app || !judge) throw new Error('지원자 또는 평가자를 찾을 수 없습니다.');

    const totalScore = payload.contentScore + payload.motivationScore;
    const ts = nowTimestamp();
    const existing = state.evaluations.find(
      (e) => e.applicantId === payload.applicantId && e.judgeId === payload.judgeId
    );
    const beforeC = existing?.contentScore ?? null;
    const beforeM = existing?.motivationScore ?? null;
    const beforeT = existing?.totalScore ?? null;

    if (existing) {
      existing.contentScore = payload.contentScore;
      existing.motivationScore = payload.motivationScore;
      existing.totalScore = totalScore;
      existing.status = 'completed';
      existing.updatedAt = ts;
      existing.submittedAt = existing.submittedAt ?? ts;
    } else {
      state.evaluations.push({
        id: state.nextEvalId++,
        applicantId: payload.applicantId,
        judgeId: payload.judgeId,
        contentScore: payload.contentScore,
        motivationScore: payload.motivationScore,
        totalScore,
        status: 'completed',
        comment: '',
        savedAt: ts,
        updatedAt: ts,
        submittedAt: ts,
      });
    }

    state.history.unshift({
      id: state.nextHistoryId++,
      applicantId: payload.applicantId,
      receiptNumber: app.receiptNumber,
      applicantName: app.name,
      judgeId: judge.id,
      judgeName: judge.name,
      judgeOrder: judge.judgeOrder,
      beforeContentScore: beforeC,
      beforeMotivationScore: beforeM,
      beforeTotalScore: beforeT,
      afterContentScore: payload.contentScore,
      afterMotivationScore: payload.motivationScore,
      afterTotalScore: totalScore,
      changedAt: ts,
      changedByUserId: admin.id,
      changedByName: admin.name,
      changedByRole: 'admin',
      changeReason: payload.changeReason.trim().slice(0, 300),
    });

    await writeState(state);
    return { ok: true };
  },

  async fetchAdminHistory(applicantId?: number): Promise<{ history: EvaluationHistoryItem[] }> {
    requireLocalUser('admin');
    const state = await readState();
    const list = applicantId
      ? state.history.filter((h) => h.applicantId === applicantId)
      : state.history;
    return { history: list };
  },

  async downloadResultsExcel(): Promise<void> {
    requireLocalUser('admin');
    const state = await readState();
    const { judges, rows, objectiveSheet } = computeLocalResultsMatrix(state);

    const summaryHeaders = [
      '최종 순위(100점)',
      '접수번호',
      '지원자 이름',
      '①지역성(10)',
      '②활동경력(10)',
      '③채널수(10)',
      '④구독자수(15)',
      '⑤우수서포터즈(5)',
      '객관적 합계(50)',
      '평가자 1 점수',
      '평가자 2 점수',
      '평가자 3 점수',
      '평가자 4 점수',
      '평가자 5 점수',
      '⑥자기소개서 평균(20)',
      '⑦콘텐츠 평균(30)',
      '주관적 평균(50)',
      '최종 합계(100점)',
      '주관적 순위(50점)',
      '심사 완료 여부',
    ];
    const summaryRows = rows.map((r) => {
      const scoreAt = (i: number): string | number => {
        const c = r.judgeScores[i];
        return c && c.status === 'completed' && c.totalScore !== null ? c.totalScore : '-';
      };
      const obj = r.objectiveScore;
      return [
        r.combinedRank !== null ? (r.combinedIsTied ? `공동 ${r.combinedRank}위` : `${r.combinedRank}위`) : '-',
        r.receiptNumber,
        r.applicantName,
        obj ? obj.regionScore : '-',
        obj ? obj.careerScore : '-',
        obj ? obj.channelScore : '-',
        obj ? obj.subscriberScore : '-',
        obj ? obj.excellentBonus : '-',
        obj ? obj.objectiveTotal : '-',
        scoreAt(0),
        scoreAt(1),
        scoreAt(2),
        scoreAt(3),
        scoreAt(4),
        r.motivationAverage !== null ? Number(r.motivationAverage.toFixed(1)) : '-',
        r.contentAverage !== null ? Number(r.contentAverage.toFixed(1)) : '-',
        r.finalAverage !== null ? Number(r.finalAverage.toFixed(1)) : '-',
        r.combinedTotal !== null ? Number(r.combinedTotal.toFixed(1)) : '-',
        r.subjectiveRank !== null ? (r.subjectiveIsTied ? `공동 ${r.subjectiveRank}위` : `${r.subjectiveRank}위`) : '-',
        r.allCompleted ? '심사 완료' : `미완료 (${r.completedCount}/5)`,
      ];
    });

    const detailHeaders: string[] = ['접수번호', '지원자 이름', '객관적 합계(50)'];
    for (let i = 0; i < 5; i++) {
      const lbl = judges[i] ? `${judges[i].name}(평가자${i + 1})` : `평가자 ${i + 1}`;
      detailHeaders.push(`${lbl} 콘텐츠(30)`, `${lbl} 지원동기(20)`, `${lbl} 총점(50)`);
    }
    detailHeaders.push('콘텐츠 평균(30)', '지원동기 평균(20)', '주관적 평균(50)', '최종 합계(100)');

    const detailRows = rows.map((r) => {
      const row: Array<string | number> = [
        r.receiptNumber,
        r.applicantName,
        r.objectiveScore ? r.objectiveScore.objectiveTotal : '-',
      ];
      for (let i = 0; i < 5; i++) {
        const c = r.judgeScores[i];
        row.push(
          c && c.status === 'completed' && c.contentScore !== null ? c.contentScore : '-',
          c && c.status === 'completed' && c.motivationScore !== null ? c.motivationScore : '-',
          c && c.status === 'completed' && c.totalScore !== null ? c.totalScore : '-'
        );
      }
      row.push(
        r.contentAverage !== null ? Number(r.contentAverage.toFixed(1)) : '-',
        r.motivationAverage !== null ? Number(r.motivationAverage.toFixed(1)) : '-',
        r.finalAverage !== null ? Number(r.finalAverage.toFixed(1)) : '-',
        r.combinedTotal !== null ? Number(r.combinedTotal.toFixed(1)) : '-'
      );
      return row;
    });

    const objHeaders = [
      '연번',
      '이름',
      '①지역성(10점)',
      '②활동경력(10점)',
      '③SNS 운영채널 수(10점)',
      '④SNS 구독자 수(15점)',
      '⑤2026년 포천시 SNS 우수 서포터즈(5점)',
      '객관적 평가 합계(50점)',
    ];
    const objRows = objectiveSheet.entries.map((e) => [
      e.seq,
      e.name,
      e.regionScore,
      e.careerScore,
      e.channelScore,
      e.subscriberScore,
      e.excellentBonus,
      e.objectiveTotal,
    ]);

    const sheet1Xml = buildWorksheetXml(summaryHeaders, summaryRows);
    const sheet2Xml = buildWorksheetXml(detailHeaders, detailRows);
    const sheet3Xml = buildWorksheetXml(objHeaders, objRows);

    const blob = createStoredZip([
      {
        name: '[Content_Types].xml',
        content:
          `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
          `<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">` +
          `<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>` +
          `<Default Extension="xml" ContentType="application/xml"/>` +
          `<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>` +
          `<Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>` +
          `<Override PartName="/xl/worksheets/sheet2.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>` +
          `<Override PartName="/xl/worksheets/sheet3.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>` +
          `</Types>`,
      },
      {
        name: '_rels/.rels',
        content:
          `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
          `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">` +
          `<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/>` +
          `</Relationships>`,
      },
      {
        name: 'xl/workbook.xml',
        content:
          `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
          `<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">` +
          `<sheets>` +
          `<sheet name="최종 심사 결과(100점)" sheetId="1" r:id="rId1"/>` +
          `<sheet name="심사위원별 상세 점수" sheetId="2" r:id="rId2"/>` +
          `<sheet name="객관적 평가 배점표" sheetId="3" r:id="rId3"/>` +
          `</sheets></workbook>`,
      },
      {
        name: 'xl/_rels/workbook.xml.rels',
        content:
          `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>` +
          `<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">` +
          `<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/>` +
          `<Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet2.xml"/>` +
          `<Relationship Id="rId3" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet3.xml"/>` +
          `</Relationships>`,
      },
      { name: 'xl/worksheets/sheet1.xml', content: sheet1Xml },
      { name: 'xl/worksheets/sheet2.xml', content: sheet2Xml },
      { name: 'xl/worksheets/sheet3.xml', content: sheet3Xml },
    ]);

    const objectUrl = URL.createObjectURL(blob);
    const a = document.createElement('a');
    const dateStamp = new Date().toISOString().slice(0, 10).replace(/-/g, '');
    a.href = objectUrl;
    a.download = `포천시_SNS서포터즈_심사결과_${dateStamp}.xlsx`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(objectUrl);
  },
};
