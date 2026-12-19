import React, { useCallback, useEffect, useState } from 'react';
import { CloudSnow, RefreshCw, Sliders } from 'lucide-react';
import type {
  AllocationRecommendation,
  ColdScoreWeights,
  ResourceCategory,
} from '../types/reliefroute.ts';
import { useAuth } from '../context/AuthContext.tsx';
import { HorizontalBarChart } from './AnalyticsCharts.tsx';
import { StatusTag } from './StatusBadge.tsx';

interface LiveShelterRow {
  shelterId: string;
  shelterName: string;
  neighborhood: string;
  residentsCount: number;
  requiredStock: number;
  availableStock: number;
  verifiedShortage: number;
  plannedIncoming: number;
  shortageRemaining: number;
  coldScore: number;
  temperatureC: number;
  coldHoursNext12h: number;
  weatherCondition: string;
  weatherSource: 'open-meteo' | 'regional-fallback' | 'simulated';
  distanceKm: number;
  estimatedMinutes: number;
  vulnerableCounts: {
    pregnantWomen: number;
    seniors: number;
    children: number;
    disabilities: number;
  };
  explanation: string;
}

interface AutoPlanResponse {
  weights: ColdScoreWeights;
  summary: {
    totalUnitsAvailable: number;
    totalUnitsPlanned: number;
    totalColdPersonHoursPrevented: number;
    sheltersCovered: number;
    activeHubs: number;
    calculatedAt: string;
  };
  shelterRows: LiveShelterRow[];
}

