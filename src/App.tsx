import { useEffect, useState } from 'react';
import {
  LayoutDashboard,
  Users,
  UserCheck,
  Award,
  LogOut,
} from 'lucide-react';
import { logout, setAuthToken, setUnauthorizedHandler } from './lib/api';
import type { AuthUser } from './types';
import { LoginView } from './components/LoginView';
import { JudgeListView } from './components/JudgeListView';
import { JudgeEvaluateView } from './components/JudgeEvaluateView';
import { AdminDashboardView } from './components/AdminDashboardView';
import { AdminApplicantsView } from './components/AdminApplicantsView';
import { AdminJudgesView } from './components/AdminJudgesView';
import { AdminResultsView } from './components/AdminResultsView';

type AdminTab = 'dashboard' | 'applicants' | 'judges' | 'results';

const ADMIN_NAV_ITEMS: Array<{
  id: AdminTab;
  label: string;
  breadcrumb: string;
  icon: typeof LayoutDashboard;
}> = [
  { id: 'dashboard', label: '대시보드', breadcrumb: '심사 운영 대시보드', icon: LayoutDashboard },
  { id: 'applicants', label: '지원자·자료 관리', breadcrumb: '지원자 및 제출 자료 관리', icon: Users },
  { id: 'judges', label: '심사위원 관리', breadcrumb: '심사위원 계정 관리', icon: UserCheck },
  { id: 'results', label: '심사 결과 및 순위', breadcrumb: '심사 결과 및 최종 순위', icon: Award },
];

