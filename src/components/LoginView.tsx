import { useEffect, useState } from 'react';
import { ShieldCheck, Lock, User, AlertCircle, CheckSquare, Loader2 } from 'lucide-react';
import { bootstrapSystem, getSetupStatus, login, type RuntimeMode } from '../lib/api';
import type { AuthUser } from '../types';

interface LoginViewProps {
  noticeMessage?: string | null;
  onAuthenticated: (token: string, user: AuthUser) => void;
}

export function LoginView({ noticeMessage, onAuthenticated }: LoginViewProps) {
  const [checkingSetup, setCheckingSetup] = useState(true);
  const [needsSetup, setNeedsSetup] = useState(false);
  const [runtimeMode, setRuntimeMode] = useState<RuntimeMode>('server');

  // Login state
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Initial setup state
  const [adminName, setAdminName] = useState('총괄 관리자');
  const [adminPassword, setAdminPassword] = useState('');
  const [adminPasswordConfirm, setAdminPasswordConfirm] = useState('');
  const [seedSampleData, setSeedSampleData] = useState(true);
  const [sampleJudgePassword, setSampleJudgePassword] = useState('');

  useEffect(() => {
    let active = true;
    getSetupStatus()
      .then((res) => {
        if (!active) return;
        setNeedsSetup(res.needsSetup);
        setRuntimeMode(res.runtimeMode);
        setCheckingSetup(false);
      })
      .catch((err: unknown) => {
        if (!active) return;
        setError(
          err instanceof Error
            ? err.message
            : '서버 연결을 확인하지 못했습니다. 잠시 후 새로고침해 주세요.'
        );
        setCheckingSetup(false);
      });
    return () => {
      active = false;
    };
  }, []);

  const handleLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    if (!username.trim() || !password) {
      setError('아이디와 비밀번호를 모두 입력해 주세요.');
      return;
    }
    setSubmitting(true);
    try {
      const res = await login(username.trim(), password);
      onAuthenticated(res.token, res.user);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : '로그인에 실패했습니다.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleBootstrap = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    if (adminPassword.length < 6) {
      setError('관리자 비밀번호는 6자 이상 설정해 주세요.');
      return;
    }
    if (adminPassword !== adminPasswordConfirm) {
      setError('관리자 비밀번호 확인이 일치하지 않습니다.');
      return;
    }
    if (seedSampleData && sampleJudgePassword.length < 6) {
      setError('기본 심사위원 5명 계정의 초기 비밀번호도 6자 이상 입력해 주세요.');
      return;
    }
    setSubmitting(true);
    try {
      const res = await bootstrapSystem({
        adminName: adminName.trim() || '총괄 관리자',
        adminPassword,
        seedSampleData,
        sampleJudgePassword,
      });
      onAuthenticated(res.token, res.user);
    } catch (err: unknown) {
      setError(err instanceof Error ? err.message : '초기 설정에 실패했습니다.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="min-h-screen bg-slate-50 flex flex-col">
      {/* Clean institutional top bar */}
      <header className="bg-white border-b border-slate-200 px-8 py-4 flex items-center justify-between">
        <div className="flex items-center gap-3">
          <div className="w-8 h-8 rounded-md bg-civic-900 text-white flex items-center justify-center font-display font-bold text-sm">
            포천
          </div>
          <span className="text-base font-bold tracking-tight text-slate-900 whitespace-nowrap">
            포천시 SNS 서포터즈 심사 관리 시스템
          </span>
        </div>
        <span className="text-xs text-slate-500 whitespace-nowrap">
          정성평가 전용 · 5인 독립 심사 체계
        </span>
      </header>

      <main className="flex-1 flex items-center justify-center px-6 py-12">
        <div className="w-full max-w-[980px] grid grid-cols-1 lg:grid-cols-12 bg-white border border-slate-200 rounded-xl overflow-hidden">
          {/* Left Institutional Brief */}
          <div className="lg:col-span-5 bg-civic-950 text-white p-8 lg:p-10 flex flex-col justify-between">
            <div>
              <p className="text-xs font-medium text-slate-300 tracking-wide">
                포천시청 홍보담당관 · 온라인 심사 포털
              </p>
              <h1 className="mt-4 text-2xl font-bold leading-snug tracking-tight text-white [text-wrap:balance]">
                포천시 SNS 서포터즈 정성평가 심사 시스템
              </h1>
              <p className="mt-4 text-sm text-slate-300 leading-relaxed">
                지원자별 제출 PDF 원본과 SNS 콘텐츠를 한 화면에서 확인하고, 5명의 심사위원이 독립적으로 정성평가 점수를 입력하는 업무 전용 시스템입니다.
              </p>

              <div className="mt-8 pt-6 border-t border-white/15 space-y-4">
                <div className="flex items-baseline justify-between text-sm">
                  <span className="text-slate-300">평가 항목 1</span>
                  <span className="font-semibold text-white tabular-nums">콘텐츠 제작 능력 (30점)</span>
                </div>
                <div className="flex items-baseline justify-between text-sm">
                  <span className="text-slate-300">평가 항목 2</span>
                  <span className="font-semibold text-white tabular-nums">지원동기 및 활동계획 (20점)</span>
                </div>
                <div className="flex items-baseline justify-between text-sm pt-3 border-t border-white/10">
                  <span className="text-slate-300">정성평가 총점</span>
                  <span className="font-mono font-semibold text-white tabular-nums">50점 만점 · 5인 산술평균</span>
                </div>
              </div>
            </div>

            <div className="mt-10 pt-6 border-t border-white/15 text-xs text-slate-400 space-y-1.5 leading-relaxed">
              <p>· 심사위원 간 평가 점수는 상호 비공개로 독립 관리됩니다.</p>
              <p>· 동일 심사위원 계정으로 중복 로그인 시 이전 세션은 자동 종료됩니다.</p>
            </div>
          </div>

          {/* Right Form Panel */}
          <div className="lg:col-span-7 p-8 lg:p-10 flex flex-col justify-center">
            {checkingSetup ? (
              <div className="py-16 flex flex-col items-center gap-3 text-slate-500">
                <Loader2 className="w-6 h-6 animate-spin text-civic-900" />
                <span className="text-sm">시스템 상태를 확인하는 중입니다...</span>
              </div>
            ) : needsSetup ? (
              <div>
                <div className="flex items-center gap-2 text-civic-900">
                  <ShieldCheck className="w-5 h-5" />
                  <h2 className="text-lg font-bold text-slate-900">초기 관리자 계정 설정 (최초 1회)</h2>
                </div>
                <p className="mt-2 text-sm text-slate-600 leading-relaxed">
                  시스템을 처음 실행하셨습니다. 관리자(<span className="font-mono font-semibold text-slate-800">admin</span>) 비밀번호를 설정하여 심사 시스템을 초기화해 주세요.
                </p>

                {runtimeMode === 'local' && (
                  <div className="mt-4 p-3.5 rounded-lg bg-slate-50 border border-slate-200 text-xs text-slate-600 leading-relaxed">
                    <span className="font-semibold text-slate-800">정적 웹(브라우저 로컬 저장) 모드</span>로 동작 중입니다. 업로드한 PDF와 심사 점수는 현재 브라우저(IndexedDB)에 안전하게 저장됩니다. 심사위원 5명이 각자 다른 PC에서 실시간 공동 심사를 진행하려면 외부 API 서버를 연결(<span className="font-mono">VITE_API_BASE_URL</span>)해 주세요.
                  </div>
                )}

                {error && (
                  <div className="mt-5 p-3.5 rounded-lg bg-red-50 border border-red-200 flex items-start gap-2.5 text-sm text-red-800">
                    <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                    <span>{error}</span>
                  </div>
                )}

                <form onSubmit={handleBootstrap} className="mt-6 space-y-4">
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                    <div>
                      <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                        관리자 로그인 계정
                      </label>
                      <input
                        type="text"
                        value="admin"
                        disabled
                        className="w-full px-3.5 py-2.5 text-sm font-mono bg-slate-100 border border-slate-200 rounded-lg text-slate-600"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                        관리자 표시 이름
                      </label>
                      <input
                        type="text"
                        value={adminName}
                        onChange={(e) => setAdminName(e.target.value)}
                        required
                        className="w-full px-3.5 py-2.5 text-sm bg-white border border-slate-300 rounded-lg focus:outline-none focus:border-civic-900"
                      />
                    </div>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                    <div>
                      <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                        관리자 비밀번호 (6자 이상)
                      </label>
                      <input
                        type="password"
                        value={adminPassword}
                        onChange={(e) => setAdminPassword(e.target.value)}
                        placeholder="새 관리자 비밀번호"
                        autoComplete="new-password"
                        required
                        className="w-full px-3.5 py-2.5 text-sm bg-white border border-slate-300 rounded-lg focus:outline-none focus:border-civic-900"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                        비밀번호 확인
                      </label>
                      <input
                        type="password"
                        value={adminPasswordConfirm}
                        onChange={(e) => setAdminPasswordConfirm(e.target.value)}
                        placeholder="비밀번호 재입력"
                        autoComplete="new-password"
                        required
                        className="w-full px-3.5 py-2.5 text-sm bg-white border border-slate-300 rounded-lg focus:outline-none focus:border-civic-900"
                      />
                    </div>
                  </div>

                  <div className="pt-3 border-t border-slate-200">
                    <label className="flex items-start gap-2.5 cursor-pointer select-none">
                      <input
                        type="checkbox"
                        checked={seedSampleData}
                        onChange={(e) => setSeedSampleData(e.target.checked)}
                        className="mt-1 w-4 h-4 accent-civic-900 rounded"
                      />
                      <span className="text-sm text-slate-700 leading-snug">
                        <span className="font-semibold text-slate-900">기본 심사위원 5명 및 샘플 지원자 3명 함께 생성</span>
                        <span className="block text-xs text-slate-500 mt-0.5">
                          계정 <span className="font-mono">judge1 ~ judge5</span>와 테스트용 2쪽 PDF·SNS URL이 자동 구성됩니다.
                        </span>
                      </span>
                    </label>

                    {seedSampleData && (
                      <div className="mt-3 pl-6">
                        <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                          심사위원 5명 초기 비밀번호 (6자 이상)
                        </label>
                        <input
                          type="password"
                          value={sampleJudgePassword}
                          onChange={(e) => setSampleJudgePassword(e.target.value)}
                          placeholder="judge1~judge5 공통 초기 비밀번호"
                          autoComplete="new-password"
                          required
                          className="w-full px-3.5 py-2.5 text-sm bg-white border border-slate-300 rounded-lg focus:outline-none focus:border-civic-900"
                        />
                      </div>
                    )}
                  </div>

                  <button
                    type="submit"
                    disabled={submitting}
                    className="w-full mt-2 py-2.5 px-4 bg-civic-900 hover:bg-civic-800 text-white text-sm font-semibold rounded-lg transition-colors flex items-center justify-center gap-2 disabled:opacity-60"
                  >
                    {submitting ? (
                      <>
                        <Loader2 className="w-4 h-4 animate-spin" />
                        <span>초기화 및 로그인 중...</span>
                      </>
                    ) : (
                      <>
                        <CheckSquare className="w-4 h-4" />
                        <span>초기 설정 완료 및 관리자 시작</span>
                      </>
                    )}
                  </button>
                </form>
              </div>
            ) : (
              <div>
                <h2 className="text-xl font-bold text-slate-900">시스템 로그인</h2>
                <p className="mt-1.5 text-sm text-slate-600">
                  발급받은 관리자 또는 심사위원 개인 계정으로 로그인해 주세요.
                </p>

                {noticeMessage && (
                  <div className="mt-5 p-3.5 rounded-lg bg-amber-50 border border-amber-200 flex items-start gap-2.5 text-sm text-amber-900">
                    <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                    <span>{noticeMessage}</span>
                  </div>
                )}

                {error && (
                  <div className="mt-5 p-3.5 rounded-lg bg-red-50 border border-red-200 flex items-start gap-2.5 text-sm text-red-800">
                    <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
                    <span>{error}</span>
                  </div>
                )}

                <form onSubmit={handleLogin} className="mt-6 space-y-4">
                  <div>
                    <label htmlFor="login-username" className="block text-xs font-semibold text-slate-700 mb-1.5">
                      로그인 계정 (아이디)
                    </label>
                    <div className="relative">
                      <User className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
                      <input
                        id="login-username"
                        type="text"
                        value={username}
                        onChange={(e) => setUsername(e.target.value)}
                        placeholder="예: admin 또는 judge1"
                        autoComplete="username"
                        required
                        className="w-full pl-10 pr-3.5 py-2.5 text-sm bg-white border border-slate-300 rounded-lg focus:outline-none focus:border-civic-900"
                      />
                    </div>
                  </div>

                  <div>
                    <label htmlFor="login-password" className="block text-xs font-semibold text-slate-700 mb-1.5">
                      비밀번호
                    </label>
                    <div className="relative">
                      <Lock className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2" />
                      <input
                        id="login-password"
                        type="password"
                        value={password}
                        onChange={(e) => setPassword(e.target.value)}
                        placeholder="비밀번호 입력"
                        autoComplete="current-password"
                        required
                        className="w-full pl-10 pr-3.5 py-2.5 text-sm bg-white border border-slate-300 rounded-lg focus:outline-none focus:border-civic-900"
                      />
                    </div>
                  </div>

                  <button
                    type="submit"
                    disabled={submitting}
                    className="w-full mt-2 py-2.5 px-4 bg-civic-900 hover:bg-civic-800 text-white text-sm font-semibold rounded-lg transition-colors flex items-center justify-center gap-2 disabled:opacity-60"
                  >
                    {submitting ? (
                      <>
                        <Loader2 className="w-4 h-4 animate-spin" />
                        <span>로그인 중...</span>
                      </>
                    ) : (
                      <span>로그인</span>
                    )}
                  </button>
                </form>

                <div className="mt-8 pt-5 border-t border-slate-200 text-xs text-slate-500 leading-relaxed space-y-2">
                  <p>계정 분실 또는 비밀번호 초기화가 필요한 경우 포천시 담당 관리자에게 문의해 주세요.</p>
                  {runtimeMode === 'local' && (
                    <p className="text-slate-600">
                      현재 <span className="font-semibold text-slate-800">브라우저 로컬 저장(IndexedDB) 모드</span>로 실행 중입니다. 데이터는 이 브라우저에 보관됩니다.
                    </p>
                  )}
                </div>
              </div>
            )}
          </div>
        </div>
      </main>
    </div>
  );
}
