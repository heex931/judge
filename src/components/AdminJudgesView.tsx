import { useCallback, useEffect, useState } from 'react';
import {
  UserPlus,
  Edit3,
  KeyRound,
  Power,
  X,
  Loader2,
  AlertCircle,
  CheckCircle2,
} from 'lucide-react';
import { createJudge, fetchAdminJudges, resetJudgePassword, updateJudge } from '../lib/api';
import type { AdminJudgeSummary } from '../types';

export function AdminJudgesView() {
  const [judges, setJudges] = useState<AdminJudgeSummary[]>([]);
  const [loading, setLoading] = useState(true);
  const [banner, setBanner] = useState<{ type: 'success' | 'error'; message: string } | null>(null);

  // Create modal
  const [createOpen, setCreateOpen] = useState(false);
  const [newUsername, setNewUsername] = useState('');
  const [newName, setNewName] = useState('');
  const [newOrder, setNewOrder] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [modalError, setModalError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  // Edit modal
  const [editTarget, setEditTarget] = useState<AdminJudgeSummary | null>(null);
  const [editName, setEditName] = useState('');
  const [editOrder, setEditOrder] = useState('');
  const [editActive, setEditActive] = useState(true);

  // Password reset modal
  const [resetTarget, setResetTarget] = useState<AdminJudgeSummary | null>(null);
  const [resetPw, setResetPw] = useState('');

  const loadJudges = useCallback(() => {
    setLoading(true);
    fetchAdminJudges()
      .then((res) => {
        setJudges(res.judges);
        setLoading(false);
      })
      .catch((err: unknown) => {
        setBanner({
          type: 'error',
          message: err instanceof Error ? err.message : '심사위원 목록을 불러오지 못했습니다.',
        });
        setLoading(false);
      });
  }, []);

  useEffect(() => {
    loadJudges();
  }, [loadJudges]);

  const openCreate = () => {
    const nextIdx = judges.length + 1;
    setNewUsername(`judge${nextIdx}`);
    setNewName(`평가자 ${nextIdx}`);
    setNewOrder(nextIdx <= 5 ? String(nextIdx) : '');
    setNewPassword('');
    setModalError(null);
    setCreateOpen(true);
  };

  const handleCreateJudge = async (e: React.FormEvent) => {
    e.preventDefault();
    setModalError(null);
    setSubmitting(true);
    try {
      await createJudge({
        username: newUsername.trim(),
        name: newName.trim(),
        password: newPassword,
        judgeOrder: newOrder ? Number(newOrder) : null,
      });
      setCreateOpen(false);
      setBanner({ type: 'success', message: `${newName.trim()} (${newUsername.trim()}) 심사위원 계정이 생성되었습니다.` });
      loadJudges();
    } catch (err: unknown) {
      setModalError(err instanceof Error ? err.message : '계정 생성에 실패했습니다.');
    } finally {
      setSubmitting(false);
    }
  };

  const openEdit = (j: AdminJudgeSummary) => {
    setEditTarget(j);
    setEditName(j.name);
    setEditOrder(j.judgeOrder !== null ? String(j.judgeOrder) : '');
    setEditActive(j.isActive);
    setModalError(null);
  };

  const handleUpdateJudge = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editTarget) return;
    setModalError(null);
    setSubmitting(true);
    try {
      await updateJudge(editTarget.id, {
        name: editName.trim(),
        judgeOrder: editOrder ? Number(editOrder) : null,
        isActive: editActive,
      });
      setEditTarget(null);
      setBanner({ type: 'success', message: `${editName.trim()} 심사위원 계정 정보가 수정되었습니다.` });
      loadJudges();
    } catch (err: unknown) {
      setModalError(err instanceof Error ? err.message : '수정에 실패했습니다.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleToggleActive = async (j: AdminJudgeSummary) => {
    setBanner(null);
    try {
      await updateJudge(j.id, {
        name: j.name,
        judgeOrder: j.judgeOrder,
        isActive: !j.isActive,
      });
      setBanner({
        type: 'success',
        message: `${j.name} 계정이 ${!j.isActive ? '활성화' : '비활성화'}되었습니다.`,
      });
      loadJudges();
    } catch (err: unknown) {
      setBanner({
        type: 'error',
        message: err instanceof Error ? err.message : '상태 변경에 실패했습니다.',
      });
    }
  };

  const handleResetPassword = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!resetTarget) return;
    setModalError(null);
    setSubmitting(true);
    try {
      await resetJudgePassword(resetTarget.id, resetPw);
      setResetTarget(null);
      setResetPw('');
      setBanner({
        type: 'success',
        message: `${resetTarget.name} (${resetTarget.username}) 계정의 비밀번호가 초기화되었으며 기존 세션이 종료되었습니다.`,
      });
    } catch (err: unknown) {
      setModalError(err instanceof Error ? err.message : '비밀번호 초기화에 실패했습니다.');
    } finally {
      setSubmitting(false);
    }
  };

  const activeCount = judges.filter((j) => j.isActive).length;

  return (
    <div className="space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4 pb-5 border-b border-slate-200">
        <div>
          <p className="text-xs text-slate-500">5인 독립 심사위원 계정 발급, 활성화 및 진행률 관리</p>
          <h1 className="mt-1 text-2xl font-bold tracking-tight text-slate-900">심사위원 계정 관리</h1>
        </div>
        <div className="flex items-center gap-3">
          <span className="text-xs font-mono text-slate-600 tabular-nums whitespace-nowrap">
            활성 심사위원 {activeCount} / 5명
          </span>
          <button
            type="button"
            onClick={openCreate}
            className="inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-civic-900 hover:bg-civic-800 rounded-md transition-colors whitespace-nowrap shrink-0"
          >
            <UserPlus className="w-4 h-4" />
            <span>심사위원 계정 생성</span>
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

      <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
        {loading ? (
          <div className="py-16 flex flex-col items-center gap-2.5 text-slate-500">
            <Loader2 className="w-6 h-6 animate-spin text-civic-900" />
            <span className="text-sm">심사위원 목록을 불러오는 중입니다...</span>
          </div>
        ) : judges.length === 0 ? (
          <div className="py-16 text-center text-slate-500">
            <p className="text-sm font-medium text-slate-700">등록된 심사위원 계정이 없습니다.</p>
            <button
              type="button"
              onClick={openCreate}
              className="mt-3 inline-flex items-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-civic-900 rounded-md"
            >
              <UserPlus className="w-3.5 h-3.5" />
              <span>심사위원 계정 생성</span>
            </button>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="bg-slate-50 border-b border-slate-200 text-xs font-semibold text-slate-600">
                  <th className="py-3 px-4 whitespace-nowrap">평가 순번</th>
                  <th className="py-3 px-4 whitespace-nowrap">심사위원 이름</th>
                  <th className="py-3 px-4 whitespace-nowrap">로그인 계정</th>
                  <th className="py-3 px-4 whitespace-nowrap">계정 상태</th>
                  <th className="py-3 px-4 whitespace-nowrap">심사 진행률</th>
                  <th className="py-3 px-4 text-right whitespace-nowrap">계정 관리</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200 text-sm">
                {judges.map((j, idx) => {
                  const pct =
                    j.totalApplicants > 0
                      ? Math.round((j.completedCount / j.totalApplicants) * 100)
                      : 0;
                  return (
                    <tr key={j.id} className="hover:bg-slate-50/70">
                      <td className="py-3.5 px-4 font-mono text-xs text-slate-700 tabular-nums whitespace-nowrap">
                        평가자 {j.judgeOrder ?? idx + 1}
                      </td>
                      <td className="py-3.5 px-4 font-semibold text-slate-900 whitespace-nowrap">
                        {j.name}
                      </td>
                      <td className="py-3.5 px-4 font-mono text-xs text-slate-600 whitespace-nowrap">
                        {j.username}
                      </td>
                      <td className="py-3.5 px-4 text-xs whitespace-nowrap">
                        <span className={j.isActive ? 'text-emerald-700 font-semibold' : 'text-slate-400 font-medium'}>
                          {j.isActive ? '활성' : '비활성'}
                        </span>
                      </td>
                      <td className="py-3.5 px-4 whitespace-nowrap">
                        <div className="flex items-center gap-3 w-52">
                          <div className="flex-1 h-2 bg-slate-100 rounded-full overflow-hidden">
                            <div
                              className="h-full bg-civic-900"
                              style={{ width: `${pct}%` }}
                            />
                          </div>
                          <span className="font-mono text-xs text-slate-700 tabular-nums">
                            {j.completedCount}/{j.totalApplicants} ({pct}%)
                          </span>
                        </div>
                      </td>
                      <td className="py-3.5 px-4 text-right whitespace-nowrap">
                        <div className="inline-flex items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => openEdit(j)}
                            className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-md hover:bg-slate-50 whitespace-nowrap"
                          >
                            <Edit3 className="w-3.5 h-3.5" />
                            <span>수정</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              setResetTarget(j);
                              setResetPw('');
                              setModalError(null);
                            }}
                            className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-md hover:bg-slate-50 whitespace-nowrap"
                          >
                            <KeyRound className="w-3.5 h-3.5" />
                            <span>비밀번호 초기화</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => handleToggleActive(j)}
                            className={`inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium rounded-md border whitespace-nowrap ${
                              j.isActive
                                ? 'text-amber-800 bg-amber-50 border-amber-200 hover:bg-amber-100'
                                : 'text-emerald-800 bg-emerald-50 border-emerald-200 hover:bg-emerald-100'
                            }`}
                          >
                            <Power className="w-3.5 h-3.5" />
                            <span>{j.isActive ? '비활성화' : '활성화'}</span>
                          </button>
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

      {/* Create Judge Modal */}
      {createOpen && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
          <div className="bg-white border border-slate-200 rounded-xl max-w-md w-full shadow-xl overflow-hidden">
            <div className="px-6 py-4 border-b border-slate-200 flex items-center justify-between">
              <h2 className="text-base font-bold text-slate-900">심사위원 계정 생성</h2>
              <button type="button" onClick={() => setCreateOpen(false)} className="p-1 text-slate-500">
                <X className="w-4 h-4" />
              </button>
            </div>
            <form onSubmit={handleCreateJudge} className="p-6 space-y-4">
              {modalError && (
                <div className="p-3 rounded-lg bg-red-50 border border-red-200 text-xs text-red-800">
                  {modalError}
                </div>
              )}
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1.5">로그인 계정 (영문/숫자) *</label>
                <input
                  type="text"
                  value={newUsername}
                  onChange={(e) => setNewUsername(e.target.value)}
                  required
                  className="w-full px-3 py-2 text-sm font-mono bg-white border border-slate-300 rounded-lg focus:outline-none focus:border-civic-900"
                />
              </div>
              <div className="grid grid-cols-3 gap-3">
                <div className="col-span-2">
                  <label className="block text-xs font-semibold text-slate-700 mb-1.5">심사위원 이름 *</label>
                  <input
                    type="text"
                    value={newName}
                    onChange={(e) => setNewName(e.target.value)}
                    required
                    className="w-full px-3 py-2 text-sm bg-white border border-slate-300 rounded-lg focus:outline-none focus:border-civic-900"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1.5">평가 순번</label>
                  <input
                    type="number"
                    min={1}
                    max={5}
                    value={newOrder}
                    onChange={(e) => setNewOrder(e.target.value)}
                    placeholder="1~5"
                    className="w-full px-3 py-2 text-sm font-mono bg-white border border-slate-300 rounded-lg focus:outline-none focus:border-civic-900"
                  />
                </div>
              </div>
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1.5">초기 비밀번호 (6자 이상) *</label>
                <input
                  type="password"
                  value={newPassword}
                  onChange={(e) => setNewPassword(e.target.value)}
                  autoComplete="new-password"
                  required
                  className="w-full px-3 py-2 text-sm bg-white border border-slate-300 rounded-lg focus:outline-none focus:border-civic-900"
                />
              </div>
              <div className="pt-3 flex items-center justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setCreateOpen(false)}
                  className="px-4 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-md"
                >
                  취소
                </button>
                <button
                  type="submit"
                  disabled={submitting}
                  className="px-4 py-2 text-xs font-semibold text-white bg-civic-900 hover:bg-civic-800 rounded-md disabled:opacity-50"
                >
                  {submitting ? '생성 중...' : '계정 생성'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Edit Judge Modal */}
      {editTarget && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
          <div className="bg-white border border-slate-200 rounded-xl max-w-md w-full shadow-xl overflow-hidden">
            <div className="px-6 py-4 border-b border-slate-200 flex items-center justify-between">
              <h2 className="text-base font-bold text-slate-900">심사위원 정보 수정</h2>
              <button type="button" onClick={() => setEditTarget(null)} className="p-1 text-slate-500">
                <X className="w-4 h-4" />
              </button>
            </div>
            <form onSubmit={handleUpdateJudge} className="p-6 space-y-4">
              {modalError && (
                <div className="p-3 rounded-lg bg-red-50 border border-red-200 text-xs text-red-800">
                  {modalError}
                </div>
              )}
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1.5">로그인 계정</label>
                <input
                  type="text"
                  value={editTarget.username}
                  disabled
                  className="w-full px-3 py-2 text-sm font-mono bg-slate-100 border border-slate-200 rounded-lg text-slate-600"
                />
              </div>
              <div className="grid grid-cols-3 gap-3">
                <div className="col-span-2">
                  <label className="block text-xs font-semibold text-slate-700 mb-1.5">심사위원 이름 *</label>
                  <input
                    type="text"
                    value={editName}
                    onChange={(e) => setEditName(e.target.value)}
                    required
                    className="w-full px-3 py-2 text-sm bg-white border border-slate-300 rounded-lg focus:outline-none focus:border-civic-900"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-slate-700 mb-1.5">평가 순번</label>
                  <input
                    type="number"
                    min={1}
                    max={5}
                    value={editOrder}
                    onChange={(e) => setEditOrder(e.target.value)}
                    className="w-full px-3 py-2 text-sm font-mono bg-white border border-slate-300 rounded-lg focus:outline-none focus:border-civic-900"
                  />
                </div>
              </div>
              <label className="flex items-center gap-2 text-xs font-medium text-slate-700 cursor-pointer">
                <input
                  type="checkbox"
                  checked={editActive}
                  onChange={(e) => setEditActive(e.target.checked)}
                  className="w-4 h-4 accent-civic-900"
                />
                <span>계정 활성화 (비활성화 시 해당 심사위원 로그인 및 세션 차단)</span>
              </label>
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
                  disabled={submitting}
                  className="px-4 py-2 text-xs font-semibold text-white bg-civic-900 hover:bg-civic-800 rounded-md disabled:opacity-50"
                >
                  {submitting ? '저장 중...' : '저장'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Password Reset Modal */}
      {resetTarget && (
        <div className="fixed inset-0 z-50 bg-slate-900/50 flex items-center justify-center p-4">
          <div className="bg-white border border-slate-200 rounded-xl max-w-md w-full shadow-xl overflow-hidden">
            <div className="px-6 py-4 border-b border-slate-200 flex items-center justify-between">
              <h2 className="text-base font-bold text-slate-900">심사위원 비밀번호 초기화</h2>
              <button type="button" onClick={() => setResetTarget(null)} className="p-1 text-slate-500">
                <X className="w-4 h-4" />
              </button>
            </div>
            <form onSubmit={handleResetPassword} className="p-6 space-y-4">
              <p className="text-xs text-slate-600 leading-relaxed">
                <span className="font-semibold text-slate-900">{resetTarget.name}</span> (
                <span className="font-mono">{resetTarget.username}</span>) 계정의 비밀번호를 새로 설정합니다. 저장 즉시 기존 로그인 세션은 종료됩니다.
              </p>
              {modalError && (
                <div className="p-3 rounded-lg bg-red-50 border border-red-200 text-xs text-red-800">
                  {modalError}
                </div>
              )}
              <div>
                <label className="block text-xs font-semibold text-slate-700 mb-1.5">새 비밀번호 (6자 이상) *</label>
                <input
                  type="password"
                  value={resetPw}
                  onChange={(e) => setResetPw(e.target.value)}
                  autoComplete="new-password"
                  required
                  className="w-full px-3 py-2 text-sm bg-white border border-slate-300 rounded-lg focus:outline-none focus:border-civic-900"
                />
              </div>
              <div className="pt-3 flex items-center justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setResetTarget(null)}
                  className="px-4 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-md"
                >
                  취소
                </button>
                <button
                  type="submit"
                  disabled={submitting}
                  className="px-4 py-2 text-xs font-semibold text-white bg-civic-900 hover:bg-civic-800 rounded-md disabled:opacity-50"
                >
                  {submitting ? '초기화 중...' : '비밀번호 초기화'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