export function AllocationSimulator({ initialWeights }: { initialWeights: ColdScoreWeights }) {
  const { apiFetch } = useAuth();
  const [category, setCategory] = useState<ResourceCategory>('Blankets');
  const [weights, setWeights] = useState<ColdScoreWeights>(initialWeights);
  const [manualMode, setManualMode] = useState(false);
  const [manualSupply, setManualSupply] = useState(100);
  const [shelters, setShelters] = useState<LiveShelterRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [summary, setSummary] = useState<AutoPlanResponse['summary'] | null>(null);
  const [manualOutput, setManualOutput] = useState<{
    recommendations: AllocationRecommendation[];
    totalAllocated: number;
    totalRemainingSupply: number;
    totalColdPersonHoursPrevented: number;
  } | null>(null);

  // Automatic Live Fetch + Real-Time Cold Score Calculation
  const fetchLiveAutoPlan = useCallback(
    async (refreshWeather = false) => {
      setLoading(true);
      try {
        const res = await apiFetch<AutoPlanResponse>('/api/admin/allocations/auto-plan', {
          method: 'POST',
          body: JSON.stringify({
            category,
            collectionPointId: 'All',
            refreshWeather,
            weights,
          }),
        });
        setShelters(res.shelterRows);
        setSummary(res.summary);
        setManualSupply(res.summary.totalUnitsAvailable || 100);
      } finally {
        setLoading(false);
      }
    },
    [apiFetch, category, weights]
  );

  useEffect(() => {
    const t = setTimeout(() => {
      if (!manualMode) {
        fetchLiveAutoPlan(false);
      }
    }, 150);
    return () => clearTimeout(t);
  }, [fetchLiveAutoPlan, manualMode]);

  // Automatic What-If Recalculation when manual override mode is toggled ON
  useEffect(() => {
    if (!manualMode || shelters.length === 0) return;
    const t = setTimeout(async () => {
      setLoading(true);
      try {
        const res = await apiFetch<{
          recommendations: AllocationRecommendation[];
          totalAllocated: number;
          totalRemainingSupply: number;
          totalColdPersonHoursPrevented: number;
        }>('/api/admin/simulator/run', {
          method: 'POST',
          body: JSON.stringify({
            availableBlankets: manualSupply,
            shelters,
            weights,
          }),
        });
        setManualOutput(res);
      } finally {
        setLoading(false);
      }
    }, 180);
    return () => clearTimeout(t);
  }, [apiFetch, manualMode, manualSupply, shelters, weights]);

  const updateRow = (idx: number, field: keyof LiveShelterRow, val: number) => {
    setShelters((prev) =>
      prev.map((row, i) => (i === idx ? { ...row, [field]: Math.max(0, val) } : row))
    );
  };

  const chartItems = manualMode && manualOutput
    ? manualOutput.recommendations.map((rec) => ({
        label: rec.shelterName,
        value: rec.recommendedQty,
        max: Math.max(1, rec.verifiedShortage, ...manualOutput.recommendations.map((r) => r.recommendedQty)),
        sublabel: `Score ${rec.priorityScore}`,
        colorClass: rec.recommendedQty > 0 ? 'bg-teal-600' : 'bg-slate-300',
      }))
    : shelters.map((row) => ({
        label: row.shelterName,
        value: row.plannedIncoming,
        max: Math.max(1, row.verifiedShortage, ...shelters.map((r) => r.plannedIncoming)),
        sublabel: `${row.temperatureC}°C · Score ${row.coldScore}`,
        colorClass: row.plannedIncoming > 0 ? 'bg-teal-600' : 'bg-slate-300',
      }));

  const displayAllocated =
    manualMode && manualOutput ? manualOutput.totalAllocated : summary?.totalUnitsPlanned ?? 0;
  const displaySupply =
    manualMode ? manualSupply : summary?.totalUnitsAvailable ?? 0;
  const displayPrevented =
    manualMode && manualOutput
      ? manualOutput.totalColdPersonHoursPrevented
      : summary?.totalColdPersonHoursPrevented ?? 0;

  return (
    <div className="space-y-6">
      <div className="rounded-xl border border-teal-200 bg-teal-50/50 p-5">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div>
            <div className="flex items-center gap-2">
              <span className="font-display text-lg font-bold text-slate-900">
                Automatic Cold Score Allocation Twin
              </span>
              <StatusTag
                label={manualMode ? 'What-If Override Mode' : 'Live Open-Meteo Auto Mode'}
                tone={manualMode ? 'orange' : 'teal'}
              />
            </div>
            <p className="mt-1 text-xs text-slate-700">
              Live Open-Meteo shelter temperatures, verified shortages, and transit feasibility are synced
              and distributed automatically. No manual temperature entry required.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <select
              value={category}
              onChange={(e) => setCategory(e.target.value as ResourceCategory)}
              className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-medium text-slate-800"
            >
              <option value="Blankets">Blankets</option>
              <option value="Jackets">Jackets</option>
              <option value="Winter Clothing">Winter Clothing</option>
            </select>
            <button
              onClick={() => fetchLiveAutoPlan(true)}
              disabled={loading}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 cursor-pointer"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
              Sync Live Weather
            </button>
            <button
              type="button"
              onClick={() => setManualMode((v) => !v)}
              className={`rounded-lg px-3 py-2 text-xs font-semibold cursor-pointer ${
                manualMode
                  ? 'bg-slate-900 text-white'
                  : 'border border-slate-300 bg-white text-slate-700 hover:bg-slate-50'
              }`}
            >
              {manualMode ? 'Return to Live Auto Mode' : 'Optional: Test What-If Overrides'}
            </button>
          </div>
        </div>
      </div>

      {/* Auto-Calculated Impact Metrics */}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
        <div className="rounded-xl border border-slate-200 bg-white p-4">
          <div className="text-xs text-slate-500">Auto-Allocated / Hub Supply</div>
          <div className="mt-1 font-mono text-2xl font-bold tabular-nums text-teal-700">
            {displayAllocated} / {displaySupply}
          </div>
        </div>
        <div className="rounded-xl border border-slate-200 bg-white p-4">
          <div className="text-xs text-slate-500">Cold Person-Hours Prevented</div>
          <div className="mt-1 font-mono text-2xl font-bold tabular-nums text-slate-900">
            {displayPrevented.toLocaleString()}
          </div>
        </div>
        <div className="rounded-xl border border-slate-200 bg-white p-4">
          <div className="text-xs text-slate-500 flex items-center gap-1">
            <CloudSnow className="h-3.5 w-3.5 text-teal-700" /> Weather &amp; Model Sync
          </div>
          <div className="mt-1 font-mono text-sm font-bold text-slate-800">
            {loading ? 'Recalculating...' : 'Auto-Calculated Live'}
          </div>
        </div>
      </div>

      {/* Visual Distribution + Model Weights (Auto-Recalculates on change) */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
        <div className="lg:col-span-6">
          <HorizontalBarChart
            title={`Auto-Distribution (${category})`}
            subtitle="Live Cold Score allocation across approved Indian shelters"
            unit=" units"
            items={chartItems}
          />
        </div>

        <div className="lg:col-span-6 rounded-xl border border-slate-200 bg-white p-5 space-y-4">
          <div className="flex items-center gap-1.5 text-xs font-semibold text-slate-700">
            <Sliders className="h-3.5 w-3.5 text-teal-700" /> Cold Score Model Weights (Auto-Updates Distribution)
          </div>
          <div className="grid grid-cols-2 gap-3 text-xs">
            <div>
              <span className="text-slate-500 block mb-1">Weather Weight</span>
              <input
                type="number"
                step={0.1}
                min={0.2}
                max={3}
                value={weights.weatherWeight}
                onChange={(e) => setWeights({ ...weights, weatherWeight: Number(e.target.value) })}
                className="w-full rounded border border-slate-300 px-2.5 py-1.5 font-mono tabular-nums"
              />
            </div>
            <div>
              <span className="text-slate-500 block mb-1">Vulnerability Weight</span>
              <input
                type="number"
                step={0.1}
                min={0.2}
                max={3}
                value={weights.vulnerabilityWeight}
                onChange={(e) =>
                  setWeights({ ...weights, vulnerabilityWeight: Number(e.target.value) })
                }
                className="w-full rounded border border-slate-300 px-2.5 py-1.5 font-mono tabular-nums"
              />
            </div>
            <div>
              <span className="text-slate-500 block mb-1">Time Sensitivity</span>
              <input
                type="number"
                step={0.1}
                min={0.2}
                max={3}
                value={weights.timeWeight}
                onChange={(e) => setWeights({ ...weights, timeWeight: Number(e.target.value) })}
                className="w-full rounded border border-slate-300 px-2.5 py-1.5 font-mono tabular-nums"
              />
            </div>
            <div>
              <span className="text-slate-500 block mb-1">Distance Penalty</span>
              <input
                type="number"
                step={0.1}
                min={0.2}
                max={3}
                value={weights.distancePenaltyWeight}
                onChange={(e) =>
                  setWeights({ ...weights, distancePenaltyWeight: Number(e.target.value) })
                }
                className="w-full rounded border border-slate-300 px-2.5 py-1.5 font-mono tabular-nums"
              />
            </div>
          </div>

          {manualMode && (
            <div className="border-t border-slate-100 pt-3">
              <label className="block text-xs font-semibold text-slate-700 mb-1.5">
                What-If Supply Units: <span className="font-mono">{manualSupply}</span>
              </label>
              <input
                type="range"
                min={0}
                max={300}
                value={manualSupply}
                onChange={(e) => setManualSupply(Number(e.target.value))}
                className="w-full accent-teal-700"
              />
            </div>
          )}
        </div>
      </div>

      {/* Live Automated Shelter Distribution Table */}
      <div className="rounded-xl border border-slate-200 bg-white overflow-hidden">
        <div className="border-b border-slate-200 px-5 py-3.5 text-sm font-semibold text-slate-900">
          {manualMode
            ? 'What-If Override Table (Auto-Recalculates on Edit)'
            : 'Live Open-Meteo Temperatures & Automatic Distribution'}
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="border-b border-slate-200 bg-slate-50 text-slate-600">
              <tr>
                <th className="px-4 py-3">Shelter</th>
                <th className="px-4 py-3">Temp (°C)</th>
                <th className="px-4 py-3">Cold Hours (12h)</th>
                <th className="px-4 py-3">Verified Shortage</th>
                <th className="px-4 py-3">Transit (min)</th>
                <th className="px-4 py-3">Cold Score</th>
                <th className="px-4 py-3">Auto Distributed</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200">
              {shelters.map((s, idx) => {
                const manualRec =
                  manualMode && manualOutput
                    ? manualOutput.recommendations.find((r) => r.shelterId === s.shelterId)
                    : null;
                const distributed = manualRec ? manualRec.recommendedQty : s.plannedIncoming;
                const score = manualRec ? manualRec.priorityScore : s.coldScore;

                return (
                  <tr key={s.shelterId}>
                    <td className="px-4 py-3">
                      <div className="font-semibold text-slate-900">{s.shelterName}</div>
                      <div className="text-[11px] text-slate-500">{s.neighborhood}</div>
                    </td>
                    <td className="px-4 py-3 font-mono tabular-nums">
                      {manualMode ? (
                        <input
                          type="number"
                          step={0.5}
                          value={s.temperatureC}
                          onChange={(e) => updateRow(idx, 'temperatureC', Number(e.target.value))}
                          className="w-20 rounded border border-slate-300 px-2 py-1 font-mono"
                        />
                      ) : (
                        <span>
                          <strong>{s.temperatureC}°C</strong>{' '}
                          <span className="text-[10px] text-slate-400">({s.weatherSource})</span>
                        </span>
                      )}
                    </td>
                    <td className="px-4 py-3 font-mono tabular-nums">
                      {manualMode ? (
                        <input
                          type="number"
                          min={0}
                          max={12}
                          value={s.coldHoursNext12h}
                          onChange={(e) => updateRow(idx, 'coldHoursNext12h', Number(e.target.value))}
                          className="w-16 rounded border border-slate-300 px-2 py-1 font-mono"
                        />
                      ) : (
                        `${s.coldHoursNext12h}h`
                      )}
                    </td>
                    <td className="px-4 py-3 font-mono font-bold text-amber-700 tabular-nums">
                      {manualMode ? (
                        <input
                          type="number"
                          min={0}
                          value={s.requiredStock}
                          onChange={(e) => updateRow(idx, 'requiredStock', Number(e.target.value))}
                          className="w-20 rounded border border-slate-300 px-2 py-1 font-mono text-slate-900"
                        />
                      ) : (
                        s.verifiedShortage
                      )}
                    </td>
                    <td className="px-4 py-3 font-mono tabular-nums">{s.estimatedMinutes} min</td>
                    <td className="px-4 py-3 font-mono font-semibold tabular-nums">{score}</td>
                    <td className="px-4 py-3 font-mono font-bold text-teal-700 tabular-nums">
                      {distributed} units
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
