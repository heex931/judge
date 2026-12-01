import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  ArrowLeft,
  ChevronLeft,
  ChevronRight,
  ExternalLink,
  Save,
  CheckCircle2,
  AlertCircle,
  Loader2,
  Link2Off,
  Info,
} from 'lucide-react';
import { fetchJudgeApplicantDetail, saveJudgeEvaluation } from '../lib/api';
import { EVALUATION_CRITERIA } from '../types';
import type { JudgeApplicantDetail, PdfDocType } from '../types';
import { PdfViewer } from './PdfViewer';
import { StatusText } from './StatusText';

interface JudgeEvaluateViewProps {
  applicantId: number;
  orderedIds: number[];
  onNavigateApplicant: (nextApplicantId: number) => void;
  onBackToList: () => void;
}

type PendingAction =
  | { type: 'list' }
  | { type: 'applicant'; targetId: number }
  | null;

export function JudgeEvaluateView({
  applicantId,
  orderedIds,
  onNavigateApplicant,
  onBackToList,
}: JudgeEvaluateViewProps) {
  const [detail, setDetail] = useState<JudgeApplicantDetail | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [activeDocType, setActiveDocType] = useState<PdfDocType>('intro');

  // Editable form state
  const [contentInput, setContentInput] = useState('');
  const [motivationInput, setMotivationInput] = useState('');
  const [commentInput, setCommentInput] = useState('');
  const [contentError, setContentError] = useState<string | null>(null);
  const [motivationError, setMotivationError] = useState<string | null>(null);

  const [saving, setSaving] = useState(false);
  const [feedback, setFeedback] = useState<{ type: 'success' | 'error'; message: string } | null>(null);
  const [pendingNav, setPendingNav] = useState<PendingAction>(null);

  const currentIndex = orderedIds.indexOf(applicantId);
  const prevApplicantId = currentIndex > 0 ? orderedIds[currentIndex - 1] : null;
  const nextApplicantId =
    currentIndex >= 0 && currentIndex < orderedIds.length - 1 ? orderedIds[currentIndex + 1] : null;

  const loadDetail = useCallback(() => {
    let active = true;
    setLoading(true);
    setLoadError(null);
    setFeedback(null);
    setContentError(null);
    setMotivationError(null);

    fetchJudgeApplicantDetail(applicantId)
      .then((res) => {
        if (!active) return;
        const app = res.applicant;
        setDetail(app);
        setActiveDocType(app.hasPdf ? 'intro' : app.hasSnsPdf ? 'sns' : 'intro');
        setContentInput(app.evaluation.contentScore !== null ? String(app.evaluation.contentScore) : '');
        setMotivationInput(
          app.evaluation.motivationScore !== null ? String(app.evaluation.motivationScore) : ''
        );
        setCommentInput(app.evaluation.comment || '');
        setLoading(false);
      })
      .catch((err: unknown) => {
        if (!active) return;
        setLoadError(err instanceof Error ? err.message : '지원자 정보를 불러오지 못했습니다.');
        setLoading(false);
      });

    return () => {
      active = false;
    };
  }, [applicantId]);

  useEffect(() => {
    return loadDetail();
  }, [loadDetail]);

  const parsedContent = useMemo(() => {
    if (contentInput.trim() === '') return null;
    const n = Number(contentInput);
    return Number.isInteger(n) && n >= 0 && n <= 30 ? n : null;
  }, [contentInput]);

  const parsedMotivation = useMemo(() => {
    if (motivationInput.trim() === '') return null;
    const n = Number(motivationInput);
    return Number.isInteger(n) && n >= 0 && n <= 20 ? n : null;
  }, [motivationInput]);

  const liveTotal = useMemo(() => {
    if (parsedContent === null && parsedMotivation === null) return null;
    return (parsedContent ?? 0) + (parsedMotivation ?? 0);
  }, [parsedContent, parsedMotivation]);

  const isDirty = useMemo(() => {
    if (!detail) return false;
    const origContent = detail.evaluation.contentScore !== null ? String(detail.evaluation.contentScore) : '';
    const origMotivation =
      detail.evaluation.motivationScore !== null ? String(detail.evaluation.motivationScore) : '';
    const origComment = detail.evaluation.comment || '';
    return contentInput !== origContent || motivationInput !== origMotivation || commentInput !== origComment;
  }, [detail, contentInput, motivationInput, commentInput]);

  // Warn browser refresh if unsaved changes exist
  useEffect(() => {
    if (!isDirty) return;
    const onBeforeUnload = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = '';
    };
    window.addEventListener('beforeunload', onBeforeUnload);
    return () => window.removeEventListener('beforeunload', onBeforeUnload);
  }, [isDirty]);

  const handleScoreChange = (
    raw: string,
    max: number,
    setter: (v: string) => void,
    errSetter: (e: string | null) => void
  ) => {
    setFeedback(null);
    if (raw === '') {
      setter('');
      errSetter(null);
      return;
    }
    // Block non-digits, decimal points, negative signs
    if (!/^\d+$/.test(raw)) {
      errSetter('소수점이나 음수 없이 0 이상의 정수만 입력할 수 있습니다.');
      return;
    }
    const normalized = String(parseInt(raw, 10));
    const num = Number(normalized);
    if (num > max) {
      errSetter(`최대 배점(${max}점)을 초과하여 입력할 수 없습니다.`);
      return;
    }
    setter(normalized);
    errSetter(null);
  };

  const performSave = async (mode: 'in_progress' | 'completed'): Promise<boolean> => {
    setFeedback(null);
    if (contentError || motivationError) {
      setFeedback({ type: 'error', message: '입력한 점수의 오류를 먼저 확인해 주세요.' });
      return false;
    }

    if (mode === 'completed' && (parsedContent === null || parsedMotivation === null)) {
      setFeedback({
        type: 'error',
        message: '콘텐츠 제작 능력(30점)과 지원동기 및 활동계획(20점) 점수를 모두 입력해야 심사 완료할 수 있습니다.',
      });
      return false;
    }

    setSaving(true);
    try {
      const res = await saveJudgeEvaluation(applicantId, {
        contentScore: parsedContent,
        motivationScore: parsedMotivation,
        status: mode,
        comment: commentInput,
      });
      setDetail((prev) => (prev ? { ...prev, evaluation: res.evaluation } : prev));
      setContentInput(res.evaluation.contentScore !== null ? String(res.evaluation.contentScore) : '');
      setMotivationInput(
        res.evaluation.motivationScore !== null ? String(res.evaluation.motivationScore) : ''
      );
      setCommentInput(res.evaluation.comment || '');
      setFeedback({
        type: 'success',
        message:
          mode === 'completed'
            ? '평가 완료 및 제출이 정상적으로 저장되었습니다.'
            : '입력하신 점수가 임시 저장되었습니다.',
      });
      return true;
    } catch (err: unknown) {
      setFeedback({
        type: 'error',
        message: err instanceof Error ? err.message : '점수 저장에 실패했습니다. 다시 시도해 주세요.',
      });
      return false;
    } finally {
      setSaving(false);
    }
  };

  const requestNavigation = (action: PendingAction) => {
    if (!action) return;
    if (isDirty) {
      setPendingNav(action);
      return;
    }
    executeNavigation(action);
  };

  const executeNavigation = (action: PendingAction) => {
    setPendingNav(null);
    if (!action) return;
    if (action.type === 'list') {
      onBackToList();
    } else {
      onNavigateApplicant(action.targetId);
    }
  };

  const contentCriterion = EVALUATION_CRITERIA[0];
  const motivationCriterion = EVALUATION_CRITERIA[1];

  return (
    <div className="flex flex-col h-[calc(100vh-57px)] bg-slate-100">
      {/* Evaluation Sub-header Bar */}
      <div className="bg-white border-b border-slate-200 px-5 py-2.5 flex items-center justify-between gap-4 shrink-0">
        <div className="flex items-center gap-4 min-w-0">
          <button
            type="button"
            onClick={() => requestNavigation({ type: 'list' })}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-slate-700 bg-white border border-slate-300 rounded-md hover:bg-slate-50 transition-colors whitespace-nowrap shrink-0"
          >
            <ArrowLeft className="w-3.5 h-3.5" />
            <span>지원자 목록</span>
          </button>

          {detail && (
            <div className="flex items-center gap-2.5 min-w-0">
              <span className="font-mono text-xs font-semibold text-civic-900 tabular-nums shrink-0">
                {detail.receiptNumber}
              </span>
              <span className="text-slate-300" aria-hidden="true">/</span>
              <h1 className="text-base font-bold text-slate-900 truncate">{detail.name}</h1>
              <span className="text-slate-300" aria-hidden="true">·</span>
              <StatusText status={detail.evaluation.status} />
              {isDirty && (
                <span className="text-xs font-medium text-amber-700 whitespace-nowrap">
                  · 저장되지 않은 변경사항 있음
                </span>
              )}
            </div>
          )}
        </div>

        {/* Prev / Next Applicant Navigation */}
        <div className="flex items-center gap-2 shrink-0">
          {orderedIds.length > 0 && currentIndex >= 0 && (
            <span className="text-xs font-mono tabular-nums text-slate-500 mr-1">
              {currentIndex + 1} / {orderedIds.length}
            </span>
          )}
          <button
            type="button"
            disabled={prevApplicantId === null}
            onClick={() =>
              prevApplicantId !== null && requestNavigation({ type: 'applicant', targetId: prevApplicantId })
            }
            className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-md hover:bg-slate-50 disabled:opacity-40 transition-colors whitespace-nowrap"
          >
            <ChevronLeft className="w-3.5 h-3.5" />
            <span>이전 지원자</span>
          </button>
          <button
            type="button"
            disabled={nextApplicantId === null}
            onClick={() =>
              nextApplicantId !== null && requestNavigation({ type: 'applicant', targetId: nextApplicantId })
            }
            className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-md hover:bg-slate-50 disabled:opacity-40 transition-colors whitespace-nowrap"
          >
            <span>다음 지원자</span>
            <ChevronRight className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>

      {/* Main Split Workspace */}
      {loading ? (
        <div className="flex-1 flex flex-col items-center justify-center gap-3 text-slate-500">
          <Loader2 className="w-7 h-7 animate-spin text-civic-900" />
          <span className="text-sm">지원자 심사 자료를 불러오는 중입니다...</span>
        </div>
      ) : loadError || !detail ? (
        <div className="flex-1 flex flex-col items-center justify-center gap-3 text-red-700 p-6">
          <AlertCircle className="w-7 h-7" />
          <p className="text-sm font-semibold">{loadError || '지원자 정보를 찾을 수 없습니다.'}</p>
          <button
            type="button"
            onClick={onBackToList}
            className="mt-2 px-4 py-2 text-xs font-semibold text-white bg-civic-900 rounded-md"
          >
            목록으로 돌아가기
          </button>
        </div>
      ) : (
        <div className="flex-1 min-h-0 grid grid-cols-1 lg:grid-cols-12 gap-0 overflow-hidden">
          {/* LEFT PANE: PDF Viewer + SNS Content URLs (PRD 4-2 & 5) */}
          <section className="lg:col-span-7 flex flex-col min-h-0 border-r border-slate-200 bg-slate-100">
            {/* SNS Content URLs Bar */}
            <div className="bg-white border-b border-slate-200 px-5 py-3.5 shrink-0">
              <div className="flex items-center justify-between gap-2 mb-2.5">
                <h2 className="text-xs font-bold text-slate-800">
                  제출 SNS 콘텐츠 URL ({detail.snsContents.length}건)
                </h2>
                <span className="text-[11px] text-slate-500">
                  클릭 시 원본 콘텐츠가 새 브라우저 탭에서 열립니다.
                </span>
              </div>

              {detail.snsContents.length === 0 ? (
                <div className="flex items-center gap-2 py-2 px-3 bg-slate-50 border border-slate-200 rounded-md text-xs text-slate-500">
                  <Link2Off className="w-3.5 h-3.5 shrink-0" />
                  <span>URL 없음</span>
                </div>
              ) : (
                <div className="space-y-2 max-h-36 overflow-y-auto pr-1">
                  {detail.snsContents.map((sns, idx) => (
                    <div
                      key={sns.id}
                      className="flex items-center justify-between gap-3 px-3 py-2 bg-slate-50 border border-slate-200 rounded-md"
                    >
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-2 text-xs">
                          <span className="font-mono text-slate-400 tabular-nums shrink-0">#{idx + 1}</span>
                          <span className="font-semibold text-civic-900 shrink-0">{sns.platform}</span>
                          <span className="text-slate-300" aria-hidden="true">·</span>
                          <span className="font-medium text-slate-800 truncate">{sns.title}</span>
                        </div>
                        <p className="text-[11px] font-mono text-slate-500 truncate mt-0.5">{sns.url}</p>
                      </div>
                      <a
                        href={sns.url}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-bold text-white bg-blue-600 hover:bg-blue-700 border border-blue-700 rounded-md shadow-xs focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-blue-600 transition-colors whitespace-nowrap shrink-0"
                      >
                        <span>새 탭에서 열기</span>
                        <ExternalLink className="w-3.5 h-3.5" />
                      </a>
                    </div>
                  ))}
                </div>
              )}

              {detail.snsContents.length > 0 && (
                <p className="mt-2 flex items-center gap-1.5 text-[11px] text-slate-500">
                  <Info className="w-3.5 h-3.5 shrink-0 text-slate-400" />
                  <span>
                    SNS 플랫폼 로그인 요구·비공개 전환·게시물 삭제로 접속이 어려운 경우에도 원본 URL 기준으로 확인 후 심사하며, 잘못된 URL은 관리자에게 수정을 요청해 주세요.
                  </span>
                </p>
              )}
            </div>

            {/* Document Switcher + PDF Original Viewer */}
            <div className="flex-1 min-h-0 flex flex-col p-4 gap-3">
              <div className="flex items-center justify-between gap-3 shrink-0">
                <div className="inline-flex items-center p-1 bg-slate-200/80 rounded-lg">
                  <button
                    type="button"
                    onClick={() => setActiveDocType('intro')}
                    className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                      activeDocType === 'intro'
                        ? 'bg-white text-slate-900 shadow-xs font-semibold'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    자기소개서 PDF {!detail.hasPdf && '(미등록)'}
                  </button>
                  <button
                    type="button"
                    onClick={() => setActiveDocType('sns')}
                    className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                      activeDocType === 'sns'
                        ? 'bg-white text-slate-900 shadow-xs font-semibold'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    포천시 SNS 콘텐츠 PDF {!detail.hasSnsPdf && '(미등록)'}
                  </button>
                </div>
                <span className="text-[11px] text-slate-500 whitespace-nowrap">
                  제출 PDF 두 파일을 전환하며 원본 그대로 열람할 수 있습니다.
                </span>
              </div>

              <div className="flex-1 min-h-0">
                <PdfViewer
                  applicantId={detail.id}
                  docType={activeDocType}
                  hasPdf={activeDocType === 'sns' ? detail.hasSnsPdf : detail.hasPdf}
                  pdfOriginalName={
                    activeDocType === 'sns' ? detail.snsPdfOriginalName : detail.pdfOriginalName
                  }
                  emptyTitle={
                    activeDocType === 'sns' ? 'SNS 콘텐츠 PDF 미등록' : '자기소개서 PDF 미등록'
                  }
                />
              </div>
            </div>
          </section>

          {/* RIGHT PANE: Fixed 2-Item Qualitative Evaluation Sheet (PRD Section 6) */}
          <section className="lg:col-span-5 flex flex-col min-h-0 bg-white">
            <div className="flex-1 overflow-y-auto px-6 py-5 space-y-6">
              {/* Sheet Title */}
              <div className="pb-4 border-b border-slate-200 flex items-baseline justify-between gap-4">
                <div>
                  <h2 className="text-base font-bold text-slate-900">정성평가표</h2>
                  <p className="text-xs text-slate-500 mt-0.5">
                    확정된 2개 정성평가 항목에 대해 정수 점수를 입력해 주세요.
                  </p>
                </div>
                <span className="text-xs font-mono font-semibold text-slate-700 tabular-nums shrink-0">
                  배점 합계 50점
                </span>
              </div>

              {feedback && (
                <div
                  className={`p-3.5 rounded-lg border flex items-start gap-2.5 text-xs font-medium leading-relaxed ${
                    feedback.type === 'success'
                      ? 'bg-emerald-50 border-emerald-200 text-emerald-900'
                      : 'bg-red-50 border-red-200 text-red-900'
                  }`}
                >
                  {feedback.type === 'success' ? (
                    <CheckCircle2 className="w-4 h-4 shrink-0 mt-0.5 text-emerald-700" />
                  ) : (
                    <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 text-red-700" />
                  )}
                  <div className="flex-1">
                    <p>{feedback.message}</p>
                    {feedback.type === 'success' && nextApplicantId !== null && (
                      <button
                        type="button"
                        onClick={() => requestNavigation({ type: 'applicant', targetId: nextApplicantId })}
                        className="mt-2 inline-flex items-center gap-1 text-xs font-semibold text-civic-900 underline underline-offset-2"
                      >
                        <span>다음 지원자 심사로 바로 이동</span>
                        <ChevronRight className="w-3.5 h-3.5" />
                      </button>
                    )}
                  </div>
                </div>
              )}

              {/* Criterion 1: 콘텐츠 제작 능력 (30점) */}
              <div className="space-y-3">
                <div className="flex items-center justify-between gap-3">
                  <div>
                    <h3 className="text-sm font-bold text-slate-900">
                      ① {contentCriterion.name}
                    </h3>
                    <p className="text-xs text-slate-500">배점 범위: 0 ~ 30점 (정수 입력)</p>
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    <input
                      type="text"
                      inputMode="numeric"
                      aria-label="콘텐츠 제작 능력 점수"
                      value={contentInput}
                      onChange={(e) =>
                        handleScoreChange(e.target.value, 30, setContentInput, setContentError)
                      }
                      placeholder="0~30"
                      className={`w-28 px-3.5 py-2 text-right font-mono text-base font-bold tabular-nums rounded-lg border-2 shadow-xs focus:outline-none transition-colors ${
                        contentError
                          ? 'border-red-500 bg-red-50 text-red-900 focus:border-red-600 focus:ring-4 focus:ring-red-500/20'
                          : parsedContent !== null
                          ? 'border-emerald-600 bg-emerald-50/40 text-slate-950 focus:bg-white focus:border-emerald-700 focus:ring-4 focus:ring-emerald-500/20'
                          : 'border-blue-500 bg-blue-50/70 text-blue-950 placeholder:text-blue-500/80 focus:bg-white focus:border-blue-700 focus:ring-4 focus:ring-blue-500/20'
                      }`}
                    />
                    <span className="text-sm font-mono text-slate-500 tabular-nums">/ 30점</span>
                  </div>
                </div>

                {contentError && (
                  <p className="text-xs font-medium text-red-700">{contentError}</p>
                )}

                <div className="border border-slate-200 rounded-lg overflow-hidden">
                  <table className="w-full text-left border-collapse text-xs">
                    <thead>
                      <tr className="bg-slate-50 border-b border-slate-200 text-slate-600">
                        <th className="py-2 px-3 font-semibold">평가 기준</th>
                        <th className="py-2 px-3 text-right font-semibold w-24">점수 구간</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-200">
                      {contentCriterion.bands.map((band) => {
                        const matched =
                          parsedContent !== null && parsedContent >= band.min && parsedContent <= band.max;
                        return (
                          <tr
                            key={band.grade}
                            className={matched ? 'bg-civic-50 text-civic-950 font-semibold' : 'text-slate-700'}
                          >
                            <td className="py-2.5 px-3">
                              <span className="mr-1.5">{band.grade}</span>
                              <span>{band.label}</span>
                            </td>
                            <td className="py-2.5 px-3 text-right font-mono tabular-nums whitespace-nowrap">
                              {band.range}
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              </div>

              {/* Criterion 2: 지원동기 및 활동계획 (20점) */}
              <div className="space-y-3 pt-2 border-t border-slate-200">
                <div className="flex items-center justify-between gap-3">
                  <div>
                    <h3 className="text-sm font-bold text-slate-900">
                      ② {motivationCriterion.name}
                    </h3>
                    <p className="text-xs text-slate-500">배점 범위: 0 ~ 20점 (정수 입력)</p>
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    <input
                      type="text"
                      inputMode="numeric"
                      aria-label="지원동기 및 활동계획 점수"
                      value={motivationInput}
                      onChange={(e) =>
                        handleScoreChange(e.target.value, 20, setMotivationInput, setMotivationError)
                      }
                      placeholder="0~20"
                      className={`w-28 px-3.5 py-2 text-right font-mono text-base font-bold tabular-nums rounded-lg border-2 shadow-xs focus:outline-none transition-colors ${
                        motivationError
                          ? 'border-red-500 bg-red-50 text-red-900 focus:border-red-600 focus:ring-4 focus:ring-red-500/20'
                          : parsedMotivation !== null
                          ? 'border-emerald-600 bg-emerald-50/40 text-slate-950 focus:bg-white focus:border-emerald-700 focus:ring-4 focus:ring-emerald-500/20'
                          : 'border-blue-500 bg-blue-50/70 text-blue-950 placeholder:text-blue-500/80 focus:bg-white focus:border-blue-700 focus:ring-4 focus:ring-blue-500/20'
                      }`}
                    />
                    <span className="text-sm font-mono text-slate-500 tabular-nums">/ 20점</span>
                  </div>
                </div>

                {motivationError && (
                  <p className="text-xs font-medium text-red-700">{motivationError}</p>
                )}

                <div className="border border-slate-200 rounded-lg overflow-hidden">
                  <table className="w-full text-left border-collapse text-xs">
                    <thead>
                      <tr className="bg-slate-50 border-b border-slate-200 text-slate-600">
                        <th className="py-2 px-3 font-semibold">평가 기준</th>
                        <th className="py-2 px-3 text-right font-semibold w-24">점수 구간</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-200">
                      {motivationCriterion.bands.map((band) => {
                        const matched =
                          parsedMotivation !== null &&
                          parsedMotivation >= band.min &&
                          parsedMotivation <= band.max;
                        return (
                          <tr
                            key={band.grade}
                            className={matched ? 'bg-civic-50 text-civic-950 font-semibold' : 'text-slate-700'}
                          >
                            <td className="py-2.5 px-3">
                              <span className="mr-1.5">{band.grade}</span>
                              <span>{band.label}</span>
                            </td>
                            <td className="py-2.5 px-3 text-right font-mono tabular-nums whitespace-nowrap">
                              {band.range}
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              </div>

              {/* Optional Judge Memo */}
              <div className="pt-2 border-t border-slate-200">
                <label htmlFor="judge-memo" className="block text-xs font-semibold text-slate-700 mb-1.5">
                  심사 참고 의견 (선택 · 본인 확인용)
                </label>
                <textarea
                  id="judge-memo"
                  rows={2}
                  value={commentInput}
                  onChange={(e) => setCommentInput(e.target.value)}
                  placeholder="콘텐츠 완성도나 활동 계획 관련 간단한 메모를 남길 수 있습니다."
                  className="w-full px-3 py-2 text-xs bg-white border border-slate-300 rounded-lg focus:outline-none focus:border-civic-900 resize-none"
                />
              </div>

              {/* Timestamps */}
              {(detail.evaluation.updatedAt || detail.evaluation.submittedAt) && (
                <div className="text-[11px] text-slate-500 font-mono tabular-nums space-y-0.5">
                  {detail.evaluation.updatedAt && <p>최근 저장: {detail.evaluation.updatedAt}</p>}
                  {detail.evaluation.submittedAt && <p>평가 완료: {detail.evaluation.submittedAt}</p>}
                </div>
              )}
            </div>

            {/* Sticky Total & Submit Footer */}
            <div className="border-t border-slate-200 bg-slate-50 px-6 py-4 shrink-0 space-y-3">
              <div className="flex items-baseline justify-between">
                <div>
                  <span className="text-xs font-semibold text-slate-600">정성평가 자동 합산 총점</span>
                  <p className="text-[11px] text-slate-500 font-mono tabular-nums">
                    콘텐츠({parsedContent ?? '-'}) + 지원동기({parsedMotivation ?? '-'})
                  </p>
                </div>
                <div className="text-right font-mono tabular-nums">
                  <span className="text-2xl font-bold text-civic-900">
                    {liveTotal !== null ? liveTotal : '-'}
                  </span>
                  <span className="text-sm text-slate-500 ml-1">/ 50점</span>
                </div>
              </div>

              <div className="grid grid-cols-2 gap-3">
                <button
                  type="button"
                  disabled={saving}
                  onClick={() => performSave('in_progress')}
                  className="py-2.5 px-4 text-xs font-semibold text-slate-800 bg-white border border-slate-300 rounded-lg hover:bg-slate-100 disabled:opacity-50 transition-colors flex items-center justify-center gap-1.5 whitespace-nowrap"
                >
                  <Save className="w-3.5 h-3.5" />
                  <span>임시 저장</span>
                </button>
                <button
                  type="button"
                  disabled={saving || parsedContent === null || parsedMotivation === null}
                  onClick={() => performSave('completed')}
                  className="py-2.5 px-4 text-xs font-bold text-white bg-emerald-600 hover:bg-emerald-700 shadow-sm ring-1 ring-emerald-700/20 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-emerald-600 disabled:bg-slate-200 disabled:text-slate-500 disabled:ring-slate-300 disabled:shadow-none disabled:cursor-not-allowed rounded-lg transition-colors flex items-center justify-center gap-1.5 whitespace-nowrap"
                >
                  {saving ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <CheckCircle2 className="w-3.5 h-3.5" />
                  )}
                  <span>
                    {detail.evaluation.status === 'completed' ? '완료 점수 수정 저장' : '평가 완료 및 제출'}
                  </span>
                </button>
              </div>
            </div>
          </section>
        </div>
      )}

      {/* Unsaved Changes Guard Modal (PRD 9-3 & 13) */}
      {pendingNav && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
          <div className="bg-white border border-slate-200 rounded-xl max-w-md w-full p-6 shadow-xl">
            <h3 className="text-base font-bold text-slate-900">저장되지 않은 점수가 있습니다</h3>
            <p className="mt-2 text-sm text-slate-600 leading-relaxed">
              현재 입력 중인 평가 점수가 아직 저장되지 않았습니다. 이동하기 전에 임시 저장하시겠습니까?
            </p>
            <div className="mt-6 flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => setPendingNav(null)}
                className="px-3.5 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-md hover:bg-slate-50 whitespace-nowrap"
              >
                계속 작성
              </button>
              <button
                type="button"
                onClick={() => executeNavigation(pendingNav)}
                className="px-3.5 py-2 text-xs font-medium text-red-700 bg-red-50 border border-red-200 rounded-md hover:bg-red-100 whitespace-nowrap"
              >
                저장하지 않고 이동
              </button>
              <button
                type="button"
                disabled={saving}
                onClick={async () => {
                  const ok = await performSave('in_progress');
                  if (ok) executeNavigation(pendingNav);
                }}
                className="px-3.5 py-2 text-xs font-semibold text-white bg-civic-900 rounded-md hover:bg-civic-800 whitespace-nowrap"
              >
                임시 저장 후 이동
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
