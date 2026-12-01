import { useCallback, useEffect, useMemo, useState } from 'react';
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
} from 'lucide-react';
import {
  adminUpdateEvaluation,
  downloadResultsExcel,
  fetchAdminHistory,
  fetchAdminResults,
} from '../lib/api';
import type { AdminResultRow, EvaluationHistoryItem, JudgeScoreCell } from '../types';

interface ScoreEditTarget {
  applicantId: number;
  receiptNumber: string;
  applicantName: string;
  cell: JudgeScoreCell;
}

export function AdminResultsView() {
  const [activeSubTab, setActiveSubTab] = useState<'results' | 'history'>('results');
  const [judges, setJudges] = useState<Array<{ id: number; username: string; name: string; judgeOrder: number }>>([]);
  const [rows, setRows] = useState<AdminResultRow[]>([]);
  const [history, setHistory] = useState<EvaluationHistoryItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [exporting, setExporting] = useState(false);
  const [search, setSearch] = useState('');
  const [completionFilter, setCompletionFilter] = useState<'all' | 'completed' | 'incomplete'>('all');
  const [banner, setBanner] = useState<{ type: 'success' | 'error'; message: string } | null>(null);

  // Admin score edit modal
  const [editTarget, setEditTarget] = useState<ScoreEditTarget | null>(null);
  const [editContent, setEditContent] = useState('');
  const [editMotivation, setEditMotivation] = useState('');
  const [editReason, setEditReason] = useState('');
  const [editError, setEditError] = useState<string | null>(null);
  const [savingEdit, setSavingEdit] = useState(false);

  const loadData = useCallback(() => {
    setLoading(true);
    Promise.all([fetchAdminResults(), fetchAdminHistory()])
      .then(([resMatrix, resHistory]) => {
        setJudges(resMatrix.judges);
        setRows(resMatrix.rows);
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

  const filteredRows = useMemo(() => {
    const q = search.trim().toLowerCase();
    return rows.filter((r) => {
      if (completionFilter === 'completed' && !r.allCompleted) return false;
      if (completionFilter === 'incomplete' && r.allCompleted) return false;
      if (!q) return true;
      return (
        r.applicantName.toLowerCase().includes(q) ||
        r.receiptNumber.toLowerCase().includes(q)
      );
    });
  }, [rows, search, completionFilter]);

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

  const handleExcelDownload = async () => {
    setBanner(null);
    setExporting(true);
    try {
      await downloadResultsExcel();
      setBanner({ type: 'success', message: '전체 심사 결과 엑셀 파일(.xlsx)을 내려받았습니다.' });
    } catch (err: unknown) {
      setBanner({
        type: 'error',
        message: err instanceof Error ? err.message : '엑셀 다운로드에 실패했습니다.',
      });
    } finally {
      setExporting(false);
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

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4 pb-5 border-b border-slate-200">
        <div>
          <p className="text-xs text-slate-500">
            5인 산술평균 자동 계산 · 동점자 공동 순위 처리 · 변경 이력 감사 로그
          </p>
          <h1 className="mt-1 text-2xl font-bold tracking-tight text-slate-900">심사 결과 및 최종 순위</h1>
        </div>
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
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
        <div className="flex items-center gap-3 flex-wrap">
          <div className="inline-flex items-center p-1 bg-slate-200/70 rounded-lg">
            <button
              type="button"
              onClick={() => setActiveSubTab('results')}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                activeSubTab === 'results'
                  ? 'bg-white text-slate-900 shadow-xs font-semibold'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <Table2 className="w-3.5 h-3.5" />
              <span>결과 및 순위 ({rows.length})</span>
            </button>
            <button
              type="button"
              onClick={() => setActiveSubTab('history')}
              className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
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
                  className={`px-2.5 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                    completionFilter === key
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

        <div className="relative w-full lg:w-72">
          <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder={
              activeSubTab === 'results' ? '접수번호 또는 지원자 이름 검색' : '지원자, 평가자, 수정 사유 검색'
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
          <p className="text-xs text-slate-500">
            · 최종 평균 점수는 최고·최저점 제외 없이 5명 전체 총점의 산술평균(소수점 첫째 자리)으로 자동 계산됩니다. 개별 평가자 점수를 클릭하면 항목별 점수를 확인하거나 관리자 권한으로 수정(이력 기록)할 수 있습니다.
          </p>

          <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
            {filteredRows.length === 0 ? (
              <div className="py-16 text-center text-sm text-slate-500">
                표시할 심사 결과 데이터가 없습니다.
              </div>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse">
                  <thead>
                    <tr className="bg-slate-50 border-b border-slate-200 text-xs font-semibold text-slate-600">
                      <th className="py-3 px-3 text-center whitespace-nowrap">최종 순위</th>
                      <th className="py-3 px-3 whitespace-nowrap">접수번호</th>
                      <th className="py-3 px-3 whitespace-nowrap">지원자</th>
                      {[0, 1, 2, 3, 4].map((idx) => (
                        <th key={idx} className="py-3 px-3 text-right whitespace-nowrap">
                          <div>평가자 {idx + 1}</div>
                          {judges[idx] && (
                            <div className="text-[11px] font-normal text-slate-400">
                              {judges[idx].name}
                            </div>
                          )}
                        </th>
                      ))}
                      <th className="py-3 px-3 text-right whitespace-nowrap bg-slate-100/70">
                        콘텐츠 평균
                        <div className="text-[10px] font-normal text-slate-400">(30점)</div>
                      </th>
                      <th className="py-3 px-3 text-right whitespace-nowrap bg-slate-100/70">
                        지원동기 평균
                        <div className="text-[10px] font-normal text-slate-400">(20점)</div>
                      </th>
                      <th className="py-3 px-3 text-right whitespace-nowrap bg-civic-50 text-civic-950">
                        최종 평균
                        <div className="text-[10px] font-normal text-civic-700">(50점)</div>
                      </th>
                      <th className="py-3 px-3 text-right whitespace-nowrap">완료 여부</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200 text-sm">
                    {filteredRows.map((row) => (
                      <tr key={row.applicantId} className="hover:bg-slate-50/70">
                        <td className="py-3 px-3 text-center font-mono text-xs font-bold tabular-nums whitespace-nowrap">
                          {row.rank !== null ? (
                            <span className={row.rank <= 3 ? 'text-civic-900' : 'text-slate-800'}>
                              {row.isTied ? `공동 ${row.rank}위` : `${row.rank}위`}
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
                        {[0, 1, 2, 3, 4].map((idx) => {
                          const cell = row.judgeScores[idx];
                          if (!cell) {
                            return (
                              <td
                                key={idx}
                                className="py-3 px-3 text-right font-mono text-xs text-slate-300 whitespace-nowrap"
                              >
                                미배정
                              </td>
                            );
                          }
                          return (
                            <td key={cell.judgeId} className="py-3 px-3 text-right whitespace-nowrap">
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
                        <td className="py-3 px-3 text-right font-mono text-xs text-slate-700 tabular-nums bg-slate-50/70 whitespace-nowrap">
                          {row.contentAverage !== null ? row.contentAverage.toFixed(1) : '-'}
                        </td>
                        <td className="py-3 px-3 text-right font-mono text-xs text-slate-700 tabular-nums bg-slate-50/70 whitespace-nowrap">
                          {row.motivationAverage !== null ? row.motivationAverage.toFixed(1) : '-'}
                        </td>
                        <td className="py-3 px-3 text-right font-mono text-sm font-bold text-civic-950 tabular-nums bg-civic-50/60 whitespace-nowrap">
                          {row.finalAverage !== null ? row.finalAverage.toFixed(1) : '-'}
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
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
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

      {/* Admin Score Edit Modal */}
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
