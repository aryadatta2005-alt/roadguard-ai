import { useEffect, useState } from 'react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import type { DynamicRiskLevel } from '../../types/drive';
import type { BackendSeverityLevel } from '../../types/inspection';
import { Card, CardHeader } from '../ui/Card';

interface SeverityDistributionChartProps {
  inspectionDistribution: Record<BackendSeverityLevel, number>;
  driveDistribution: Record<DynamicRiskLevel, number>;
  totalInspections: number;
  totalDriveEvents: number;
}

type ChartMode = 'inspection' | 'drive';

const INSPECTION_BAR_CONFIG: Array<{
  level: BackendSeverityLevel;
  label: string;
  color: string;
}> = [
  { level: 'LOW', label: 'LOW', color: '#10b981' },
  { level: 'MEDIUM', label: 'MEDIUM', color: '#38bdf8' },
  { level: 'HIGH', label: 'HIGH', color: '#f59e0b' },
  { level: 'CRITICAL', label: 'CRITICAL', color: '#ef4444' },
];

const DRIVE_BAR_CONFIG: Array<{
  level: DynamicRiskLevel;
  label: string;
  color: string;
}> = [
  { level: 'LOW', label: 'LOW', color: '#10b981' },
  { level: 'MODERATE', label: 'MODERATE', color: '#f59e0b' },
  { level: 'HIGH', label: 'HIGH', color: '#ef4444' },
];

export function SeverityDistributionChart({
  inspectionDistribution,
  driveDistribution,
  totalInspections,
  totalDriveEvents,
}: SeverityDistributionChartProps) {
  const [mode, setMode] = useState<ChartMode>(() =>
    totalInspections === 0 && totalDriveEvents > 0 ? 'drive' : 'inspection'
  );

  // Switch automatically if current mode has zero records while the other mode has data
  useEffect(() => {
    if (mode === 'inspection' && totalInspections === 0 && totalDriveEvents > 0) {
      setMode('drive');
    } else if (mode === 'drive' && totalDriveEvents === 0 && totalInspections > 0) {
      setMode('inspection');
    }
  }, [mode, totalDriveEvents, totalInspections]);

  const activeData =
    mode === 'inspection'
      ? INSPECTION_BAR_CONFIG.map((item) => ({
          level: item.label,
          count: inspectionDistribution[item.level] ?? 0,
          color: item.color,
        }))
      : DRIVE_BAR_CONFIG.map((item) => ({
          level: item.label,
          count: driveDistribution[item.level] ?? 0,
          color: item.color,
        }));

  const activeTotal = mode === 'inspection' ? totalInspections : totalDriveEvents;

  return (
    <Card>
      <CardHeader
        title="Severity & Risk Distribution"
        subtitle={
          mode === 'inspection'
            ? 'Heuristic inspection severity levels across saved photo analyses'
            : 'Prototype dynamic risk levels across confirmed Drive Mode hazards'
        }
        action={
          <div
            role="group"
            aria-label="Select distribution source"
            className="inline-flex rounded-lg border border-[#2b3240] bg-[#12151b] p-0.5 text-[11px]"
          >
            <button
              type="button"
              onClick={() => setMode('inspection')}
              aria-pressed={mode === 'inspection'}
              className={`rounded-md px-2.5 py-1 font-medium transition-colors ${
                mode === 'inspection'
                  ? 'bg-amber-500 text-[#0f1115]'
                  : 'text-[#94a3b8] hover:text-[#f8fafc]'
              }`}
            >
              Inspections ({totalInspections})
            </button>
            <button
              type="button"
              onClick={() => setMode('drive')}
              aria-pressed={mode === 'drive'}
              className={`rounded-md px-2.5 py-1 font-medium transition-colors ${
                mode === 'drive'
                  ? 'bg-amber-500 text-[#0f1115]'
                  : 'text-[#94a3b8] hover:text-[#f8fafc]'
              }`}
            >
              Drive Risk ({totalDriveEvents})
            </button>
          </div>
        }
      />

      {activeTotal === 0 ? (
        <div className="flex h-64 items-center justify-center rounded-lg border border-dashed border-[#2b3240] bg-[#12151b] px-4 text-center text-xs text-[#94a3b8]">
          {mode === 'inspection'
            ? 'No saved photo inspections yet. Run an inspection to see severity breakdown.'
            : 'No confirmed Drive Mode hazard events yet. Start Drive Mode to log live hazards.'}
        </div>
      ) : (
        <div
          className="h-64 w-full"
          role="img"
          aria-label={
            mode === 'inspection'
              ? 'Bar chart of saved inspections by severity level'
              : 'Bar chart of Drive Mode hazards by dynamic risk level'
          }
        >
          <ResponsiveContainer width="100%" height="100%">
            <BarChart data={activeData} margin={{ top: 8, right: 12, left: -12, bottom: 8 }}>
              <CartesianGrid stroke="#2b3240" strokeDasharray="3 3" vertical={false} />
              <XAxis
                dataKey="level"
                tick={{ fill: '#cbd5e1', fontSize: 11 }}
                axisLine={{ stroke: '#3d4659' }}
                tickLine={false}
              />
              <YAxis
                tick={{ fill: '#94a3b8', fontSize: 11 }}
                axisLine={{ stroke: '#3d4659' }}
                tickLine={false}
                allowDecimals={false}
              />
              <Tooltip
                cursor={{ fill: 'rgba(148, 163, 184, 0.08)' }}
                contentStyle={{
                  backgroundColor: '#161a21',
                  borderColor: '#3d4659',
                  borderRadius: '0.5rem',
                  color: '#f8fafc',
                  fontSize: '12px',
                }}
              />
              <Bar
                dataKey="count"
                name={mode === 'inspection' ? 'Inspections' : 'Drive Events'}
                radius={[6, 6, 0, 0]}
              >
                {activeData.map((entry) => (
                  <Cell key={entry.level} fill={entry.color} />
                ))}
              </Bar>
            </BarChart>
          </ResponsiveContainer>
        </div>
      )}
    </Card>
  );
}
