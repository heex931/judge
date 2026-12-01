import { CheckCircle2, Clock, CircleDashed } from 'lucide-react';
import type { EvaluationStatus } from '../types';

interface StatusTextProps {
  status: EvaluationStatus;
  completedLabel?: string;
  inProgressLabel?: string;
  pendingLabel?: string;
}

export function StatusText({
  status,
  completedLabel = '심사 완료',
  inProgressLabel = '심사 중',
  pendingLabel = '미심사',
}: StatusTextProps) {
  if (status === 'completed') {
    return (
      <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-emerald-700 whitespace-nowrap">
        <CheckCircle2 className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
        <span>{completedLabel}</span>
      </span>
    );
  }
  if (status === 'in_progress') {
    return (
      <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-amber-700 whitespace-nowrap">
        <Clock className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
        <span>{inProgressLabel}</span>
      </span>
    );
  }
  return (
    <span className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-500 whitespace-nowrap">
      <CircleDashed className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
      <span>{pendingLabel}</span>
    </span>
  );
}
