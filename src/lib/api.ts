import { EVALUATION_CRITERIA } from '../types';
import type {
  AdminApplicantItem,
  AdminDashboardStats,
  AdminJudgeSummary,
  AdminResultRow,
  AuthUser,
  EvaluationCriterion,
  EvaluationHistoryItem,
  JudgeApplicantDetail,
  JudgeApplicantListItem,
  JudgeEvaluation,
  ObjectiveScoreEntry,
  ObjectiveScoreSheetMeta,
  PdfDocType,
  SnsContent,
} from '../types';
import { localStore } from './localStore';
import { extractUrlsFromPdfArrayBuffer, type ExtractedPdfUrl } from './pdfUrlExtractor';

export type RuntimeMode = 'server' | 'local';

// Optional external backend URL (for GitHub Pages connected to an external Node server)
const API_BASE = String(import.meta.env.VITE_API_BASE_URL || '')
  .trim()
  .replace(/\/+$/, '');

function apiUrl(path: string): string {
  return API_BASE ? `${API_BASE}${path}` : path;
}

// Keep auth token strictly in memory (never in localStorage or sessionStorage)
let authToken: string | null = null;
let unauthorizedHandler: ((message: string) => void) | null = null;
let detectedMode: RuntimeMode | null = null;
let detectedServerStorage: 'supabase' | 'local' = 'local';
let modeDetectPromise: Promise<RuntimeMode> | null = null;

export function setAuthToken(token: string | null): void {
  authToken = token;
}

export function getAuthToken(): string | null {
  return authToken;
}

export function setUnauthorizedHandler(handler: ((message: string) => void) | null): void {
  unauthorizedHandler = handler;
}

export function getRuntimeMode(): RuntimeMode | null {
  return detectedMode;
}

export async function ensureRuntimeMode(): Promise<RuntimeMode> {
  if (detectedMode) return detectedMode;
  if (modeDetectPromise) return modeDetectPromise;

  modeDetectPromise = (async () => {
    const controller = new AbortController();
    const timer = window.setTimeout(() => controller.abort(), 3500);
    let serverErrorStatus: number | null = null;
    try {
      const res = await fetch(apiUrl('/api/health'), {
        method: 'GET',
        signal: controller.signal,
        headers: { Accept: 'application/json' },
      });
      if (res.ok) {
        const contentType = res.headers.get('content-type') || '';
        if (contentType.includes('application/json')) {
          const data = (await res.json()) as { ok?: boolean; storage?: string };
          if (data?.ok === true) {
            detectedMode = 'server';
            detectedServerStorage = data.storage === 'supabase' ? 'supabase' : 'local';
            return 'server';
          }
        }
      } else if (res.status >= 500) {
        serverErrorStatus = res.status;
      }
    } catch {
      // Unreachable or static host (e.g., GitHub Pages) -> fall back to browser-local IndexedDB mode
    } finally {
      window.clearTimeout(timer);
    }

    if (serverErrorStatus !== null) {
      modeDetectPromise = null;
      throw new ApiError(
        '서버에 일시적인 오류가 발생해 연결하지 못했습니다. 기존 데이터는 안전하게 보관 중이니 잠시 후 새로고침해 주세요.',
        serverErrorStatus
      );
    }

    detectedMode = 'local';
    return 'local';
  })();

  return modeDetectPromise;
}

export class ApiError extends Error {
  status: number;
  constructor(message: string, status: number) {
    super(message);
    this.status = status;
  }
}

