import * as pdfjsLib from 'pdfjs-dist';
import pdfWorkerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';
import type { ObjectiveScoreEntry } from '../types';

pdfjsLib.GlobalWorkerOptions.workerSrc = pdfWorkerUrl;

interface PositionedTextItem {
  str: string;
  x: number;
  y: number;
}

function clampInt(val: number, min: number, max: number): number {
  if (!Number.isFinite(val)) return 0;
  return Math.max(min, Math.min(max, Math.round(val)));
}

/**
 * Parses an objective evaluation PDF table (포천시 SNS서포터즈 지원 현황 및 배점표)
 * using pdf.js coordinate clustering (Y-row grouping + X-column ordering).
 *
 * Expected columns per row:
 *   연번 | 이름 | ①지역성(0~10) | ②활동경력(0~10) | ③SNS 운영채널 수(0~10) | ④SNS 구독자 수(0~15) | [⑤우수 서포터즈(0~5)]
 */
export async function parseObjectiveScorePdf(buffer: ArrayBuffer): Promise<ObjectiveScoreEntry[]> {
  const bytes = new Uint8Array(buffer.slice(0));
  const loadingTask = pdfjsLib.getDocument({
    data: bytes,
    useWorkerFetch: false,
  });

  const pdfDoc = await loadingTask.promise;
  const parsed: ObjectiveScoreEntry[] = [];

  try {
    for (let pageNum = 1; pageNum <= pdfDoc.numPages; pageNum++) {
      const page = await pdfDoc.getPage(pageNum);
      const tc = await page.getTextContent();

      const items: PositionedTextItem[] = [];
      for (const raw of tc.items) {
        if (!('str' in raw)) continue;
        const text = String(raw.str).trim();
        if (!text) continue;
        const transform = raw.transform as number[] | undefined;
        const x = Array.isArray(transform) && typeof transform[4] === 'number' ? transform[4] : 0;
        const y = Array.isArray(transform) && typeof transform[5] === 'number' ? transform[5] : 0;
        items.push({ str: text, x, y });
      }

      // Group items into horizontal table lines (Y tolerance = 3.5pt)
      items.sort((a, b) => b.y - a.y || a.x - b.x);
      const rows: Array<{ y: number; items: PositionedTextItem[] }> = [];
      for (const item of items) {
        const last = rows[rows.length - 1];
        if (last && Math.abs(last.y - item.y) <= 3.5) {
          last.items.push(item);
        } else {
          rows.push({ y: item.y, items: [item] });
        }
      }

      // Detect column X threshold for ⑤ 우수 서포터즈 if header exists on page
      let bonusColMinX = 315;
      for (const row of rows) {
        for (const it of row.items) {
          if (it.str.includes('⑤') || it.str.includes('우수 서포터즈')) {
            bonusColMinX = Math.max(295, it.x - 10);
          }
        }
      }

      for (const row of rows) {
        row.items.sort((a, b) => a.x - b.x);
        const tokens = row.items;
        if (tokens.length < 6) continue;

        // First token must be integer sequence number (연번)
        if (!/^\d{1,4}$/.test(tokens[0].str)) continue;
        const seq = parseInt(tokens[0].str, 10);
        if (seq <= 0 || seq > 5000) continue;

        // Name may span 1 or more non-numeric tokens (e.g. "KATO" + "KIYOSHI")
        let idx = 1;
        const nameParts: string[] = [];
        while (idx < tokens.length && !/^\d{1,2}$/.test(tokens[idx].str)) {
          nameParts.push(tokens[idx].str);
          idx++;
        }
        const name = nameParts.join(' ').trim();
        if (!name || name === '이름' || name === '연번') continue;

        const scoreTokens = tokens
          .slice(idx)
          .filter((t) => /^\d{1,2}$/.test(t.str));

        // Require at least 4 core objective scores: ①지역성, ②활동경력, ③운영채널 수, ④구독자 수
        if (scoreTokens.length < 4) continue;

        const regionScore = clampInt(parseInt(scoreTokens[0].str, 10), 0, 10);
        const careerScore = clampInt(parseInt(scoreTokens[1].str, 10), 0, 10);
        const channelScore = clampInt(parseInt(scoreTokens[2].str, 10), 0, 10);
        const subscriberScore = clampInt(parseInt(scoreTokens[3].str, 10), 0, 15);

        // ⑤ 우수 서포터즈 (0~5점) — only accept 5th score if in the ⑤ column (not subjective columns)
        let excellentBonus = 0;
        if (scoreTokens.length >= 5) {
          const fifth = scoreTokens[4];
          const fifthVal = parseInt(fifth.str, 10);
          if (fifthVal >= 0 && fifthVal <= 5 && fifth.x >= bonusColMinX - 20 && fifth.x <= bonusColMinX + 60) {
            excellentBonus = fifthVal;
          }
        }

        const objectiveTotal =
          regionScore + careerScore + channelScore + subscriberScore + excellentBonus;

        parsed.push({
          seq,
          name,
          regionScore,
          careerScore,
          channelScore,
          subscriberScore,
          excellentBonus,
          objectiveTotal,
        });
      }
    }
  } finally {
    await loadingTask.destroy();
  }

  // Deduplicate by seq and sort ascending
  const bySeq = new Map<number, ObjectiveScoreEntry>();
  for (const row of parsed) {
    bySeq.set(row.seq, row);
  }
  return Array.from(bySeq.values()).sort((a, b) => a.seq - b.seq);
}
