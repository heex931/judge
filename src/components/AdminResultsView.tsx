import { Fragment, useCallback, useEffect, useMemo, useRef, useState } from 'react';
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
  Minus,
  Plus,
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

function compareReceiptNumber(a: string, b: string): number {
  return a.localeCompare(b, 'ko', { numeric: true, sensitivity: 'base' });
}

type SortMode = 'combined' | 'receipt' | 'subjective';
type CompletionFilter = 'all' | 'selected' | 'completed' | 'incomplete';

export function AdminResultsView() {
  const [activeSubTab, setActiveSubTab] = useState<'results' | 'objective' | 'history'>('results');
  const [sortMode, setSortMode] = useState<SortMode>('combined');
  const [selectionQuota, setSelectionQuota] = useState<number>(12);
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
  const [completionFilter, setCompletionFilter] = useState<CompletionFilter>('all');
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

  const completedTotal = useMemo(() => rows.filter((r) => r.allCompleted).length, [rows]);
  const inProgressTotal = useMemo(
    () => rows.filter((r) => !r.allCompleted && r.completedCount > 0).length,
    [rows]
  );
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

  // Precompute interim scores and selection cutline metadata (official 5-judge ranks when available, provisional preview otherwise)
  const selectionAnalytics = useMemo(() => {
    const interimMap = new Map<number, ReturnType<typeof computeInterimScores>>();
    for (const r of rows) {
      interimMap.set(r.applicantId, computeInterimScores(r, r.objectiveScore?.objectiveTotal ?? null));
    }

    const isOfficial = combinedReadyTotal > 0;
    const rankMap = new Map<
      number,
      {
        rank: number;
        isTied: boolean;
        score: number;
        official: boolean;
        tier: 'selected' | 'reserve' | 'outside';
        reserveOrder: number | null;
      }
    >();

    const candidates: Array<{ applicantId: number; score: number; official: boolean }> = [];
    for (const r of rows) {
      if (isOfficial) {
        if (r.combinedTotal !== null) {
          candidates.push({ applicantId: r.applicantId, score: r.combinedTotal, official: true });
        }
      } else {
        const interim = interimMap.get(r.applicantId);
        if (interim && interim.partialCombined !== null) {
          candidates.push({ applicantId: r.applicantId, score: interim.partialCombined, official: false });
        }
      }
    }

    candidates.sort((a, b) => b.score - a.score);

    const scoreCounts = new Map<number, number>();
    for (const c of candidates) {
      scoreCounts.set(c.score, (scoreCounts.get(c.score) ?? 0) + 1);
    }

    let prevScore: number | null = null;
    let currentRank = 0;
    let reserveIdx = 0;
    let selectedCount = 0;
    let reserveCount = 0;
    let cutlineScore: number | null = null;
    const topScore: number | null = candidates.length > 0 ? candidates[0].score : null;

    for (let idx = 0; idx < candidates.length; idx++) {
      const c = candidates[idx];
      if (prevScore === null || c.score !== prevScore) {
        currentRank = idx + 1;
        prevScore = c.score;
      }
      const isTied = (scoreCounts.get(c.score) ?? 0) > 1;
      let tier: 'selected' | 'reserve' | 'outside' = 'outside';
      let reserveOrder: number | null = null;
      if (currentRank <= selectionQuota) {
        tier = 'selected';
        selectedCount += 1;
        cutlineScore = c.score;
      } else if (reserveIdx < 3) {
        tier = 'reserve';
        reserveIdx += 1;
        reserveOrder = reserveIdx;
        reserveCount += 1;
      }
      rankMap.set(c.applicantId, {
        rank: currentRank,
        isTied,
        score: c.score,
        official: c.official,
        tier,
        reserveOrder,
      });
    }

    const hasBoundaryTie = selectedCount > selectionQuota;

    return {
      interimMap,
      rankMap,
      isOfficial,
      selectedCount,
      reserveCount,
      cutlineScore,
      topScore,
      hasBoundaryTie,
      rankedTotal: candidates.length,
    };
  }, [rows, combinedReadyTotal, selectionQuota]);

  // Sort & filter rows dynamically according to chosen sortMode (100pt combined / receipt number / 50pt subjective)
  const displayedRows = useMemo(() => {
    const q = search.trim().toLowerCase();
    const filtered = rows.filter((r) => {
      if (completionFilter === 'selected') {
        const meta = selectionAnalytics.rankMap.get(r.applicantId);
        if (!meta || (meta.tier !== 'selected' && meta.tier !== 'reserve')) return false;
      } else if (completionFilter === 'completed' && !r.allCompleted) {
        return false;
      } else if (completionFilter === 'incomplete' && r.allCompleted) {
        return false;
      }
      if (!q) return true;
      return (
        r.applicantName.toLowerCase().includes(q) ||
        r.receiptNumber.toLowerCase().includes(q)
      );
    });

    return [...filtered].sort((a, b) => {
      if (sortMode === 'receipt') {
        return compareReceiptNumber(a.receiptNumber, b.receiptNumber);
      }

      if (sortMode === 'subjective') {
        if (a.subjectiveRank !== null && b.subjectiveRank !== null) {
          if (a.subjectiveRank !== b.subjectiveRank) return a.subjectiveRank - b.subjectiveRank;
          return compareReceiptNumber(a.receiptNumber, b.receiptNumber);
        }
        if (a.subjectiveRank !== null) return -1;
        if (b.subjectiveRank !== null) return 1;
        const intA = selectionAnalytics.interimMap.get(a.applicantId)?.partialSubjAvg ?? -1;
        const intB = selectionAnalytics.interimMap.get(b.applicantId)?.partialSubjAvg ?? -1;
        if (intA !== intB) return intB - intA;
        return compareReceiptNumber(a.receiptNumber, b.receiptNumber);
      }

      // sortMode === 'combined' (100pt total descending)
      if (a.combinedRank !== null && b.combinedRank !== null) {
        if (a.combinedRank !== b.combinedRank) return a.combinedRank - b.combinedRank;
        return compareReceiptNumber(a.receiptNumber, b.receiptNumber);
      }
      if (a.combinedRank !== null) return -1;
      if (b.combinedRank !== null) return 1;

      const partA = selectionAnalytics.interimMap.get(a.applicantId)?.partialCombined ?? -1;
      const partB = selectionAnalytics.interimMap.get(b.applicantId)?.partialCombined ?? -1;
      if (partA !== partB) return partB - partA;

      const objA = a.objectiveScore?.objectiveTotal ?? -1;
      const objB = b.objectiveScore?.objectiveTotal ?? -1;
      if (objA !== objB) return objB - objA;
      return compareReceiptNumber(a.receiptNumber, b.receiptNumber);
    });
  }, [rows, search, completionFilter, sortMode, selectionAnalytics]);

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
                  onClick={() => setSortMode('combined')}
                  className={`px-2.5 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
                    sortMode === 'combined'
                      ? 'bg-white text-civic-950 shadow-xs font-semibold'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  종합 100점 순
                </button>
                <button
                  type="button"
                  onClick={() => setSortMode('receipt')}
                  className={`px-2.5 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
                    sortMode === 'receipt'
                      ? 'bg-white text-slate-900 shadow-xs font-semibold'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  지원번호 순
                </button>
                <button
                  type="button"
                  onClick={() => setSortMode('subjective')}
                  className={`px-2.5 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
                    sortMode === 'subjective'
                      ? 'bg-white text-slate-900 shadow-xs font-semibold'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  주관적 50점 순
                </button>
              </div>

              <div className="inline-flex items-center p-1 bg-slate-200/70 rounded-lg">
                {(
                  [
                    ['all', `전체 (${rows.length})`],
                    [
                      'selected',
                      `선발·예비 (${selectionAnalytics.selectedCount + selectionAnalytics.reserveCount})`,
                    ],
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
                ? '지원번호 또는 지원자 이름 검색'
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
        <div className="space-y-4">
          {/* 4-Column Executive Summary & Selection Cutline Strip */}
          <div className="bg-white border border-slate-200 rounded-lg grid grid-cols-2 lg:grid-cols-4 divide-y lg:divide-y-0 lg:divide-x divide-slate-200">
            <div className="p-4 flex flex-col justify-between gap-2">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-medium text-slate-500">선발 인원 기준</span>
                <div className="inline-flex items-center border border-slate-200 rounded-md overflow-hidden">
                  <button
                    type="button"
                    aria-label="선발 인원 감소"
                    onClick={() => setSelectionQuota((q) => Math.max(1, q - 1))}
                    className="px-1.5 py-1 text-slate-600 hover:bg-slate-100 transition-colors"
                  >
                    <Minus className="w-3 h-3" />
                  </button>
                  <span className="px-2 py-0.5 text-xs font-mono font-semibold text-slate-900 tabular-nums border-x border-slate-200">
                    {selectionQuota}명
                  </span>
                  <button
                    type="button"
                    aria-label="선발 인원 증가"
                    onClick={() => setSelectionQuota((q) => Math.min(100, q + 1))}
                    className="px-1.5 py-1 text-slate-600 hover:bg-slate-100 transition-colors"
                  >
                    <Plus className="w-3 h-3" />
                  </button>
                </div>
              </div>
              <div>
                <div className="text-lg font-bold text-emerald-800 font-mono tabular-nums">
                  {selectionAnalytics.selectedCount}명
                  <span className="text-xs font-sans font-medium text-slate-500 ml-1.5">
                    {selectionAnalytics.isOfficial ? '선발권' : '예상 선발권'}
                  </span>
                </div>
                <p className="mt-0.5 text-xs text-slate-500 tabular-nums">
                  {selectionAnalytics.hasBoundaryTie ? (
                    <span className="text-amber-700 font-medium">
                      {selectionQuota}위 동점 포함 · 예비 {selectionAnalytics.reserveCount}명
                    </span>
                  ) : (
                    <span>
                      예비 후보 {selectionAnalytics.reserveCount}명 표시 (상위 {selectionQuota + 3}위)
                    </span>
                  )}
                </p>
              </div>
            </div>

            <div className="p-4 flex flex-col justify-between gap-2">
              <span className="text-xs font-medium text-slate-500">
                {selectionQuota}위 커트라인 (100점 만점)
              </span>
              <div>
                <div className="text-lg font-bold text-civic-950 font-mono tabular-nums">
                  {selectionAnalytics.cutlineScore !== null
                    ? `${selectionAnalytics.cutlineScore.toFixed(1)}점`
                    : '-'}
                </div>
                <p className="mt-0.5 text-xs text-slate-500 tabular-nums">
                  {selectionAnalytics.topScore !== null ? (
                    <>
                      최고{' '}
                      <span className="font-mono font-semibold text-slate-700">
                        {selectionAnalytics.topScore.toFixed(1)}점
                      </span>
                      {' · '}
                      {selectionAnalytics.isOfficial ? '5인 완료 확정 기준' : '진행 중 임시 기준'}
                    </>
                  ) : (
                    '심사위원 점수 입력 시 자동 산정'
                  )}
                </p>
              </div>
            </div>

            <div className="p-4 flex flex-col justify-between gap-2">
              <span className="text-xs font-medium text-slate-500">주관적 평가 (심사위원 5인)</span>
              <div>
                <div className="text-lg font-bold text-slate-900 font-mono tabular-nums">
                  {completedTotal}
                  <span className="text-sm font-normal text-slate-400"> / {rows.length}명</span>
                </div>
                <p className="mt-0.5 text-xs text-slate-500 tabular-nums">
                  5인 완료 {completedTotal}명 · 진행 중 {inProgressTotal}명 · 미시작{' '}
                  {Math.max(0, rows.length - completedTotal - inProgressTotal)}명
                </p>
              </div>
            </div>

            <div className="p-4 flex flex-col justify-between gap-2">
              <span className="text-xs font-medium text-slate-500">객관적 평가 (고정 50점)</span>
              <div>
                <div className="text-lg font-bold text-slate-900 font-mono tabular-nums">
                  {matchedObjectiveTotal}
                  <span className="text-sm font-normal text-slate-400"> / {rows.length}명</span>
                </div>
                <p className="mt-0.5 text-xs text-slate-500 truncate" title={objectiveMeta.sourceName}>
                  {objectiveMeta.sourceName} ({objectiveMeta.count}명)
                </p>
              </div>
            </div>
          </div>

          {/* Quiet Secondary Controls Row */}
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs text-slate-500">
            <div className="flex items-center flex-wrap gap-x-2.5 gap-y-1">
              <span>
                현재 정렬:{' '}
                <strong className="font-semibold text-slate-800">
                  {sortMode === 'combined'
                    ? '종합 100점 높은 순 (객관적 50 + 주관적 평균 50)'
                    : sortMode === 'receipt'
                    ? '지원번호 오름차순'
                    : '주관적 50점 평균 높은 순'}
                </strong>
              </span>
              <span aria-hidden="true">·</span>
              <span>객관적/심사위원 점수 셀을 클릭하면 바로 수정할 수 있습니다</span>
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
                    {/* Tier 1: Clear Visual Score Grouping */}
                    <tr className="border-b border-slate-200 text-[11px] font-semibold tracking-tight">
                      <th
                        colSpan={3}
                        className="py-2 px-3 bg-slate-50 text-slate-600 border-r border-slate-200 whitespace-nowrap"
                      >
                        지원자 및 순위
                      </th>
                      <th
                        colSpan={showObjectiveBreakdown ? 6 : 1}
                        className="py-2 px-3 bg-amber-50/70 text-amber-950 text-right border-r border-slate-200 whitespace-nowrap"
                      >
                        객관적 평가 · 고정 50점
                      </th>
                      <th
                        colSpan={6}
                        className="py-2 px-3 bg-slate-100/80 text-slate-800 text-center border-r border-slate-200 whitespace-nowrap"
                      >
                        주관적 평가 · 심사위원 5인 개별 채점 (50점)
                      </th>
                      <th
                        colSpan={2}
                        className="py-2 px-3 bg-civic-50 text-civic-950 text-right whitespace-nowrap"
                      >
                        최종 결과 · 100점 만점 (선발 {selectionQuota}명 내외)
                      </th>
                    </tr>

                    {/* Tier 2: Individual Columns */}
                    <tr className="bg-slate-50/80 border-b border-slate-200 text-xs font-semibold text-slate-600">
                      <th className="py-2.5 px-3 text-center whitespace-nowrap">
                        {sortMode === 'subjective' ? '주관 순위' : '종합 순위'}
                      </th>
                      <th className="py-2.5 px-3 whitespace-nowrap">지원번호</th>
                      <th className="py-2.5 px-3 border-r border-slate-200 whitespace-nowrap">지원자</th>
                      {showObjectiveBreakdown && (
                        <>
                          <th className="py-2.5 px-2 text-right whitespace-nowrap bg-amber-50/40">
                            ①지역
                            <div className="text-[10px] font-normal text-slate-400">(10)</div>
                          </th>
                          <th className="py-2.5 px-2 text-right whitespace-nowrap bg-amber-50/40">
                            ②경력
                            <div className="text-[10px] font-normal text-slate-400">(10)</div>
                          </th>
                          <th className="py-2.5 px-2 text-right whitespace-nowrap bg-amber-50/40">
                            ③채널
                            <div className="text-[10px] font-normal text-slate-400">(10)</div>
                          </th>
                          <th className="py-2.5 px-2 text-right whitespace-nowrap bg-amber-50/40">
                            ④구독
                            <div className="text-[10px] font-normal text-slate-400">(15)</div>
                          </th>
                          <th className="py-2.5 px-2 text-right whitespace-nowrap bg-amber-50/40">
                            ⑤우수
                            <div className="text-[10px] font-normal text-slate-400">(5)</div>
                          </th>
                        </>
                      )}
                      <th className="py-2.5 px-3 text-right whitespace-nowrap bg-amber-50/60 text-slate-800 border-r border-slate-200">
                        객관 고정
                        <div className="text-[10px] font-normal text-slate-500">(50점)</div>
                      </th>
                      {[0, 1, 2, 3, 4].map((idx) => (
                        <th key={idx} className="py-2.5 px-2.5 text-right whitespace-nowrap">
                          <div>심사 {idx + 1}</div>
                          {judges[idx] && (
                            <div className="text-[10px] font-normal text-slate-400">
                              {judges[idx].name}
                            </div>
                          )}
                        </th>
                      ))}
                      <th className="py-2.5 px-3 text-right whitespace-nowrap bg-slate-100/90 text-slate-900 border-r border-slate-200">
                        주관 평균
                        <div className="text-[10px] font-normal text-slate-500">(50점)</div>
                      </th>
                      <th className="py-2.5 px-3 text-right whitespace-nowrap bg-civic-50/80 text-civic-950">
                        종합 합계
                        <div className="text-[10px] font-normal text-civic-700">(100점)</div>
                      </th>
                      <th className="py-2.5 px-3 text-right whitespace-nowrap bg-civic-50/40">
                        선발·상태
                      </th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200 text-sm">
                    {displayedRows.map((row, rowIdx) => {
                      const obj = row.objectiveScore;
                      const interim = selectionAnalytics.interimMap.get(row.applicantId) ?? null;
                      const rankMeta = selectionAnalytics.rankMap.get(row.applicantId) ?? null;

                      const isSelected = rankMeta?.tier === 'selected';
                      const isReserve = rankMeta?.tier === 'reserve';

                      // Check if the cutline divider should render right AFTER this row (only in combined 100pt sort)
                      const nextRow = displayedRows[rowIdx + 1];
                      const nextRankMeta = nextRow
                        ? selectionAnalytics.rankMap.get(nextRow.applicantId) ?? null
                        : null;
                      const showCutlineAfter =
                        sortMode === 'combined' &&
                        isSelected &&
                        nextRow !== undefined &&
                        nextRankMeta?.tier !== 'selected';

                      const displayRank =
                        sortMode === 'subjective'
                          ? row.subjectiveRank
                          : row.combinedRank ?? (!selectionAnalytics.isOfficial ? rankMeta?.rank ?? null : null);
                      const displayTied =
                        sortMode === 'subjective'
                          ? row.subjectiveIsTied
                          : row.combinedRank !== null
                          ? row.combinedIsTied
                          : rankMeta?.isTied ?? false;
                      const isProvisionalRank =
                        sortMode !== 'subjective' && row.combinedRank === null && rankMeta !== null;

                      const effectiveObj = obj?.objectiveTotal ?? 0;
                      const effectiveSubj =
                        row.finalAverage !== null
                          ? row.finalAverage
                          : interim?.partialSubjAvg ?? null;
                      const effectiveCombined =
                        row.combinedTotal !== null
                          ? row.combinedTotal
                          : interim?.partialCombined ?? null;
                      const effectiveMot =
                        row.motivationAverage !== null
                          ? row.motivationAverage
                          : interim?.partialMotivationAvg ?? null;
                      const effectiveCon =
                        row.contentAverage !== null
                          ? row.contentAverage
                          : interim?.partialContentAvg ?? null;

                      const totalColSpan = (showObjectiveBreakdown ? 6 : 1) + 11;

                      return (
                        <Fragment key={row.applicantId}>
                          <tr
                            className={
                              isSelected
                                ? 'bg-emerald-50/40 hover:bg-emerald-50/70 transition-colors'
                                : isReserve
                                ? 'bg-amber-50/20 hover:bg-slate-50/80 transition-colors'
                                : 'hover:bg-slate-50/70 transition-colors'
                            }
                          >
                            {/* Rank */}
                            <td className="py-3 px-3 text-center whitespace-nowrap">
                              {displayRank !== null ? (
                                <div className="inline-flex flex-col items-center leading-tight">
                                  <span
                                    className={`font-mono text-xs font-bold tabular-nums ${
                                      isProvisionalRank
                                        ? 'text-slate-600'
                                        : isSelected
                                        ? 'text-emerald-800'
                                        : isReserve
                                        ? 'text-amber-800'
                                        : 'text-slate-700'
                                    }`}
                                  >
                                    {isProvisionalRank ? '임시 ' : ''}
                                    {displayTied ? `공동 ${displayRank}위` : `${displayRank}위`}
                                  </span>
                                </div>
                              ) : (
                                <span className="text-slate-400 font-mono text-xs">-</span>
                              )}
                            </td>

                            {/* Receipt Number */}
                            <td className="py-3 px-3 font-mono text-xs text-slate-600 tabular-nums whitespace-nowrap">
                              {row.receiptNumber}
                            </td>

                            {/* Applicant Name */}
                            <td className="py-3 px-3 font-semibold text-slate-900 border-r border-slate-200 whitespace-nowrap">
                              {row.applicantName}
                            </td>

                            {/* Optional Objective Breakdown ①~⑤ */}
                            {showObjectiveBreakdown && (
                              <>
                                <td className="py-3 px-2 text-right font-mono text-xs tabular-nums text-slate-700 bg-amber-50/20 whitespace-nowrap">
                                  {obj ? obj.regionScore : '-'}
                                </td>
                                <td className="py-3 px-2 text-right font-mono text-xs tabular-nums text-slate-700 bg-amber-50/20 whitespace-nowrap">
                                  {obj ? obj.careerScore : '-'}
                                </td>
                                <td className="py-3 px-2 text-right font-mono text-xs tabular-nums text-slate-700 bg-amber-50/20 whitespace-nowrap">
                                  {obj ? obj.channelScore : '-'}
                                </td>
                                <td className="py-3 px-2 text-right font-mono text-xs tabular-nums text-slate-700 bg-amber-50/20 whitespace-nowrap">
                                  {obj ? obj.subscriberScore : '-'}
                                </td>
                                <td className="py-3 px-2 text-right font-mono text-xs tabular-nums text-slate-700 bg-amber-50/20 whitespace-nowrap">
                                  {obj ? (obj.excellentBonus > 0 ? `+${obj.excellentBonus}` : '0') : '-'}
                                </td>
                              </>
                            )}

                            {/* Fixed Objective 50pt Total */}
                            <td className="py-3 px-3 text-right bg-amber-50/35 border-r border-slate-200 whitespace-nowrap">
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
                                className="group inline-flex flex-col items-end hover:bg-amber-100/60 px-2 py-0.5 rounded transition-colors"
                              >
                                {obj ? (
                                  <>
                                    <span className="font-mono text-xs font-bold text-slate-900 tabular-nums flex items-center gap-1">
                                      {obj.objectiveTotal}
                                      <span className="text-[10px] font-normal text-slate-400">/50</span>
                                      <Edit3 className="w-2.5 h-2.5 opacity-0 group-hover:opacity-70 text-civic-900" />
                                    </span>
                                    <span className="text-[10px] font-mono text-slate-500 tabular-nums">
                                      {obj.regionScore}+{obj.careerScore}+{obj.channelScore}+{obj.subscriberScore}
                                      {obj.excellentBonus > 0 ? `+${obj.excellentBonus}` : ''}
                                    </span>
                                  </>
                                ) : (
                                  <span className="font-mono text-xs text-amber-700 font-medium flex items-center gap-1">
                                    미매칭
                                    <Edit3 className="w-2.5 h-2.5 opacity-70" />
                                  </span>
                                )}
                              </button>
                            </td>

                            {/* 5 Individual Judges (50pt each) */}
                            {[0, 1, 2, 3, 4].map((idx) => {
                              const cell = row.judgeScores[idx];
                              if (!cell) {
                                return (
                                  <td
                                    key={idx}
                                    className="py-3 px-2.5 text-right font-mono text-xs text-slate-300 whitespace-nowrap"
                                  >
                                    -
                                  </td>
                                );
                              }
                              return (
                                <td key={cell.judgeId} className="py-3 px-2.5 text-right whitespace-nowrap">
                                  <button
                                    type="button"
                                    onClick={() => openScoreEdit(row, cell)}
                                    title="클릭하여 항목별 점수 확인 및 관리자 수정"
                                    className="group inline-flex flex-col items-end hover:bg-civic-50 px-1.5 py-0.5 rounded transition-colors"
                                  >
                                    <span
                                      className={`font-mono text-xs tabular-nums flex items-center gap-1 ${
                                        cell.status === 'completed'
                                          ? 'font-semibold text-slate-900'
                                          : cell.status === 'in_progress'
                                          ? 'text-amber-700 font-medium'
                                          : 'text-slate-300'
                                      }`}
                                    >
                                      {cell.status === 'completed' && cell.totalScore !== null
                                        ? `${cell.totalScore}`
                                        : cell.status === 'in_progress'
                                        ? '진행'
                                        : '-'}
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

                            {/* Subjective Average (50pt) with compact sub-breakdown */}
                            <td className="py-3 px-3 text-right bg-slate-50/90 border-r border-slate-200 whitespace-nowrap">
                              {effectiveSubj !== null ? (
                                <div
                                  className="inline-flex flex-col items-end"
                                  title={
                                    row.allCompleted
                                      ? `5인 평균 · 자기소개서 ${effectiveMot?.toFixed(1) ?? '-'} / 콘텐츠 ${effectiveCon?.toFixed(1) ?? '-'}`
                                      : `현재 완료된 ${row.completedCount}명 기준 임시 평균 (5인 완료 시 확정)`
                                  }
                                >
                                  <span
                                    className={`font-mono text-xs tabular-nums ${
                                      row.allCompleted
                                        ? 'font-bold text-slate-900'
                                        : 'font-medium text-slate-500'
                                    }`}
                                  >
                                    {effectiveSubj.toFixed(1)}
                                    <span className="text-[10px] font-normal text-slate-400">/50</span>
                                  </span>
                                  <span className="text-[10px] font-mono text-slate-400 tabular-nums">
                                    {row.allCompleted
                                      ? `콘 ${effectiveCon?.toFixed(1) ?? '-'}·소 ${effectiveMot?.toFixed(1) ?? '-'}`
                                      : `임시 (${row.completedCount}인)`}
                                  </span>
                                </div>
                              ) : (
                                <span className="font-mono text-xs text-slate-300">-</span>
                              )}
                            </td>

                            {/* Combined 100pt Total + Proportional Objective/Subjective Bar */}
                            <td className="py-3 px-3 text-right bg-civic-50/45 whitespace-nowrap">
                              {effectiveCombined !== null ? (
                                <div className="inline-flex flex-col items-end gap-1">
                                  <span
                                    className={`font-mono tabular-nums leading-none ${
                                      row.combinedTotal !== null
                                        ? isSelected
                                          ? 'text-sm font-bold text-emerald-900'
                                          : 'text-sm font-bold text-civic-950'
                                        : 'text-xs font-semibold text-civic-700'
                                    }`}
                                  >
                                    {effectiveCombined.toFixed(1)}
                                    <span className="text-[10px] font-normal text-slate-400 ml-0.5">점</span>
                                  </span>
                                  <svg
                                    viewBox="0 0 100 6"
                                    preserveAspectRatio="none"
                                    className="w-20 h-1.5 rounded-full overflow-hidden bg-slate-200/80"
                                    aria-label={`객관적 ${effectiveObj}점 + 주관적 ${effectiveSubj?.toFixed(1) ?? 0}점 = ${effectiveCombined.toFixed(1)}점`}
                                  >
                                    <title>{`객관적 ${effectiveObj}점 + 주관적 ${effectiveSubj?.toFixed(1) ?? 0}점 = ${effectiveCombined.toFixed(1)}점`}</title>
                                    <rect
                                      x="0"
                                      y="0"
                                      width={Math.min(50, Math.max(0, effectiveObj))}
                                      height="6"
                                      className="fill-amber-400"
                                    />
                                    <rect
                                      x={Math.min(50, Math.max(0, effectiveObj))}
                                      y="0"
                                      width={Math.min(50, Math.max(0, effectiveSubj ?? 0))}
                                      height="6"
                                      className={isSelected ? 'fill-emerald-600' : 'fill-civic-800'}
                                    />
                                  </svg>
                                </div>
                              ) : (
                                <span className="font-mono text-xs text-slate-300">-</span>
                              )}
                            </td>

                            {/* Selection Status & Completion */}
                            <td className="py-3 px-3 text-right text-xs whitespace-nowrap">
                              <div className="inline-flex flex-col items-end leading-tight gap-0.5">
                                {isSelected ? (
                                  <span
                                    className={`font-semibold ${
                                      rankMeta?.official ? 'text-emerald-700' : 'text-civic-800'
                                    }`}
                                  >
                                    {rankMeta?.official ? '선발권' : '예상 선발'}
                                    {selectionAnalytics.hasBoundaryTie &&
                                      rankMeta?.rank === selectionQuota && (
                                        <span className="text-amber-700 font-medium"> · 동점</span>
                                      )}
                                  </span>
                                ) : isReserve ? (
                                  <span className="font-medium text-amber-700">
                                    {rankMeta?.official ? '' : '예상 '}예비 {rankMeta?.reserveOrder}
                                  </span>
                                ) : row.allCompleted ? (
                                  <span className="text-slate-500">선발권 외</span>
                                ) : (
                                  <span className="text-slate-400">집계 중</span>
                                )}
                                <span className="text-[10px] font-mono tabular-nums text-slate-400">
                                  {row.allCompleted ? '5/5 완료' : `${row.completedCount}/5 완료`}
                                </span>
                              </div>
                            </td>
                          </tr>

                          {/* Selection Cutline Divider Row */}
                          {showCutlineAfter && (
                            <tr className="bg-emerald-50/90 border-y-2 border-emerald-500/60">
                              <td colSpan={totalColSpan} className="py-2 px-4">
                                <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                                  <span className="font-semibold text-emerald-900">
                                    ▲ {selectionAnalytics.isOfficial ? '선발 기준선' : '임시 선발 기준선'} · 상위{' '}
                                    {selectionQuota}명
                                    {selectionAnalytics.hasBoundaryTie
                                      ? ` (동점자 포함 ${selectionAnalytics.selectedCount}명)`
                                      : ''}
                                  </span>
                                  <span className="font-mono tabular-nums text-emerald-800">
                                    커트라인 {selectionAnalytics.cutlineScore?.toFixed(1) ?? '-'}점 · 아래부터 예비 후보
                                  </span>
                                </div>
                              </td>
                            </tr>
                          )}
                        </Fragment>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}
          </div>
          <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-500">
            <span>
              · 막대 색상 안내: <strong className="text-amber-600 font-medium">노란색</strong> = 객관적 고정(50점),{' '}
              <strong className="text-emerald-700 font-medium">초록</strong>/<strong className="text-civic-800 font-medium">남색</strong> = 주관적 5인 평균(50점)
            </span>
            <span>
              · 12명 내외 선발 인원은 상단 [- / +] 버튼으로 즉시 조정할 수 있습니다.
            </span>
          </div>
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
