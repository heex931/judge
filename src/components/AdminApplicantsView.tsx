import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Plus,
  Search,
  Upload,
  Eye,
  Edit3,
  Trash2,
  ExternalLink,
  X,
  Loader2,
  AlertCircle,
  CheckCircle2,
  FileText,
  Link2,
} from 'lucide-react';
import {
  createApplicant,
  deleteApplicant,
  deleteApplicantPdf,
  extractApplicantUrlsFromPdf,
  fetchAdminApplicants,
  updateApplicant,
  uploadApplicantPdf,
} from '../lib/api';
import { extractUrlsFromPdfArrayBuffer } from '../lib/pdfUrlExtractor';
import type { AdminApplicantItem, PdfDocType } from '../types';
import { PdfViewer } from './PdfViewer';
import { StatusText } from './StatusText';

interface SnsDraftRow {
  title: string;
  platform: string;
  url: string;
}

const PLATFORM_OPTIONS = [
  '네이버 블로그',
  '네이버 카페',
  '네이버 포스트',
  '인스타그램 게시물',
  '인스타그램 릴스',
  '페이스북 게시물',
  '유튜브',
  '틱톡',
  '스레드',
  'X(트위터)',
  '티스토리',
  '브런치',
  '웹페이지',
];

function formatBytes(bytes: number | null): string {
  if (!bytes) return '';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export function AdminApplicantsView() {
  const [applicants, setApplicants] = useState<AdminApplicantItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState('');
  const [banner, setBanner] = useState<{ type: 'success' | 'error'; message: string } | null>(null);

  // Create / Edit modal state
  const [modalOpen, setModalOpen] = useState(false);
  const [editingItem, setEditingItem] = useState<AdminApplicantItem | null>(null);
  const [receiptNumber, setReceiptNumber] = useState('');
  const [name, setName] = useState('');
  const [memo, setMemo] = useState('');
  const [snsRows, setSnsRows] = useState<SnsDraftRow[]>([{ title: '', platform: '네이버 블로그', url: '' }]);
  const [pendingIntroFile, setPendingIntroFile] = useState<File | null>(null);
  const [pendingSnsFile, setPendingSnsFile] = useState<File | null>(null);
  const [modalError, setModalError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const [modalExtracting, setModalExtracting] = useState(false);

  // Direct row PDF upload state
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [uploadTarget, setUploadTarget] = useState<{ applicantId: number; docType: PdfDocType } | null>(null);
  const [uploadingKey, setUploadingKey] = useState<string | null>(null);
  const [extractingId, setExtractingId] = useState<number | null>(null);

  // PDF preview modal state
  const [previewState, setPreviewState] = useState<{
    applicant: AdminApplicantItem;
    docType: PdfDocType;
  } | null>(null);

  // Delete confirmation modal
  const [deleteTarget, setDeleteTarget] = useState<AdminApplicantItem | null>(null);

  const loadApplicants = useCallback(() => {
    setLoading(true);
    fetchAdminApplicants()
      .then((res) => {
        setApplicants(res.applicants);
        setLoading(false);
      })
      .catch((err: unknown) => {
        setBanner({
          type: 'error',
          message: err instanceof Error ? err.message : '지원자 목록을 불러오지 못했습니다.',
        });
        setLoading(false);
      });
  }, []);

  useEffect(() => {
    loadApplicants();
  }, [loadApplicants]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return applicants;
    return applicants.filter(
      (a) =>
        a.name.toLowerCase().includes(q) ||
        a.receiptNumber.toLowerCase().includes(q) ||
        (a.pdfOriginalName && a.pdfOriginalName.toLowerCase().includes(q)) ||
        (a.snsPdfOriginalName && a.snsPdfOriginalName.toLowerCase().includes(q))
    );
  }, [applicants, search]);

  const openCreateModal = () => {
    const nextNum = String(applicants.length + 1).padStart(3, '0');
    setEditingItem(null);
    setReceiptNumber(`PC-2026-${nextNum}`);
    setName('');
    setMemo('');
    setSnsRows([{ title: '', platform: '네이버 블로그', url: '' }]);
    setPendingIntroFile(null);
    setPendingSnsFile(null);
    setModalError(null);
    setModalOpen(true);
  };

  const openEditModal = (item: AdminApplicantItem) => {
    setEditingItem(item);
    setReceiptNumber(item.receiptNumber);
    setName(item.name);
    setMemo(item.memo);
    setSnsRows(
      item.snsContents.length > 0
        ? item.snsContents.map((s) => ({ title: s.title, platform: s.platform, url: s.url }))
        : [{ title: '', platform: '네이버 블로그', url: '' }]
    );
    setPendingIntroFile(null);
    setPendingSnsFile(null);
    setModalError(null);
    setModalOpen(true);
  };

  const handleSaveApplicant = async (e: React.FormEvent) => {
    e.preventDefault();
    setModalError(null);
    if (!receiptNumber.trim() || !name.trim()) {
      setModalError('접수번호와 지원자 이름을 모두 입력해 주세요.');
      return;
    }

    const cleanedSns = snsRows
      .map((r) => ({
        title: r.title.trim(),
        platform: r.platform.trim() || '웹페이지',
        url: r.url.trim(),
      }))
      .filter((r) => r.url.length > 0);

    for (const s of cleanedSns) {
      if (!/^https?:\/\/.+/i.test(s.url)) {
        setModalError(`URL은 http:// 또는 https:// 로 시작해야 합니다: ${s.url}`);
        return;
      }
    }

    setSubmitting(true);
    try {
      let targetId: number;
      if (editingItem) {
        await updateApplicant(editingItem.id, {
          receiptNumber: receiptNumber.trim(),
          name: name.trim(),
          memo: memo.trim(),
          snsContents: cleanedSns,
        });
        targetId = editingItem.id;
      } else {
        const created = await createApplicant({
          receiptNumber: receiptNumber.trim(),
          name: name.trim(),
          memo: memo.trim(),
          snsContents: cleanedSns,
        });
        targetId = created.id;
      }

      let totalAddedUrls = 0;
      const uploadedLabels: string[] = [];

      if (pendingIntroFile) {
        const res = await uploadApplicantPdf(targetId, pendingIntroFile, 'intro', true);
        uploadedLabels.push('자기소개서 PDF');
        totalAddedUrls += res.addedCount;
      }
      if (pendingSnsFile) {
        const res = await uploadApplicantPdf(targetId, pendingSnsFile, 'sns', true);
        uploadedLabels.push('SNS 콘텐츠 PDF');
        totalAddedUrls += res.addedCount;
      }

      const baseMsg = editingItem
        ? `${name.trim()} 지원자 정보가 수정되었습니다.`
        : `${name.trim()} 지원자가 등록되었습니다.`;
      const pdfMsg =
        uploadedLabels.length > 0
          ? ` (${uploadedLabels.join(' · ')} 업로드 완료${
              totalAddedUrls > 0 ? `, PDF에서 콘텐츠 URL ${totalAddedUrls}건 자동 추출` : ''
            })`
          : '';

      setBanner({ type: 'success', message: `${baseMsg}${pdfMsg}` });
      setModalOpen(false);
      loadApplicants();
    } catch (err: unknown) {
      setModalError(err instanceof Error ? err.message : '저장에 실패했습니다.');
    } finally {
      setSubmitting(false);
    }
  };

  const triggerPdfUpload = (applicantId: number, docType: PdfDocType) => {
    setUploadTarget({ applicantId, docType });
    if (fileInputRef.current) {
      fileInputRef.current.value = '';
      fileInputRef.current.click();
    }
  };

  const handlePdfFileSelected = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file || !uploadTarget) return;
    setBanner(null);

    if (!file.name.toLowerCase().endsWith('.pdf') && file.type !== 'application/pdf') {
      setBanner({ type: 'error', message: 'PDF 파일(.pdf)만 업로드할 수 있습니다.' });
      return;
    }

    const key = `${uploadTarget.applicantId}:${uploadTarget.docType}`;
    const docLabel = uploadTarget.docType === 'sns' ? 'SNS 콘텐츠 PDF' : '자기소개서 PDF';
    setUploadingKey(key);
    try {
      const res = await uploadApplicantPdf(uploadTarget.applicantId, file, uploadTarget.docType, true);
      const urlSummary =
        res.addedCount > 0
          ? ` PDF에서 새로운 콘텐츠 URL ${res.addedCount}건이 자동 추출·등록되었습니다.`
          : res.extractedCount > 0
          ? ` PDF에서 URL ${res.extractedCount}건을 확인했습니다 (이미 등록된 URL).`
          : ' PDF 내 추출 가능한 텍스트/링크 URL은 발견되지 않았습니다.';

      setBanner({
        type: 'success',
        message: `${docLabel}(${res.pdfOriginalName})가 업로드되었습니다.${urlSummary}`,
      });
      loadApplicants();
    } catch (err: unknown) {
      setBanner({
        type: 'error',
        message: err instanceof Error ? err.message : 'PDF 업로드 중 오류가 발생했습니다.',
      });
    } finally {
      setUploadingKey(null);
      setUploadTarget(null);
    }
  };

  const handleExtractUrlsRow = async (item: AdminApplicantItem) => {
    setBanner(null);
    setExtractingId(item.id);
    try {
      const res = await extractApplicantUrlsFromPdf(item.id, {
        hasPdf: item.hasPdf,
        hasSnsPdf: item.hasSnsPdf,
      });
      if (res.addedCount > 0) {
        setBanner({
          type: 'success',
          message: `${item.name} 지원자의 ${res.scannedDocs.join('·')}에서 콘텐츠 URL ${res.addedCount}건을 새로 추출하여 등록했습니다.`,
        });
      } else if (res.extractedCount > 0) {
        setBanner({
          type: 'success',
          message: `${item.name} 지원자의 PDF에서 URL ${res.extractedCount}건을 확인했으나 모두 이미 등록되어 있습니다.`,
        });
      } else {
        setBanner({
          type: 'error',
          message: `${item.name} 지원자의 업로드된 PDF에서 추출 가능한 URL을 찾지 못했습니다. 스캔 이미지(캡처) PDF인 경우 URL을 직접 입력해 주세요.`,
        });
      }
      loadApplicants();
    } catch (err: unknown) {
      setBanner({
        type: 'error',
        message: err instanceof Error ? err.message : 'PDF URL 추출에 실패했습니다.',
      });
    } finally {
      setExtractingId(null);
    }
  };

  const handleExtractUrlsInModal = async () => {
    setModalError(null);
    setModalExtracting(true);
    try {
      const collected: SnsDraftRow[] = [];

      // 1) Extract directly from newly selected local PDF files before saving
      const localFiles = [pendingSnsFile, pendingIntroFile].filter(Boolean) as File[];
      for (const f of localFiles) {
        const buf = await f.arrayBuffer();
        const found = await extractUrlsFromPdfArrayBuffer(buf);
        for (const u of found) {
          collected.push({ title: u.title, platform: u.platform, url: u.url });
        }
      }

      // 2) Also extract from already-uploaded PDFs when editing an existing applicant
      if (editingItem && (editingItem.hasPdf || editingItem.hasSnsPdf)) {
        const res = await extractApplicantUrlsFromPdf(editingItem.id, {
          hasPdf: editingItem.hasPdf,
          hasSnsPdf: editingItem.hasSnsPdf,
        });
        for (const s of res.snsContents) {
          collected.push({ title: s.title, platform: s.platform, url: s.url });
        }
        loadApplicants();
      }

      if (collected.length === 0) {
        setModalError('첨부된 PDF에서 추출 가능한 URL을 찾지 못했습니다. (스캔·이미지 PDF는 URL을 직접 입력해 주세요)');
      } else {
        setSnsRows((prev) => {
          const existingValid = prev.filter((r) => r.url.trim().length > 0);
          const seen = new Set(existingValid.map((r) => r.url.trim().replace(/\/+$/, '').toLowerCase()));
          const merged = [...existingValid];
          for (const item of collected) {
            const key = item.url.trim().replace(/\/+$/, '').toLowerCase();
            if (!seen.has(key)) {
              seen.add(key);
              merged.push(item);
            }
          }
          return merged.length > 0 ? merged : [{ title: '', platform: '네이버 블로그', url: '' }];
        });
      }
    } catch (err: unknown) {
      setModalError(err instanceof Error ? err.message : 'PDF URL 추출에 실패했습니다.');
    } finally {
      setModalExtracting(false);
    }
  };

  const handleDeleteApplicant = async () => {
    if (!deleteTarget) return;
    setBanner(null);
    try {
      await deleteApplicant(deleteTarget.id);
      setBanner({ type: 'success', message: `${deleteTarget.name} 지원자가 삭제되었습니다.` });
      setDeleteTarget(null);
      loadApplicants();
    } catch (err: unknown) {
      setBanner({
        type: 'error',
        message: err instanceof Error ? err.message : '지원자 삭제에 실패했습니다.',
      });
    }
  };

  const handleRemovePdf = async (item: AdminApplicantItem, docType: PdfDocType) => {
    setBanner(null);
    const label = docType === 'sns' ? 'SNS 콘텐츠 PDF' : '자기소개서 PDF';
    try {
      await deleteApplicantPdf(item.id, docType);
      setBanner({ type: 'success', message: `${item.name} 지원자의 ${label} 연결이 해제되었습니다.` });
      loadApplicants();
    } catch (err: unknown) {
      setBanner({
        type: 'error',
        message: err instanceof Error ? err.message : 'PDF 삭제에 실패했습니다.',
      });
    }
  };

  const renderPdfSlot = (item: AdminApplicantItem, docType: PdfDocType) => {
    const isSns = docType === 'sns';
    const hasFile = isSns ? item.hasSnsPdf : item.hasPdf;
    const origName = isSns ? item.snsPdfOriginalName : item.pdfOriginalName;
    const fileSize = isSns ? item.snsPdfSize : item.pdfSize;
    const key = `${item.id}:${docType}`;
    const isUploading = uploadingKey === key;

    if (!hasFile) {
      return (
        <div className="flex items-center gap-2">
          <span className="text-xs text-slate-400">미등록</span>
          <button
            type="button"
            disabled={isUploading}
            onClick={() => triggerPdfUpload(item.id, docType)}
            className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-semibold text-civic-900 bg-civic-50 border border-civic-900/20 rounded-md hover:bg-civic-100 whitespace-nowrap"
          >
            <Upload className="w-3 h-3" />
            <span>{isUploading ? '업로드·추출 중...' : 'PDF 업로드'}</span>
          </button>
        </div>
      );
    }

    return (
      <div className="space-y-1">
        <div className="flex items-center gap-1.5 text-xs font-medium text-slate-800">
          <FileText className="w-3.5 h-3.5 text-civic-900 shrink-0" />
          <span className="max-w-[175px] truncate" title={origName || ''}>
            {origName}
          </span>
          {fileSize && (
            <span className="text-slate-400 font-mono text-[11px] shrink-0">
              ({formatBytes(fileSize)})
            </span>
          )}
        </div>
        <div className="flex items-center gap-1.5 text-[11px]">
          <button
            type="button"
            onClick={() => setPreviewState({ applicant: item, docType })}
            className="inline-flex items-center gap-0.5 font-medium text-civic-900 hover:underline whitespace-nowrap"
          >
            <Eye className="w-3 h-3" />
            <span>미리보기</span>
          </button>
          <span className="text-slate-300">·</span>
          <button
            type="button"
            disabled={isUploading}
            onClick={() => triggerPdfUpload(item.id, docType)}
            className="inline-flex items-center gap-0.5 font-medium text-slate-600 hover:text-slate-900 hover:underline whitespace-nowrap"
          >
            <Upload className="w-3 h-3" />
            <span>{isUploading ? '처리 중...' : '교체'}</span>
          </button>
          <span className="text-slate-300">·</span>
          <button
            type="button"
            onClick={() => handleRemovePdf(item, docType)}
            className="font-medium text-red-600 hover:underline whitespace-nowrap"
          >
            제거
          </button>
        </div>
      </div>
    );
  };

  return (
    <div className="space-y-6">
      {/* Hidden shared PDF file input */}
      <input
        ref={fileInputRef}
        type="file"
        accept=".pdf,application/pdf"
        onChange={handlePdfFileSelected}
        className="hidden"
      />

      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4 pb-5 border-b border-slate-200">
        <div>
          <p className="text-xs text-slate-500">
            자기소개서 PDF · 포천시 SNS 콘텐츠 PDF 분리 업로드 및 PDF 기반 콘텐츠 URL 자동 추출
          </p>
          <h1 className="mt-1 text-2xl font-bold tracking-tight text-slate-900">지원자 및 제출 자료 관리</h1>
        </div>
        <button
          type="button"
          onClick={openCreateModal}
          className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-civic-900 hover:bg-civic-800 rounded-md transition-colors whitespace-nowrap shrink-0"
        >
          <Plus className="w-4 h-4" />
          <span>지원자 등록</span>
        </button>
      </div>

      {banner && (
        <div
          className={`p-3.5 rounded-lg border flex items-center justify-between gap-3 text-xs font-medium ${
            banner.type === 'success'
              ? 'bg-emerald-50 border-emerald-200 text-emerald-900'
              : 'bg-red-50 border-red-200 text-red-900'
          }`}
        >
          <div className="flex items-center gap-2">
            {banner.type === 'success' ? (
              <CheckCircle2 className="w-4 h-4 shrink-0 text-emerald-700" />
            ) : (
              <AlertCircle className="w-4 h-4 shrink-0 text-red-700" />
            )}
            <span>{banner.message}</span>
          </div>
          <button type="button" onClick={() => setBanner(null)} className="p-1 hover:opacity-70">
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {/* Search */}
      <div className="flex items-center justify-between gap-4">
        <div className="relative flex-1 max-w-md">
          <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="접수번호, 지원자 이름, PDF 파일명 검색"
            className="w-full pl-10 pr-4 py-2 text-sm bg-white border border-slate-300 rounded-lg focus:outline-none focus:border-civic-900"
          />
        </div>
        <span className="text-xs text-slate-500 font-mono tabular-nums whitespace-nowrap">
          총 {filtered.length}명 · PDF 업로드 시 콘텐츠 URL 자동 추출
        </span>
      </div>

      {/* Table */}
      <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
        {loading ? (
          <div className="py-16 flex flex-col items-center gap-2.5 text-slate-500">
            <Loader2 className="w-6 h-6 animate-spin text-civic-900" />
            <span className="text-sm">지원자 목록을 불러오는 중입니다...</span>
          </div>
        ) : filtered.length === 0 ? (
          <div className="py-16 text-center text-slate-500">
            <p className="text-sm font-medium text-slate-700">등록된 지원자가 없습니다.</p>
            <button
              type="button"
              onClick={openCreateModal}
              className="mt-3 inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-civic-900 rounded-md hover:bg-civic-800"
            >
              <Plus className="w-3.5 h-3.5" />
              <span>첫 지원자 등록하기</span>
            </button>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="bg-slate-50 border-b border-slate-200 text-xs font-semibold text-slate-600">
                  <th className="py-3 px-4 whitespace-nowrap">접수번호</th>
                  <th className="py-3 px-4 whitespace-nowrap">지원자</th>
                  <th className="py-3 px-4 whitespace-nowrap">자기소개서 PDF</th>
                  <th className="py-3 px-4 whitespace-nowrap">SNS 콘텐츠 PDF</th>
                  <th className="py-3 px-4 whitespace-nowrap">추출·등록된 SNS URL</th>
                  <th className="py-3 px-4 whitespace-nowrap">심사 상태</th>
                  <th className="py-3 px-4 text-right whitespace-nowrap">관리</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200 text-sm">
                {filtered.map((item) => (
                  <tr key={item.id} className="hover:bg-slate-50/70 align-top">
                    <td className="py-3.5 px-4 font-mono text-xs font-medium text-slate-700 tabular-nums whitespace-nowrap">
                      {item.receiptNumber}
                    </td>
                    <td className="py-3.5 px-4 whitespace-nowrap">
                      <p className="font-semibold text-slate-900">{item.name}</p>
                      {item.memo && (
                        <p className="text-xs text-slate-500 mt-0.5 max-w-[160px] truncate" title={item.memo}>
                          {item.memo}
                        </p>
                      )}
                    </td>
                    <td className="py-3.5 px-4">{renderPdfSlot(item, 'intro')}</td>
                    <td className="py-3.5 px-4">{renderPdfSlot(item, 'sns')}</td>
                    <td className="py-3.5 px-4">
                      <div className="space-y-1.5">
                        {item.snsContents.length === 0 ? (
                          <span className="text-xs text-slate-400">URL 없음</span>
                        ) : (
                          <div className="space-y-1">
                            {item.snsContents.map((s) => (
                              <div key={s.id} className="flex items-center gap-1.5 text-xs">
                                <span className="text-slate-500 shrink-0">{s.platform}</span>
                                <span className="text-slate-300">·</span>
                                <a
                                  href={s.url}
                                  target="_blank"
                                  rel="noopener noreferrer"
                                  className="inline-flex items-center gap-1 text-civic-900 hover:underline max-w-[180px] truncate"
                                  title={s.url}
                                >
                                  <span className="truncate">{s.title}</span>
                                  <ExternalLink className="w-3 h-3 shrink-0" />
                                </a>
                              </div>
                            ))}
                          </div>
                        )}
                        {(item.hasPdf || item.hasSnsPdf) && (
                          <button
                            type="button"
                            disabled={extractingId === item.id}
                            onClick={() => handleExtractUrlsRow(item)}
                            className="inline-flex items-center gap-1 text-[11px] font-semibold text-civic-900 hover:underline disabled:opacity-50 whitespace-nowrap"
                          >
                            {extractingId === item.id ? (
                              <Loader2 className="w-3 h-3 animate-spin" />
                            ) : (
                              <Link2 className="w-3 h-3" />
                            )}
                            <span>{extractingId === item.id ? 'URL 추출 중...' : 'PDF에서 URL 추출'}</span>
                          </button>
                        )}
                      </div>
                    </td>
                    <td className="py-3.5 px-4 whitespace-nowrap">
                      <div className="space-y-0.5">
                        <StatusText status={item.overallStatus} />
                        <p className="text-xs font-mono text-slate-500 tabular-nums">
                          {item.completedJudgeCount} / {item.totalRequiredJudges}명 완료
                        </p>
                      </div>
                    </td>
                    <td className="py-3.5 px-4 text-right whitespace-nowrap">
                      <div className="inline-flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => openEditModal(item)}
                          className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-md hover:bg-slate-50 whitespace-nowrap"
                        >
                          <Edit3 className="w-3.5 h-3.5" />
                          <span>수정</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => setDeleteTarget(item)}
                          className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-red-700 bg-white border border-red-200 rounded-md hover:bg-red-50 whitespace-nowrap"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                          <span>삭제</span>
                        </button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Create / Edit Applicant & Dual PDF + SNS URLs Modal */}
      {modalOpen && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4 overflow-y-auto">
          <div className="bg-white border border-slate-200 rounded-xl max-w-2xl w-full shadow-xl overflow-hidden my-8">
            <div className="px-6 py-4 border-b border-slate-200 flex items-center justify-between">
              <h2 className="text-base font-bold text-slate-900">
                {editingItem ? '지원자 정보, PDF 및 SNS URL 수정' : '신규 지원자 등록'}
              </h2>
              <button
                type="button"
                onClick={() => setModalOpen(false)}
                className="p-1 text-slate-500 hover:text-slate-900"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleSaveApplicant} className="p-6 space-y-5 max-h-[82vh] overflow-y-auto">
              {modalError && (
                <div className="p-3 rounded-lg bg-red-50 border border-red-200 text-xs text-red-800 flex items-center gap-2">
                  <AlertCircle className="w-4 h-4 shrink-0" />
                  <span>{modalError}</span>
                </div>
              )}

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                    접수번호 (고유번호) *
                  </label>
                  <input
                    type="text"
                    value={receiptNumber}
                    onChange={(e) => setReceiptNumber(e.target.value)}
                    placeholder="예: PC-2026-004"
                    required
                    className="w-full px-3 py-2 text-sm font-mono bg-white border border-slate-300 rounded-lg focus:outline-none focus:border-civic-900"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                    지원자 이름 *
                  </label>
                  <input
                    type="text"
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                    placeholder="지원자 성명"
                    required
                    className="w-full px-3 py-2 text-sm bg-white border border-slate-300 rounded-lg focus:outline-none focus:border-civic-900"
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                  비고 / 참고 메모 (선택)
                </label>
                <input
                  type="text"
                  value={memo}
                  onChange={(e) => setMemo(e.target.value)}
                  placeholder="예: 주요 활동 분야 또는 특이사항"
                  className="w-full px-3 py-2 text-sm bg-white border border-slate-300 rounded-lg focus:outline-none focus:border-civic-900"
                />
              </div>

              {/* Dual PDF Upload Section */}
              <div className="pt-3 border-t border-slate-200 space-y-3">
                <div>
                  <h3 className="text-xs font-bold text-slate-900">제출 PDF 파일 첨부 (자동 URL 추출 지원)</h3>
                  <p className="text-[11px] text-slate-500 mt-0.5">
                    자기소개서 PDF와 포천시 관련 SNS 콘텐츠 PDF를 각각 첨부하면 저장 시 PDF 내 콘텐츠 URL이 자동으로 추출·등록됩니다.
                  </p>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div className="p-3 bg-slate-50 border border-slate-200 rounded-lg space-y-2">
                    <label className="block text-xs font-semibold text-slate-800">
                      ① 자기소개서 PDF
                    </label>
                    {editingItem?.hasPdf && !pendingIntroFile && (
                      <p className="text-[11px] text-slate-600 truncate" title={editingItem.pdfOriginalName || ''}>
                        현재 파일: {editingItem.pdfOriginalName}
                      </p>
                    )}
                    <input
                      type="file"
                      accept=".pdf,application/pdf"
                      onChange={(e) => setPendingIntroFile(e.target.files?.[0] ?? null)}
                      className="block w-full text-xs text-slate-600 file:mr-2.5 file:py-1.5 file:px-3 file:rounded-md file:border file:border-slate-300 file:text-xs file:font-semibold file:bg-white file:text-slate-700 hover:file:bg-slate-100"
                    />
                  </div>

                  <div className="p-3 bg-slate-50 border border-slate-200 rounded-lg space-y-2">
                    <label className="block text-xs font-semibold text-slate-800">
                      ② 포천시 SNS 콘텐츠 PDF
                    </label>
                    {editingItem?.hasSnsPdf && !pendingSnsFile && (
                      <p className="text-[11px] text-slate-600 truncate" title={editingItem.snsPdfOriginalName || ''}>
                        현재 파일: {editingItem.snsPdfOriginalName}
                      </p>
                    )}
                    <input
                      type="file"
                      accept=".pdf,application/pdf"
                      onChange={(e) => setPendingSnsFile(e.target.files?.[0] ?? null)}
                      className="block w-full text-xs text-slate-600 file:mr-2.5 file:py-1.5 file:px-3 file:rounded-md file:border file:border-slate-300 file:text-xs file:font-semibold file:bg-white file:text-slate-700 hover:file:bg-slate-100"
                    />
                  </div>
                </div>
              </div>

              {/* Dynamic SNS URLs */}
              <div className="pt-3 border-t border-slate-200 space-y-3">
                <div className="flex items-center justify-between gap-2 flex-wrap">
                  <div>
                    <h3 className="text-xs font-bold text-slate-900">SNS 콘텐츠 URL 목록</h3>
                    <p className="text-[11px] text-slate-500 mt-0.5">
                      PDF에서 자동 추출된 URL을 수정하거나 추가 URL을 직접 등록할 수 있습니다.
                    </p>
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    {(pendingIntroFile ||
                      pendingSnsFile ||
                      (editingItem && (editingItem.hasPdf || editingItem.hasSnsPdf))) && (
                      <button
                        type="button"
                        disabled={modalExtracting}
                        onClick={handleExtractUrlsInModal}
                        className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-semibold text-slate-800 bg-white border border-slate-300 rounded-md hover:bg-slate-50 disabled:opacity-50 whitespace-nowrap"
                      >
                        {modalExtracting ? (
                          <Loader2 className="w-3.5 h-3.5 animate-spin" />
                        ) : (
                          <Link2 className="w-3.5 h-3.5" />
                        )}
                        <span>PDF에서 URL 추출</span>
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() =>
                        setSnsRows((prev) => [...prev, { title: '', platform: '네이버 블로그', url: '' }])
                      }
                      className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-semibold text-civic-900 bg-civic-50 border border-civic-900/20 rounded-md hover:bg-civic-100 whitespace-nowrap"
                    >
                      <Plus className="w-3.5 h-3.5" />
                      <span>URL 추가</span>
                    </button>
                  </div>
                </div>

                <div className="space-y-3">
                  {snsRows.map((row, idx) => (
                    <div key={idx} className="p-3 bg-slate-50 border border-slate-200 rounded-lg space-y-2.5">
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-xs font-mono font-semibold text-slate-600">
                          SNS 콘텐츠 #{idx + 1}
                        </span>
                        {snsRows.length > 1 && (
                          <button
                            type="button"
                            onClick={() => setSnsRows((prev) => prev.filter((_, i) => i !== idx))}
                            className="text-xs text-red-600 hover:underline"
                          >
                            항목 삭제
                          </button>
                        )}
                      </div>
                      <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                        <select
                          value={row.platform}
                          onChange={(e) => {
                            const val = e.target.value;
                            setSnsRows((prev) =>
                              prev.map((r, i) => (i === idx ? { ...r, platform: val } : r))
                            );
                          }}
                          className="px-2.5 py-2 text-xs bg-white border border-slate-300 rounded-md focus:outline-none focus:border-civic-900"
                        >
                          {PLATFORM_OPTIONS.map((opt) => (
                            <option key={opt} value={opt}>
                              {opt}
                            </option>
                          ))}
                        </select>
                        <input
                          type="text"
                          value={row.title}
                          onChange={(e) => {
                            const val = e.target.value;
                            setSnsRows((prev) =>
                              prev.map((r, i) => (i === idx ? { ...r, title: val } : r))
                            );
                          }}
                          placeholder="콘텐츠 제목 (예: 포천 아트밸리 후기)"
                          className="sm:col-span-2 px-3 py-2 text-xs bg-white border border-slate-300 rounded-md focus:outline-none focus:border-civic-900"
                        />
                      </div>
                      <input
                        type="url"
                        value={row.url}
                        onChange={(e) => {
                          const val = e.target.value;
                          setSnsRows((prev) =>
                            prev.map((r, i) => (i === idx ? { ...r, url: val } : r))
                          );
                        }}
                        placeholder="https://blog.naver.com/... 또는 https://www.instagram.com/..."
                        className="w-full px-3 py-2 text-xs font-mono bg-white border border-slate-300 rounded-md focus:outline-none focus:border-civic-900"
                      />
                    </div>
                  ))}
                </div>
              </div>

              <div className="pt-4 border-t border-slate-200 flex items-center justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setModalOpen(false)}
                  className="px-4 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-md hover:bg-slate-50"
                >
                  취소
                </button>
                <button
                  type="submit"
                  disabled={submitting}
                  className="px-4 py-2 text-xs font-semibold text-white bg-civic-900 hover:bg-civic-800 rounded-md disabled:opacity-50"
                >
                  {submitting ? '저장 및 URL 추출 중...' : editingItem ? '변경사항 저장' : '지원자 등록'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Dual-Document PDF Preview Modal */}
      {previewState && (
        <div className="fixed inset-0 z-50 bg-slate-900/60 flex items-center justify-center p-6">
          <div className="bg-white rounded-xl w-full max-w-5xl h-[88vh] flex flex-col overflow-hidden shadow-2xl">
            <div className="px-5 py-3 border-b border-slate-200 flex items-center justify-between gap-4">
              <div className="flex items-center gap-3 text-sm min-w-0">
                <span className="font-mono font-semibold text-civic-900 shrink-0">
                  {previewState.applicant.receiptNumber}
                </span>
                <span className="text-slate-300">/</span>
                <span className="font-bold text-slate-900 truncate">{previewState.applicant.name}</span>

                <div className="inline-flex items-center p-0.5 bg-slate-100 rounded-md ml-2 shrink-0">
                  <button
                    type="button"
                    onClick={() =>
                      setPreviewState((prev) => (prev ? { ...prev, docType: 'intro' } : null))
                    }
                    className={`px-2.5 py-1 text-xs font-medium rounded transition-colors whitespace-nowrap ${
                      previewState.docType === 'intro'
                        ? 'bg-white text-slate-900 shadow-xs font-semibold'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    자기소개서 PDF
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      setPreviewState((prev) => (prev ? { ...prev, docType: 'sns' } : null))
                    }
                    className={`px-2.5 py-1 text-xs font-medium rounded transition-colors whitespace-nowrap ${
                      previewState.docType === 'sns'
                        ? 'bg-white text-slate-900 shadow-xs font-semibold'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    SNS 콘텐츠 PDF
                  </button>
                </div>
              </div>

              <button
                type="button"
                onClick={() => setPreviewState(null)}
                className="p-1.5 text-slate-500 hover:text-slate-900 rounded-md hover:bg-slate-100 shrink-0"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="flex-1 min-h-0 p-4 bg-slate-100">
              <PdfViewer
                applicantId={previewState.applicant.id}
                docType={previewState.docType}
                hasPdf={
                  previewState.docType === 'sns'
                    ? previewState.applicant.hasSnsPdf
                    : previewState.applicant.hasPdf
                }
                pdfOriginalName={
                  previewState.docType === 'sns'
                    ? previewState.applicant.snsPdfOriginalName
                    : previewState.applicant.pdfOriginalName
                }
                emptyTitle={
                  previewState.docType === 'sns' ? 'SNS 콘텐츠 PDF 미등록' : '자기소개서 PDF 미등록'
                }
              />
            </div>
          </div>
        </div>
      )}

      {/* Delete Confirmation Modal */}
      {deleteTarget && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
          <div className="bg-white border border-slate-200 rounded-xl max-w-md w-full p-6 shadow-xl">
            <h3 className="text-base font-bold text-slate-900">지원자 삭제 확인</h3>
            <p className="mt-2 text-sm text-slate-600 leading-relaxed">
              <span className="font-semibold text-slate-900">
                {deleteTarget.receiptNumber} · {deleteTarget.name}
              </span>{' '}
              지원자를 삭제하면 연결된 자기소개서·SNS 콘텐츠 PDF 파일, SNS URL, 모든 심사위원의 평가 데이터가 함께 삭제됩니다. 계속하시겠습니까?
            </p>
            <div className="mt-6 flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => setDeleteTarget(null)}
                className="px-4 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-md hover:bg-slate-50"
              >
                취소
              </button>
              <button
                type="button"
                onClick={handleDeleteApplicant}
                className="px-4 py-2 text-xs font-semibold text-white bg-red-600 hover:bg-red-700 rounded-md"
              >
                지원자 삭제
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
