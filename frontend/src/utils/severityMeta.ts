import {
  AlertCircle,
  AlertTriangle,
  ShieldAlert,
  ShieldCheck,
} from 'lucide-react';
import type { BadgeTone } from '../components/ui/Badge';
import type { BackendSeverityLevel } from '../types/inspection';

export interface BackendSeverityVisualMeta {
  badgeTone: BadgeTone;
  statusLabel: string;
  barFillClass: string;
  scoreTextClass: string;
  cardBorderClass: string;
  recommendationSurfaceClass: string;
  Icon: typeof ShieldCheck;
}

export const BACKEND_SEVERITY_META: Record<
  BackendSeverityLevel,
  BackendSeverityVisualMeta
> = {
  LOW: {
    badgeTone: 'success',
    statusLabel: 'Low Risk',
    barFillClass: 'bg-emerald-400',
    scoreTextClass: 'text-emerald-300',
    cardBorderClass: 'border-emerald-500/35',
    recommendationSurfaceClass: 'border-emerald-500/30 bg-emerald-500/10',
    Icon: ShieldCheck,
  },
  MEDIUM: {
    badgeTone: 'info',
    statusLabel: 'Medium Risk',
    barFillClass: 'bg-sky-400',
    scoreTextClass: 'text-sky-300',
    cardBorderClass: 'border-sky-500/35',
    recommendationSurfaceClass: 'border-sky-500/30 bg-sky-500/10',
    Icon: AlertCircle,
  },
  HIGH: {
    badgeTone: 'amber',
    statusLabel: 'High Risk',
    barFillClass: 'bg-amber-400',
    scoreTextClass: 'text-amber-300',
    cardBorderClass: 'border-amber-500/45',
    recommendationSurfaceClass: 'border-amber-500/35 bg-amber-500/10',
    Icon: AlertTriangle,
  },
  CRITICAL: {
    badgeTone: 'danger',
    statusLabel: 'Critical Risk',
    barFillClass: 'bg-rose-500',
    scoreTextClass: 'text-rose-300',
    cardBorderClass: 'border-rose-500/45',
    recommendationSurfaceClass: 'border-rose-500/35 bg-rose-500/10',
    Icon: ShieldAlert,
  },
};
