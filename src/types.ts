export type UserRole = 'admin' | 'judge';

export type EvaluationStatus = 'pending' | 'in_progress' | 'completed';

export type PdfDocType = 'intro' | 'sns';

export interface AuthUser {
  id: number;
  username: string;
  name: string;
  role: UserRole;
  judgeOrder: number | null;
  isActive: boolean;
}

export interface SnsContent {
  id: number;
  applicantId: number;
  title: string;
  platform: string;
  url: string;
  sortOrder: number;
}

export interface RubricBand {
  grade: string;
  label: string;
  range: string;
  min: number;
  max: number;
}

export interface EvaluationCriterion {
  id: number;
  key: 'content' | 'motivation';
  name: string;
  maxScore: number;
  sortOrder: number;
  bands: RubricBand[];
}

export interface JudgeEvaluation {
  id: number | null;
  applicantId: number;
  judgeId: number;
  contentScore: number | null;
  motivationScore: number | null;
  totalScore: number | null;
  status: EvaluationStatus;
  comment: string;
  savedAt: string | null;
  updatedAt: string | null;
  submittedAt: string | null;
}

export interface JudgeApplicantListItem {
  id: number;
  receiptNumber: string;
  name: string;
  registeredAt: string;
  hasPdf: boolean;
  pdfOriginalName: string | null;
  hasSnsPdf: boolean;
  snsPdfOriginalName: string | null;
  snsCount: number;
  evaluationStatus: EvaluationStatus;
  contentScore: number | null;
  motivationScore: number | null;
  totalScore: number | null;
  updatedAt: string | null;
  submittedAt: string | null;
}

export interface JudgeApplicantDetail {
  id: number;
  receiptNumber: string;
  name: string;
  registeredAt: string;
  hasPdf: boolean;
  pdfOriginalName: string | null;
  pdfSize: number | null;
  hasSnsPdf: boolean;
  snsPdfOriginalName: string | null;
  snsPdfSize: number | null;
  memo: string;
  snsContents: SnsContent[];
  evaluation: JudgeEvaluation;
}

export interface AdminJudgeSummary {
  id: number;
  username: string;
  name: string;
  judgeOrder: number | null;
  isActive: boolean;
  createdAt: string;
  completedCount: number;
  inProgressCount: number;
  pendingCount: number;
  totalApplicants: number;
}

export interface AdminApplicantItem {
  id: number;
  receiptNumber: string;
  name: string;
  registeredAt: string;
  hasPdf: boolean;
  pdfOriginalName: string | null;
  pdfSize: number | null;
  hasSnsPdf: boolean;
  snsPdfOriginalName: string | null;
  snsPdfSize: number | null;
  status: string;
  memo: string;
  snsContents: SnsContent[];
  completedJudgeCount: number;
  inProgressJudgeCount: number;
  totalRequiredJudges: number;
  overallStatus: EvaluationStatus;
}

export interface JudgeScoreCell {
  judgeId: number;
  judgeName: string;
  judgeOrder: number;
  contentScore: number | null;
  motivationScore: number | null;
  totalScore: number | null;
  status: EvaluationStatus;
  submittedAt: string | null;
  updatedAt: string | null;
}

export interface ObjectiveScoreEntry {
  seq: number;
  name: string;
  regionScore: number;
  careerScore: number;
  channelScore: number;
  subscriberScore: number;
  excellentBonus: number;
  objectiveTotal: number;
}

export interface ObjectiveScoreSheetMeta {
  sourceName: string;
  updatedAt: string | null;
  count: number;
}

export interface AdminResultRow {
  applicantId: number;
  receiptNumber: string;
  applicantName: string;
  hasPdf: boolean;
  judgeScores: JudgeScoreCell[];
  completedCount: number;
  allCompleted: boolean;
  contentAverage: number | null;
  motivationAverage: number | null;
  finalAverage: number | null;
  objectiveScore: ObjectiveScoreEntry | null;
  combinedTotal: number | null;
  subjectiveRank: number | null;
  subjectiveIsTied: boolean;
  combinedRank: number | null;
  combinedIsTied: boolean;
  rank: number | null;
  isTied: boolean;
}

export interface EvaluationHistoryItem {
  id: number;
  applicantId: number;
  receiptNumber: string;
  applicantName: string;
  judgeId: number;
  judgeName: string;
  judgeOrder: number | null;
  beforeContentScore: number | null;
  beforeMotivationScore: number | null;
  beforeTotalScore: number | null;
  afterContentScore: number | null;
  afterMotivationScore: number | null;
  afterTotalScore: number | null;
  changedAt: string;
  changedByUserId: number;
  changedByName: string;
  changedByRole: UserRole;
  changeReason: string;
}

export interface AdminDashboardStats {
  totalApplicants: number;
  totalJudges: number;
  activeJudges: number;
  completedApplicants: number;
  inProgressApplicants: number;
  pendingApplicants: number;
  judgeProgress: AdminJudgeSummary[];
}

export const EVALUATION_CRITERIA: EvaluationCriterion[] = [
  {
    id: 1,
    key: 'content',
    name: '콘텐츠 제작 능력',
    maxScore: 30,
    sortOrder: 1,
    bands: [
      { grade: '①', label: '완성도·전달력 매우 우수', range: '26~30점', min: 26, max: 30 },
      { grade: '②', label: '기본적인 완성도 및 전달력 확보', range: '21~25점', min: 21, max: 25 },
      { grade: '③', label: '콘텐츠는 있으나 완성도 다소 미흡', range: '11~20점', min: 11, max: 20 },
      { grade: '④', label: '콘텐츠 제작 경험 부족', range: '0~10점', min: 0, max: 10 },
    ],
  },
  {
    id: 2,
    key: 'motivation',
    name: '지원동기 및 활동계획',
    maxScore: 20,
    sortOrder: 2,
    bands: [
      { grade: '①', label: '활동 목적 명확, 계획 구체적', range: '16~20점', min: 16, max: 20 },
      { grade: '②', label: '활동 의지는 있으나 계획이 다소 추상적', range: '11~15점', min: 11, max: 15 },
      { grade: '③', label: '활동 동기 불분명 또는 계획 제시 미흡', range: '0~10점', min: 0, max: 10 },
    ],
  },
];
