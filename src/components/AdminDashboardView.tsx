import { useEffect, useState } from 'react';
import { Loader2, AlertCircle, ArrowRight } from 'lucide-react';
import { fetchAdminDashboard } from '../lib/api';
import { EVALUATION_CRITERIA } from '../types';
import type { AdminDashboardStats } from '../types';

interface AdminDashboardViewProps {
  onNavigateTab: (tab: 'dashboard' | 'applicants' | 'judges' | 'results') => void;
}

export function AdminDashboardView({ onNavigateTab }: AdminDashboardViewProps) {
  const [stats, setStats] = useState<AdminDashboardStats | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    setLoading(true);
    setError(null);
    fetchAdminDashboard()
      .then((res) => {
        if (!active) return;
        setStats(res.stats);
        setLoading(false);
      })
      .catch((err: unknown) => {
        if (!active) return;
        setError(err instanceof Error ? err.message : '대시보드 데이터를 불러오지 못했습니다.');
        setLoading(false);
      });
    return () => {
      active = false;
    };
  }, []);

  if (loading) {
    return (
      <div className="py-20 flex flex-col items-center gap-2.5 text-slate-500">
        <Loader2 className="w-6 h-6 animate-spin text-civic-900" />
        <span className="text-sm">전체 심사 현황을 집계하는 중입니다...</span>
      </div>
    );
  }

  if (error || !stats) {
    return (
      <div className="py-16 text-center text-red-700 flex flex-col items-center gap-2">
        <AlertCircle className="w-6 h-6" />
        <p className="text-sm font-medium">{error || '데이터를 불러오지 못했습니다.'}</p>
      </div>
    );
  }

  const completionPct =
    stats.totalApplicants > 0
      ? Math.round((stats.completedApplicants / stats.totalApplicants) * 100)
      : 0;

  return (
    <div className="space-y-8">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4 pb-5 border-b border-slate-200">
        <div>
          <p className="text-xs text-slate-500">포천시 SNS 서포터즈 선발 · 통합 심사 현황</p>
          <h1 className="mt-1 text-2xl font-bold tracking-tight text-slate-900">심사 운영 대시보드</h1>
        </div>
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => onNavigateTab('applicants')}
            className="px-3.5 py-2 text-xs font-semibold text-slate-700 bg-white border border-slate-300 rounded-md hover:bg-slate-50 transition-colors whitespace-nowrap"
          >
            지원자·PDF 관리
          </button>
          <button
            type="button"
            onClick={() => onNavigateTab('results')}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-white bg-civic-900 rounded-md hover:bg-civic-800 transition-colors whitespace-nowrap"
          >
            <span>심사 결과 및 순위 확인</span>
            <ArrowRight className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>

      {/* Warning if active judges !== 5 */}
      {stats.activeJudges < 5 && (
        <div className="p-4 bg-amber-50 border border-amber-200 rounded-lg flex items-start justify-between gap-4 text-xs text-amber-950">
          <div>
            <p className="font-semibold">현재 활성화된 심사위원 계정이 {stats.activeJudges}명입니다.</p>
            <p className="mt-0.5 text-amber-800">
              최종 평균 점수 및 순위는 5명의 심사위원이 모두 평가를 완료해야 자동 확정됩니다. 심사위원 관리에서 5명의 계정을 활성화해 주세요.
            </p>
          </div>
          <button
            type="button"
            onClick={() => onNavigateTab('judges')}
            className="px-3 py-1.5 font-semibold bg-white border border-amber-300 rounded-md text-amber-900 hover:bg-amber-100 whitespace-nowrap shrink-0"
          >
            심사위원 관리로 이동
          </button>
        </div>
      )}

      {/* 5-Column KPI Strip */}
      <div className="grid grid-cols-2 lg:grid-cols-5 bg-white border border-slate-200 rounded-lg divide-y lg:divide-y-0 lg:divide-x divide-slate-200">
        <div className="p-5">
          <p className="text-xs text-slate-500">전체 지원자 수</p>
          <p className="mt-2 text-2xl font-bold font-mono tabular-nums text-slate-900">
            {stats.totalApplicants}
            <span className="text-xs font-sans font-normal text-slate-500 ml-1">명</span>
          </p>
        </div>
        <div className="p-5">
          <p className="text-xs text-slate-500">심사위원 계정</p>
          <p className="mt-2 text-2xl font-bold font-mono tabular-nums text-slate-900">
            {stats.activeJudges}
            <span className="text-xs font-mono font-normal text-slate-500 ml-1">/ {stats.totalJudges}명 활성</span>
          </p>
        </div>
        <div className="p-5">
          <p className="text-xs text-slate-500">심사 완료 (5인 완료)</p>
          <p className="mt-2 text-2xl font-bold font-mono tabular-nums text-emerald-700">
            {stats.completedApplicants}
            <span className="text-xs font-sans font-normal text-slate-500 ml-1">명</span>
            <span className="text-xs font-mono text-slate-500 ml-1.5">({completionPct}%)</span>
          </p>
        </div>
        <div className="p-5">
          <p className="text-xs text-slate-500">심사 진행 중</p>
          <p className="mt-2 text-2xl font-bold font-mono tabular-nums text-amber-700">
            {stats.inProgressApplicants}
            <span className="text-xs font-sans font-normal text-slate-500 ml-1">명</span>
          </p>
        </div>
        <div className="p-5">
          <p className="text-xs text-slate-500">미심사 지원자</p>
          <p className="mt-2 text-2xl font-bold font-mono tabular-nums text-slate-700">
            {stats.pendingApplicants}
            <span className="text-xs font-sans font-normal text-slate-500 ml-1">명</span>
          </p>
        </div>
      </div>

      {/* Judge-by-Judge Completion Status */}
      <section className="space-y-3">
        <div className="flex items-center justify-between">
          <h2 className="text-base font-bold text-slate-900">심사위원별 평가 진행 현황</h2>
          <button
            type="button"
            onClick={() => onNavigateTab('judges')}
            className="text-xs font-semibold text-civic-900 hover:underline whitespace-nowrap"
          >
            계정 관리 바로가기
          </button>
        </div>

        <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
          {stats.judgeProgress.length === 0 ? (
            <div className="py-12 text-center text-sm text-slate-500">
              등록된 심사위원 계정이 없습니다. 심사위원 관리 메뉴에서 5명의 평가자 계정을 생성해 주세요.
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="bg-slate-50 border-b border-slate-200 text-xs font-semibold text-slate-600">
                    <th className="py-3 px-4 whitespace-nowrap">구분</th>
                    <th className="py-3 px-4 whitespace-nowrap">심사위원 이름</th>
                    <th className="py-3 px-4 whitespace-nowrap">로그인 계정</th>
                    <th className="py-3 px-4 whitespace-nowrap">계정 상태</th>
                    <th className="py-3 px-4 text-right whitespace-nowrap">심사 완료</th>
                    <th className="py-3 px-4 text-right whitespace-nowrap">심사 중</th>
                    <th className="py-3 px-4 text-right whitespace-nowrap">미심사</th>
                    <th className="py-3 px-4 w-56 whitespace-nowrap">진행률</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200 text-sm">
                  {stats.judgeProgress.map((j, idx) => {
                    const pct =
                      j.totalApplicants > 0
                        ? Math.round((j.completedCount / j.totalApplicants) * 100)
                        : 0;
                    return (
                      <tr key={j.id} className="hover:bg-slate-50/70">
                        <td className="py-3 px-4 text-xs font-mono text-slate-600 tabular-nums whitespace-nowrap">
                          평가자 {j.judgeOrder ?? idx + 1}
                        </td>
                        <td className="py-3 px-4 font-semibold text-slate-900 whitespace-nowrap">
                          {j.name}
                        </td>
                        <td className="py-3 px-4 font-mono text-xs text-slate-600 whitespace-nowrap">
                          {j.username}
                        </td>
                        <td className="py-3 px-4 text-xs whitespace-nowrap">
                          <span className={j.isActive ? 'text-emerald-700 font-semibold' : 'text-slate-400 font-medium'}>
                            {j.isActive ? '활성' : '비활성'}
                          </span>
                        </td>
                        <td className="py-3 px-4 text-right font-mono text-xs font-semibold text-emerald-700 tabular-nums whitespace-nowrap">
                          {j.completedCount}건
                        </td>
                        <td className="py-3 px-4 text-right font-mono text-xs text-amber-700 tabular-nums whitespace-nowrap">
                          {j.inProgressCount}건
                        </td>
                        <td className="py-3 px-4 text-right font-mono text-xs text-slate-500 tabular-nums whitespace-nowrap">
                          {j.pendingCount}건
                        </td>
                        <td className="py-3 px-4">
                          <div className="flex items-center gap-3">
                            <div className="flex-1 h-2 bg-slate-100 rounded-full overflow-hidden">
                              <div
                                className="h-full bg-civic-900 transition-all"
                                style={{ width: `${pct}%` }}
                              />
                            </div>
                            <span className="font-mono text-xs text-slate-700 tabular-nums w-10 text-right">
                              {pct}%
                            </span>
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </section>

      {/* Fixed Official Rubric Reference (PRD 6-2) */}
      <section className="space-y-3">
        <div>
          <h2 className="text-base font-bold text-slate-900">적용 중인 정성평가 기준표 (총 50점 고정)</h2>
          <p className="text-xs text-slate-500 mt-0.5">
            확정된 2개 정성평가 항목과 점수 구간이 전체 심사위원 화면에 동일하게 적용됩니다.
          </p>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
          {EVALUATION_CRITERIA.map((criterion, idx) => (
            <div key={criterion.id} className="bg-white border border-slate-200 rounded-lg overflow-hidden">
              <div className="px-4 py-3 bg-slate-50 border-b border-slate-200 flex items-center justify-between">
                <h3 className="text-sm font-bold text-slate-900">
                  {idx === 0 ? '①' : '②'} {criterion.name}
                </h3>
                <span className="font-mono text-xs font-semibold text-civic-900 tabular-nums">
                  {criterion.maxScore}점 만점
                </span>
              </div>
              <table className="w-full text-left border-collapse text-xs">
                <tbody className="divide-y divide-slate-200">
                  {criterion.bands.map((band) => (
                    <tr key={band.grade}>
                      <td className="py-2.5 px-4 text-slate-700">
                        <span className="mr-1.5 font-medium">{band.grade}</span>
                        {band.label}
                      </td>
                      <td className="py-2.5 px-4 text-right font-mono font-medium text-slate-900 tabular-nums whitespace-nowrap">
                        {band.range}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ))}
        </div>
      </section>
    </div>
  );
}
