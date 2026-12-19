import React from 'react';

interface BarItem {
  label: string;
  value: number;
  max: number;
  sublabel?: string;
  colorClass?: string;
}

export function HorizontalBarChart({
  title,
  subtitle,
  items,
  unit = '',
}: {
  title: string;
  subtitle?: string;
  items: BarItem[];
  unit?: string;
}) {
  return (
    <div className="rounded-xl border border-slate-200 bg-white p-5">
      <div className="mb-4">
        <h3 className="text-sm font-semibold text-slate-900">{title}</h3>
        {subtitle && <p className="mt-0.5 text-xs text-slate-500">{subtitle}</p>}
      </div>
      {items.length === 0 ? (
        <p className="text-xs text-slate-500 py-4">No records available yet.</p>
      ) : (
        <div className="space-y-3.5">
          {items.map((item) => {
            const pct = item.max > 0 ? Math.min(100, Math.round((item.value / item.max) * 100)) : 0;
            return (
              <div key={item.label}>
                <div className="mb-1 flex items-baseline justify-between gap-2 text-xs">
                  <span className="font-medium text-slate-800 truncate">{item.label}</span>
                  <span className="font-mono tabular-nums text-slate-700 shrink-0">
                    {item.value.toLocaleString()}
                    {unit} {item.sublabel ? `· ${item.sublabel}` : ''}
                  </span>
                </div>
                <div className="h-2.5 w-full overflow-hidden rounded bg-slate-100">
                  <div
                    className={`h-full rounded transition-all duration-300 ${item.colorClass || 'bg-teal-600'}`}
                    style={{ width: `${pct}%` }}
                  />
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}

export function LocationDistributionChart({
  title,
  data,
}: {
  title: string;
  data: Array<{ location: string; delivered: number; shortage: number }>;
}) {
  const maxVal = Math.max(
    1,
    ...data.map((d) => Math.max(d.delivered, d.shortage))
  );

  return (
    <div className="rounded-xl border border-slate-200 bg-white p-5">
      <div className="mb-4 flex items-center justify-between gap-4">
        <div>
          <h3 className="text-sm font-semibold text-slate-900">{title}</h3>
          <p className="mt-0.5 text-xs text-slate-500">
            Comparing verified shelter stock against unmet shortages by neighborhood
          </p>
        </div>
        <div className="flex items-center gap-4 text-xs text-slate-600 shrink-0">
          <span className="inline-flex items-center gap-1.5">
            <span className="h-2.5 w-2.5 rounded-sm bg-teal-600" /> Available / Delivered
          </span>
          <span className="inline-flex items-center gap-1.5">
            <span className="h-2.5 w-2.5 rounded-sm bg-amber-600" /> Verified Shortage
          </span>
        </div>
      </div>

      <div className="grid grid-cols-2 sm:grid-cols-5 gap-4 pt-2 items-end h-52">
        {data.map((d) => {
          const delH = Math.max(6, Math.round((d.delivered / maxVal) * 140));
          const shortH = Math.max(6, Math.round((d.shortage / maxVal) * 140));
          return (
            <div key={d.location} className="flex flex-col items-center justify-end h-full">
              <div className="flex items-end gap-1.5 h-36">
                <div className="flex flex-col items-center">
                  <span className="text-[11px] font-mono tabular-nums text-teal-700 mb-1">
                    {d.delivered}
                  </span>
                  <div
                    className="w-6 rounded-t bg-teal-600 transition-all"
                    style={{ height: `${delH}px` }}
                    title={`${d.location}: ${d.delivered} available`}
                  />
                </div>
                <div className="flex flex-col items-center">
                  <span className="text-[11px] font-mono tabular-nums text-amber-700 mb-1">
                    {d.shortage}
                  </span>
                  <div
                    className="w-6 rounded-t bg-amber-600 transition-all"
                    style={{ height: `${shortH}px` }}
                    title={`${d.location}: ${d.shortage} shortage`}
                  />
                </div>
              </div>
              <span className="mt-2 text-center text-[11px] font-medium text-slate-700 line-clamp-1">
                {d.location}
              </span>
            </div>
          );
        })}
      </div>
    </div>
  );
}
