import { useEffect, useMemo, useState } from 'react';
import { Search, FileText, Link2, ArrowRight, Loader2, AlertCircle } from 'lucide-react';
import { fetchJudgeApplicants } from '../lib/api';
import type { AuthUser, EvaluationStatus, JudgeApplicantListItem } from '../types';
import { StatusText } from './StatusText';

interface JudgeListViewProps {
  user: AuthUser;
  onSelectApplicant: (applicantId: number, orderedIds: number[]) => void;
}

export function JudgeListView({ user, onSelectApplicant }: JudgeListViewProps) {
  const [applicants, setApplicants] = useState<JudgeApplicantListItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<'all' | EvaluationStatus>('all');

  useEffect(() => {
    let active = true;
    setLoading(true);
    setError(null);
    fetchJudgeApplicants()
      .then((res) => {
        if (!active) return;
        setApplicants(res.applicants);
        setLoading(false);
      })
      .catch((err: unknown) => {
        if (!active) return;
        setError(err instanceof Error ? err.message : '지원자 목록을 불러오지 못했습니다.');
        setLoading(false);
      });
    return () => {
      active = false;
    };
  }, []);

  const stats = useMemo(() => {
    const total = applicants.length;
    const completed = applicants.filter((a) => a.evaluationStatus === 'completed').length;
    const inProgress = applicants.filter((a) => a.evaluationStatus === 'in_progress').length;
    const pending = applicants.filter((a) => a.evaluationStatus === 'pending').length;
    const rate = total > 0 ? Math.round((completed / total) * 100) : 0;
    return { total, completed, inProgress, pending, rate };
  }, [applicants]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return applicants.filter((a) => {
      if (statusFilter !== 'all' && a.evaluationStatus !== statusFilter) return false;
      if (!q) return true;
      return (
        a.name.toLowerCase().includes(q) ||
        a.receiptNumber.toLowerCase().includes(q)
      );
    });
  }, [applicants, search, statusFilter]);

  const orderedIds = useMemo(() => filtered.map((a) => a.id), [filtered]);

  return (
    <div className="max-w-[1320px] mx-auto px-6 py-8">
      {/* Page Header */}
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4 pb-6 border-b border-slate-200">
        <div>
          <p className="text-xs text-slate-500">
            심사위원 독립 평가 공간 · {user.judgeOrder ? `평가자 ${user.judgeOrder}` : '심사위원'} ({user.name})
          </p>
          <h1 className="mt-1 text-2xl font-bold tracking-tight text-slate-900">
            심사 대상자 목록
          </h1>
        </div>
        <p className="text-xs text-slate-500">
          본인의 평가 점수만 저장·조회되며 다른 심사위원의 점수는 비공개로 관리됩니다.
        </p>
      </div>

      {/* Personal Progress Strip */}
      <div className="mt-6 grid grid-cols-2 lg:grid-cols-4 bg-white border border-slate-200 rounded-lg divide-y lg:divide-y-0 lg:divide-x divide-slate-200">
        <div className="p-5">
          <p className="text-xs text-slate-500">전체 심사 대상</p>
          <p className="mt-2 text-2xl font-bold font-mono tabular-nums text-slate-900">
            {stats.total}
            <span className="text-sm font-sans font-normal text-slate-500 ml-1">명</span>
          </p>
        </div>
        <div className="p-5">
          <p className="text-xs text-slate-500">심사 완료</p>
          <p className="mt-2 text-2xl font-bold font-mono tabular-nums text-emerald-700">
            {stats.completed}
            <span className="text-sm font-sans font-normal text-slate-500 ml-1">명</span>
            <span className="text-xs font-mono text-slate-500 ml-2">({stats.rate}%)</span>
          </p>
        </div>
        <div className="p-5">
          <p className="text-xs text-slate-500">심사 중 (임시 저장)</p>
          <p className="mt-2 text-2xl font-bold font-mono tabular-nums text-amber-700">
            {stats.inProgress}
            <span className="text-sm font-sans font-normal text-slate-500 ml-1">명</span>
          </p>
        </div>
        <div className="p-5">
          <p className="text-xs text-slate-500">미심사</p>
          <p className="mt-2 text-2xl font-bold font-mono tabular-nums text-slate-700">
            {stats.pending}
            <span className="text-sm font-sans font-normal text-slate-500 ml-1">명</span>
          </p>
        </div>
      </div>

      {/* Search & Filter Bar */}
      <div className="mt-6 flex flex-col sm:flex-row items-stretch sm:items-center justify-between gap-3">
        <div className="relative flex-1 max-w-md">
          <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="지원자 이름 또는 접수번호 검색"
            className="w-full pl-10 pr-4 py-2 text-sm bg-white border border-slate-300 rounded-lg focus:outline-none focus:border-civic-900"
          />
        </div>

        <div className="inline-flex items-center p-1 bg-slate-200/70 rounded-lg self-start">
          {(
            [
              ['all', `전체 (${stats.total})`],
              ['pending', `미심사 (${stats.pending})`],
              ['in_progress', `심사 중 (${stats.inProgress})`],
              ['completed', `심사 완료 (${stats.completed})`],
            ] as const
          ).map(([key, label]) => (
            <button
              key={key}
              type="button"
              onClick={() => setStatusFilter(key)}
              className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
                statusFilter === key
                  ? 'bg-white text-slate-900 shadow-xs font-semibold'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              {label}
            </button>
          ))}
        </div>
      </div>

      {/* Applicants Table */}
      <div className="mt-4 bg-white border border-slate-200 rounded-lg overflow-hidden">
        {loading ? (
          <div className="py-16 flex flex-col items-center gap-2.5 text-slate-500">
            <Loader2 className="w-6 h-6 animate-spin text-civic-900" />
            <span className="text-sm">심사 대상자 목록을 불러오는 중입니다...</span>
          </div>
        ) : error ? (
          <div className="py-14 px-6 text-center text-red-700 flex flex-col items-center gap-2">
            <AlertCircle className="w-6 h-6" />
            <p className="text-sm font-medium">{error}</p>
          </div>
        ) : filtered.length === 0 ? (
          <div className="py-16 px-6 text-center text-slate-500">
            <p className="text-sm font-medium text-slate-700">표시할 심사 대상자가 없습니다.</p>
            <p className="text-xs text-slate-500 mt-1">검색 조건 또는 상태 필터를 변경해 보세요.</p>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50 text-xs font-semibold text-slate-600">
                  <th className="py-3 px-4 whitespace-nowrap">접수번호</th>
                  <th className="py-3 px-4 whitespace-nowrap">지원자 이름</th>
                  <th className="py-3 px-4 whitespace-nowrap">제출 자료</th>
                  <th className="py-3 px-4 whitespace-nowrap">평가 진행 상태</th>
                  <th className="py-3 px-4 text-right whitespace-nowrap">콘텐츠 (30)</th>
                  <th className="py-3 px-4 text-right whitespace-nowrap">지원동기 (20)</th>
                  <th className="py-3 px-4 text-right whitespace-nowrap">본인 총점 (50)</th>
                  <th className="py-3 px-4 text-right whitespace-nowrap">심사</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200 text-sm">
                {filtered.map((item) => (
                  <tr key={item.id} className="hover:bg-slate-50/80 transition-colors">
                    <td className="py-3.5 px-4 font-mono text-xs font-medium text-slate-700 tabular-nums whitespace-nowrap">
                      {item.receiptNumber}
                    </td>
                    <td className="py-3.5 px-4 font-semibold text-slate-900 whitespace-nowrap">
                      {item.name}
                    </td>
                    <td className="py-3.5 px-4 whitespace-nowrap">
                      <div className="flex items-center gap-2.5 text-xs text-slate-600">
                        <span className={`inline-flex items-center gap-1 ${item.hasPdf ? 'text-slate-700' : 'text-slate-400'}`}>
                          <FileText className="w-3.5 h-3.5" />
                          {item.hasPdf ? '자기소개서' : '자기소개서 없음'}
                        </span>
                        <span aria-hidden="true" className="text-slate-300">·</span>
                        <span className={`inline-flex items-center gap-1 ${item.hasSnsPdf ? 'text-slate-700' : 'text-slate-400'}`}>
                          <FileText className="w-3.5 h-3.5" />
                          {item.hasSnsPdf ? 'SNS PDF' : 'SNS PDF 없음'}
                        </span>
                        <span aria-hidden="true" className="text-slate-300">·</span>
                        <span className="inline-flex items-center gap-1 tabular-nums">
                          <Link2 className="w-3.5 h-3.5" />
                          URL {item.snsCount}건
                        </span>
                      </div>
                    </td>
                    <td className="py-3.5 px-4 whitespace-nowrap">
                      <StatusText status={item.evaluationStatus} />
                    </td>
                    <td className="py-3.5 px-4 text-right font-mono text-xs tabular-nums text-slate-700 whitespace-nowrap">
                      {item.contentScore !== null ? `${item.contentScore}` : '-'}
                    </td>
                    <td className="py-3.5 px-4 text-right font-mono text-xs tabular-nums text-slate-700 whitespace-nowrap">
                      {item.motivationScore !== null ? `${item.motivationScore}` : '-'}
                    </td>
                    <td className="py-3.5 px-4 text-right font-mono text-sm font-semibold tabular-nums text-slate-900 whitespace-nowrap">
                      {item.totalScore !== null ? `${item.totalScore} / 50` : '-'}
                    </td>
                    <td className="py-3.5 px-4 text-right whitespace-nowrap">
                      <button
                        type="button"
                        onClick={() => onSelectApplicant(item.id, orderedIds)}
                        className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-md transition-colors whitespace-nowrap ${
                          item.evaluationStatus === 'completed'
                            ? 'text-slate-700 bg-white border border-slate-300 hover:bg-slate-50'
                            : 'text-white bg-civic-900 hover:bg-civic-800'
                        }`}
                      >
                        <span>
                          {item.evaluationStatus === 'completed'
                            ? '점수 수정'
                            : item.evaluationStatus === 'in_progress'
                            ? '이어서 심사'
                            : '심사 시작'}
                        </span>
                        <ArrowRight className="w-3.5 h-3.5" />
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}
