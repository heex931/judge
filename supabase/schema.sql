-- ============================================================================
-- 포천시 SNS 서포터즈 심사 관리 시스템 - Supabase PostgreSQL & Storage 스키마
-- Supabase Dashboard > SQL Editor에 전체 복사 후 [Run] 버튼을 눌러 실행하세요.
-- ============================================================================

-- 1. 사용자 계정 (관리자 / 심사위원)
CREATE TABLE IF NOT EXISTS public.users (
  id BIGSERIAL PRIMARY KEY,
  username TEXT NOT NULL UNIQUE,
  password_hash TEXT NOT NULL,
  name TEXT NOT NULL,
  role TEXT NOT NULL CHECK (role IN ('admin', 'judge')),
  judge_order INTEGER,
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- 2. 서버 검증 세션 (심사위원 단일 세션 정책 지원)
CREATE TABLE IF NOT EXISTS public.sessions (
  token_hash TEXT PRIMARY KEY,
  user_id BIGINT NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  expires_at TIMESTAMPTZ NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_sessions_user_id ON public.sessions(user_id);

-- 3. 지원자 및 제출 PDF 2종 메타데이터
CREATE TABLE IF NOT EXISTS public.applicants (
  id BIGSERIAL PRIMARY KEY,
  receipt_number TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  registered_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  pdf_filename TEXT,
  pdf_original_name TEXT,
  pdf_size INTEGER,
  sns_pdf_filename TEXT,
  sns_pdf_original_name TEXT,
  sns_pdf_size INTEGER,
  status TEXT NOT NULL DEFAULT 'active',
  memo TEXT NOT NULL DEFAULT ''
);

-- 4. 지원자별 SNS 콘텐츠 URL 목록
CREATE TABLE IF NOT EXISTS public.sns_contents (
  id BIGSERIAL PRIMARY KEY,
  applicant_id BIGINT NOT NULL REFERENCES public.applicants(id) ON DELETE CASCADE,
  title TEXT NOT NULL,
  platform TEXT NOT NULL DEFAULT '웹페이지',
  url TEXT NOT NULL,
  sort_order INTEGER NOT NULL DEFAULT 1
);

CREATE INDEX IF NOT EXISTS idx_sns_contents_applicant_id ON public.sns_contents(applicant_id);

-- 5. 심사위원별 정성평가 점수 (50점 만점: 콘텐츠 30 + 지원동기 20)
CREATE TABLE IF NOT EXISTS public.evaluations (
  id BIGSERIAL PRIMARY KEY,
  applicant_id BIGINT NOT NULL REFERENCES public.applicants(id) ON DELETE CASCADE,
  judge_id BIGINT NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  content_score INTEGER CHECK (content_score IS NULL OR (content_score >= 0 AND content_score <= 30)),
  motivation_score INTEGER CHECK (motivation_score IS NULL OR (motivation_score >= 0 AND motivation_score <= 20)),
  total_score INTEGER CHECK (total_score IS NULL OR (total_score >= 0 AND total_score <= 50)),
  status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'in_progress', 'completed')),
  comment TEXT NOT NULL DEFAULT '',
  saved_at TIMESTAMPTZ,
  updated_at TIMESTAMPTZ,
  submitted_at TIMESTAMPTZ,
  UNIQUE (applicant_id, judge_id)
);

CREATE INDEX IF NOT EXISTS idx_evaluations_applicant_id ON public.evaluations(applicant_id);
CREATE INDEX IF NOT EXISTS idx_evaluations_judge_id ON public.evaluations(judge_id);

-- 6. 점수 수정 감사 이력
CREATE TABLE IF NOT EXISTS public.evaluation_history (
  id BIGSERIAL PRIMARY KEY,
  applicant_id BIGINT NOT NULL REFERENCES public.applicants(id) ON DELETE CASCADE,
  judge_id BIGINT NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  before_content_score INTEGER,
  before_motivation_score INTEGER,
  before_total_score INTEGER,
  after_content_score INTEGER,
  after_motivation_score INTEGER,
  after_total_score INTEGER,
  changed_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  changed_by_user_id BIGINT NOT NULL,
  changed_by_name TEXT NOT NULL,
  changed_by_role TEXT NOT NULL,
  change_reason TEXT NOT NULL DEFAULT ''
);

CREATE INDEX IF NOT EXISTS idx_eval_history_applicant_id ON public.evaluation_history(applicant_id);

-- 7. 보안 강화: 모든 테이블 RLS 활성화 (브라우저 anon 키 직접 접근 차단, Vercel 서버 API 전용)
ALTER TABLE public.users ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.sessions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.applicants ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.sns_contents ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.evaluations ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.evaluation_history ENABLE ROW LEVEL SECURITY;

-- 8. 서버 전용 역할(service_role)에 테이블·시퀀스 권한 명시적 부여 (anon/공개 접근은 계속 차단)
GRANT USAGE ON SCHEMA public TO service_role;
GRANT ALL PRIVILEGES ON ALL TABLES IN SCHEMA public TO service_role;
GRANT ALL PRIVILEGES ON ALL SEQUENCES IN SCHEMA public TO service_role;

-- 9. 제출 PDF 보관용 비공개 Storage 버킷 생성 (인증된 서버 서명 URL로만 열람)
INSERT INTO storage.buckets (id, name, public)
VALUES ('applicant-pdfs', 'applicant-pdfs', FALSE)
ON CONFLICT (id) DO NOTHING;

-- 10. PostgREST 스키마 캐시 즉시 새로고침
NOTIFY pgrst, 'reload schema';
