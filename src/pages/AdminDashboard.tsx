import React, { useCallback, useEffect, useState } from 'react';
import { CheckCircle2, CloudSnow, Download, RefreshCw, ShieldAlert, Zap } from 'lucide-react';
import type {
  AllocationEntity,
  AuditLogEntity,
  CollectionPointEntity,
  ColdScoreWeights,
  DeliveryEntity,
  DonationEntity,
  DonorEntity,
  InventoryEntity,
  PublicImpactStats,
  ResourceCategory,
  ResourceRequestEntity,
  RewardMilestone,
  ShelterEntity,
  VolunteerAssignmentEntity,
  VolunteerEntity,
  WeatherSnapshotEntity,
} from '../types/reliefroute.ts';
import { useAuth } from '../context/AuthContext.tsx';
import { usePopup } from '../context/PopupContext.tsx';
import { AllocationSimulator } from '../components/AllocationSimulator.tsx';
import { HorizontalBarChart, LocationDistributionChart } from '../components/AnalyticsCharts.tsx';
import { DashboardShell } from '../components/DashboardShell.tsx';
import { PasswordInput } from '../components/PasswordInput.tsx';
import { StatusTag } from '../components/StatusBadge.tsx';

interface AutoPlannedItem {
  collectionPointId: string;
  collectionPointName: string;
  shelterId: string;
  shelterName: string;
  neighborhood: string;
  category: ResourceCategory;
  quantity: number;
  temperatureC: number;
  coldHoursNext12h: number;
  weatherCondition: string;
  weatherSource: 'open-meteo' | 'regional-fallback' | 'simulated';
  distanceKm: number;
  estimatedMinutes: number;
  coldScore: number;
  coldPersonHoursPrevented: number;
  verifiedShortageBefore: number;
  shortageAfter: number;
  explanation: string;
}

interface AutoDistributionPlan {
  weights: ColdScoreWeights;
  summary: {
    totalUnitsAvailable: number;
    totalUnitsPlanned: number;
    totalColdPersonHoursPrevented: number;
    sheltersCovered: number;
    activeHubs: number;
    calculatedAt: string;
  };
  distributions: AutoPlannedItem[];
  shelterRows: Array<{
    shelterId: string;
    shelterName: string;
    neighborhood: string;
    pinCode: string;
    residentsCount: number;
    availableStock: number;
    requiredStock: number;
    verifiedShortage: number;
    plannedIncoming: number;
    shortageRemaining: number;
    coldScore: number;
    temperatureC: number;
    feelsLikeC: number;
    coldHoursNext12h: number;
    weatherCondition: string;
    weatherSource: 'open-meteo' | 'regional-fallback' | 'simulated';
    distanceKm: number;
    estimatedMinutes: number;
    explanation: string;
  }>;
}

interface AdminOverviewData {
  impactStats: PublicImpactStats;
  donors: DonorEntity[];
  volunteers: VolunteerEntity[];
  shelters: ShelterEntity[];
  collectionPoints: Array<
    CollectionPointEntity & {
      stockByCategory: Record<ResourceCategory, { available: number; reserved: number }>;
    }
  >;
  donations: DonationEntity[];
  inventories: InventoryEntity[];
  requests: ResourceRequestEntity[];
  allocations: AllocationEntity[];
  assignments: VolunteerAssignmentEntity[];
  deliveries: DeliveryEntity[];
  auditLogs: AuditLogEntity[];
  weatherSnapshots: Record<string, WeatherSnapshotEntity>;
  coldScoreWeights: ColdScoreWeights;
  rewardMilestones: RewardMilestone[];
}