async function requestJson<T>(path: string, options: RequestInit = {}): Promise<T> {
  const headers = new Headers(options.headers);
  if (!headers.has('Content-Type') && !(options.body instanceof FormData)) {
    headers.set('Content-Type', 'application/json');
  }
  if (authToken) {
    headers.set('Authorization', `Bearer ${authToken}`);
  }

  const res = await fetch(apiUrl(path), { ...options, headers });
  const text = await res.text();
  let data: Record<string, unknown> = {};
  if (text) {
    try {
      data = JSON.parse(text) as Record<string, unknown>;
    } catch {
      data = {};
    }
  }

  if (!res.ok) {
    const message =
      typeof data.error === 'string'
        ? data.error
        : `요청 처리 중 오류가 발생했습니다. (${res.status})`;
    if (res.status === 401 && authToken && !path.includes('/api/auth/login')) {
      authToken = null;
      unauthorizedHandler?.(message);
    }
    throw new ApiError(message, res.status);
  }

  return data as T;
}

// Auth
export async function getSetupStatus(): Promise<{
  needsSetup: boolean;
  envAdminOverride: boolean;
  runtimeMode: RuntimeMode;
}> {
  const mode = await ensureRuntimeMode();
  if (mode === 'local') {
    const res = await localStore.getSetupStatus();
    return { ...res, runtimeMode: 'local' };
  }
  const res = await requestJson<{ needsSetup: boolean; envAdminOverride: boolean }>(
    '/api/auth/setup-status'
  );
  return { ...res, runtimeMode: 'server' };
}