export default function App() {
  const [user, setUser] = useState<AuthUser | null>(null);
  const [authNotice, setAuthNotice] = useState<string | null>(null);

  // Admin navigation state
  const [adminTab, setAdminTab] = useState<AdminTab>('dashboard');

  // Judge navigation state
  const [selectedApplicantId, setSelectedApplicantId] = useState<number | null>(null);
  const [judgeOrderedIds, setJudgeOrderedIds] = useState<number[]>([]);

  useEffect(() => {
    setUnauthorizedHandler((message) => {
      setUser(null);
      setSelectedApplicantId(null);
      setAuthNotice(message);
    });
    return () => setUnauthorizedHandler(null);
  }, []);

  const handleAuthenticated = (token: string, authedUser: AuthUser) => {
    setAuthToken(token);
    setAuthNotice(null);
    setUser(authedUser);
    setAdminTab('dashboard');
    setSelectedApplicantId(null);
  };

  const handleLogout = async () => {
    await logout();
    setUser(null);
    setSelectedApplicantId(null);
    setJudgeOrderedIds([]);
  };

  if (!user) {
    return <LoginView noticeMessage={authNotice} onAuthenticated={handleAuthenticated} />;
  }

  // ───────────────────────────────────────────────────────────────────────────
  // Judge Workspace
  // ───────────────────────────────────────────────────────────────────────────
  if (user.role === 'judge') {
    return (
      <div className="min-h-screen bg-slate-50 flex flex-col">
        <header className="h-[57px] bg-white border-b border-slate-200 px-6 flex items-center justify-between gap-8 shrink-0">
          <button
            type="button"
            onClick={() => setSelectedApplicantId(null)}
            className="text-sm font-bold tracking-tight text-slate-900 whitespace-nowrap shrink-0 flex items-center gap-2.5"
          >
            <span className="w-7 h-7 rounded bg-civic-900 text-white text-xs font-bold inline-flex items-center justify-center">
              포천
            </span>
            <span>포천시 SNS 서포터즈 심사 시스템</span>
          </button>

          <nav className="flex items-center gap-6 text-xs font-medium text-slate-600">
            <button
              type="button"
              onClick={() => setSelectedApplicantId(null)}
              className={`whitespace-nowrap shrink-0 transition-colors ${
                selectedApplicantId === null
                  ? 'text-civic-900 font-bold underline underline-offset-4'
                  : 'hover:text-slate-900'
              }`}
            >
              심사 대상자 목록
            </button>
          </nav>

          <div className="flex items-center gap-4 shrink-0">
            <span className="text-xs text-slate-600 whitespace-nowrap">
              <strong className="font-semibold text-slate-900">{user.name}</strong>
              <span className="text-slate-400 mx-1.5">·</span>
              <span className="font-mono text-slate-500">{user.username}</span>
            </span>
            <button
              type="button"
              onClick={handleLogout}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-md hover:bg-slate-50 transition-colors whitespace-nowrap shrink-0"
            >
              <LogOut className="w-3.5 h-3.5" />
              <span>로그아웃</span>
            </button>
          </div>
        </header>

        <main className="flex-1 min-h-0">
          {selectedApplicantId !== null ? (
            <JudgeEvaluateView
              applicantId={selectedApplicantId}
              orderedIds={judgeOrderedIds}
              onNavigateApplicant={(nextId) => setSelectedApplicantId(nextId)}
              onBackToList={() => setSelectedApplicantId(null)}
            />
          ) : (
            <JudgeListView
              user={user}
              onSelectApplicant={(id, ordered) => {
                setJudgeOrderedIds(ordered);
                setSelectedApplicantId(id);
              }}
            />
          )}
        </main>
      </div>
    );
  }

  // ───────────────────────────────────────────────────────────────────────────
  // Admin Workspace (240px Sidebar + Clean Top Bar + Main Viewport)
  // ───────────────────────────────────────────────────────────────────────────
  const activeNavMeta = ADMIN_NAV_ITEMS.find((item) => item.id === adminTab) ?? ADMIN_NAV_ITEMS[0];

  return (
    <div className="min-h-screen bg-slate-50 flex">
      {/* Fixed 240px Sidebar */}
      <aside className="w-60 bg-civic-950 text-slate-200 flex flex-col shrink-0 border-r border-civic-900">
        <div className="h-[57px] px-5 flex items-center gap-2.5 border-b border-white/10">
          <div className="w-7 h-7 rounded bg-white text-civic-950 text-xs font-bold flex items-center justify-center shrink-0">
            포천
          </div>
          <span className="text-sm font-bold text-white tracking-tight truncate">
            SNS 서포터즈 심사
          </span>
        </div>

        <nav className="flex-1 px-3 py-4 space-y-1">
          {ADMIN_NAV_ITEMS.map((item) => {
            const Icon = item.icon;
            const active = adminTab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => setAdminTab(item.id)}
                className={`w-full flex items-center gap-2.5 px-3 py-2.5 rounded-lg text-xs font-medium transition-colors whitespace-nowrap ${
                  active
                    ? 'bg-white/15 text-white font-semibold'
                    : 'text-slate-300 hover:bg-white/8 hover:text-white'
                }`}
              >
                <Icon className="w-4 h-4 shrink-0" />
                <span>{item.label}</span>
              </button>
            );
          })}
        </nav>

        <div className="px-4 py-4 border-t border-white/10 text-[11px] text-slate-400 space-y-1">
          <p className="font-semibold text-slate-200">{user.name}</p>
          <p className="font-mono text-slate-400">관리자 · {user.username}</p>
        </div>
      </aside>

      {/* Main Column */}
      <div className="flex-1 min-w-0 flex flex-col">
        <header className="h-[57px] bg-white border-b border-slate-200 px-8 flex items-center justify-between gap-6 shrink-0">
          <div className="flex items-center gap-2 text-xs text-slate-500 min-w-0">
            <span className="whitespace-nowrap">포천시 SNS 서포터즈 심사 관리</span>
            <span aria-hidden="true">/</span>
            <span className="font-semibold text-slate-900 truncate">{activeNavMeta.breadcrumb}</span>
          </div>

          <button
            type="button"
            onClick={handleLogout}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-md hover:bg-slate-50 transition-colors whitespace-nowrap shrink-0"
          >
            <LogOut className="w-3.5 h-3.5" />
            <span>로그아웃</span>
          </button>
        </header>

        <main className="flex-1 px-8 py-7 max-w-[1440px] w-full mx-auto">
          {adminTab === 'dashboard' && <AdminDashboardView onNavigateTab={setAdminTab} />}
          {adminTab === 'applicants' && <AdminApplicantsView />}
          {adminTab === 'judges' && <AdminJudgesView />}
          {adminTab === 'results' && <AdminResultsView />}
        </main>
      </div>
    </div>
  );
}
