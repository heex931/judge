import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Download,
  History,
  Table2,
  Search,
  Edit3,
  X,
  Loader2,
  AlertCircle,
  CheckCircle2,
  FileSpreadsheet,
  Upload,
  FileText,
  RotateCcw,
  Columns3,
} from 'lucide-react';
import {
  adminUpdateEvaluation,
  downloadResultsExcel,
  fetchAdminHistory,
  fetchAdminResults,
  saveObjectiveScoreSheet,
  upsertObjectiveScoreEntry,
} from '../lib/api';
import { parseObjectiveScorePdf } from '../lib/objectivePdfParser';
import {
  DEFAULT_OBJECTIVE_PDF_URL,
  DEFAULT_OBJECTIVE_SCORES,
  DEFAULT_OBJECTIVE_SOURCE_NAME,
  normalizeApplicantNameKey,
} from '../lib/defaultObjectiveScores';
import type {
  AdminResultRow,
  EvaluationHistoryItem,
  JudgeScoreCell,
  ObjectiveScoreEntry,
  ObjectiveScoreSheetMeta,
} from '../types';

interface ScoreEditTarget {
  applicantId: number;
  receiptNumber: string;
  applicantName: string;
  cell: JudgeScoreCell;
}

interface ObjectiveEditTarget {
  seq?: number;
  name: string;
  receiptNumber?: string;
  regionScore: number;
  careerScore: number;
  channelScore: number;
  subscriberScore: number;
  excellentBonus: number;
}

interface PendingPdfImport {
  fileName: string;
  entries: ObjectiveScoreEntry[];
  matchedCount: number;
}

function computeInterimScores(row: AdminResultRow | undefined, objectiveTotal: number | null) {
  if (!row) {
    return {
      partialSubjAvg: null,
      partialCombined: null,
      partialMotivationAvg: null,
      partialContentAvg: null,
    };
  }
  const completedCells = row.judgeScores.filter(
    (c) => c.status === 'completed' && c.totalScore !== null
  );
  if (completedCells.length === 0) {
    return {
      partialSubjAvg: null,
      partialCombined: null,
      partialMotivationAvg: null,
      partialContentAvg: null,
    };
  }
  const sumTotal = completedCells.reduce((acc, c) => acc + (c.totalScore ?? 0), 0);
  const sumMot = completedCells.reduce((acc, c) => acc + (c.motivationScore ?? 0), 0);
  const sumCon = completedCells.reduce((acc, c) => acc + (c.contentScore ?? 0), 0);
  const partialSubjAvg = Math.round((sumTotal / completedCells.length) * 10) / 10;
  const partialMotivationAvg = Math.round((sumMot / completedCells.length) * 10) / 10;
  const partialContentAvg = Math.round((sumCon / completedCells.length) * 10) / 10;
  const partialCombined =
    objectiveTotal !== null ? Math.round((objectiveTotal + partialSubjAvg) * 10) / 10 : null;
  return {
    partialSubjAvg,
    partialCombined,
    partialMotivationAvg,
    partialContentAvg,
  };
}

