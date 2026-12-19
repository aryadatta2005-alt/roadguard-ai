import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  ComposedChart,
  Line,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import type {
  ActivityPoint,
  DamageMetricRow,
  SeverityMetricRow,
} from '../../utils/reportAnalytics';
import { Card, CardHeader } from '../ui/Card';

interface ReportChartsProps {
  damageBreakdown: DamageMetricRow[];
  severityBreakdown: SeverityMetricRow[];
  activityTimeline: ActivityPoint[];
  totalDetections: number;
  totalRecords: number;
  hasDamageTypeFilter: boolean;
}

const TOOLTIP_STYLE = {
  backgroundColor: '#161a21',
  borderColor: '#3d4659',
  borderRadius: '0.5rem',
  color: '#f8fafc',
  fontSize: '12px',
};

export function ReportCharts({
  damageBreakdown,
  severityBreakdown,
  activityTimeline,
  totalDetections,
  totalRecords,
  hasDamageTypeFilter,
}: ReportChartsProps) {
  return (
    <div className="space-y-6">
      <div className="grid gap-6 lg:grid-cols-2">
        {/* Damage Type Distribution */}
        <Card>
          <CardHeader
            title="Damage Type Distribution"
            subtitle={
              hasDamageTypeFilter
                ? 'All defect instances across inspections matching the selected damage class'
                : 'Detected road defect counts across 4 YOLO target classes'
            }
          />
          {totalDetections === 0 ? (
            <div className="flex h-64 items-center justify-center rounded-lg border border-[#2b3240] bg-[#12151b] p-4 text-center text-xs text-[#94a3b8]">
              0 damage detections recorded in the selected inspections.
            </div>
          ) : (
            <figure>
              <div
                className="h-64 w-full"
                role="img"
                aria-label="Bar chart showing detected road damage counts by defect class"
              >
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart
                    data={damageBreakdown}
                    margin={{ top: 8, right: 12, left: -12, bottom: 8 }}
                  >
                    <CartesianGrid
                      stroke="#2b3240"
                      strokeDasharray="3 3"
                      vertical={false}
                    />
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
                      contentStyle={TOOLTIP_STYLE}
                    />
                    <Bar dataKey="count" name="Detections" radius={[6, 6, 0, 0]}>
                      {damageBreakdown.map((entry) => (
                        <Cell key={entry.key} fill={entry.color} />
                      ))}
                    </Bar>
                  </BarChart>
                </ResponsiveContainer>
              </div>
              <figcaption className="sr-only">
                {damageBreakdown.map((d) => `${d.label}: ${d.count}`).join(', ')}
              </figcaption>
            </figure>
          )}
        </Card>

        {/* Severity & Risk Distribution */}
        <Card>
          <CardHeader
            title="Severity & Risk Distribution"
            subtitle="Inspection severity tiers and Drive Mode dynamic risk levels across matching records"
          />
          {totalRecords === 0 ? (
            <div className="flex h-64 items-center justify-center rounded-lg border border-[#2b3240] bg-[#12151b] p-4 text-center text-xs text-[#94a3b8]">
              No records available for severity or risk breakdown.
            </div>
          ) : (
            <figure>
              <div
                className="h-64 w-full"
                role="img"
                aria-label="Bar chart showing inspection counts by severity level"
              >
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart
                    data={severityBreakdown}
                    margin={{ top: 8, right: 12, left: -12, bottom: 8 }}
                  >
                    <CartesianGrid
                      stroke="#2b3240"
                      strokeDasharray="3 3"
                      vertical={false}
                    />
                    <XAxis
                      dataKey="severity"
                      tick={{ fill: '#cbd5e1', fontSize: 12 }}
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
                      contentStyle={TOOLTIP_STYLE}
                    />
                    <Bar dataKey="count" name="Records" radius={[6, 6, 0, 0]}>
                      {severityBreakdown.map((entry) => (
                        <Cell key={entry.severity} fill={entry.color} />
                      ))}
                    </Bar>
                  </BarChart>
                </ResponsiveContainer>
              </div>
              <figcaption className="sr-only">
                {severityBreakdown
                  .map((s) => `${s.severity}: ${s.count}`)
                  .join(', ')}
              </figcaption>
            </figure>
          )}
        </Card>
      </div>

      {/* Inspections & Detections Over Time */}
      <Card>
        <CardHeader
          title="Inspection Activity & Detections Over Time"
          subtitle="Daily inspection volume, total damage detections, and average risk score"
        />
        {activityTimeline.length === 0 ? (
          <div className="flex h-64 items-center justify-center rounded-lg border border-[#2b3240] bg-[#12151b] p-4 text-center text-xs text-[#94a3b8]">
            No timestamped inspection activity available.
          </div>
        ) : (
          <figure>
            <div
              className="h-72 w-full"
              role="img"
              aria-label="Chart showing daily inspection counts, damage detections, and average risk score over time"
            >
              <ResponsiveContainer width="100%" height="100%">
                <ComposedChart
                  data={activityTimeline}
                  margin={{ top: 10, right: 16, left: -8, bottom: 8 }}
                >
                  <CartesianGrid
                    stroke="#2b3240"
                    strokeDasharray="3 3"
                    vertical={false}
                  />
                  <XAxis
                    dataKey="label"
                    tick={{ fill: '#cbd5e1', fontSize: 11 }}
                    axisLine={{ stroke: '#3d4659' }}
                    tickLine={false}
                  />
                  <YAxis
                    yAxisId="counts"
                    tick={{ fill: '#94a3b8', fontSize: 11 }}
                    axisLine={{ stroke: '#3d4659' }}
                    tickLine={false}
                    allowDecimals={false}
                  />
                  <YAxis
                    yAxisId="risk"
                    orientation="right"
                    domain={[0, 100]}
                    tick={{ fill: '#94a3b8', fontSize: 11 }}
                    axisLine={{ stroke: '#3d4659' }}
                    tickLine={false}
                  />
                  <Tooltip
                    cursor={{ fill: 'rgba(245, 158, 11, 0.08)' }}
                    contentStyle={TOOLTIP_STYLE}
                  />
                  <Bar
                    yAxisId="counts"
                    dataKey="inspections"
                    name="Inspections"
                    fill="#f59e0b"
                    radius={[4, 4, 0, 0]}
                    maxBarSize={44}
                  />
                  <Bar
                    yAxisId="counts"
                    dataKey="detections"
                    name="Detections"
                    fill="#38bdf8"
                    radius={[4, 4, 0, 0]}
                    maxBarSize={44}
                  />
                  <Line
                    yAxisId="risk"
                    type="monotone"
                    dataKey="avgRiskScore"
                    name="Avg Risk Score"
                    stroke="#ef4444"
                    strokeWidth={2}
                    dot={{ r: 3.5, fill: '#ef4444' }}
                  />
                </ComposedChart>
              </ResponsiveContainer>
            </div>
            <figcaption className="mt-2 flex flex-wrap items-center gap-4 text-xs text-[#94a3b8]">
              <span className="inline-flex items-center gap-1.5">
                <span className="h-2.5 w-2.5 rounded-sm bg-[#f59e0b]" aria-hidden="true" />
                Inspections (left axis)
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span className="h-2.5 w-2.5 rounded-sm bg-[#38bdf8]" aria-hidden="true" />
                Detections (left axis)
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span className="h-2.5 w-2.5 rounded-full bg-[#ef4444]" aria-hidden="true" />
                Avg Risk Score 0–100 (right axis)
              </span>
            </figcaption>
          </figure>
        )}
      </Card>
    </div>
  );
}
