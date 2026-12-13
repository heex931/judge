import type { ObjectiveScoreEntry } from '../types';

export const DEFAULT_OBJECTIVE_PDF_URL =
  './assets/aistudio/_____10__sns_________________pdf__78dccf48.pdf';

export const DEFAULT_OBJECTIVE_SOURCE_NAME =
  '포천시 제10기 SNS서포터즈 지원 현황 및 배점표.pdf';

type RawObjectiveTuple = [
  seq: number,
  name: string,
  regionScore: number,
  careerScore: number,
  channelScore: number,
  subscriberScore: number,
  excellentBonus: number,
];

const RAW_OBJECTIVE_ROWS: RawObjectiveTuple[] = [
  [1, '정숙정', 10, 10, 5, 5, 0],
  [2, '김고은', 7, 3, 10, 15, 0],
  [3, '이정엽', 7, 7, 7, 15, 0],
  [4, '최가은', 10, 7, 10, 10, 0],
  [5, '김정남', 7, 3, 7, 5, 0],
  [6, '한규호', 7, 10, 5, 7, 0],
  [7, '김대성', 7, 10, 5, 15, 0],
  [8, '김경미', 10, 7, 10, 5, 0],
  [9, '박혜림', 7, 7, 10, 10, 0],
  [10, '정태호', 3, 10, 10, 10, 0],
  [11, '정찬송', 7, 10, 10, 15, 0],
  [12, '이병욱', 10, 3, 7, 7, 0],
  [13, '신동훈', 7, 7, 5, 7, 0],
  [14, '이황준', 3, 10, 10, 15, 0],
  [15, '남보라', 10, 3, 7, 5, 0],
  [16, '조수현', 10, 3, 10, 5, 0],
  [17, '엄정우', 10, 10, 10, 10, 0],
  [18, '남철우', 10, 10, 10, 15, 0],
  [19, '김주연', 7, 10, 7, 7, 0],
  [20, '김현우', 7, 10, 5, 15, 0],
  [21, '박희도', 7, 7, 5, 3, 0],
  [22, '배기호', 7, 7, 10, 15, 0],
  [23, '신은경', 7, 3, 10, 15, 0],
  [24, '김경화', 10, 3, 7, 5, 0],
  [25, '임수영', 7, 10, 10, 7, 0],
  [26, '박훈', 7, 7, 10, 15, 0],
  [27, '이은진', 7, 10, 10, 15, 0],
  [28, '곽민정', 7, 10, 7, 15, 0],
  [29, '최은경', 10, 3, 10, 5, 0],
  [30, '이수진', 7, 10, 7, 10, 0],
  [31, '엄준엽', 3, 7, 10, 7, 0],
  [32, '박의영', 7, 10, 5, 10, 0],
  [33, '김대현', 10, 7, 5, 5, 0],
  [34, '이은별', 7, 3, 7, 10, 0],
  [35, '이돈출', 3, 3, 10, 10, 0],
  [36, '이순영', 7, 3, 10, 7, 0],
  [37, '박지원', 7, 3, 7, 7, 0],
  [38, '주선아', 3, 3, 5, 5, 0],
  [39, 'KATO KIYOSHI', 7, 10, 10, 10, 0],
  [40, '김승연', 7, 10, 7, 15, 0],
  [41, '김세은', 7, 3, 5, 5, 0],
  [42, '김민규', 7, 3, 5, 3, 0],
  [43, '우민제', 7, 10, 7, 7, 0],
  [44, '김나경', 10, 10, 10, 15, 0],
  [45, '최주호', 7, 3, 10, 5, 0],
  [46, '양근원', 10, 10, 7, 5, 0],
  [47, '박충실', 7, 10, 10, 15, 0],
  [48, '한아름', 7, 10, 5, 5, 0],
  [49, '김서하', 10, 7, 7, 7, 0],
  [50, '방정수', 7, 7, 10, 7, 0],
  [51, '차준호', 7, 10, 10, 15, 0],
  [52, '최진호', 7, 3, 10, 7, 0],
  [53, '김문환', 7, 3, 10, 15, 0],
  [54, '정아영', 7, 7, 7, 15, 0],
  [55, '양슬희', 10, 3, 3, 5, 0],
  [56, '유현석', 7, 7, 7, 7, 0],
  [57, '이민숙', 7, 10, 10, 15, 5],
  [58, '송윤주', 7, 3, 7, 15, 0],
  [59, '이영진', 7, 10, 10, 7, 0],
  [60, '이난희', 7, 10, 10, 15, 5],
  [61, '김진영', 7, 10, 5, 7, 0],
  [62, '이정윤', 7, 10, 10, 7, 0],
  [63, '주선영', 10, 3, 7, 15, 0],
  [64, '이명옥', 7, 10, 10, 15, 0],
  [65, '주마샬리예바굴샤이르', 10, 3, 10, 5, 0],
  [66, '황주찬', 7, 3, 10, 10, 0],
  [67, '손진현', 7, 10, 5, 5, 0],
  [68, '황익수', 7, 3, 10, 15, 0],
  [69, '허민하', 7, 3, 5, 7, 0],
  [70, '박성혜', 7, 3, 7, 15, 0],
  [71, '정민두', 7, 3, 5, 10, 0],
  [72, '이시원', 7, 3, 10, 15, 0],
  [73, '한제우', 7, 10, 5, 7, 0],
  [74, '이정선', 10, 7, 5, 5, 0],
  [75, '김성옥', 7, 7, 10, 5, 0],
  [76, '한혜원', 7, 10, 10, 7, 0],
  [77, '임보람', 7, 10, 7, 7, 0],
  [78, '박진원', 10, 3, 5, 15, 0],
  [79, '강은진', 7, 3, 5, 15, 0],
  [80, '김수연', 7, 3, 5, 5, 0],
  [81, '정원우', 7, 10, 5, 7, 0],
  [82, '최용석', 7, 10, 3, 15, 0],
  [83, '허송희', 7, 3, 10, 7, 0],
  [84, '천수진', 7, 7, 10, 15, 0],
  [85, '홍승우', 7, 10, 10, 7, 0],
  [86, '김시옥', 7, 10, 10, 15, 0],
  [87, '이효은', 3, 7, 7, 5, 0],
  [88, '이민혜', 7, 7, 7, 15, 0],
  [89, '우재훈', 7, 7, 5, 7, 0],
  [90, '한아림', 7, 3, 3, 5, 0],
  [91, '최종선', 7, 7, 10, 5, 0],
  [92, '양태주', 7, 3, 3, 5, 0],
  [93, '김정희', 7, 10, 10, 15, 0],
  [94, '이시현', 7, 10, 7, 15, 0],
  [95, '윤애리', 10, 3, 10, 7, 0],
  [96, '윤서연', 7, 3, 3, 5, 0],
  [97, '박혜은', 7, 7, 7, 5, 0],
  [98, '김해구', 7, 10, 10, 15, 0],
  [99, '이정은', 10, 3, 10, 7, 0],
  [100, '김채완', 7, 7, 7, 10, 0],
  [101, '최진혁', 3, 7, 5, 3, 0],
  [102, '김진흥', 3, 10, 3, 3, 0],
];