export async function bootstrapSystem(payload: {
  adminName: string;
  adminPassword: string;
  seedSampleData: boolean;
  sampleJudgePassword: string;
}): Promise<{ token: string; user: AuthUser }> {
  if ((await ensureRuntimeMode()) === 'local') {
    return localStore.bootstrapSystem(payload);
  }
  return requestJson('/api/auth/bootstrap', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

export async function login(
  username: string,
  password: string
): Promise<{ token: string; user: AuthUser }> {
  if ((await ensureRuntimeMode()) === 'local') {
    return localStore.login(username, password);
  }
  return requestJson('/api/auth/login', {
    method: 'POST',
    body: JSON.stringify({ username, password }),
  });
}

export async function logout(): Promise<void> {
  if ((await ensureRuntimeMode()) === 'local') {
    await localStore.logout();
    authToken = null;
    return;
  }
  if (!authToken) return;
  try {
    await requestJson('/api/auth/logout', { method: 'POST' });
  } finally {
    authToken = null;
  }
}

export async function fetchCriteria(): Promise<{ criteria: EvaluationCriterion[] }> {
  if ((await ensureRuntimeMode()) === 'local') {
    return { criteria: EVALUATION_CRITERIA };
  }
  return requestJson('/api/criteria');
}

// PDF Binary Fetch (authenticated, supports 'intro' | 'sns')
export async function fetchApplicantPdfBuffer(
  applicantId: number,
  docType: PdfDocType = 'intro'
): Promise<ArrayBuffer> {
  if ((await ensureRuntimeMode()) === 'local') {
    return localStore.fetchApplicantPdfBuffer(applicantId, docType);
  }
  const headers = new Headers();
  if (authToken) {
    headers.set('Authorization', `Bearer ${authToken}`);
  }
  const res = await fetch(
    apiUrl(`/api/applicants/${applicantId}/pdf?docType=${encodeURIComponent(docType)}`),
    { headers }
  );
  if (!res.ok) {
    let msg = 'PDF 파일을 불러오지 못했습니다.';
    try {
      const json = (await res.json()) as { error?: string };
      if (json.error) msg = json.error;
    } catch {
      // ignore
    }
    if (res.status === 401 && authToken) {
      authToken = null;
      unauthorizedHandler?.(msg);
    }
    throw new ApiError(msg, res.status);
  }

  const contentType = res.headers.get('content-type') || '';
  if (contentType.includes('application/json')) {
    const data = (await res.json()) as { signedUrl?: string };
    if (!data.signedUrl || !/^https?:\/\//i.test(data.signedUrl)) {
      throw new ApiError('유효한 PDF 열람 주소를 받지 못했습니다.', 500);
    }
    const fileRes = await fetch(data.signedUrl);
    if (!fileRes.ok) {
      throw new ApiError('스토리지에서 PDF 파일을 불러오지 못했습니다.', fileRes.status);
    }
    return fileRes.arrayBuffer();
  }

  return res.arrayBuffer();
}

// Judge APIs
export async function fetchJudgeApplicants(): Promise<{ applicants: JudgeApplicantListItem[] }> {
  if ((await ensureRuntimeMode()) === 'local') {
    return localStore.fetchJudgeApplicants();
  }
  return requestJson('/api/judge/applicants');
}

export async function fetchJudgeApplicantDetail(
  applicantId: number
): Promise<{ applicant: JudgeApplicantDetail }> {
  if ((await ensureRuntimeMode()) === 'local') {
    return localStore.fetchJudgeApplicantDetail(applicantId);
  }
  return requestJson(`/api/judge/applicants/${applicantId}`);
}

export async function saveJudgeEvaluation(
  applicantId: number,
  payload: {
    contentScore: number | null;
    motivationScore: number | null;
    status: 'in_progress' | 'completed';
    comment: string;
  }
): Promise<{ evaluation: JudgeEvaluation }> {
  if ((await ensureRuntimeMode()) === 'local') {
    return localStore.saveJudgeEvaluation(applicantId, payload);
  }
  return requestJson(`/api/judge/evaluations/${applicantId}`, {
    method: 'PUT',
    body: JSON.stringify(payload),
  });
}

// Admin APIs
export async function fetchAdminDashboard(): Promise<{ stats: AdminDashboardStats }> {
  if ((await ensureRuntimeMode()) === 'local') {
    return localStore.fetchAdminDashboard();
  }
  return requestJson('/api/admin/dashboard');
}

export async function fetchAdminApplicants(): Promise<{ applicants: AdminApplicantItem[] }> {
  if ((await ensureRuntimeMode()) === 'local') {
    return localStore.fetchAdminApplicants();
  }
  return requestJson('/api/admin/applicants');
}

export async function createApplicant(payload: {
  receiptNumber: string;
  name: string;
  memo: string;
  snsContents: Array<{ title: string; platform: string; url: string }>;
}): Promise<{ id: number }> {
  if ((await ensureRuntimeMode()) === 'local') {
    return localStore.createApplicant(payload);
  }
  return requestJson('/api/admin/applicants', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

export async function updateApplicant(
  applicantId: number,
  payload: {
    receiptNumber: string;
    name: string;
    memo: string;
    snsContents: Array<{ title: string; platform: string; url: string }>;
  }
): Promise<{ ok: boolean }> {
  if ((await ensureRuntimeMode()) === 'local') {
    return localStore.updateApplicant(applicantId, payload);
  }
  return requestJson(`/api/admin/applicants/${applicantId}`, {
    method: 'PUT',
    body: JSON.stringify(payload),
  });
}

export async function deleteApplicant(applicantId: number): Promise<{ ok: boolean }> {
  if ((await ensureRuntimeMode()) === 'local') {
    return localStore.deleteApplicant(applicantId);
  }
  return requestJson(`/api/admin/applicants/${applicantId}`, {
    method: 'DELETE',
  });
}

export async function uploadApplicantPdf(
  applicantId: number,
  file: File,
  docType: PdfDocType = 'intro',
  autoExtract = true
): Promise<{
  ok: boolean;
  docType: PdfDocType;
  pdfOriginalName: string;
  pdfSize: number;
  extractedCount: number;
  addedCount: number;
  snsContents: SnsContent[];
}> {
  if ((await ensureRuntimeMode()) === 'local') {
    return localStore.uploadApplicantPdf(applicantId, file, docType, autoExtract);
  }

  if (detectedServerStorage === 'supabase') {
    let clientExtractedUrls: ExtractedPdfUrl[] = [];
    if (autoExtract) {
      try {
        const buf = await file.arrayBuffer();
        clientExtractedUrls = await extractUrlsFromPdfArrayBuffer(buf);
      } catch {
        // Server-side pure-JS extractor still runs as fallback
      }
    }

    const { signedUrl, storagePath } = await requestJson<{
      signedUrl: string;
      storagePath: string;
    }>(`/api/admin/applicants/${applicantId}/pdf-upload-url`, {
      method: 'POST',
      body: JSON.stringify({ docType }),
    });

    if (!/^https?:\/\//i.test(signedUrl)) {
      throw new ApiError('유효한 업로드 URL을 받지 못했습니다.', 500);
    }

    const putRes = await fetch(signedUrl, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/pdf' },
      body: file,
    });
    if (!putRes.ok) {
      throw new ApiError('스토리지 파일 전송에 실패했습니다. 잠시 후 다시 시도해 주세요.', putRes.status);
    }

    return requestJson(`/api/admin/applicants/${applicantId}/pdf-confirm`, {
      method: 'POST',
      body: JSON.stringify({
        docType,
        storagePath,
        originalName: file.name,
        autoExtract,
        extractedUrls: clientExtractedUrls,
      }),
    });
  }

  const formData = new FormData();
  formData.append('file', file);
  const qs = `docType=${encodeURIComponent(docType)}&autoExtract=${autoExtract ? 'true' : 'false'}`;
  return requestJson(`/api/admin/applicants/${applicantId}/pdf?${qs}`, {
    method: 'POST',
    body: formData,
  });
}

export async function deleteApplicantPdf(
  applicantId: number,
  docType: PdfDocType = 'intro'
): Promise<{ ok: boolean }> {
  if ((await ensureRuntimeMode()) === 'local') {
    return localStore.deleteApplicantPdf(applicantId, docType);
  }
  return requestJson(
    `/api/admin/applicants/${applicantId}/pdf?docType=${encodeURIComponent(docType)}`,
    { method: 'DELETE' }
  );
}

export async function extractApplicantUrlsFromPdf(
  applicantId: number,
  docAvailability?: { hasPdf?: boolean }
): Promise<{
  ok: boolean;
  extractedCount: number;
  addedCount: number;
  scannedDocs: string[];
  snsContents: SnsContent[];
}> {
  if ((await ensureRuntimeMode()) === 'local') {
    return localStore.extractApplicantUrlsFromPdf(applicantId);
  }

  // Extract in browser with full pdf.js + pdf-lib engine (handles Korean text layers & HWP table wraps)
  const clientExtractedUrls: ExtractedPdfUrl[] = [];
  if (docAvailability?.hasPdf !== false) {
    try {
      const buf = await fetchApplicantPdfBuffer(applicantId, 'intro');
      const urls = await extractUrlsFromPdfArrayBuffer(buf);
      clientExtractedUrls.push(...urls);
    } catch {
      // Missing slot or fetch fallback — server still scans stored PDFs
    }
  }

  return requestJson(`/api/admin/applicants/${applicantId}/extract-urls`, {
    method: 'POST',
    body: JSON.stringify({ extractedUrls: clientExtractedUrls }),
  });
}

export async function fetchAdminJudges(): Promise<{ judges: AdminJudgeSummary[] }> {
  if ((await ensureRuntimeMode()) === 'local') {
    return localStore.fetchAdminJudges();
  }
  return requestJson('/api/admin/judges');
}

export async function createJudge(payload: {
  username: string;
  name: string;
  password: string;
  judgeOrder: number | null;
}): Promise<{ id: number }> {
  if ((await ensureRuntimeMode()) === 'local') {
    return localStore.createJudge(payload);
  }
  return requestJson('/api/admin/judges', {
    method: 'POST',
    body: JSON.stringify(payload),
  });
}

export async function updateJudge(
  judgeId: number,
  payload: {
    name: string;
    judgeOrder: number | null;
    isActive: boolean;
  }
): Promise<{ ok: boolean }> {
  if ((await ensureRuntimeMode()) === 'local') {
    return localStore.updateJudge(judgeId, payload);
  }
  return requestJson(`/api/admin/judges/${judgeId}`, {
    method: 'PUT',
    body: JSON.stringify(payload),
  });
}

export async function resetJudgePassword(
  judgeId: number,
  newPassword: string
): Promise<{ ok: boolean }> {
  if ((await ensureRuntimeMode()) === 'local') {
    return localStore.resetJudgePassword(judgeId, newPassword);
  }
  return requestJson(`/api/admin/judges/${judgeId}/reset-password`, {
    method: 'POST',
    body: JSON.stringify({ newPassword }),
  });
}

export async function fetchAdminResults(): Promise<{
  judges: Array<{ id: number; username: string; name: string; judgeOrder: number }>;
  rows: AdminResultRow[];
  objectiveSheet: {
    meta: ObjectiveScoreSheetMeta;
    entries: ObjectiveScoreEntry[];
  };
}> {
  if ((await ensureRuntimeMode()) === 'local') {
    return localStore.fetchAdminResults();
  }
  return requestJson('/api/admin/results');
}

export async function saveObjectiveScoreSheet(payload: {
  sourceName: string;
  entries: ObjectiveScoreEntry[];
}): Promise<{
  ok: boolean;
  objectiveSheet: { meta: ObjectiveScoreSheetMeta; entries: ObjectiveScoreEntry[] };
}> {
  if ((await ensureRuntimeMode()) === 'local') {
    return localStore.saveObjectiveScoreSheet(payload);
  }
  return requestJson('/api/admin/objective-scores', {
    method: 'PUT',
    body: JSON.stringify(payload),
  });
}

export async function upsertObjectiveScoreEntry(payload: {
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
  if ((await ensureRuntimeMode()) === 'local') {
    return localStore.upsertObjectiveScoreEntry(payload);
  }
  return requestJson('/api/admin/objective-scores/entry', {
    method: 'PUT',
    body: JSON.stringify(payload),
  });
}

export async function adminUpdateEvaluation(payload: {
  applicantId: number;
  judgeId: number;
  contentScore: number;
  motivationScore: number;
  changeReason: string;
}): Promise<{ ok: boolean }> {
  if ((await ensureRuntimeMode()) === 'local') {
    return localStore.adminUpdateEvaluation(payload);
  }
  return requestJson('/api/admin/evaluations', {
    method: 'PUT',
    body: JSON.stringify(payload),
  });
}

export async function fetchAdminHistory(
  applicantId?: number
): Promise<{ history: EvaluationHistoryItem[] }> {
  if ((await ensureRuntimeMode()) === 'local') {
    return localStore.fetchAdminHistory(applicantId);
  }
  const qs = applicantId ? `?applicantId=${applicantId}` : '';
  return requestJson(`/api/admin/history${qs}`);
}

export async function downloadResultsExcel(): Promise<void> {
  if ((await ensureRuntimeMode()) === 'local') {
    return localStore.downloadResultsExcel();
  }
  const headers = new Headers();
  if (authToken) {
    headers.set('Authorization', `Bearer ${authToken}`);
  }
  const res = await fetch(apiUrl('/api/admin/export-excel'), { headers });
  if (!res.ok) {
    let msg = '엑셀 파일 생성에 실패했습니다.';
    try {
      const json = (await res.json()) as { error?: string };
      if (json.error) msg = json.error;
    } catch {
      // ignore
    }
    throw new ApiError(msg, res.status);
  }
  const blob = await res.blob();
  const objectUrl = URL.createObjectURL(blob);
  const a = document.createElement('a');
  const dateStamp = new Date().toISOString().slice(0, 10).replace(/-/g, '');
  a.href = objectUrl;
  a.download = `포천시_SNS서포터즈_심사결과_${dateStamp}.xlsx`;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(objectUrl);
}