export function AdminDashboard({ onBackHome }: { onBackHome: () => void }) {
  const { apiFetch } = useAuth();
  const { showPopup } = usePopup();
  const [data, setData] = useState<AdminOverviewData | null>(null);
  const [activeTab, setActiveTab] = useState('overview');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  // Automatic Allocation Engine state (auto-computed on load & filter changes)
  const [allocCpId, setAllocCpId] = useState('All');
  const [allocCat, setAllocCat] = useState<ResourceCategory | 'All'>('All');
  const [autoPlan, setAutoPlan] = useState<AutoDistributionPlan | null>(null);
  const [autoLoading, setAutoLoading] = useState(false);
  const [dispatchingAll, setDispatchingAll] = useState(false);
  const [overrideShelterId, setOverrideShelterId] = useState('');
  const [overrideQty, setOverrideQty] = useState(10);
  const [overrideReason, setOverrideReason] = useState('');

  // Collection point creation form
  const [newCpName, setNewCpName] = useState('');
  const [newCpAddress, setNewCpAddress] = useState('');
  const [newCpPin, setNewCpPin] = useState('110001');
  const [newCpCap, setNewCpCap] = useState(300);

  // Weights & Milestones drafts
  const [weightsDraft, setWeightsDraft] = useState<ColdScoreWeights | null>(null);
  const [milestonesDraft, setMilestonesDraft] = useState<RewardMilestone[]>([]);

  // Request editor state
  const [editingReqId, setEditingReqId] = useState<string | null>(null);
  const [reqEditForm, setReqEditForm] = useState({
    requestedQty: 0,
    availableStockAtRequest: 0,
    actualShortage: 0,
    urgencyLevel: 'High',
    deliveryPriority: 2,
    validityStatus: 'approved',
    adminNotes: '',
  });

  // New Admin creation form
  const [newAdminName, setNewAdminName] = useState('');
  const [newAdminEmail, setNewAdminEmail] = useState('');
  const [newAdminPassword, setNewAdminPassword] = useState('');

  const loadAdmin = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await apiFetch<AdminOverviewData>('/api/admin/overview');
      setData(res);
      setWeightsDraft(res.coldScoreWeights);
      setMilestonesDraft(res.rewardMilestones);
      if (res.shelters.length > 0 && !overrideShelterId) {
        setOverrideShelterId(res.shelters[0].shelterId);
      }
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setLoading(false);
    }
  }, [apiFetch, overrideShelterId]);

  useEffect(() => {
    loadAdmin();
  }, [loadAdmin]);

  const handleVerifyShelter = async (shelterId: string, decision: 'approved' | 'rejected') => {
    setError(null);
    await apiFetch(`/api/admin/shelters/${shelterId}/verify`, {
      method: 'POST',
      body: JSON.stringify({ decision }),
    });
    setNotice(`Shelter ${shelterId} marked as ${decision}.`);
    showPopup({
      title: decision === 'approved' ? 'Shelter Approved! 🎉' : 'Shelter Reviewed 📝',
      message:
        decision === 'approved'
          ? 'Welcome to the verified ReliefRoute family! Ready to receive Cold-Score warmth! 🏠✨'
          : `Shelter ${shelterId} marked as rejected cleanly.`,
      emoji: decision === 'approved' ? '🏠' : '📝',
      tone: decision === 'approved' ? 'emerald' : 'navy',
    });
    await loadAdmin();
  };

  const handleVerifyVolunteer = async (volunteerId: string, approve: boolean) => {
    setError(null);
    await apiFetch(`/api/admin/volunteers/${volunteerId}/verify`, {
      method: 'POST',
      body: JSON.stringify({ approve }),
    });
    setNotice(`Volunteer ${volunteerId} ${approve ? 'approved' : 'rejected'}.`);
    showPopup({
      title: approve ? 'Volunteer Cleared! 🚐' : 'Volunteer Reviewed 📝',
      message: approve
        ? 'Another warm-hearted driver hits the road — routes are open! 💨✨'
        : `Volunteer ${volunteerId} marked as rejected.`,
      emoji: approve ? '🚐' : '📝',
      tone: approve ? 'emerald' : 'navy',
    });
    await loadAdmin();
  };

  const handleReceiveDonation = async (donationId: string) => {
    setError(null);
    const res = await apiFetch<{ ok: boolean; diamondAwarded?: boolean }>(
      `/api/admin/donations/${donationId}/receive`,
      { method: 'POST' }
    );
    setNotice(
      `Confirmed physical intake for ${donationId}; collection-point stock updated.${
        res.diamondAwarded ? ' Donor credited +1 Diamond.' : ''
      }`
    );
    showPopup({
      title: 'Intake Confirmed! 📦💎',
      message: res.diamondAwarded
        ? 'Shelf stocked AND the donor just scored +1 shiny Diamond! Everyone wins! 🥳'
        : 'Physical intake verified and collection-point shelf updated! ✅',
      emoji: '💎',
      tone: 'emerald',
    });
    await loadAdmin();
  };

  const handleCreateCollectionPoint = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    await apiFetch('/api/admin/collection-points', {
      method: 'POST',
      body: JSON.stringify({
        name: newCpName,
        address: newCpAddress,
        pinCode: newCpPin,
        capacity: newCpCap,
      }),
    });
    setNewCpName('');
    setNewCpAddress('');
    setNotice('New collection point created.');
    showPopup({
      title: 'New Relief Hub LIVE! 📍',
      message: 'Another warm collection hub is open on the map! ✨',
      emoji: '📍',
      tone: 'teal',
    });
    await loadAdmin();
  };

  const loadAutoPlan = useCallback(
    async (refreshWeather = false) => {
      setAutoLoading(true);
      try {
        const params = new URLSearchParams({
          collectionPointId: allocCpId,
          category: allocCat,
          refreshWeather: String(refreshWeather),
        });
        const plan = await apiFetch<AutoDistributionPlan>(
          `/api/admin/allocations/auto-plan?${params.toString()}`
        );
        setAutoPlan(plan);
      } catch (err) {
        setError((err as Error).message);
      } finally {
        setAutoLoading(false);
      }
    },
    [apiFetch, allocCpId, allocCat]
  );

  useEffect(() => {
    if (activeTab === 'allocations' || activeTab === 'overview') {
      loadAutoPlan(false);
    }
  }, [activeTab, loadAutoPlan]);

  const handleDispatchEntireDistribution = async () => {
    setError(null);
    setNotice(null);
    setDispatchingAll(true);
    try {
      const res = await apiFetch<{
        committedCount: number;
        totalUnitsDistributed: number;
        totalColdPersonHoursPrevented: number;
        message?: string;
      }>('/api/admin/allocations/auto-distribute', {
        method: 'POST',
        body: JSON.stringify({
          collectionPointId: allocCpId,
          category: allocCat,
        }),
      });
      if (res.committedCount === 0) {
        setNotice(res.message || 'No new allocations needed right now.');
      } else {
        setNotice(
          `Automatically dispatched ${res.totalUnitsDistributed} units across ${res.committedCount} shelter routes (${res.totalColdPersonHoursPrevented.toLocaleString()} cold person-hours prevented).`
        );
        showPopup({
          title: 'Cold Brain Dispatched! 🧠❄️',
          message: `Woohoo! ${res.totalUnitsDistributed} warm units routed — saving ${res.totalColdPersonHoursPrevented.toLocaleString()} cold person-hours tonight! 🚀`,
          emoji: '❄️',
          tone: 'teal',
        });
      }
      await loadAdmin();
      await loadAutoPlan(false);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setDispatchingAll(false);
    }
  };

  const handleCommitSinglePlanned = async (item: AutoPlannedItem) => {
    setError(null);
    setNotice(null);
    try {
      await apiFetch('/api/admin/allocations/commit', {
        method: 'POST',
        body: JSON.stringify({
          category: item.category,
          collectionPointId: item.collectionPointId,
          shelterId: item.shelterId,
          quantity: item.quantity,
          coldScore: item.coldScore,
          coldPersonHoursPrevented: item.coldPersonHoursPrevented,
          explanation: item.explanation,
          overriddenByAdmin: false,
        }),
      });
      setNotice(`Dispatched ${item.quantity} ${item.category} to ${item.shelterName}.`);
      showPopup({
        title: 'Route Dispatched! 🚀',
        message: `${item.quantity} ${item.category} queued for ${item.shelterName} — ready for a volunteer grab! 🧣`,
        emoji: '🚀',
        tone: 'teal',
      });
      await loadAdmin();
      await loadAutoPlan(false);
    } catch (err) {
      setError((err as Error).message);
    }
  };

  const handleAdminOverrideCommit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setNotice(null);
    try {
      const fallbackCpId = allocCpId === 'All' ? data?.collectionPoints[0]?.collectionPointId || 'cp-1' : allocCpId;
      const fallbackCat: ResourceCategory = allocCat === 'All' ? 'Blankets' : allocCat;
      await apiFetch('/api/admin/allocations/commit', {
        method: 'POST',
        body: JSON.stringify({
          category: fallbackCat,
          collectionPointId: fallbackCpId,
          shelterId: overrideShelterId,
          quantity: overrideQty,
          overriddenByAdmin: true,
          overrideReason,
        }),
      });
      setNotice(`Admin override allocation committed with audit log.`);
      showPopup({
        title: 'Override Logged & Dispatched! 🛡️',
        message: 'Manual allocation committed cleanly with a full audit trail. 📋✨',
        emoji: '🛡️',
        tone: 'amber',
      });
      setOverrideReason('');
      await loadAdmin();
      await loadAutoPlan(false);
    } catch (err) {
      setError((err as Error).message);
    }
  };

  const startEditRequest = (r: ResourceRequestEntity) => {
    setEditingReqId(r.requestId);
    setReqEditForm({
      requestedQty: r.requestedQty,
      availableStockAtRequest: r.availableStockAtRequest,
      actualShortage: r.actualShortage,
      urgencyLevel: r.urgencyLevel,
      deliveryPriority: r.deliveryPriority,
      validityStatus: r.validityStatus,
      adminNotes: r.adminNotes || '',
    });
  };

  const handleSaveRequest = async (requestId: string) => {
    setError(null);
    await apiFetch(`/api/admin/requests/${requestId}`, {
      method: 'PATCH',
      body: JSON.stringify(reqEditForm),
    });
    setEditingReqId(null);
    setNotice(`Resource request ${requestId} updated.`);
    await loadAdmin();
  };

  const handleResolveDispute = async (deliveryId: string) => {
    setError(null);
    await apiFetch(`/api/admin/deliveries/${deliveryId}/resolve`, {
      method: 'POST',
      body: JSON.stringify({ resolutionNote: 'Reconciled with shelter & volunteer logs.' }),
    });
    setNotice(`Dispute on ${deliveryId} marked resolved.`);
    showPopup({
      title: 'Dispute Reconciled! 🤝',
      message: 'Logs balanced cleanly — peace and warm blankets restored! ✨',
      emoji: '🤝',
      tone: 'emerald',
    });
    await loadAdmin();
  };

  const handleSaveWeights = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!weightsDraft) return;
    await apiFetch('/api/admin/config/weights', {
      method: 'PUT',
      body: JSON.stringify(weightsDraft),
    });
    setNotice('Cold Score configuration weights saved.');
    showPopup({
      title: 'Cold Engine Tuned! ⚖️',
      message: 'Priority math updated — routing stays laser-focused on the coldest nights! ❄️',
      emoji: '⚖️',
      tone: 'teal',
    });
    await loadAdmin();
  };

  const handleSaveMilestones = async () => {
    await apiFetch('/api/admin/config/rewards', {
      method: 'PUT',
      body: JSON.stringify({ milestones: milestonesDraft }),
    });
    setNotice('Reward milestones updated.');
    await loadAdmin();
  };

  const handleCreateAdmin = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    try {
      await apiFetch('/api/admin/create-admin', {
        method: 'POST',
        body: JSON.stringify({
          fullName: newAdminName,
          email: newAdminEmail,
          password: newAdminPassword,
        }),
      });
      setNewAdminName('');
      setNewAdminEmail('');
      setNewAdminPassword('');
      setNotice('New administrator account created securely.');
      await loadAdmin();
    } catch (err) {
      setError((err as Error).message);
    }
  };

  const handleExportReport = async () => {
    const report = await apiFetch<Record<string, unknown>>('/api/admin/reports/export');
    const blob = new Blob([JSON.stringify(report, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `reliefroute-impact-report-${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const pendingShelters = data?.shelters.filter((s) => s.verifiedStatus === 'pending') || [];
  const pendingVolunteers = data?.volunteers.filter((v) => !v.approved) || [];
  const flaggedRequests = data?.requests.filter((r) => r.validityStatus === 'flagged') || [];
  const openDisputes = data?.deliveries.filter((d) => d.disputeStatus === 'open') || [];

  return (
    <DashboardShell
      roleLabel="Admin Control Center"
      breadcrumb={`Admin / ${activeTab}`}
      activeTab={activeTab}
      onTabChange={setActiveTab}
      onBackHome={onBackHome}
      onRefresh={loadAdmin}
      refreshing={loading}
      navItems={[
        { id: 'overview', label: 'Overview' },
        { id: 'simulator', label: 'Allocation Simulator' },
        { id: 'allocations', label: 'Allocation Intelligence' },
        { id: 'shelter-verify', label: 'Shelter Verification', badge: pendingShelters.length },
        { id: 'requests', label: 'Resource Requests', badge: flaggedRequests.length },
        { id: 'donations', label: 'Donation Management' },
        { id: 'inventory', label: 'Inventory & Hubs' },
        { id: 'shelters', label: 'Shelter Management' },
        { id: 'volunteers', label: 'Volunteer Management', badge: pendingVolunteers.length },
        { id: 'donors', label: 'Donor Management' },
        { id: 'deliveries', label: 'Delivery Tracking', badge: openDisputes.length },
        { id: 'rewards', label: 'Reward Management' },
        { id: 'analytics', label: 'Analytics' },
        { id: 'reports', label: 'Reports & Settings' },
      ]}
    >
      {error && (
        <div className="mb-5 flex items-center gap-2 rounded-lg border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-800">
          <ShieldAlert className="h-4 w-4 shrink-0" />
          <span>{error}</span>
        </div>
      )}
      {notice && (
        <div className="mb-5 flex items-center gap-2 rounded-lg border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-900">
          <CheckCircle2 className="h-4 w-4 shrink-0" />
          <span>{notice}</span>
        </div>
      )}

      {data && (
        <>
          {activeTab === 'overview' && (
            <div className="space-y-6">
              <div className="grid grid-cols-2 gap-4 lg:grid-cols-5">
                <div className="rounded-xl border border-slate-200 bg-white p-4">
                  <div className="text-xs text-slate-500">Resources Awaiting Allocation</div>
                  <div className="mt-1 font-mono text-2xl font-bold tabular-nums text-teal-700">
                    {data.impactStats.resourcesAwaitingAllocation}
                  </div>
                </div>
                <div className="rounded-xl border border-slate-200 bg-white p-4">
                  <div className="text-xs text-slate-500">Verified Shortages</div>
                  <div className="mt-1 font-mono text-2xl font-bold tabular-nums text-amber-700">
                    {data.impactStats.unfulfilledRequirements}
                  </div>
                </div>
                <div className="rounded-xl border border-slate-200 bg-white p-4">
                  <div className="text-xs text-slate-500">Pending Shelters</div>
                  <div className="mt-1 font-mono text-2xl font-bold tabular-nums text-slate-900">
                    {pendingShelters.length}
                  </div>
                </div>
                <div className="rounded-xl border border-slate-200 bg-white p-4">
                  <div className="text-xs text-slate-500">Flagged Inventory Reports</div>
                  <div className="mt-1 font-mono text-2xl font-bold tabular-nums text-amber-700">
                    {flaggedRequests.length}
                  </div>
                </div>
                <div className="rounded-xl border border-slate-200 bg-white p-4">
                  <div className="text-xs text-slate-500">Verified Deliveries</div>
                  <div className="mt-1 font-mono text-2xl font-bold tabular-nums text-emerald-700">
                    {data.deliveries.filter((d) => d.shelterConfirmedQty !== undefined).length}
                  </div>
                </div>
              </div>

              <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
                <div className="rounded-xl border border-slate-200 bg-white p-5">
                  <h3 className="text-sm font-semibold text-slate-900">Action Queue</h3>
                  <div className="mt-3 space-y-2.5 text-xs">
                    <div className="flex items-center justify-between rounded-lg bg-slate-50 p-3">
                      <span>Pending Shelter Verifications</span>
                      <button
                        onClick={() => setActiveTab('shelter-verify')}
                        className="font-semibold text-teal-700 cursor-pointer"
                      >
                        Review ({pendingShelters.length}) →
                      </button>
                    </div>
                    <div className="flex items-center justify-between rounded-lg bg-slate-50 p-3">
                      <span>Pending Volunteer Approvals</span>
                      <button
                        onClick={() => setActiveTab('volunteers')}
                        className="font-semibold text-teal-700 cursor-pointer"
                      >
                        Review ({pendingVolunteers.length}) →
                      </button>
                    </div>
                    <div className="flex items-center justify-between rounded-lg bg-slate-50 p-3">
                      <span>Flagged Shelter Inventory Discrepancies</span>
                      <button
                        onClick={() => setActiveTab('requests')}
                        className="font-semibold text-amber-700 cursor-pointer"
                      >
                        Inspect ({flaggedRequests.length}) →
                      </button>
                    </div>
                    <div className="flex items-center justify-between rounded-lg bg-teal-50 p-3">
                      <span>
                        Auto-Computed Cold Score Plan ({autoPlan?.summary.totalUnitsPlanned ?? 0} units ready)
                      </span>
                      <button
                        onClick={() => setActiveTab('allocations')}
                        className="font-semibold text-teal-800 cursor-pointer"
                      >
                        View Distribution →
                      </button>
                    </div>
                    <div className="flex items-center justify-between rounded-lg bg-slate-50 p-3">
                      <span>Live Auto-Allocation Simulator &amp; Weather Model</span>
                      <button
                        onClick={() => setActiveTab('simulator')}
                        className="font-semibold text-slate-900 cursor-pointer"
                      >
                        Open Live Twin →
                      </button>
                    </div>
                  </div>
                </div>

                <div className="rounded-xl border border-slate-200 bg-white p-5">
                  <h3 className="text-sm font-semibold text-slate-900">Recent Audit Logs</h3>
                  <div className="mt-3 max-h-60 overflow-y-auto divide-y divide-slate-100 text-xs">
                    {data.auditLogs.slice(0, 10).map((log) => (
                      <div key={log.auditId} className="py-2">
                        <div className="flex items-center justify-between">
                          <span className="font-mono font-semibold text-slate-800">{log.action}</span>
                          <span className="text-slate-400">
                            {new Date(log.createdAt).toLocaleTimeString()}
                          </span>
                        </div>
                        <div className="text-slate-600">{log.details}</div>
                      </div>
                    ))}
                  </div>
                </div>
              </div>
            </div>
          )}

          {activeTab === 'simulator' && (
            <AllocationSimulator initialWeights={data.coldScoreWeights} />
          )}

          {activeTab === 'allocations' && (
            <div className="space-y-6">
              {/* Automated Header & One-Click Dispatch Controls */}
              <div className="rounded-xl border border-slate-200 bg-white p-5">
                <div className="flex flex-wrap items-start justify-between gap-4">
                  <div>
                    <div className="flex items-center gap-2">
                      <h2 className="font-display text-lg font-bold text-slate-900">
                        Automatic Cold Score Distribution
                      </h2>
                      <StatusTag label="Auto Weather & Shortage Sync" tone="teal" />
                    </div>
                    <p className="mt-1 text-xs text-slate-500">
                      Open-Meteo temperatures, cold exposure hours, verified shelter shortages, and
                      transit times are fetched and calculated automatically across all hubs—zero manual entry needed.
                    </p>
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      onClick={() => loadAutoPlan(true)}
                      disabled={autoLoading}
                      className="inline-flex items-center gap-1.5 rounded-lg border border-slate-300 bg-white px-3.5 py-2 text-xs font-semibold text-slate-700 hover:bg-slate-50 cursor-pointer"
                    >
                      <RefreshCw className={`h-3.5 w-3.5 ${autoLoading ? 'animate-spin' : ''}`} />
                      Sync Live Weather
                    </button>
                    <button
                      onClick={handleDispatchEntireDistribution}
                      disabled={dispatchingAll || !autoPlan || autoPlan.distributions.length === 0}
                      className="inline-flex items-center gap-1.5 rounded-lg bg-teal-700 px-4 py-2 text-xs font-semibold text-white hover:bg-teal-800 disabled:opacity-50 cursor-pointer"
                    >
                      <Zap className="h-3.5 w-3.5" />
                      {dispatchingAll
                        ? 'Dispatching...'
                        : `Auto-Dispatch All (${autoPlan?.summary.totalUnitsPlanned ?? 0} Units)`}
                    </button>
                  </div>
                </div>

                {/* Filters (auto-recalculates on change) */}
                <div className="mt-4 flex flex-wrap items-end gap-4 border-t border-slate-100 pt-4">
                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1">
                      Hub Scope
                    </label>
                    <select
                      value={allocCpId}
                      onChange={(e) => setAllocCpId(e.target.value)}
                      className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm"
                    >
                      <option value="All">All Collection Hubs (Network-Wide)</option>
                      {data.collectionPoints.map((cp) => (
                        <option key={cp.collectionPointId} value={cp.collectionPointId}>
                          {cp.name}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1">Category</label>
                    <select
                      value={allocCat}
                      onChange={(e) => setAllocCat(e.target.value as ResourceCategory | 'All')}
                      className="rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm"
                    >
                      <option value="All">All Categories</option>
                      <option value="Blankets">Blankets</option>
                      <option value="Jackets">Jackets</option>
                      <option value="Winter Clothing">Winter Clothing</option>
                    </select>
                  </div>
                  {autoPlan && (
                    <div className="ml-auto text-xs text-slate-500 flex items-center gap-1.5">
                      <CloudSnow className="h-3.5 w-3.5 text-teal-700" />
                      Auto-calculated {new Date(autoPlan.summary.calculatedAt).toLocaleTimeString()}
                    </div>
                  )}
                </div>
              </div>

              {/* Summary Strip */}
              {autoPlan && (
                <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
                  <div className="rounded-xl border border-slate-200 bg-white p-4">
                    <div className="text-xs text-slate-500">Available Hub Stock</div>
                    <div className="mt-1 font-mono text-2xl font-bold tabular-nums text-slate-900">
                      {autoPlan.summary.totalUnitsAvailable}
                    </div>
                  </div>
                  <div className="rounded-xl border border-slate-200 bg-white p-4">
                    <div className="text-xs text-slate-500">Auto-Planned Dispatch</div>
                    <div className="mt-1 font-mono text-2xl font-bold tabular-nums text-teal-700">
                      {autoPlan.summary.totalUnitsPlanned}
                    </div>
                  </div>
                  <div className="rounded-xl border border-slate-200 bg-white p-4">
                    <div className="text-xs text-slate-500">Shelters Covered</div>
                    <div className="mt-1 font-mono text-2xl font-bold tabular-nums text-slate-900">
                      {autoPlan.summary.sheltersCovered} / {autoPlan.shelterRows.length}
                    </div>
                  </div>
                  <div className="rounded-xl border border-slate-200 bg-white p-4">
                    <div className="text-xs text-slate-500">Cold Person-Hours Prevented</div>
                    <div className="mt-1 font-mono text-2xl font-bold tabular-nums text-amber-700">
                      {autoPlan.summary.totalColdPersonHoursPrevented.toLocaleString()}
                    </div>
                  </div>
                </div>
              )}

              {/* Visual Distribution Chart + Live Shelter Weather Table */}
              {autoPlan && (
                <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
                  <div className="lg:col-span-5">
                    <HorizontalBarChart
                      title="Automatic Shelter Distribution"
                      subtitle="Units assigned automatically by Cold Score priority"
                      unit=" units"
                      items={autoPlan.shelterRows.map((row) => ({
                        label: row.shelterName,
                        value: row.plannedIncoming,
                        max: Math.max(1, row.verifiedShortage, ...autoPlan.shelterRows.map((r) => r.plannedIncoming)),
                        sublabel: `${row.temperatureC}°C · Score ${row.coldScore}`,
                        colorClass: row.plannedIncoming > 0 ? 'bg-teal-600' : 'bg-slate-300',
                      }))}
                    />
                  </div>

                  <div className="lg:col-span-7 rounded-xl border border-slate-200 bg-white overflow-hidden">
                    <div className="border-b border-slate-200 px-5 py-3.5 text-sm font-semibold text-slate-900">
                      Live Shelter Weather &amp; Priority Ranking (Auto-Fetched)
                    </div>
                    <div className="overflow-x-auto">
                      <table className="w-full text-left text-xs">
                        <thead className="border-b border-slate-200 bg-slate-50 text-slate-600">
                          <tr>
                            <th className="px-4 py-2.5">Shelter</th>
                            <th className="px-4 py-2.5">Live Temp</th>
                            <th className="px-4 py-2.5">Cold Hrs</th>
                            <th className="px-4 py-2.5">Uncovered Need</th>
                            <th className="px-4 py-2.5">Auto Assigned</th>
                            <th className="px-4 py-2.5">Cold Score</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-200">
                          {autoPlan.shelterRows.map((row) => (
                            <tr key={row.shelterId}>
                              <td className="px-4 py-2.5">
                                <div className="font-semibold text-slate-900">{row.shelterName}</div>
                                <div className="text-[11px] text-slate-500">{row.neighborhood}</div>
                              </td>
                              <td className="px-4 py-2.5 font-mono tabular-nums">
                                <strong>{row.temperatureC}°C</strong>
                                <div className="text-[10px] text-slate-500">{row.weatherSource}</div>
                              </td>
                              <td className="px-4 py-2.5 font-mono tabular-nums">{row.coldHoursNext12h}h</td>
                              <td className="px-4 py-2.5 font-mono tabular-nums text-amber-700">
                                {row.verifiedShortage}
                              </td>
                              <td className="px-4 py-2.5 font-mono font-bold tabular-nums text-teal-700">
                                {row.plannedIncoming}
                              </td>
                              <td className="px-4 py-2.5 font-mono font-semibold tabular-nums">
                                {row.coldScore}
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  </div>
                </div>
              )}

              {/* Planned Dispatch Routes */}
              {autoPlan && autoPlan.distributions.length > 0 && (
                <div className="space-y-3">
                  <div className="text-sm font-semibold text-slate-900">
                    Recommended Auto-Dispatch Routes ({autoPlan.distributions.length})
                  </div>
                  {autoPlan.distributions.map((item, idx) => (
                    <div
                      key={`${item.collectionPointId}-${item.shelterId}-${item.category}-${idx}`}
                      className="rounded-xl border border-slate-200 bg-white p-4"
                    >
                      <div className="flex flex-wrap items-start justify-between gap-4">
                        <div>
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="font-semibold text-slate-900">
                              {item.collectionPointName} → {item.shelterName}
                            </span>
                            <StatusTag label={`${item.quantity} ${item.category}`} tone="teal" />
                            <StatusTag label={`Score ${item.coldScore}`} tone="slate" />
                          </div>
                          <div className="mt-1 text-xs text-slate-500">
                            {item.temperatureC}°C ({item.weatherCondition}) · {item.distanceKm} km (~{item.estimatedMinutes} min) ·
                            Prevents <strong className="text-slate-800">{item.coldPersonHoursPrevented}</strong> cold person-hours
                          </div>
                          <p className="mt-1.5 text-xs text-slate-700">{item.explanation}</p>
                        </div>
                        <button
                          onClick={() => handleCommitSinglePlanned(item)}
                          className="rounded-lg border border-slate-900 bg-white px-3.5 py-2 text-xs font-semibold text-slate-900 hover:bg-slate-50 whitespace-nowrap cursor-pointer"
                        >
                          Dispatch Route
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              )}

              {/* Active / Committed Distribution Ledger */}
              <div className="rounded-xl border border-slate-200 bg-white overflow-hidden">
                <div className="border-b border-slate-200 px-5 py-3.5 text-sm font-semibold text-slate-900">
                  Committed &amp; Active Distributions ({data.allocations.length})
                </div>
                <div className="divide-y divide-slate-200">
                  {data.allocations.slice(0, 12).map((a) => (
                    <div key={a.allocationId} className="p-4 flex flex-wrap items-center justify-between gap-3 text-xs">
                      <div>
                        <div className="flex items-center gap-2">
                          <span className="font-mono font-bold text-slate-700">{a.allocationId}</span>
                          <span className="font-semibold text-slate-900">
                            {a.collectionPointName} → {a.shelterName}
                          </span>
                          <StatusTag label={a.status} />
                        </div>
                        <div className="mt-0.5 text-slate-500">
                          {a.quantity} {a.category} · Cold Score {a.coldScore} · {a.coldPersonHoursPrevented} cold person-hours prevented
                        </div>
                      </div>
                      <div className="font-mono text-slate-500">
                        {new Date(a.createdAt).toLocaleString()}
                      </div>
                    </div>
                  ))}
                </div>
              </div>

              {/* Optional Admin Override (collapsed so automated distribution stays primary) */}
              <details className="rounded-xl border border-slate-200 bg-white p-5">
                <summary className="cursor-pointer text-sm font-semibold text-slate-800">
                  Optional: Manual Allocation Override (Audit Logged)
                </summary>
                <form onSubmit={handleAdminOverrideCommit} className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-4 items-end">
                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1">Target Shelter</label>
                    <select
                      value={overrideShelterId}
                      onChange={(e) => setOverrideShelterId(e.target.value)}
                      className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm"
                    >
                      {data.shelters
                        .filter((s) => s.verifiedStatus === 'approved')
                        .map((s) => (
                          <option key={s.shelterId} value={s.shelterId}>
                            {s.name}
                          </option>
                        ))}
                    </select>
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1">Quantity</label>
                    <input
                      type="number"
                      min={1}
                      value={overrideQty}
                      onChange={(e) => setOverrideQty(Number(e.target.value))}
                      className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm font-mono tabular-nums"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1">
                      Override Audit Reason (Required)
                    </label>
                    <input
                      type="text"
                      required
                      minLength={5}
                      value={overrideReason}
                      onChange={(e) => setOverrideReason(e.target.value)}
                      placeholder="Emergency cold front intake overflow"
                      className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                    />
                  </div>
                  <button
                    type="submit"
                    className="rounded-lg border border-slate-900 bg-white px-4 py-2 text-sm font-semibold text-slate-900 hover:bg-slate-50 cursor-pointer"
                  >
                    Commit Override
                  </button>
                </form>
              </details>
            </div>
          )}

          {activeTab === 'shelter-verify' && (
            <div className="rounded-xl border border-slate-200 bg-white overflow-hidden">
              <div className="border-b border-slate-200 px-5 py-3.5 text-sm font-semibold text-slate-900">
                Shelter Verification Queue
              </div>
              <div className="divide-y divide-slate-200">
                {data.shelters.map((s) => (
                  <div key={s.shelterId} className="p-5 flex flex-wrap items-center justify-between gap-4">
                    <div>
                      <div className="flex items-center gap-2.5">
                        <span className="font-semibold text-slate-900">{s.name}</span>
                        <StatusTag label={s.verifiedStatus} />
                      </div>
                      <div className="mt-1 text-xs text-slate-600">
                        Reg: {s.registrationNumber} · Doc: {s.verificationDocName} · {s.address}
                      </div>
                      <div className="mt-0.5 text-xs text-slate-500">
                        Contact: {s.contactName} ({s.contactEmail}) · Capacity: {s.capacity} · Residents:{' '}
                        {s.residentsCount}
                      </div>
                    </div>
                    {s.verifiedStatus === 'pending' && (
                      <div className="flex items-center gap-2">
                        <button
                          onClick={() => handleVerifyShelter(s.shelterId, 'approved')}
                          className="rounded-lg bg-teal-700 px-3.5 py-1.5 text-xs font-semibold text-white cursor-pointer"
                        >
                          Approve Shelter
                        </button>
                        <button
                          onClick={() => handleVerifyShelter(s.shelterId, 'rejected')}
                          className="rounded-lg border border-rose-300 px-3.5 py-1.5 text-xs font-semibold text-rose-700 cursor-pointer"
                        >
                          Reject
                        </button>
                      </div>
                    )}
                  </div>
                ))}
              </div>
            </div>
          )}

          {activeTab === 'requests' && (
            <div className="rounded-xl border border-slate-200 bg-white overflow-hidden">
              <div className="border-b border-slate-200 px-5 py-3.5 text-sm font-semibold text-slate-900">
                Admin-Controlled Resource Requests &amp; Flagged Inventory Audits
              </div>
              <div className="divide-y divide-slate-200">
                {data.requests.map((r) => (
                  <div key={r.requestId} className="p-5 space-y-3">
                    <div className="flex flex-wrap items-start justify-between gap-4">
                      <div>
                        <div className="flex items-center gap-2">
                          <span className="font-mono text-xs font-bold text-slate-500">{r.requestId}</span>
                          <span className="font-semibold text-slate-900">{r.shelterName}</span>
                          <StatusTag label={r.validityStatus} />
                          <StatusTag label={r.urgencyLevel} />
                        </div>
                        <div className="mt-1 text-xs text-slate-700">
                          {r.category} · Requested: <strong>{r.requestedQty}</strong> · Available Stock:{' '}
                          <strong>{r.availableStockAtRequest}</strong> · Actual Shortage:{' '}
                          <strong className="text-amber-700">{r.actualShortage}</strong> · Priority:{' '}
                          <strong>P{r.deliveryPriority}</strong>
                        </div>
                        {r.flagReason && (
                          <div className="mt-1.5 rounded bg-amber-50 px-3 py-1.5 text-xs font-medium text-amber-900">
                            Audit Flag: {r.flagReason}
                          </div>
                        )}
                      </div>
                      <button
                        onClick={() => startEditRequest(r)}
                        className="rounded-lg border border-slate-300 px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 cursor-pointer"
                      >
                        Edit &amp; Verify
                      </button>
                    </div>

                    {editingReqId === r.requestId && (
                      <div className="rounded-lg border border-slate-200 bg-slate-50 p-4 grid grid-cols-2 gap-3 sm:grid-cols-6 items-end">
                        <div>
                          <label className="block text-[11px] font-medium mb-1">Requested</label>
                          <input
                            type="number"
                            value={reqEditForm.requestedQty}
                            onChange={(e) =>
                              setReqEditForm({ ...reqEditForm, requestedQty: Number(e.target.value) })
                            }
                            className="w-full rounded border border-slate-300 bg-white px-2 py-1 text-xs font-mono"
                          />
                        </div>
                        <div>
                          <label className="block text-[11px] font-medium mb-1">Avail. Stock</label>
                          <input
                            type="number"
                            value={reqEditForm.availableStockAtRequest}
                            onChange={(e) =>
                              setReqEditForm({
                                ...reqEditForm,
                                availableStockAtRequest: Number(e.target.value),
                              })
                            }
                            className="w-full rounded border border-slate-300 bg-white px-2 py-1 text-xs font-mono"
                          />
                        </div>
                        <div>
                          <label className="block text-[11px] font-medium mb-1">Actual Shortage</label>
                          <input
                            type="number"
                            value={reqEditForm.actualShortage}
                            onChange={(e) =>
                              setReqEditForm({ ...reqEditForm, actualShortage: Number(e.target.value) })
                            }
                            className="w-full rounded border border-slate-300 bg-white px-2 py-1 text-xs font-mono"
                          />
                        </div>
                        <div>
                          <label className="block text-[11px] font-medium mb-1">Urgency</label>
                          <select
                            value={reqEditForm.urgencyLevel}
                            onChange={(e) =>
                              setReqEditForm({ ...reqEditForm, urgencyLevel: e.target.value })
                            }
                            className="w-full rounded border border-slate-300 bg-white px-2 py-1 text-xs"
                          >
                            <option value="Critical">Critical</option>
                            <option value="High">High</option>
                            <option value="Moderate">Moderate</option>
                            <option value="Low">Low</option>
                          </select>
                        </div>
                        <div>
                          <label className="block text-[11px] font-medium mb-1">Validity</label>
                          <select
                            value={reqEditForm.validityStatus}
                            onChange={(e) =>
                              setReqEditForm({ ...reqEditForm, validityStatus: e.target.value })
                            }
                            className="w-full rounded border border-slate-300 bg-white px-2 py-1 text-xs"
                          >
                            <option value="approved">approved</option>
                            <option value="flagged">flagged</option>
                            <option value="pending_review">pending_review</option>
                            <option value="rejected">rejected</option>
                          </select>
                        </div>
                        <button
                          onClick={() => handleSaveRequest(r.requestId)}
                          className="rounded bg-teal-700 px-3 py-1.5 text-xs font-semibold text-white cursor-pointer"
                        >
                          Save Changes
                        </button>
                      </div>
                    )}
                  </div>
                ))}
              </div>
            </div>
          )}

          {activeTab === 'donations' && (
            <div className="rounded-xl border border-slate-200 bg-white overflow-hidden">
              <div className="border-b border-slate-200 px-5 py-3.5 text-sm font-semibold text-slate-900">
                All Platform Donations ({data.donations.length})
              </div>
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead className="border-b border-slate-200 bg-slate-50 text-slate-600">
                    <tr>
                      <th className="px-4 py-3">ID</th>
                      <th className="px-4 py-3">Donor</th>
                      <th className="px-4 py-3">Bundle</th>
                      <th className="px-4 py-3">Collection Hub</th>
                      <th className="px-4 py-3">Status</th>
                      <th className="px-4 py-3">Action</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200">
                    {data.donations.map((d) => (
                      <tr key={d.donationId}>
                        <td className="px-4 py-3 font-mono font-medium">{d.donationId}</td>
                        <td className="px-4 py-3">{d.donorName}</td>
                        <td className="px-4 py-3 font-mono tabular-nums">
                          {d.quantity} {d.category} ({d.condition})
                        </td>
                        <td className="px-4 py-3">{d.collectionPointName}</td>
                        <td className="px-4 py-3">
                          <StatusTag label={d.status} />
                        </td>
                        <td className="px-4 py-3">
                          {['Registered', 'Awaiting collection'].includes(d.status) && (
                            <button
                              onClick={() => handleReceiveDonation(d.donationId)}
                              className="rounded bg-teal-700 px-2.5 py-1 text-[11px] font-semibold text-white cursor-pointer"
                            >
                              Confirm Intake
                            </button>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {activeTab === 'inventory' && (
            <div className="space-y-6">
              <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
                {data.collectionPoints.map((cp) => (
                  <div key={cp.collectionPointId} className="rounded-xl border border-slate-200 bg-white p-5">
                    <div className="font-semibold text-slate-900">{cp.name}</div>
                    <div className="text-xs text-slate-500 mt-0.5">{cp.address}</div>
                    <div className="mt-4 space-y-2 text-xs">
                      {(['Blankets', 'Jackets', 'Winter Clothing'] as ResourceCategory[]).map((cat) => (
                        <div key={cat} className="flex justify-between font-mono tabular-nums">
                          <span className="font-sans text-slate-600">{cat}</span>
                          <span>
                            Avail: <strong>{cp.stockByCategory[cat].available}</strong> · Res:{' '}
                            {cp.stockByCategory[cat].reserved}
                          </span>
                        </div>
                      ))}
                    </div>
                  </div>
                ))}
              </div>

              <form onSubmit={handleCreateCollectionPoint} className="rounded-xl border border-slate-200 bg-white p-5 space-y-4">
                <h3 className="text-sm font-semibold text-slate-900">Create New Collection Point</h3>
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-4 items-end">
                  <input
                    type="text"
                    required
                    value={newCpName}
                    onChange={(e) => setNewCpName(e.target.value)}
                    placeholder="Hub Name"
                    className="rounded-lg border border-slate-300 px-3 py-2 text-sm"
                  />
                  <input
                    type="text"
                    required
                    value={newCpAddress}
                    onChange={(e) => setNewCpAddress(e.target.value)}
                    placeholder="Street Address"
                    className="rounded-lg border border-slate-300 px-3 py-2 text-sm"
                  />
                  <input
                    type="text"
                    required
                    value={newCpPin}
                    onChange={(e) => setNewCpPin(e.target.value)}
                    placeholder="PIN Code"
                    className="rounded-lg border border-slate-300 px-3 py-2 text-sm"
                  />
                  <button
                    type="submit"
                    className="rounded-lg bg-slate-900 px-4 py-2 text-sm font-semibold text-white cursor-pointer"
                  >
                    + Add Hub
                  </button>
                </div>
              </form>
            </div>
          )}

          {activeTab === 'shelters' && (
            <div className="rounded-xl border border-slate-200 bg-white overflow-hidden">
              <div className="border-b border-slate-200 px-5 py-3.5 text-sm font-semibold text-slate-900">
                Shelter Directory &amp; Weather Conditions
              </div>
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead className="border-b border-slate-200 bg-slate-50 text-slate-600">
                    <tr>
                      <th className="px-4 py-3">Shelter</th>
                      <th className="px-4 py-3 text-right">Residents</th>
                      <th className="px-4 py-3 text-right">Blankets</th>
                      <th className="px-4 py-3 text-right">Jackets</th>
                      <th className="px-4 py-3">Weather</th>
                      <th className="px-4 py-3">Status</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200">
                    {data.shelters.map((s) => {
                      const bInv = data.inventories.find(
                        (i) => i.ownerId === s.shelterId && i.category === 'Blankets'
                      );
                      const jInv = data.inventories.find(
                        (i) => i.ownerId === s.shelterId && i.category === 'Jackets'
                      );
                      const w = data.weatherSnapshots[s.shelterId];
                      return (
                        <tr key={s.shelterId}>
                          <td className="px-4 py-3">
                            <div className="font-semibold text-slate-900">{s.name}</div>
                            <div className="text-slate-500">{s.neighborhood}</div>
                          </td>
                          <td className="px-4 py-3 text-right font-mono tabular-nums">
                            {s.residentsCount} / {s.capacity}
                          </td>
                          <td className="px-4 py-3 text-right font-mono tabular-nums">
                            {bInv?.availableStock ?? 0}
                          </td>
                          <td className="px-4 py-3 text-right font-mono tabular-nums">
                            {jInv?.availableStock ?? 0}
                          </td>
                          <td className="px-4 py-3 font-mono tabular-nums">
                            {w ? `${w.temperatureC}°C · ${w.coldHoursNext12h}h cold` : '—'}
                          </td>
                          <td className="px-4 py-3">
                            <StatusTag label={s.verifiedStatus} />
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {activeTab === 'volunteers' && (
            <div className="rounded-xl border border-slate-200 bg-white overflow-hidden">
              <div className="border-b border-slate-200 px-5 py-3.5 text-sm font-semibold text-slate-900">
                Volunteer Fleet ({data.volunteers.length})
              </div>
              <div className="divide-y divide-slate-200">
                {data.volunteers.map((v) => (
                  <div key={v.volunteerId} className="p-4 flex flex-wrap items-center justify-between gap-4 text-xs">
                    <div>
                      <div className="flex items-center gap-2">
                        <span className="font-semibold text-sm text-slate-900">{v.fullName}</span>
                        <StatusTag label={v.approved ? 'Approved' : 'Pending'} />
                        <StatusTag label={v.availability} />
                      </div>
                      <div className="mt-1 text-slate-500">
                        {v.transportation} (Cap {v.capacityUnits}) · Radius {v.deliveryRadiusKm} km ·{' '}
                        {v.location} · Completed: {v.completedDeliveries}
                      </div>
                    </div>
                    {!v.approved && (
                      <div className="flex gap-2">
                        <button
                          onClick={() => handleVerifyVolunteer(v.volunteerId, true)}
                          className="rounded bg-teal-700 px-3 py-1.5 font-semibold text-white cursor-pointer"
                        >
                          Approve
                        </button>
                        <button
                          onClick={() => handleVerifyVolunteer(v.volunteerId, false)}
                          className="rounded border border-rose-300 px-3 py-1.5 font-semibold text-rose-700 cursor-pointer"
                        >
                          Reject
                        </button>
                      </div>
                    )}
                  </div>
                ))}
              </div>
            </div>
          )}

          {activeTab === 'donors' && (
            <div className="rounded-xl border border-slate-200 bg-white overflow-hidden">
              <div className="border-b border-slate-200 px-5 py-3.5 text-sm font-semibold text-slate-900">
                Registered Donors ({data.donors.length})
              </div>
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead className="border-b border-slate-200 bg-slate-50 text-slate-600">
                    <tr>
                      <th className="px-4 py-3">Donor</th>
                      <th className="px-4 py-3">Location</th>
                      <th className="px-4 py-3">Preferred Method</th>
                      <th className="px-4 py-3 text-right">Verified Donations</th>
                      <th className="px-4 py-3 text-right">Diamonds</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200">
                    {data.donors.map((d) => (
                      <tr key={d.donorId}>
                        <td className="px-4 py-3 font-semibold text-slate-900">{d.fullName}</td>
                        <td className="px-4 py-3">{d.location}</td>
                        <td className="px-4 py-3">{d.preferredMethod}</td>
                        <td className="px-4 py-3 text-right font-mono tabular-nums">
                          {d.totalDonationsVerified}
                        </td>
                        <td className="px-4 py-3 text-right font-mono font-bold text-teal-700 tabular-nums">
                          {d.diamondBalance} ◆
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          )}

          {activeTab === 'deliveries' && (
            <div className="rounded-xl border border-slate-200 bg-white overflow-hidden">
              <div className="border-b border-slate-200 px-5 py-3.5 text-sm font-semibold text-slate-900">
                Delivery Verification &amp; Dispute Resolution
              </div>
              <div className="divide-y divide-slate-200">
                {data.deliveries.map((del) => (
                  <div key={del.deliveryId} className="p-4 flex flex-wrap items-center justify-between gap-4 text-xs">
                    <div>
                      <div className="flex items-center gap-2">
                        <span className="font-mono font-bold">{del.deliveryId}</span>
                        <StatusTag
                          label={del.shelterConfirmedAt ? 'Verified' : 'Awaiting Shelter'}
                        />
                        {del.disputeStatus !== 'none' && (
                          <StatusTag label={`Dispute: ${del.disputeStatus}`} tone="orange" />
                        )}
                      </div>
                      <div className="mt-1 text-slate-700">
                        {del.volunteerName} → {del.shelterName} · Dispatched: {del.dispatchedQty} ·
                        Volunteer: {del.volunteerConfirmedQty} · Shelter:{' '}
                        {del.shelterConfirmedQty ?? 'Pending'} {del.category}
                      </div>
                      {del.disputeNote && <div className="text-amber-800 mt-1">{del.disputeNote}</div>}
                    </div>
                    {del.disputeStatus === 'open' && (
                      <button
                        onClick={() => handleResolveDispute(del.deliveryId)}
                        className="rounded bg-slate-900 px-3 py-1.5 font-semibold text-white cursor-pointer"
                      >
                        Resolve Dispute
                      </button>
                    )}
                  </div>
                ))}
              </div>
            </div>
          )}

          {activeTab === 'rewards' && (
            <div className="rounded-xl border border-slate-200 bg-white p-6 space-y-4">
              <div className="flex items-center justify-between">
                <h3 className="font-display text-lg font-bold text-slate-900">
                  Configurable Diamond Reward Milestones
                </h3>
                <button
                  onClick={handleSaveMilestones}
                  className="rounded-lg bg-teal-700 px-4 py-2 text-xs font-semibold text-white cursor-pointer"
                >
                  Save Reward Tiers
                </button>
              </div>
              <div className="space-y-3">
                {milestonesDraft.map((m, idx) => (
                  <div key={m.id} className="grid grid-cols-1 gap-3 sm:grid-cols-4 rounded-lg border border-slate-200 p-4 text-xs">
                    <input
                      type="text"
                      value={m.title}
                      onChange={(e) =>
                        setMilestonesDraft((prev) =>
                          prev.map((item, i) => (i === idx ? { ...item, title: e.target.value } : item))
                        )
                      }
                      className="rounded border border-slate-300 px-2.5 py-1.5 font-semibold"
                    />
                    <input
                      type="number"
                      min={1}
                      value={m.diamondsRequired}
                      onChange={(e) =>
                        setMilestonesDraft((prev) =>
                          prev.map((item, i) =>
                            i === idx ? { ...item, diamondsRequired: Number(e.target.value) } : item
                          )
                        )
                      }
                      className="rounded border border-slate-300 px-2.5 py-1.5 font-mono tabular-nums"
                    />
                    <input
                      type="text"
                      value={m.rewardPartner}
                      onChange={(e) =>
                        setMilestonesDraft((prev) =>
                          prev.map((item, i) =>
                            i === idx ? { ...item, rewardPartner: e.target.value } : item
                          )
                        )
                      }
                      className="rounded border border-slate-300 px-2.5 py-1.5"
                    />
                    <label className="flex items-center gap-2">
                      <input
                        type="checkbox"
                        checked={m.active}
                        onChange={(e) =>
                          setMilestonesDraft((prev) =>
                            prev.map((item, i) => (i === idx ? { ...item, active: e.target.checked } : item))
                          )
                        }
                      />
                      Active tier
                    </label>
                  </div>
                ))}
              </div>
            </div>
          )}

          {activeTab === 'analytics' && (
            <div className="space-y-6">
              <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
                <div className="rounded-xl border border-slate-200 bg-white p-4">
                  <div className="text-xs text-slate-500">Blankets Donated (All)</div>
                  <div className="mt-1 font-mono text-2xl font-bold tabular-nums text-slate-900">
                    {data.donations
                      .filter((d) => d.category === 'Blankets' && d.status !== 'Cancelled')
                      .reduce((s, d) => s + d.quantity, 0)}
                  </div>
                </div>
                <div className="rounded-xl border border-slate-200 bg-white p-4">
                  <div className="text-xs text-slate-500">Jackets Donated (All)</div>
                  <div className="mt-1 font-mono text-2xl font-bold tabular-nums text-slate-900">
                    {data.donations
                      .filter((d) => d.category === 'Jackets' && d.status !== 'Cancelled')
                      .reduce((s, d) => s + d.quantity, 0)}
                  </div>
                </div>
                <div className="rounded-xl border border-slate-200 bg-white p-4">
                  <div className="text-xs text-slate-500">Verified Cold Person-Hours Saved</div>
                  <div className="mt-1 font-mono text-2xl font-bold tabular-nums text-emerald-700">
                    {data.impactStats.verifiedColdPersonHoursPrevented}
                  </div>
                  <div className="text-[11px] text-slate-500">
                    Est. pipeline total: {data.impactStats.estimatedColdPersonHoursPrevented}
                  </div>
                </div>
                <div className="rounded-xl border border-slate-200 bg-white p-4">
                  <div className="text-xs text-slate-500">Volunteer Deliveries Verified</div>
                  <div className="mt-1 font-mono text-2xl font-bold tabular-nums text-teal-700">
                    {data.deliveries.filter((d) => d.shelterConfirmedQty !== undefined).length}
                  </div>
                </div>
              </div>

              <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
                <HorizontalBarChart
                  title="Shelter-Wise Blanket Fulfillment (%)"
                  subtitle="Calculated from verified shelter inventory vs resident requirement"
                  unit="%"
                  items={data.shelters
                    .filter((s) => s.verifiedStatus === 'approved')
                    .map((s) => {
                      const inv = data.inventories.find(
                        (i) => i.ownerId === s.shelterId && i.category === 'Blankets'
                      );
                      const avail = inv?.availableStock ?? 0;
                      const pct = Math.min(100, Math.round((avail / Math.max(1, s.residentsCount)) * 100));
                      return {
                        label: s.name,
                        value: pct,
                        max: 100,
                        sublabel: `${avail}/${s.residentsCount}`,
                        colorClass: pct >= 70 ? 'bg-teal-600' : pct >= 30 ? 'bg-amber-600' : 'bg-rose-600',
                      };
                    })}
                />

                <LocationDistributionChart
                  title="Supply vs Verified Shortage by Neighborhood"
                  data={data.shelters
                    .filter((s) => s.verifiedStatus === 'approved')
                    .slice(0, 5)
                    .map((s) => {
                      const inv = data.inventories.find(
                        (i) => i.ownerId === s.shelterId && i.category === 'Blankets'
                      );
                      const reqItem = data.requests.find(
                        (r) => r.shelterId === s.shelterId && r.category === 'Blankets'
                      );
                      return {
                        location: s.neighborhood.split(' ')[0],
                        delivered: inv?.availableStock ?? 0,
                        shortage: reqItem ? Math.max(0, reqItem.actualShortage - reqItem.fulfilledQty) : 0,
                      };
                    })}
                />
              </div>
            </div>
          )}

          {activeTab === 'reports' && (
            <div className="space-y-6">
              <div className="rounded-xl border border-slate-200 bg-white p-6 flex items-center justify-between">
                <div>
                  <h3 className="font-display text-lg font-bold text-slate-900">
                    Operational Impact Report Export
                  </h3>
                  <p className="text-xs text-slate-500">
                    Exports live verified metrics, shelter fulfillment percentages, and delivery totals.
                  </p>
                </div>
                <button
                  onClick={handleExportReport}
                  className="inline-flex items-center gap-2 rounded-lg bg-slate-900 px-4 py-2 text-xs font-semibold text-white cursor-pointer"
                >
                  <Download className="h-4 w-4" /> Download Report JSON
                </button>
              </div>

              {weightsDraft && (
                <form onSubmit={handleSaveWeights} className="rounded-xl border border-slate-200 bg-white p-6 space-y-4">
                  <h3 className="text-sm font-semibold text-slate-900">
                    System Settings: Cold Score Engine Weights
                  </h3>
                  <div className="grid grid-cols-2 gap-4 sm:grid-cols-5 text-xs">
                    <div>
                      <label className="block text-slate-600 mb-1">Weather Weight</label>
                      <input
                        type="number"
                        step={0.1}
                        value={weightsDraft.weatherWeight}
                        onChange={(e) =>
                          setWeightsDraft({ ...weightsDraft, weatherWeight: Number(e.target.value) })
                        }
                        className="w-full rounded border border-slate-300 px-2.5 py-1.5 font-mono"
                      />
                    </div>
                    <div>
                      <label className="block text-slate-600 mb-1">Vulnerability Weight</label>
                      <input
                        type="number"
                        step={0.1}
                        value={weightsDraft.vulnerabilityWeight}
                        onChange={(e) =>
                          setWeightsDraft({
                            ...weightsDraft,
                            vulnerabilityWeight: Number(e.target.value),
                          })
                        }
                        className="w-full rounded border border-slate-300 px-2.5 py-1.5 font-mono"
                      />
                    </div>
                    <div>
                      <label className="block text-slate-600 mb-1">Time Sensitivity</label>
                      <input
                        type="number"
                        step={0.1}
                        value={weightsDraft.timeWeight}
                        onChange={(e) =>
                          setWeightsDraft({ ...weightsDraft, timeWeight: Number(e.target.value) })
                        }
                        className="w-full rounded border border-slate-300 px-2.5 py-1.5 font-mono"
                      />
                    </div>
                    <div>
                      <label className="block text-slate-600 mb-1">Distance Penalty</label>
                      <input
                        type="number"
                        step={0.1}
                        value={weightsDraft.distancePenaltyWeight}
                        onChange={(e) =>
                          setWeightsDraft({
                            ...weightsDraft,
                            distancePenaltyWeight: Number(e.target.value),
                          })
                        }
                        className="w-full rounded border border-slate-300 px-2.5 py-1.5 font-mono"
                      />
                    </div>
                    <div>
                      <label className="block text-slate-600 mb-1">Cold Threshold (°C)</label>
                      <input
                        type="number"
                        step={0.5}
                        value={weightsDraft.coldThresholdC}
                        onChange={(e) =>
                          setWeightsDraft({ ...weightsDraft, coldThresholdC: Number(e.target.value) })
                        }
                        className="w-full rounded border border-slate-300 px-2.5 py-1.5 font-mono"
                      />
                    </div>
                  </div>
                  <button
                    type="submit"
                    className="rounded-lg bg-teal-700 px-4 py-2 text-xs font-semibold text-white cursor-pointer"
                  >
                    Save System Weights
                  </button>
                </form>
              )}

              <form onSubmit={handleCreateAdmin} className="rounded-xl border border-slate-200 bg-white p-6 space-y-4">
                <h3 className="text-sm font-semibold text-slate-900">
                  Provision Additional Administrator Account
                </h3>
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-4 items-end">
                  <input
                    type="text"
                    required
                    value={newAdminName}
                    onChange={(e) => setNewAdminName(e.target.value)}
                    placeholder="Full Name"
                    className="rounded-lg border border-slate-300 px-3 py-2 text-sm"
                  />
                  <input
                    type="email"
                    required
                    value={newAdminEmail}
                    onChange={(e) => setNewAdminEmail(e.target.value)}
                    placeholder="Email"
                    className="rounded-lg border border-slate-300 px-3 py-2 text-sm"
                  />
                  <PasswordInput
                    required
                    minLength={8}
                    value={newAdminPassword}
                    onChange={(e) => setNewAdminPassword(e.target.value)}
                    placeholder="Password (8+ chars)"
                  />
                  <button
                    type="submit"
                    className="rounded-lg bg-slate-900 px-4 py-2 text-sm font-semibold text-white cursor-pointer"
                  >
                    Create Admin
                  </button>
                </div>
              </form>
            </div>
          )}
        </>
      )}
    </DashboardShell>
  );
}