export const DEFAULT_OBJECTIVE_SCORES: ObjectiveScoreEntry[] = RAW_OBJECTIVE_ROWS.map(
  ([seq, name, regionScore, careerScore, channelScore, subscriberScore, excellentBonus]) => ({
    seq,
    name,
    regionScore,
    careerScore,
    channelScore,
    subscriberScore,
    excellentBonus,
    objectiveTotal: regionScore + careerScore + channelScore + subscriberScore + excellentBonus,
  })
);

export function normalizeApplicantNameKey(name: string): string {
  return name.trim().replace(/\s+/g, ' ').toLowerCase();
}

export function matchObjectiveScore(
  applicantName: string,
  receiptNumber: string,
  entries: ObjectiveScoreEntry[]
): ObjectiveScoreEntry | null {
  const targetKey = normalizeApplicantNameKey(applicantName);
  if (!targetKey) return null;

  const matches = entries.filter((e) => normalizeApplicantNameKey(e.name) === targetKey);
  if (matches.length === 1) return matches[0];
  if (matches.length > 1) {
    const numMatch = receiptNumber.match(/(\d+)\s*$/);
    if (numMatch) {
      const seqNum = Number(numMatch[1]);
      const bySeq = matches.find((m) => m.seq === seqNum);
      if (bySeq) return bySeq;
    }
    return matches[0];
  }
  return null;
}
