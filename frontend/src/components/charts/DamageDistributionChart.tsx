import {
  Bar,
  BarChart,
  CartesianGrid,
  Legend,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import type { HazardClassDistributionItem } from '../../types/analytics';
import { Card, CardHeader } from '../ui/Card';

interface DamageDistributionChartProps {
  data: HazardClassDistributionItem[];
}

export function DamageDistributionChart({ data }: DamageDistributionChartProps) {
  const totalCount = data.reduce((sum, item) => sum + item.total_count, 0);

  return (
    <Card>
      <CardHeader
        title="Hazard Class Distribution"
        subtitle="YOLOv8 defect counts across your saved photo inspections and Drive Mode hazards"
      />

      {totalCount === 0 ? (
        <div className="flex h-64 items-center justify-center rounded-lg border border-dashed border-[#2b3240] bg-[#12151b] px-4 text-center text-xs text-[#94a3b8]">
          No road defects detected in your recorded inspections or Drive sessions yet.
        </div>
      ) : (
        <div
          className="h-64 w-full"
          role="img"
          aria-label="Stacked bar chart of detected road damage classes across photo inspections and Drive Mode"
        >
          <ResponsiveContainer width="100%" height="100%">
            <BarChart data={data} margin={{ top: 8, right: 12, left: -12, bottom: 8 }}>
              <CartesianGrid stroke="#2b3240" strokeDasharray="3 3" vertical={false} />
              <XAxis
                dataKey="label"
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
                cursor={{ fill: 'rgba(245, 158, 11, 0.08)' }}
                contentStyle={{
                  backgroundColor: '#161a21',
                  borderColor: '#3d4659',
                  borderRadius: '0.5rem',
                  color: '#f8fafc',
                  fontSize: '12px',
                }}
              />
              <Legend
                wrapperStyle={{ fontSize: '11px', color: '#cbd5e1', paddingTop: '6px' }}
              />
              <Bar
                dataKey="inspection_count"
                name="Photo Inspections"
                stackId="total"
                fill="#f59e0b"
                radius={[0, 0, 0, 0]}
              />
              <Bar
                dataKey="drive_event_count"
                name="Drive Mode Events"
                stackId="total"
                fill="#ea580c"
                radius={[6, 6, 0, 0]}
              />
            </BarChart>
          </ResponsiveContainer>
        </div>
      )}
    </Card>
  );
}