export function AdminResultsView() {
  const [activeSubTab, setActiveSubTab] = useState<'results' | 'objective' | 'history'>('results');
  const [rankMode, setRankMode] = useState<'combined' | 'subjective'>('combined');
  const [showObjectiveBreakdown, setShowObjectiveBreakdown] = useState(false);

  const [judges, setJudges] = useState<Array<{ id: number; username: string; name: string; judgeOrder: number }>>([]);
  const [rows, setRows] = useState<AdminResultRow[]>([]);
  const [objectiveMeta, setObjectiveMeta] = useState<ObjectiveScoreSheetMeta>({
    sourceName: DEFAULT_OBJECTIVE_SOURCE_NAME,
    updatedAt: null,
    count: DEFAULT_OBJECTIVE_SCORES.length,
  });
  const [objectiveEntries, setObjectiveEntries] = useState<ObjectiveScoreEntry[]>(DEFAULT_OBJECTIVE_SCORES);
  const [history, setHistory] = useState<EvaluationHistoryItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [exporting, setExporting] = useState(false);
  const [search, setSearch] = useState('');
  const [completionFilter, setCompletionFilter] = useState<'all' | 'completed' | 'incomplete'>('all');
  const [objectiveMatchFilter, setObjectiveMatchFilter] = useState<'all' | 'matched' | 'unmatched'>('all');
  const [banner, setBanner] = useState<{ type: 'success' | 'error'; message: string } | null>(null);

  // PDF upload & preview
  const pdfInputRef = useRef<HTMLInputElement | null>(null);
  const [parsingPdf, setParsingPdf] = useState(false);
  const [pendingImport, setPendingImport] = useState<PendingPdfImport | null>(null);
  const [savingSheet, setSavingSheet] = useState(false);
  const [pdfPreviewModalOpen, setPdfPreviewModalOpen] = useState(false);

  // Admin subjective score edit modal
  const [editTarget, setEditTarget] = useState<ScoreEditTarget | null>(null);
  const [editContent, setEditContent] = useState('');
  const [editMotivation, setEditMotivation] = useState('');
  const [editReason, setEditReason] = useState('');
  const [editError, setEditError] = useState<string | null>(null);
  const [savingEdit, setSavingEdit] = useState(false);

  // Admin objective score edit modal
  const [objEditTarget, setObjEditTarget] = useState<ObjectiveEditTarget | null>(null);
  const [objRegion, setObjRegion] = useState('0');
  const [objCareer, setObjCareer] = useState('0');
  const [objChannel, setObjChannel] = useState('0');
  const [objSubscriber, setObjSubscriber] = useState('0');
  const [objBonus, setObjBonus] = useState('0');
  const [objEditError, setObjEditError] = useState<string | null>(null);
  const [savingObjEdit, setSavingObjEdit] = useState(false);

  const loadData = useCallback(() => {
    setLoading(true);
    Promise.all([fetchAdminResults(), fetchAdminHistory()])
      .then(([resMatrix, resHistory]) => {
        setJudges(resMatrix.judges);
        setRows(resMatrix.rows);
        if (resMatrix.objectiveSheet) {
          setObjectiveMeta(resMatrix.objectiveSheet.meta);
          setObjectiveEntries(resMatrix.objectiveSheet.entries);
        }
        setHistory(resHistory.history);
        setLoading(false);
      })
      .catch((err: unknown) => {
        setBanner({
          type: 'error',
          message: err instanceof Error ? err.message : '심사 결과를 불러오지 못했습니다.',
        });
        setLoading(false);
      });
  }, []);

  useEffect(() => {
    loadData();
  }, [loadData]);

  // Lookup map from normalized applicant name to AdminResultRow for cross-referencing the 102-person objective table
  const resultByNameMap = useMemo(() => {
    const map = new Map<string, AdminResultRow>();
    for (const r of rows) {
      map.set(normalizeApplicantNameKey(r.applicantName), r);
    }
    return map;
  }, [rows]);

  // Sort rows dynamically according to chosen ranking mode (100pt combined vs 50pt subjective)
  const displayedRows = useMemo(() => {
    const q = search.trim().toLowerCase();
    const filtered = rows.filter((r) => {
      if (completionFilter === 'completed' && !r.allCompleted) return false;
      if (completionFilter === 'incomplete' && r.allCompleted) return false;
      if (!q) return true;
      return (
        r.applicantName.toLowerCase().includes(q) ||
        r.receiptNumber.toLowerCase().includes(q)
      );
    });

    return [...filtered].sort((a, b) => {
      const rankA = rankMode === 'combined' ? a.combinedRank : a.subjectiveRank;
      const rankB = rankMode === 'combined' ? b.combinedRank : b.subjectiveRank;
      if (rankA !== null && rankB !== null) {
        if (rankA !== rankB) return rankA - rankB;
        return a.receiptNumber.localeCompare(b.receiptNumber);
      }
      if (rankA !== null) return -1;
      if (rankB !== null) return 1;

      if (rankMode === 'combined') {
        const objA = a.objectiveScore?.objectiveTotal ?? -1;
        const objB = b.objectiveScore?.objectiveTotal ?? -1;
        if (objA !== objB) return objB - objA;
      }
      return a.receiptNumber.localeCompare(b.receiptNumber);
    });
  }, [rows, search, completionFilter, rankMode]);

  const filteredObjectiveEntries = useMemo(() => {
    const q = search.trim().toLowerCase();
    return objectiveEntries.filter((entry) => {
      const matched = resultByNameMap.has(normalizeApplicantNameKey(entry.name));
      if (objectiveMatchFilter === 'matched' && !matched) return false;
      if (objectiveMatchFilter === 'unmatched' && matched) return false;
      if (!q) return true;
      return (
        entry.name.toLowerCase().includes(q) ||
        String(entry.seq).includes(q)
      );
    });
  }, [objectiveEntries, search, objectiveMatchFilter, resultByNameMap]);

  const filteredHistory = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return history;
    return history.filter(
      (h) =>
        h.applicantName.toLowerCase().includes(q) ||
        h.receiptNumber.toLowerCase().includes(q) ||
        h.judgeName.toLowerCase().includes(q) ||
        h.changedByName.toLowerCase().includes(q) ||
        h.changeReason.toLowerCase().includes(q)
    );
  }, [history, search]);

  const completedTotal = useMemo(() => rows.filter((r) => r.allCompleted).length, [rows]);
  const matchedObjectiveTotal = useMemo(
    () => rows.filter((r) => r.objectiveScore !== null).length,
    [rows]
  );
  const combinedReadyTotal = useMemo(
    () => rows.filter((r) => r.combinedTotal !== null).length,
    [rows]
  );
  const objectiveSheetMatchedCount = useMemo(
    () => objectiveEntries.filter((e) => resultByNameMap.has(normalizeApplicantNameKey(e.name))).length,
    [objectiveEntries, resultByNameMap]
  );

  const handleExcelDownload = async () => {
    setBanner(null);
    setExporting(true);
    try {
      await downloadResultsExcel();
      setBanner({
        type: 'success',
        message: '객관적·주관적 통합 심사 결과(100점 만점) 엑셀 파일(.xlsx)을 내려받았습니다.',
      });
    } catch (err: unknown) {
      setBanner({
        type: 'error',
        message: err instanceof Error ? err.message : '엑셀 다운로드에 실패했습니다.',
      });
    } finally {
      setExporting(false);
    }
  };

  const handlePdfUploadClick = () => {
    setBanner(null);
    if (pdfInputRef.current) {
      pdfInputRef.current.value = '';
      pdfInputRef.current.click();
    }
  };

  const handleObjectivePdfSelected = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setBanner(null);

    if (!file.name.toLowerCase().endsWith('.pdf') && file.type !== 'application/pdf') {
      setBanner({ type: 'error', message: '객관적 평가 배점표 PDF 파일(.pdf)만 업로드할 수 있습니다.' });
      return;
    }

    setParsingPdf(true);
    try {
      const buf = await file.arrayBuffer();
      const parsed = await parseObjectiveScorePdf(buf);
      if (parsed.length === 0) {
        setBanner({
          type: 'error',
          message:
            'PDF에서 객관적 평가 점수 표(연번·이름·①~④ 항목)를 찾지 못했습니다. 텍스트가 포함된 배점표 PDF인지 확인해 주세요.',
        });
        return;
      }

      const applicantNameKeys = new Set(rows.map((r) => normalizeApplicantNameKey(r.applicantName)));
      const matchedCount = parsed.filter((entry) =>
        applicantNameKeys.has(normalizeApplicantNameKey(entry.name))
      ).length;

      setPendingImport({
        fileName: file.name,
        entries: parsed,
        matchedCount,
      });
    } catch (err: unknown) {
      setBanner({
        type: 'error',
        message: err instanceof Error ? err.message : 'PDF 분석 중 오류가 발생했습니다.',
      });
    } finally {
      setParsingPdf(false);
    }
  };

  const handleConfirmPdfImport = async () => {
    if (!pendingImport) return;
    setSavingSheet(true);
    setBanner(null);
    try {
      const res = await saveObjectiveScoreSheet({
        sourceName: pendingImport.fileName,
        entries: pendingImport.entries,
      });
      setObjectiveMeta(res.objectiveSheet.meta);
      setObjectiveEntries(res.objectiveSheet.entries);
      setPendingImport(null);
      setBanner({
        type: 'success',
        message: `${res.objectiveSheet.meta.sourceName}에서 ${res.objectiveSheet.entries.length}명의 객관적 평가 점수를 반영했습니다.`,
      });
      loadData();
    } catch (err: unknown) {
      setBanner({
        type: 'error',
        message: err instanceof Error ? err.message : '객관적 평가 배점표 저장에 실패했습니다.',
      });
    } finally {
      setSavingSheet(false);
    }
  };

  const handleRestoreDefaultSheet = async () => {
    setSavingSheet(true);
    setBanner(null);
    try {
      const res = await saveObjectiveScoreSheet({
        sourceName: DEFAULT_OBJECTIVE_SOURCE_NAME,
        entries: DEFAULT_OBJECTIVE_SCORES,
      });
      setObjectiveMeta(res.objectiveSheet.meta);
      setObjectiveEntries(res.objectiveSheet.entries);
      setBanner({
        type: 'success',
        message: `제10기 기본 객관적 평가 배점표(${res.objectiveSheet.entries.length}명)로 복원했습니다.`,
      });
      loadData();
    } catch (err: unknown) {
      setBanner({
        type: 'error',
        message: err instanceof Error ? err.message : '기본 배점표 복원에 실패했습니다.',
      });
    } finally {
      setSavingSheet(false);
    }
  };

  const openScoreEdit = (row: AdminResultRow, cell: JudgeScoreCell) => {
    setEditTarget({
      applicantId: row.applicantId,
      receiptNumber: row.receiptNumber,
      applicantName: row.applicantName,
      cell,
    });
    setEditContent(cell.contentScore !== null ? String(cell.contentScore) : '');
    setEditMotivation(cell.motivationScore !== null ? String(cell.motivationScore) : '');
    setEditReason('');
    setEditError(null);
  };

  const openObjectiveEdit = (target: ObjectiveEditTarget) => {
    setObjEditTarget(target);
    setObjRegion(String(target.regionScore));
    setObjCareer(String(target.careerScore));
    setObjChannel(String(target.channelScore));
    setObjSubscriber(String(target.subscriberScore));
    setObjBonus(String(target.excellentBonus));
    setObjEditError(null);
  };

  const handleSaveObjectiveEdit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!objEditTarget) return;
    setObjEditError(null);

    const r = Number(objRegion);
    const c = Number(objCareer);
    const ch = Number(objChannel);
    const s = Number(objSubscriber);
    const b = Number(objBonus);

    if (!/^\d+$/.test(objRegion) || r < 0 || r > 10) {
      setObjEditError('① 지역성 점수는 0~10 사이의 정수로 입력해 주세요.');
      return;
    }
    if (!/^\d+$/.test(objCareer) || c < 0 || c > 10) {
      setObjEditError('② 활동경력 점수는 0~10 사이의 정수로 입력해 주세요.');
      return;
    }
    if (!/^\d+$/.test(objChannel) || ch < 0 || ch > 10) {
      setObjEditError('③ SNS 운영채널 수 점수는 0~10 사이의 정수로 입력해 주세요.');
      return;
    }
    if (!/^\d+$/.test(objSubscriber) || s < 0 || s > 15) {
      setObjEditError('④ SNS 구독자 수 점수는 0~15 사이의 정수로 입력해 주세요.');
      return;
    }
    if (!/^\d+$/.test(objBonus) || b < 0 || b > 5) {
      setObjEditError('⑤ 2026년 포천시 SNS 우수 서포터즈 점수는 0~5 사이의 정수로 입력해 주세요.');
      return;
    }

    setSavingObjEdit(true);
    try {
      await upsertObjectiveScoreEntry({
        seq: objEditTarget.seq,
        name: objEditTarget.name,
        regionScore: r,
        careerScore: c,
        channelScore: ch,
        subscriberScore: s,
        excellentBonus: b,
      });
      setObjEditTarget(null);
      setBanner({
        type: 'success',
        message: `${objEditTarget.name} 지원자의 객관적 평가 점수(합계 ${r + c + ch + s + b}점)가 저장되었습니다.`,
      });
      loadData();
    } catch (err: unknown) {
      setObjEditError(err instanceof Error ? err.message : '객관적 평가 점수 저장에 실패했습니다.');
    } finally {
      setSavingObjEdit(false);
    }
  };

  const handleSaveAdminEdit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editTarget) return;
    setEditError(null);

    const cNum = Number(editContent);
    const mNum = Number(editMotivation);
    if (!/^\d+$/.test(editContent) || cNum < 0 || cNum > 30) {
      setEditError('콘텐츠 제작 능력 점수는 0~30 사이의 정수로 입력해 주세요.');
      return;
    }
    if (!/^\d+$/.test(editMotivation) || mNum < 0 || mNum > 20) {
      setEditError('지원동기 및 활동계획 점수는 0~20 사이의 정수로 입력해 주세요.');
      return;
    }
    if (!editReason.trim()) {
      setEditError('관리자 점수 수정 사유를 반드시 입력해 주세요. (변경 이력 기록 필수)');
      return;
    }

    setSavingEdit(true);
    try {
      await adminUpdateEvaluation({
        applicantId: editTarget.applicantId,
        judgeId: editTarget.cell.judgeId,
        contentScore: cNum,
        motivationScore: mNum,
        changeReason: editReason.trim(),
      });
      setEditTarget(null);
      setBanner({
        type: 'success',
        message: `${editTarget.applicantName} 지원자의 ${editTarget.cell.judgeName} 점수가 수정되었으며 변경 이력이 기록되었습니다.`,
      });
      loadData();
    } catch (err: unknown) {
      setEditError(err instanceof Error ? err.message : '점수 수정에 실패했습니다.');
    } finally {
      setSavingEdit(false);
    }
  };

  const liveObjEditSum =
    (Number(objRegion) || 0) +
    (Number(objCareer) || 0) +
    (Number(objChannel) || 0) +
    (Number(objSubscriber) || 0) +
    (Number(objBonus) || 0);

  return (
    <div className="space-y-6">
      {/* Hidden Objective PDF File Input */}
      <input
        ref={pdfInputRef}
        type="file"
        accept=".pdf,application/pdf"
        onChange={handleObjectivePdfSelected}
        className="hidden"
      />

      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4 pb-5 border-b border-slate-200">
        <div>
          <p className="text-xs text-slate-500">
            객관적 평가(50점) + 주관적 5인 산술평균(50점) = 100점 통합 순위 산정 · 동점자 공동 순위
          </p>
          <h1 className="mt-1 text-2xl font-bold tracking-tight text-slate-900">심사 결과 및 최종 순위</h1>
        </div>
        <div className="flex items-center gap-2 shrink-0">
          <button
            type="button"
            disabled={parsingPdf}
            onClick={handlePdfUploadClick}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-slate-800 bg-white hover:bg-slate-50 border border-slate-300 disabled:opacity-45 rounded-md transition-colors whitespace-nowrap shrink-0"
          >
            {parsingPdf ? <Loader2 className="w-4 h-4 animate-spin" /> : <Upload className="w-4 h-4" />}
            <span>객관적 평가 PDF 업로드</span>
          </button>
          <button
            type="button"
            disabled={exporting || rows.length === 0}
            onClick={handleExcelDownload}
            className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-civic-900 hover:bg-civic-800 disabled:opacity-45 rounded-md transition-colors whitespace-nowrap shrink-0"
          >
            {exporting ? <Loader2 className="w-4 h-4 animate-spin" /> : <Download className="w-4 h-4" />}
            <span>엑셀 다운로드 (.xlsx)</span>
          </button>
        </div>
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

      {/* Sub-navigation & Controls */}
      <div className="flex flex-col xl:flex-row xl:items-center justify-between gap-3">
        <div className="flex items-center gap-2.5 flex-wrap">
          <div className="inline-flex items-center p-1 bg-slate-200/70 rounded-lg">
            <button
              type="button"
              onClick={() => setActiveSubTab('results')}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
                activeSubTab === 'results'
                  ? 'bg-white text-slate-900 shadow-xs font-semibold'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <Table2 className="w-3.5 h-3.5" />
              <span>종합 결과 및 순위 ({rows.length})</span>
            </button>
            <button
              type="button"
              onClick={() => setActiveSubTab('objective')}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
                activeSubTab === 'objective'
                  ? 'bg-white text-slate-900 shadow-xs font-semibold'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <FileSpreadsheet className="w-3.5 h-3.5" />
              <span>객관적 배점표 ({objectiveEntries.length})</span>
            </button>
            <button
              type="button"
              onClick={() => setActiveSubTab('history')}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
                activeSubTab === 'history'
                  ? 'bg-white text-slate-900 shadow-xs font-semibold'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <History className="w-3.5 h-3.5" />
              <span>평가 수정 이력 ({history.length})</span>
            </button>
          </div>

          {activeSubTab === 'results' && (
            <>
              <div className="inline-flex items-center p-1 bg-slate-200/70 rounded-lg">
                <button
                  type="button"
                  onClick={() => setRankMode('combined')}
                  className={`px-2.5 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
                    rankMode === 'combined'
                      ? 'bg-white text-civic-950 shadow-xs font-semibold'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  종합 100점 기준
                </button>
                <button
                  type="button"
                  onClick={() => setRankMode('subjective')}
                  className={`px-2.5 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
                    rankMode === 'subjective'
                      ? 'bg-white text-slate-900 shadow-xs font-semibold'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  주관적 50점 기준
                </button>
              </div>

              <div className="inline-flex items-center p-1 bg-slate-200/70 rounded-lg">
                {(
                  [
                    ['all', `전체 (${rows.length})`],
                    ['completed', `5인 완료 (${completedTotal})`],
                    ['incomplete', `미완료 (${rows.length - completedTotal})`],
                  ] as const
                ).map(([key, label]) => (
                  <button
                    key={key}
                    type="button"
                    onClick={() => setCompletionFilter(key)}
                    className={`px-2.5 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
                      completionFilter === key
                        ? 'bg-white text-slate-900 shadow-xs font-semibold'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    {label}
                  </button>
                ))}
              </div>
            </>
          )}

          {activeSubTab === 'objective' && (
            <div className="inline-flex items-center p-1 bg-slate-200/70 rounded-lg">
              {(
                [
                  ['all', `전체 (${objectiveEntries.length})`],
                  ['matched', `등록 지원자 매칭 (${objectiveSheetMatchedCount})`],
                  ['unmatched', `미등록 (${objectiveEntries.length - objectiveSheetMatchedCount})`],
                ] as const
              ).map(([key, label]) => (
                <button
                  key={key}
                  type="button"
                  onClick={() => setObjectiveMatchFilter(key)}
                  className={`px-2.5 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
                    objectiveMatchFilter === key
                      ? 'bg-white text-slate-900 shadow-xs font-semibold'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>
          )}
        </div>

        <div className="relative w-full xl:w-64">
          <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder={
              activeSubTab === 'results'
                ? '접수번호 또는 지원자 이름 검색'
                : activeSubTab === 'objective'
                ? '연번 또는 이름 검색'
                : '지원자, 평가자, 수정 사유 검색'
            }
            className="w-full pl-9 pr-3 py-1.5 text-xs bg-white border border-slate-300 rounded-lg focus:outline-none focus:border-civic-900"
          />
        </div>
      </div>

      {/* Main Content */}
      {loading ? (
        <div className="bg-white border border-slate-200 rounded-lg py-16 flex flex-col items-center gap-2.5 text-slate-500">
          <Loader2 className="w-6 h-6 animate-spin text-civic-900" />
          <span className="text-sm">심사 집계 데이터를 불러오는 중입니다...</span>
        </div>
      ) : activeSubTab === 'results' ? (
        <div className="space-y-3">
          {/* Quiet Metadata Strip + Breakdown Toggle */}
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs text-slate-500">
            <div className="flex items-center flex-wrap gap-x-2 gap-y-1">
              <span>
                연동 객관적 배점표:{' '}
                <strong className="font-semibold text-slate-700">{objectiveMeta.sourceName}</strong> (
                <span className="font-mono tabular-nums">{objectiveMeta.count}</span>명)
              </span>
              <span aria-hidden="true">·</span>
              <span className="tabular-nums">
                객관적 매칭 <strong className="font-mono text-slate-700">{matchedObjectiveTotal}/{rows.length}</strong>명
              </span>
              <span aria-hidden="true">·</span>
              <span className="tabular-nums">
                100점 최종 산정 <strong className="font-mono text-civic-900">{combinedReadyTotal}/{rows.length}</strong>명
              </span>
            </div>

            <div className="flex items-center gap-3 shrink-0">
              <button
                type="button"
                onClick={() => setShowObjectiveBreakdown((v) => !v)}
                className="inline-flex items-center gap-1 text-xs font-medium text-slate-700 hover:text-civic-900 whitespace-nowrap"
              >
                <Columns3 className="w-3.5 h-3.5" />
                <span>{showObjectiveBreakdown ? '객관적 세부(①~⑤) 접기' : '객관적 세부(①~⑤) 펼치기'}</span>
              </button>
              <span className="text-slate-300" aria-hidden="true">|</span>
              <button
                type="button"
                onClick={() => setPdfPreviewModalOpen(true)}
                className="inline-flex items-center gap-1 text-xs font-medium text-civic-900 hover:underline whitespace-nowrap"
              >
                <FileText className="w-3.5 h-3.5" />
                <span>배점표 PDF 원본</span>
              </button>
            </div>
          </div>

          <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
            {displayedRows.length === 0 ? (
              <div className="py-16 text-center text-sm text-slate-500">
                표시할 심사 결과 데이터가 없습니다.
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse">
                  <thead>
                    <tr className="bg-slate-50 border-b border-slate-200 text-xs font-semibold text-slate-600">
                      <th className="py-3 px-3 text-center whitespace-nowrap">
                        {rankMode === 'combined' ? '최종 순위' : '주관적 순위'}
                        <div className="text-[10px] font-normal text-slate-400">
                          {rankMode === 'combined' ? '(100점)' : '(50점)'}
                        </div>
                      </th>
                      <th className="py-3 px-3 whitespace-nowrap">접수번호</th>
                      <th className="py-3 px-3 whitespace-nowrap">지원자</th>
                      {showObjectiveBreakdown && (
                        <>
                          <th className="py-3 px-2.5 text-right whitespace-nowrap bg-amber-50/40">
                            ①지역성
                            <div className="text-[10px] font-normal text-slate-400">(10)</div>
                          </th>
                          <th className="py-3 px-2.5 text-right whitespace-nowrap bg-amber-50/40">
                            ②경력
                            <div className="text-[10px] font-normal text-slate-400">(10)</div>
                          </th>
                          <th className="py-3 px-2.5 text-right whitespace-nowrap bg-amber-50/40">
                            ③채널
                            <div className="text-[10px] font-normal text-slate-400">(10)</div>
                          </th>
                          <th className="py-3 px-2.5 text-right whitespace-nowrap bg-amber-50/40">
                            ④구독자
                            <div className="text-[10px] font-normal text-slate-400">(15)</div>
                          </th>
                          <th className="py-3 px-2.5 text-right whitespace-nowrap bg-amber-50/40">
                            ⑤우수
                            <div className="text-[10px] font-normal text-slate-400">(5)</div>
                          </th>
                        </>
                      )}
                      <th className="py-3 px-3 text-right whitespace-nowrap bg-amber-50/70 text-slate-800">
                        객관적 평가
                        <div className="text-[10px] font-normal text-slate-500">(50점)</div>
                      </th>
                      {[0, 1, 2, 3, 4].map((idx) => (
                        <th key={idx} className="py-3 px-2.5 text-right whitespace-nowrap">
                          <div>평가자 {idx + 1}</div>
                          {judges[idx] && (
                            <div className="text-[11px] font-normal text-slate-400">
                              {judges[idx].name}
                            </div>
                          )}
                        </th>
                      ))}
                      <th className="py-3 px-2.5 text-right whitespace-nowrap bg-slate-100/70">
                        ⑥자기소개서
                        <div className="text-[10px] font-normal text-slate-400">(20점)</div>
                      </th>
                      <th className="py-3 px-2.5 text-right whitespace-nowrap bg-slate-100/70">
                        ⑦콘텐츠
                        <div className="text-[10px] font-normal text-slate-400">(30점)</div>
                      </th>
                      <th className="py-3 px-3 text-right whitespace-nowrap bg-slate-100 text-slate-900">
                        주관적 평균
                        <div className="text-[10px] font-normal text-slate-500">(50점)</div>
                      </th>
                      <th className="py-3 px-3 text-right whitespace-nowrap bg-civic-50 text-civic-950">
                        최종 합계
                        <div className="text-[10px] font-normal text-civic-700">(100점)</div>
                      </th>
                      <th className="py-3 px-3 text-right whitespace-nowrap">완료 여부</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200 text-sm">
                    {displayedRows.map((row) => {
                      const activeRank = rankMode === 'combined' ? row.combinedRank : row.subjectiveRank;
                      const activeTied = rankMode === 'combined' ? row.combinedIsTied : row.subjectiveIsTied;
                      const obj = row.objectiveScore;
                      const interim = !row.allCompleted
                        ? computeInterimScores(row, obj?.objectiveTotal ?? null)
                        : null;

                      return (
                        <tr key={row.applicantId} className="hover:bg-slate-50/70">
                          <td className="py-3 px-3 text-center font-mono text-xs font-bold tabular-nums whitespace-nowrap">
                            {activeRank !== null ? (
                              <span className={activeRank <= 3 ? 'text-civic-900' : 'text-slate-800'}>
                                {activeTied ? `공동 ${activeRank}위` : `${activeRank}위`}
                              </span>
                            ) : (
                              <span className="text-slate-400 font-normal">-</span>
                            )}
                          </td>
                          <td className="py-3 px-3 font-mono text-xs text-slate-600 tabular-nums whitespace-nowrap">
                            {row.receiptNumber}
                          </td>
                          <td className="py-3 px-3 font-semibold text-slate-900 whitespace-nowrap">
                            {row.applicantName}
                          </td>

                          {showObjectiveBreakdown && (
                            <>
                              <td className="py-3 px-2.5 text-right font-mono text-xs tabular-nums text-slate-700 bg-amber-50/20 whitespace-nowrap">
                                {obj ? obj.regionScore : '-'}
                              </td>
                              <td className="py-3 px-2.5 text-right font-mono text-xs tabular-nums text-slate-700 bg-amber-50/20 whitespace-nowrap">
                                {obj ? obj.careerScore : '-'}
                              </td>
                              <td className="py-3 px-2.5 text-right font-mono text-xs tabular-nums text-slate-700 bg-amber-50/20 whitespace-nowrap">
                                {obj ? obj.channelScore : '-'}
                              </td>
                              <td className="py-3 px-2.5 text-right font-mono text-xs tabular-nums text-slate-700 bg-amber-50/20 whitespace-nowrap">
                                {obj ? obj.subscriberScore : '-'}
                              </td>
                              <td className="py-3 px-2.5 text-right font-mono text-xs tabular-nums text-slate-700 bg-amber-50/20 whitespace-nowrap">
                                {obj ? (obj.excellentBonus > 0 ? `+${obj.excellentBonus}` : '0') : '-'}
                              </td>
                            </>
                          )}

                          <td className="py-3 px-3 text-right bg-amber-50/40 whitespace-nowrap">
                            <button
                              type="button"
                              onClick={() =>
                                openObjectiveEdit(
                                  obj
                                    ? {
                                        seq: obj.seq,
                                        name: obj.name,
                                        receiptNumber: row.receiptNumber,
                                        regionScore: obj.regionScore,
                                        careerScore: obj.careerScore,
                                        channelScore: obj.channelScore,
                                        subscriberScore: obj.subscriberScore,
                                        excellentBonus: obj.excellentBonus,
                                      }
                                    : {
                                        name: row.applicantName,
                                        receiptNumber: row.receiptNumber,
                                        regionScore: 0,
                                        careerScore: 0,
                                        channelScore: 0,
                                        subscriberScore: 0,
                                        excellentBonus: 0,
                                      }
                                )
                              }
                              title="클릭하여 객관적 평가 ①~⑤ 항목 확인 및 수정"
                              className="group inline-flex flex-col items-end hover:bg-amber-100/60 px-2 py-1 rounded transition-colors"
                            >
                              {obj ? (
                                <>
                                  <span className="font-mono text-xs font-bold text-slate-900 tabular-nums flex items-center gap-1">
                                    {obj.objectiveTotal}점
                                    <Edit3 className="w-2.5 h-2.5 opacity-0 group-hover:opacity-70 text-civic-900" />
                                  </span>
                                  <span className="text-[10px] font-mono text-slate-500 tabular-nums">
                                    {obj.regionScore}+{obj.careerScore}+{obj.channelScore}+{obj.subscriberScore}
                                    {obj.excellentBonus > 0 ? `+${obj.excellentBonus}` : ''}
                                  </span>
                                </>
                              ) : (
                                <span className="font-mono text-xs text-amber-700 font-medium flex items-center gap-1">
                                  미매칭 · 입력
                                  <Edit3 className="w-2.5 h-2.5 opacity-70" />
                                </span>
                              )}
                            </button>
                          </td>

                          {[0, 1, 2, 3, 4].map((idx) => {
                            const cell = row.judgeScores[idx];
                            if (!cell) {
                              return (
                                <td
                                  key={idx}
                                  className="py-3 px-2.5 text-right font-mono text-xs text-slate-300 whitespace-nowrap"
                                >
                                  미배정
                                </td>
                              );
                            }
                            return (
                              <td key={cell.judgeId} className="py-3 px-2.5 text-right whitespace-nowrap">
                                <button
                                  type="button"
                                  onClick={() => openScoreEdit(row, cell)}
                                  title="클릭하여 항목별 점수 확인 및 관리자 수정"
                                  className="group inline-flex flex-col items-end hover:bg-civic-50 px-2 py-1 rounded transition-colors"
                                >
                                  <span
                                    className={`font-mono text-xs tabular-nums flex items-center gap-1 ${
                                      cell.status === 'completed'
                                        ? 'font-semibold text-slate-900'
                                        : cell.status === 'in_progress'
                                        ? 'text-amber-700 font-medium'
                                        : 'text-slate-400'
                                    }`}
                                  >
                                    {cell.status === 'completed' && cell.totalScore !== null
                                      ? `${cell.totalScore}점`
                                      : cell.status === 'in_progress'
                                      ? '심사 중'
                                      : '미심사'}
                                    <Edit3 className="w-2.5 h-2.5 opacity-0 group-hover:opacity-70 text-civic-900" />
                                  </span>
                                  {cell.status === 'completed' &&
                                    cell.contentScore !== null &&
                                    cell.motivationScore !== null && (
                                      <span className="text-[10px] font-mono text-slate-400 tabular-nums">
                                        {cell.contentScore}+{cell.motivationScore}
                                      </span>
                                    )}
                                </button>
                              </td>
                            );
                          })}

                          <td className="py-3 px-2.5 text-right font-mono text-xs text-slate-700 tabular-nums bg-slate-50/70 whitespace-nowrap">
                            {row.motivationAverage !== null ? (
                              row.motivationAverage.toFixed(1)
                            ) : interim && interim.partialMotivationAvg !== null ? (
                              <span
                                className="text-slate-400"
                                title={`현재 완료된 ${row.completedCount}명 심사위원 기준 임시 평균`}
                              >
                                {interim.partialMotivationAvg.toFixed(1)}
                              </span>
                            ) : (
                              '-'
                            )}
                          </td>
                          <td className="py-3 px-2.5 text-right font-mono text-xs text-slate-700 tabular-nums bg-slate-50/70 whitespace-nowrap">
                            {row.contentAverage !== null ? (
                              row.contentAverage.toFixed(1)
                            ) : interim && interim.partialContentAvg !== null ? (
                              <span
                                className="text-slate-400"
                                title={`현재 완료된 ${row.completedCount}명 심사위원 기준 임시 평균`}
                              >
                                {interim.partialContentAvg.toFixed(1)}
                              </span>
                            ) : (
                              '-'
                            )}
                          </td>
                          <td className="py-3 px-3 text-right font-mono text-xs font-semibold text-slate-900 tabular-nums bg-slate-100/60 whitespace-nowrap">
                            {row.finalAverage !== null ? (
                              row.finalAverage.toFixed(1)
                            ) : interim && interim.partialSubjAvg !== null ? (
                              <span
                                className="inline-flex flex-col items-end"
                                title={`현재 완료된 ${row.completedCount}명 심사위원 기준 임시 평균 (5인 완료 시 확정)`}
                              >
                                <span className="text-slate-500 font-medium">
                                  {interim.partialSubjAvg.toFixed(1)}
                                </span>
                                <span className="text-[10px] font-normal text-slate-400">
                                  임시({row.completedCount}인)
                                </span>
                              </span>
                            ) : (
                              '-'
                            )}
                          </td>
                          <td className="py-3 px-3 text-right font-mono text-sm font-bold text-civic-950 tabular-nums bg-civic-50/60 whitespace-nowrap">
                            {row.combinedTotal !== null ? (
                              row.combinedTotal.toFixed(1)
                            ) : interim && interim.partialCombined !== null ? (
                              <span
                                className="inline-flex flex-col items-end"
                                title={`객관적 ${obj?.objectiveTotal}점 + 현재 ${row.completedCount}인 임시 평균 ${interim.partialSubjAvg?.toFixed(1)}점 (5인 완료 시 확정)`}
                              >
                                <span className="text-civic-700 font-semibold text-xs">
                                  {interim.partialCombined.toFixed(1)}
                                </span>
                                <span className="text-[10px] font-normal text-slate-400">진행 중</span>
                              </span>
                            ) : (
                              '-'
                            )}
                          </td>
                          <td className="py-3 px-3 text-right text-xs whitespace-nowrap">
                            {row.allCompleted ? (
                              <span className="font-semibold text-emerald-700">심사 완료</span>
                            ) : (
                              <span className="text-slate-500 font-mono tabular-nums">
                                미완료 ({row.completedCount}/5)
                              </span>
                            )}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </div>
          <p className="text-xs text-slate-500">
            · 객관적 평가(50점)는 PDF 배점표 기준으로 102명 전원 사전 입력·자동 매칭되며 셀을 클릭해 바로 수정할 수 있습니다. 심사 진행 중(1~4인 완료)에도 임시 주관적 평균과 진행 합계가 표시되며, 5인 평가 완료 시 100점 만점 최종 순위가 확정됩니다.
          </p>
        </div>
      ) : activeSubTab === 'objective' ? (
        /* Full Objective Evaluation Table (from PDF) */
        <div className="space-y-3">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs text-slate-500">
            <div className="flex items-center flex-wrap gap-x-2 gap-y-1">
              <span>
                현재 적용 파일:{' '}
                <strong className="font-semibold text-slate-800">{objectiveMeta.sourceName}</strong>
              </span>
              <span aria-hidden="true">·</span>
              <span className="font-mono tabular-nums">총 {objectiveEntries.length}명</span>
              {objectiveMeta.updatedAt && (
                <>
                  <span aria-hidden="true">·</span>
                  <span className="font-mono tabular-nums">수정일시 {objectiveMeta.updatedAt}</span>
                </>
              )}
            </div>
            <div className="flex items-center gap-3 shrink-0">
              <button
                type="button"
                onClick={() => setPdfPreviewModalOpen(true)}
                className="inline-flex items-center gap-1 text-xs font-medium text-civic-900 hover:underline whitespace-nowrap"
              >
                <FileText className="w-3.5 h-3.5" />
                <span>원본 PDF 보기</span>
              </button>
              <span className="text-slate-300" aria-hidden="true">|</span>
              <button
                type="button"
                disabled={savingSheet}
                onClick={handleRestoreDefaultSheet}
                className="inline-flex items-center gap-1 text-xs font-medium text-slate-600 hover:text-slate-900 disabled:opacity-50 whitespace-nowrap"
              >
                <RotateCcw className="w-3.5 h-3.5" />
                <span>제10기 기본 배점표(102명) 복원</span>
              </button>
            </div>
          </div>

          <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
            {filteredObjectiveEntries.length === 0 ? (
              <div className="py-16 text-center text-sm text-slate-500">
                검색 조건에 해당하는 객관적 평가 항목이 없습니다.
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse">
                  <thead>
                    <tr className="bg-slate-50 border-b border-slate-200 text-xs font-semibold text-slate-600">
                      <th className="py-3 px-3 text-center whitespace-nowrap">연번</th>
                      <th className="py-3 px-3 whitespace-nowrap">이름</th>
                      <th className="py-3 px-3 text-right whitespace-nowrap">①지역성 (10)</th>
                      <th className="py-3 px-3 text-right whitespace-nowrap">②활동경력 (10)</th>
                      <th className="py-3 px-3 text-right whitespace-nowrap">③운영채널 수 (10)</th>
                      <th className="py-3 px-3 text-right whitespace-nowrap">④구독자 수 (15)</th>
                      <th className="py-3 px-3 text-right whitespace-nowrap">⑤우수 서포터즈 (5)</th>
                      <th className="py-3 px-3 text-right whitespace-nowrap bg-amber-50/70 text-slate-900">
                        객관적 합계 (50)
                      </th>
                      {[0, 1, 2, 3, 4].map((idx) => (
                        <th key={idx} className="py-3 px-2.5 text-right whitespace-nowrap">
                          <div>평가자 {idx + 1}</div>
                          {judges[idx] && (
                            <div className="text-[10px] font-normal text-slate-400">
                              {judges[idx].name}
                            </div>
                          )}
                        </th>
                      ))}
                      <th className="py-3 px-3 text-right whitespace-nowrap bg-slate-100/70">
                        주관적 평균 (50)
                      </th>
                      <th className="py-3 px-3 text-right whitespace-nowrap bg-civic-50 text-civic-950">
                        최종 합계 (100)
                      </th>
                      <th className="py-3 px-3 whitespace-nowrap">시스템 매칭</th>
                      <th className="py-3 px-3 text-right whitespace-nowrap">수정</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200 text-xs">
                    {filteredObjectiveEntries.map((entry) => {
                      const matchedRow = resultByNameMap.get(normalizeApplicantNameKey(entry.name));
                      const interim =
                        matchedRow && !matchedRow.allCompleted
                          ? computeInterimScores(matchedRow, entry.objectiveTotal)
                          : null;

                      return (
                        <tr key={entry.seq} className="hover:bg-slate-50/70">
                          <td className="py-2.5 px-3 text-center font-mono tabular-nums text-slate-500 whitespace-nowrap">
                            {entry.seq}
                          </td>
                          <td className="py-2.5 px-3 font-semibold text-slate-900 whitespace-nowrap">
                            {entry.name}
                          </td>
                          <td className="py-2.5 px-3 text-right font-mono tabular-nums text-slate-700 whitespace-nowrap">
                            {entry.regionScore}
                          </td>
                          <td className="py-2.5 px-3 text-right font-mono tabular-nums text-slate-700 whitespace-nowrap">
                            {entry.careerScore}
                          </td>
                          <td className="py-2.5 px-3 text-right font-mono tabular-nums text-slate-700 whitespace-nowrap">
                            {entry.channelScore}
                          </td>
                          <td className="py-2.5 px-3 text-right font-mono tabular-nums text-slate-700 whitespace-nowrap">
                            {entry.subscriberScore}
                          </td>
                          <td className="py-2.5 px-3 text-right font-mono tabular-nums whitespace-nowrap">
                            {entry.excellentBonus > 0 ? (
                              <span className="font-semibold text-emerald-700">+{entry.excellentBonus}</span>
                            ) : (
                              <span className="text-slate-300">-</span>
                            )}
                          </td>
                          <td className="py-2.5 px-3 text-right font-mono font-bold tabular-nums text-slate-900 bg-amber-50/40 whitespace-nowrap">
                            {entry.objectiveTotal}
                          </td>
                          {[0, 1, 2, 3, 4].map((idx) => {
                            const cell = matchedRow?.judgeScores[idx];
                            if (!matchedRow || !cell) {
                              return (
                                <td
                                  key={idx}
                                  className="py-2.5 px-2.5 text-right font-mono text-xs text-slate-300 whitespace-nowrap"
                                >
                                  -
                                </td>
                              );
                            }
                            return (
                              <td key={cell.judgeId} className="py-2.5 px-2.5 text-right whitespace-nowrap">
                                <button
                                  type="button"
                                  onClick={() => openScoreEdit(matchedRow, cell)}
                                  title="클릭하여 심사위원 점수 확인 및 관리자 수정"
                                  className="group inline-flex flex-col items-end hover:bg-civic-50 px-1.5 py-0.5 rounded transition-colors"
                                >
                                  <span
                                    className={`font-mono text-xs tabular-nums flex items-center gap-1 ${
                                      cell.status === 'completed'
                                        ? 'font-semibold text-slate-900'
                                        : cell.status === 'in_progress'
                                        ? 'text-amber-700 font-medium'
                                        : 'text-slate-400'
                                    }`}
                                  >
                                    {cell.status === 'completed' && cell.totalScore !== null
                                      ? `${cell.totalScore}점`
                                      : cell.status === 'in_progress'
                                      ? '심사 중'
                                      : '미심사'}
                                    <Edit3 className="w-2.5 h-2.5 opacity-0 group-hover:opacity-70 text-civic-900" />
                                  </span>
                                  {cell.status === 'completed' &&
                                    cell.contentScore !== null &&
                                    cell.motivationScore !== null && (
                                      <span className="text-[10px] font-mono text-slate-400 tabular-nums">
                                        {cell.contentScore}+{cell.motivationScore}
                                      </span>
                                    )}
                                </button>
                              </td>
                            );
                          })}
                          <td className="py-2.5 px-3 text-right font-mono tabular-nums text-slate-700 bg-slate-50/70 whitespace-nowrap">
                            {matchedRow?.finalAverage !== null && matchedRow?.finalAverage !== undefined ? (
                              <span className="font-semibold text-slate-900">
                                {matchedRow.finalAverage.toFixed(1)}
                              </span>
                            ) : interim && interim.partialSubjAvg !== null ? (
                              <span
                                className="inline-flex flex-col items-end"
                                title={`현재 완료된 ${matchedRow?.completedCount}명 심사위원 기준 임시 평균`}
                              >
                                <span className="text-slate-500">{interim.partialSubjAvg.toFixed(1)}</span>
                                <span className="text-[10px] text-slate-400">
                                  임시({matchedRow?.completedCount}인)
                                </span>
                              </span>
                            ) : (
                              '-'
                            )}
                          </td>
                          <td className="py-2.5 px-3 text-right font-mono font-bold tabular-nums text-civic-950 bg-civic-50/50 whitespace-nowrap">
                            {matchedRow?.combinedTotal !== null && matchedRow?.combinedTotal !== undefined ? (
                              matchedRow.combinedTotal.toFixed(1)
                            ) : interim && interim.partialCombined !== null ? (
                              <span
                                className="inline-flex flex-col items-end"
                                title={`객관적 ${entry.objectiveTotal}점 + 현재 ${matchedRow?.completedCount}인 임시 평균 ${interim.partialSubjAvg?.toFixed(1)}점`}
                              >
                                <span className="text-civic-700 font-semibold">
                                  {interim.partialCombined.toFixed(1)}
                                </span>
                                <span className="text-[10px] font-normal text-slate-400">진행 중</span>
                              </span>
                            ) : (
                              '-'
                            )}
                          </td>
                          <td className="py-2.5 px-3 whitespace-nowrap">
                            {matchedRow ? (
                              <span className="text-emerald-700 font-medium font-mono">
                                매칭됨 · {matchedRow.receiptNumber}
                              </span>
                            ) : (
                              <span className="text-slate-400">미등록</span>
                            )}
                          </td>
                          <td className="py-2.5 px-3 text-right whitespace-nowrap">
                            <button
                              type="button"
                              onClick={() =>
                                openObjectiveEdit({
                                  seq: entry.seq,
                                  name: entry.name,
                                  receiptNumber: matchedRow?.receiptNumber,
                                  regionScore: entry.regionScore,
                                  careerScore: entry.careerScore,
                                  channelScore: entry.channelScore,
                                  subscriberScore: entry.subscriberScore,
                                  excellentBonus: entry.excellentBonus,
                                })
                              }
                              className="inline-flex items-center gap-1 px-2 py-1 text-xs font-medium text-slate-700 hover:text-civic-900 hover:bg-slate-100 rounded transition-colors"
                            >
                              <Edit3 className="w-3 h-3" />
                              <span>수정</span>
                            </button>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </div>
          <p className="text-xs text-slate-500">
            · 제10기 객관적 평가 배점표 102명 전원(50점 만점)이 기본 입력되어 있으며, 등록된 지원자와 이름 기준으로 자동 매칭되어 평가자 1~5의 심사위원 점수와 최종 합계(100점)를 함께 확인할 수 있습니다.
          </p>
        </div>
      ) : (
        /* Audit History Table */
        <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
          {filteredHistory.length === 0 ? (
            <div className="py-16 text-center text-sm text-slate-500">
              기록된 평가 저장 및 수정 이력이 없습니다.
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="bg-slate-50 border-b border-slate-200 text-xs font-semibold text-slate-600">
                    <th className="py-3 px-4 whitespace-nowrap">변경 일시</th>
                    <th className="py-3 px-4 whitespace-nowrap">지원자</th>
                    <th className="py-3 px-4 whitespace-nowrap">대상 평가자</th>
                    <th className="py-3 px-4 text-right whitespace-nowrap">변경 전 (콘텐츠/동기/총점)</th>
                    <th className="py-3 px-4 text-right whitespace-nowrap">변경 후 (콘텐츠/동기/총점)</th>
                    <th className="py-3 px-4 whitespace-nowrap">변경 주체</th>
                    <th className="py-3 px-4 whitespace-nowrap">변경 사유</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200 text-xs">
                  {filteredHistory.map((h) => (
                    <tr key={h.id} className="hover:bg-slate-50/70">
                      <td className="py-3 px-4 font-mono text-slate-600 tabular-nums whitespace-nowrap">
                        {h.changedAt}
                      </td>
                      <td className="py-3 px-4 whitespace-nowrap">
                        <span className="font-mono text-slate-500 mr-1.5">{h.receiptNumber}</span>
                        <span className="font-semibold text-slate-900">{h.applicantName}</span>
                      </td>
                      <td className="py-3 px-4 text-slate-700 whitespace-nowrap">{h.judgeName}</td>
                      <td className="py-3 px-4 text-right font-mono text-slate-500 tabular-nums whitespace-nowrap">
                        {h.beforeContentScore ?? '-'} / {h.beforeMotivationScore ?? '-'} /{' '}
                        <span className="font-semibold">{h.beforeTotalScore ?? '-'}</span>
                      </td>
                      <td className="py-3 px-4 text-right font-mono text-slate-900 tabular-nums whitespace-nowrap">
                        {h.afterContentScore ?? '-'} / {h.afterMotivationScore ?? '-'} /{' '}
                        <span className="font-bold text-civic-900">{h.afterTotalScore ?? '-'}</span>
                      </td>
                      <td className="py-3 px-4 whitespace-nowrap">
                        <span
                          className={
                            h.changedByRole === 'admin'
                              ? 'font-semibold text-amber-800'
                              : 'text-slate-700'
                          }
                        >
                          {h.changedByRole === 'admin' ? '관리자' : '심사위원'} · {h.changedByName}
                        </span>
                      </td>
                      <td className="py-3 px-4 text-slate-600 max-w-xs truncate" title={h.changeReason}>
                        {h.changeReason || '-'}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {/* Objective PDF Import Preview Modal */}
      {pendingImport && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
          <div className="bg-white border border-slate-200 rounded-xl max-w-3xl w-full shadow-xl overflow-hidden flex flex-col max-h-[86vh]">
            <div className="px-6 py-4 border-b border-slate-200 flex items-center justify-between gap-4">
              <div>
                <h2 className="text-base font-bold text-slate-900">객관적 평가 배점표 PDF 반영 확인</h2>
                <p className="text-xs text-slate-500 mt-0.5">
                  {pendingImport.fileName} · 총 {pendingImport.entries.length}명 추출 · 현재 등록 지원자{' '}
                  {pendingImport.matchedCount}명 자동 매칭
                </p>
              </div>
              <button
                type="button"
                onClick={() => setPendingImport(null)}
                className="p-1 text-slate-500 hover:text-slate-900"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="flex-1 overflow-y-auto p-5">
              <div className="border border-slate-200 rounded-lg overflow-hidden">
                <table className="w-full text-left border-collapse text-xs">
                  <thead>
                    <tr className="bg-slate-50 border-b border-slate-200 font-semibold text-slate-600">
                      <th className="py-2 px-3 text-center">연번</th>
                      <th className="py-2 px-3">이름</th>
                      <th className="py-2 px-3 text-right">①지역성</th>
                      <th className="py-2 px-3 text-right">②경력</th>
                      <th className="py-2 px-3 text-right">③채널</th>
                      <th className="py-2 px-3 text-right">④구독자</th>
                      <th className="py-2 px-3 text-right">⑤우수</th>
                      <th className="py-2 px-3 text-right bg-amber-50/70">객관적 합계</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200">
                    {pendingImport.entries.map((entry) => (
                      <tr key={entry.seq}>
                        <td className="py-2 px-3 text-center font-mono tabular-nums text-slate-500">
                          {entry.seq}
                        </td>
                        <td className="py-2 px-3 font-semibold text-slate-900">{entry.name}</td>
                        <td className="py-2 px-3 text-right font-mono tabular-nums">{entry.regionScore}</td>
                        <td className="py-2 px-3 text-right font-mono tabular-nums">{entry.careerScore}</td>
                        <td className="py-2 px-3 text-right font-mono tabular-nums">{entry.channelScore}</td>
                        <td className="py-2 px-3 text-right font-mono tabular-nums">{entry.subscriberScore}</td>
                        <td className="py-2 px-3 text-right font-mono tabular-nums">
                          {entry.excellentBonus > 0 ? `+${entry.excellentBonus}` : '0'}
                        </td>
                        <td className="py-2 px-3 text-right font-mono font-bold tabular-nums bg-amber-50/40">
                          {entry.objectiveTotal}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>

            <div className="px-6 py-4 border-t border-slate-200 flex items-center justify-end gap-2 bg-slate-50">
              <button
                type="button"
                onClick={() => setPendingImport(null)}
                className="px-4 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-md hover:bg-slate-50"
              >
                취소
              </button>
              <button
                type="button"
                disabled={savingSheet}
                onClick={handleConfirmPdfImport}
                className="px-4 py-2 text-xs font-semibold text-white bg-civic-900 hover:bg-civic-800 rounded-md disabled:opacity-50"
              >
                {savingSheet ? '저장 중...' : `${pendingImport.entries.length}명 배점표 반영 및 저장`}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Objective Score Single Entry Edit Modal */}
      {objEditTarget && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
          <div className="bg-white border border-slate-200 rounded-xl max-w-md w-full shadow-xl overflow-hidden">
            <div className="px-6 py-4 border-b border-slate-200 flex items-center justify-between">
              <h2 className="text-base font-bold text-slate-900">객관적 평가 점수 확인 및 수정</h2>
              <button
                type="button"
                onClick={() => setObjEditTarget(null)}
                className="p-1 text-slate-500 hover:text-slate-900"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <form onSubmit={handleSaveObjectiveEdit} className="p-6 space-y-4">
              <div className="p-3 bg-slate-50 border border-slate-200 rounded-lg text-xs flex items-center justify-between">
                <div>
                  <span className="text-slate-500">지원자:</span>{' '}
                  {objEditTarget.receiptNumber && (
                    <span className="font-mono font-semibold text-slate-700 mr-1.5">
                      {objEditTarget.receiptNumber}
                    </span>
                  )}
                  <span className="font-bold text-slate-900">{objEditTarget.name}</span>
                  {objEditTarget.seq && (
                    <span className="text-slate-400 font-mono ml-1.5">(연번 {objEditTarget.seq})</span>
                  )}
                </div>
                <span className="font-mono font-bold text-civic-950 tabular-nums">
                  합계 {liveObjEditSum} / 50점
                </span>
              </div>

              {objEditError && (
                <div className="p-3 rounded-lg bg-red-50 border border-red-200 text-xs text-red-800">
                  {objEditError}
                </div>
              )}

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    ① 지역성 (0~10점)
                  </label>
                  <input
                    type="text"
                    inputMode="numeric"
                    value={objRegion}
                    onChange={(e) => setObjRegion(e.target.value.replace(/[^0-9]/g, ''))}
                    required
                    className="w-full px-3 py-2 text-sm font-mono text-right bg-white border border-slate-300 rounded-lg focus:outline-none focus:border-civic-900"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    ② 활동경력 (0~10점)
                  </label>
                  <input
                    type="text"
                    inputMode="numeric"
                    value={objCareer}
                    onChange={(e) => setObjCareer(e.target.value.replace(/[^0-9]/g, ''))}
                    required
                    className="w-full px-3 py-2 text-sm font-mono text-right bg-white border border-slate-300 rounded-lg focus:outline-none focus:border-civic-900"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    ③ SNS 운영채널 수 (0~10점)
                  </label>
                  <input
                    type="text"
                    inputMode="numeric"
                    value={objChannel}
                    onChange={(e) => setObjChannel(e.target.value.replace(/[^0-9]/g, ''))}
                    required
                    className="w-full px-3 py-2 text-sm font-mono text-right bg-white border border-slate-300 rounded-lg focus:outline-none focus:border-civic-900"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1">
                    ④ SNS 구독자 수 (0~15점)
                  </label>
                  <input
                    type="text"
                    inputMode="numeric"
                    value={objSubscriber}
                    onChange={(e) => setObjSubscriber(e.target.value.replace(/[^0-9]/g, ''))}
                    required
                    className="w-full px-3 py-2 text-sm font-mono text-right bg-white border border-slate-300 rounded-lg focus:outline-none focus:border-civic-900"
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1">
                  ⑤ 2026년 포천시 SNS 우수 서포터즈 (0~5점)
                </label>
                <input
                  type="text"
                  inputMode="numeric"
                  value={objBonus}
                  onChange={(e) => setObjBonus(e.target.value.replace(/[^0-9]/g, ''))}
                  required
                  className="w-full px-3 py-2 text-sm font-mono text-right bg-white border border-slate-300 rounded-lg focus:outline-none focus:border-civic-900"
                />
              </div>

              <div className="pt-2 flex items-center justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setObjEditTarget(null)}
                  className="px-4 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-md hover:bg-slate-50"
                >
                  취소
                </button>
                <button
                  type="submit"
                  disabled={savingObjEdit}
                  className="px-4 py-2 text-xs font-semibold text-white bg-civic-900 hover:bg-civic-800 rounded-md disabled:opacity-50"
                >
                  {savingObjEdit ? '저장 중...' : '객관적 점수 저장'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Original Objective Evaluation PDF Preview Modal */}
      {pdfPreviewModalOpen && (
        <div className="fixed inset-0 z-50 bg-slate-900/60 flex items-center justify-center p-4 sm:p-6">
          <div className="bg-white rounded-xl w-full max-w-5xl h-[88vh] flex flex-col overflow-hidden shadow-2xl">
            <div className="px-5 py-3 border-b border-slate-200 flex items-center justify-between gap-4">
              <div className="flex items-center gap-2 text-sm min-w-0">
                <FileText className="w-4 h-4 text-civic-900 shrink-0" />
                <span className="font-bold text-slate-900 truncate">
                  {DEFAULT_OBJECTIVE_SOURCE_NAME}
                </span>
              </div>
              <button
                type="button"
                onClick={() => setPdfPreviewModalOpen(false)}
                className="p-1.5 text-slate-500 hover:text-slate-900 rounded-md hover:bg-slate-100 shrink-0"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="flex-1 min-h-0 bg-slate-100">
              <iframe
                src={DEFAULT_OBJECTIVE_PDF_URL}
                title="포천시 제10기 SNS서포터즈 객관적 평가 배점표 원본 PDF"
                className="w-full h-full border-0"
              />
            </div>
          </div>
        </div>
      )}

      {/* Admin Subjective Score Edit Modal */}
      {editTarget && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
          <div className="bg-white border border-slate-200 rounded-xl max-w-md w-full shadow-xl overflow-hidden">
            <div className="px-6 py-4 border-b border-slate-200 flex items-center justify-between">
              <h2 className="text-base font-bold text-slate-900">관리자 평가 점수 확인 및 수정</h2>
              <button type="button" onClick={() => setEditTarget(null)} className="p-1 text-slate-500">
                <X className="w-4 h-4" />
              </button>
            </div>
            <form onSubmit={handleSaveAdminEdit} className="p-6 space-y-4">
              <div className="p-3 bg-slate-50 border border-slate-200 rounded-lg text-xs space-y-1">
                <p>
                  <span className="text-slate-500">지원자:</span>{' '}
                  <span className="font-mono font-semibold text-slate-800">{editTarget.receiptNumber}</span>{' '}
                  <span className="font-semibold text-slate-900">{editTarget.applicantName}</span>
                </p>
                <p>
                  <span className="text-slate-500">대상 평가자:</span>{' '}
                  <span className="font-semibold text-slate-900">{editTarget.cell.judgeName}</span>
                </p>
              </div>

              {editError && (
                <div className="p-3 rounded-lg bg-red-50 border border-red-200 text-xs text-red-800">
                  {editError}
                </div>
              )}

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                    콘텐츠 제작 능력 (0~30)
                  </label>
                  <input
                    type="text"
                    inputMode="numeric"
                    value={editContent}
                    onChange={(e) => setEditContent(e.target.value.replace(/[^0-9]/g, ''))}
                    required
                    className="w-full px-3 py-2 text-sm font-mono text-right bg-white border border-slate-300 rounded-lg focus:outline-none focus:border-civic-900"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                    지원동기·계획 (0~20)
                  </label>
                  <input
                    type="text"
                    inputMode="numeric"
                    value={editMotivation}
                    onChange={(e) => setEditMotivation(e.target.value.replace(/[^0-9]/g, ''))}
                    required
                    className="w-full px-3 py-2 text-sm font-mono text-right bg-white border border-slate-300 rounded-lg focus:outline-none focus:border-civic-900"
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                  관리자 수정 사유 (감사 이력 기록 필수) *
                </label>
                <input
                  type="text"
                  value={editReason}
                  onChange={(e) => setEditReason(e.target.value)}
                  placeholder="예: 심사위원 오기 정정 요청 반영"
                  required
                  className="w-full px-3 py-2 text-xs bg-white border border-slate-300 rounded-lg focus:outline-none focus:border-civic-900"
                />
              </div>

              <div className="pt-3 flex items-center justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setEditTarget(null)}
                  className="px-4 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-md"
                >
                  취소
                </button>
                <button
                  type="submit"
                  disabled={savingEdit}
                  className="px-4 py-2 text-xs font-semibold text-white bg-civic-900 hover:bg-civic-800 rounded-md disabled:opacity-50"
                >
                  {savingEdit ? '저장 중...' : '수정 저장 및 이력 기록'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
