import React, { useCallback, useEffect, useState } from 'react';
import { CheckCircle2, CloudSnow, ShieldAlert, Users } from 'lucide-react';
import type {
  AllocationEntity,
  DeliveryEntity,
  InventoryEntity,
  ResourceCategory,
  ResourceRequestEntity,
  ShelterEntity,
  WeatherSnapshotEntity,
} from '../types/reliefroute.ts';
import { useAuth } from '../context/AuthContext.tsx';
import { usePopup } from '../context/PopupContext.tsx';
import { DashboardShell } from '../components/DashboardShell.tsx';
import { StatusTag } from '../components/StatusBadge.tsx';

interface ShelterDashboardData {
  shelter: ShelterEntity;
  inventories: InventoryEntity[];
  requests: ResourceRequestEntity[];
  deliveries: DeliveryEntity[];
  incomingAllocations: AllocationEntity[];
  weather: WeatherSnapshotEntity;
}

export function ShelterDashboard({ onBackHome }: { onBackHome: () => void }) {
  const { apiFetch } = useAuth();
  const { showPopup } = usePopup();
  const [data, setData] = useState<ShelterDashboardData | null>(null);
  const [activeTab, setActiveTab] = useState('inventory');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  // Stock edit states
  const [stockDrafts, setStockDrafts] = useState<Record<string, number>>({});

  // Request form
  const [reqCategory, setReqCategory] = useState<ResourceCategory>('Blankets');
  const [reqQty, setReqQty] = useState(60);
  const [reqUrgency, setReqUrgency] = useState<'Critical' | 'High' | 'Moderate' | 'Low'>('High');

  // Vulnerable counts form
  const [residentsCount, setResidentsCount] = useState(0);
  const [pregnantWomen, setPregnantWomen] = useState(0);
  const [seniors, setSeniors] = useState(0);
  const [children, setChildren] = useState(0);
  const [disabilities, setDisabilities] = useState(0);
  const [publicVisibility, setPublicVisibility] = useState(true);

  // Delivery confirmation inputs
  const [confirmQtys, setConfirmQtys] = useState<Record<string, number>>({});
  const [confirmNotes, setConfirmNotes] = useState<Record<string, string>>({});

  const loadDashboard = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await apiFetch<ShelterDashboardData>('/api/shelter/dashboard');
      setData(res);
      const drafts: Record<string, number> = {};
      for (const inv of res.inventories) {
        drafts[inv.category] = inv.availableStock;
      }
      setStockDrafts(drafts);
      setResidentsCount(res.shelter.residentsCount);
      setPregnantWomen(res.shelter.vulnerableCounts.pregnantWomen);
      setSeniors(res.shelter.vulnerableCounts.seniors);
      setChildren(res.shelter.vulnerableCounts.children);
      setDisabilities(res.shelter.vulnerableCounts.disabilities);
      setPublicVisibility(res.shelter.publicVisibility);

      const qtyMap: Record<string, number> = {};
      for (const d of res.deliveries) {
        if (!d.shelterConfirmedAt) {
          qtyMap[d.deliveryId] = d.volunteerConfirmedQty;
        }
      }
      setConfirmQtys(qtyMap);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setLoading(false);
    }
  }, [apiFetch]);

  useEffect(() => {
    loadDashboard();
  }, [loadDashboard]);

  const handleUpdateStock = async (category: ResourceCategory) => {
    setError(null);
    setNotice(null);
    try {
      const res = await apiFetch<{ flaggedForReview: boolean }>('/api/shelter/inventory', {
        method: 'PUT',
        body: JSON.stringify({ category, availableStock: stockDrafts[category] ?? 0 }),
      });
      setNotice(
        res.flaggedForReview
          ? `${category} stock updated, but the large drop was flagged for Administrator review.`
          : `${category} inventory updated.`
      );
      showPopup({
        title: 'Cupboard Count Saved! 📋',
        message: `${category} stock updated live — real numbers mean zero blind drops! ✨`,
        emoji: '📋',
        tone: 'teal',
      });
      await loadDashboard();
    } catch (err) {
      setError((err as Error).message);
    }
  };

  const handleSubmitRequest = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setNotice(null);
    try {
      const res = await apiFetch<{ request: ResourceRequestEntity }>('/api/shelter/requests', {
        method: 'POST',
        body: JSON.stringify({
          category: reqCategory,
          requestedQty: reqQty,
          urgencyLevel: reqUrgency,
        }),
      });
      setNotice(
        res.request.validityStatus === 'flagged'
          ? `Request ${res.request.requestId} flagged for admin review: ${res.request.flagReason}`
          : `Request ${res.request.requestId} submitted (verified net shortage: ${res.request.actualShortage}).`
      );
      showPopup({
        title: res.request.validityStatus === 'flagged' ? 'Sent for Quick Check 🔍' : 'SOS Sent to Cold Brain! ❄️',
        message:
          res.request.validityStatus === 'flagged'
            ? 'Your request was flagged for a fast admin sanity check — hang tight! ⏳'
            : `Boom! Request for ${res.request.actualShortage} net ${reqCategory} is now priority-ranked! 📡🔥`,
        emoji: res.request.validityStatus === 'flagged' ? '🔍' : '📡',
        tone: res.request.validityStatus === 'flagged' ? 'amber' : 'teal',
      });
      await loadDashboard();
      setActiveTab('requests');
    } catch (err) {
      setError((err as Error).message);
    }
  };

  const handleReconfirmRequest = async (requestId: string) => {
    setError(null);
    await apiFetch(`/api/shelter/requests/${requestId}/reconfirm`, { method: 'POST' });
    setNotice(`Request ${requestId} reconfirmed against current inventory.`);
    showPopup({
      title: 'Need Reconfirmed! ✅',
      message: 'Synced with your live cupboard — staying sharp for incoming relief! 💪',
      emoji: '✅',
      tone: 'teal',
    });
    await loadDashboard();
  };

  const handleUpdateDemographics = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setNotice(null);
    try {
      await apiFetch('/api/shelter/profile', {
        method: 'PUT',
        body: JSON.stringify({
          residentsCount,
          pregnantWomen,
          seniors,
          children,
          disabilities,
          publicVisibility,
        }),
      });
      setNotice('Resident occupancy & aggregated vulnerable population counts saved.');
      showPopup({
        title: 'Occupancy Saved! 👵👶',
        message: 'Every resident and vulnerable count helps our Cold Score protect the coldest rooms first! ❤️',
        emoji: '🏠',
        tone: 'teal',
      });
      await loadDashboard();
    } catch (err) {
      setError((err as Error).message);
    }
  };

  const handleConfirmDelivery = async (deliveryId: string) => {
    setError(null);
    setNotice(null);
    try {
      const res = await apiFetch<{ diamondAwarded: boolean; hasDiscrepancy: boolean }>(
        `/api/shelter/deliveries/${deliveryId}/confirm`,
        {
          method: 'POST',
          body: JSON.stringify({
            receivedQty: confirmQtys[deliveryId],
            receiptNote: confirmNotes[deliveryId] || 'Counted and verified at shelter intake.',
          }),
        }
      );
      setNotice(
        `Delivery ${deliveryId} verified! Shelter inventory updated.${
          res.diamondAwarded ? ' Donor earned 1 Diamond.' : ''
        }${res.hasDiscrepancy ? ' Quantity discrepancy logged for Admin resolution.' : ''}`
      );
      showPopup({
        title: 'Warmth Verified & Sheltered! 🥳',
        message: res.hasDiscrepancy
          ? 'Receipt logged & stock updated! Quantity difference flagged cleanly for admin review. 📝'
          : 'High-five! Blankets are officially keeping residents cozy tonight! 🧣✨',
        emoji: '🥳',
        tone: 'emerald',
      });
      await loadDashboard();
    } catch (err) {
      setError((err as Error).message);
    }
  };

  const pendingDeliveries = data?.deliveries.filter((d) => !d.shelterConfirmedAt) || [];
  const pastDeliveries = data?.deliveries.filter((d) => Boolean(d.shelterConfirmedAt)) || [];

  return (
    <DashboardShell
      roleLabel="Shelter Portal"
      breadcrumb={`Shelter Dashboard / ${activeTab}`}
      activeTab={activeTab}
      onTabChange={setActiveTab}
      onBackHome={onBackHome}
      onRefresh={loadDashboard}
      refreshing={loading}
      navItems={[
        { id: 'inventory', label: 'Inventory & Weather' },
        { id: 'requests', label: 'Resource Requests', badge: data?.requests.length },
        { id: 'deliveries', label: 'Confirm Deliveries', badge: pendingDeliveries.length },
        { id: 'vulnerable', label: 'Residents & Privacy' },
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
        <div className="space-y-6">
          {data.shelter.verifiedStatus !== 'approved' && (
            <div className="rounded-lg border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-900">
              Shelter verification status: <strong>{data.shelter.verifiedStatus}</strong>. Verified
              administrators must approve your facility before resource requests enter the Cold Score
              allocation pool.
            </div>
          )}

          {/* Header Summary */}
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-4">
            <div className="rounded-xl border border-slate-200 bg-white p-4">
              <div className="text-xs text-slate-500">Shelter</div>
              <div className="mt-1 font-semibold text-slate-900">{data.shelter.name}</div>
              <div className="mt-1">
                <StatusTag label={data.shelter.verifiedStatus} />
              </div>
            </div>
            <div className="rounded-xl border border-slate-200 bg-white p-4">
              <div className="text-xs text-slate-500">Residents / Capacity</div>
              <div className="mt-1 font-mono text-2xl font-bold tabular-nums text-slate-900">
                {data.shelter.residentsCount} / {data.shelter.capacity}
              </div>
            </div>
            <div className="rounded-xl border border-slate-200 bg-white p-4">
              <div className="text-xs text-slate-500">Incoming Allocations</div>
              <div className="mt-1 font-mono text-2xl font-bold tabular-nums text-teal-700">
                {data.incomingAllocations.length}
              </div>
            </div>
            <div className="rounded-xl border border-slate-200 bg-slate-900 p-4 text-white">
              <div className="flex items-center gap-1.5 text-xs text-teal-300">
                <CloudSnow className="h-3.5 w-3.5" /> Local Weather ({data.weather.source})
              </div>
              <div className="mt-1 font-mono text-xl font-bold tabular-nums">
                {data.weather.temperatureC}°C · {data.weather.coldHoursNext12h}h cold
              </div>
              <div className="text-xs text-slate-300">{data.weather.conditionLabel}</div>
            </div>
          </div>

          {activeTab === 'inventory' && (
            <div className="space-y-6">
              <div className="rounded-xl border border-slate-200 bg-white p-6">
                <h2 className="font-display text-lg font-semibold text-slate-900">
                  Current Shelter Inventory
                </h2>
                <p className="mt-1 text-xs text-slate-500">
                  Large unexplained stock reductions are automatically flagged for administrator audit.
                </p>

                <div className="mt-5 grid grid-cols-1 gap-4 md:grid-cols-3">
                  {data.inventories.map((inv) => (
                    <div key={inv.category} className="rounded-lg border border-slate-200 bg-slate-50 p-4">
                      <div className="text-sm font-semibold text-slate-900">{inv.category}</div>
                      <div className="mt-1 text-xs text-slate-500">
                        Last verified: {new Date(inv.lastVerifiedAt).toLocaleString()}
                      </div>
                      <div className="mt-3 flex items-center gap-2">
                        <input
                          type="number"
                          min={0}
                          value={stockDrafts[inv.category] ?? inv.availableStock}
                          onChange={(e) =>
                            setStockDrafts((prev) => ({
                              ...prev,
                              [inv.category]: Number(e.target.value),
                            }))
                          }
                          className="w-24 rounded-lg border border-slate-300 bg-white px-3 py-1.5 font-mono text-sm tabular-nums"
                        />
                        <button
                          onClick={() => handleUpdateStock(inv.category)}
                          className="rounded-lg bg-slate-900 px-3 py-1.5 text-xs font-semibold text-white hover:bg-slate-800 cursor-pointer"
                        >
                          Update Stock
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              </div>

              {/* Submit Resource Request */}
              <div className="rounded-xl border border-slate-200 bg-white p-6">
                <h2 className="font-display text-lg font-semibold text-slate-900">
                  Submit Resource Requirement
                </h2>
                <p className="mt-1 text-xs text-slate-500">
                  ReliefRoute automatically subtracts your existing inventory to compute verified net
                  shortage.
                </p>
                <form onSubmit={handleSubmitRequest} className="mt-4 grid grid-cols-1 gap-4 sm:grid-cols-4 items-end">
                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1">Category</label>
                    <select
                      value={reqCategory}
                      onChange={(e) => setReqCategory(e.target.value as ResourceCategory)}
                      className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm"
                    >
                      <option value="Blankets">Blankets</option>
                      <option value="Jackets">Jackets</option>
                      <option value="Winter Clothing">Winter Clothing</option>
                    </select>
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1">
                      Total Required Quantity
                    </label>
                    <input
                      type="number"
                      min={1}
                      value={reqQty}
                      onChange={(e) => setReqQty(Number(e.target.value))}
                      className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm font-mono tabular-nums"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1">Urgency</label>
                    <select
                      value={reqUrgency}
                      onChange={(e) =>
                        setReqUrgency(e.target.value as 'Critical' | 'High' | 'Moderate' | 'Low')
                      }
                      className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm"
                    >
                      <option value="Critical">Critical</option>
                      <option value="High">High</option>
                      <option value="Moderate">Moderate</option>
                      <option value="Low">Low</option>
                    </select>
                  </div>
                  <button
                    type="submit"
                    className="rounded-lg bg-teal-700 px-4 py-2 text-sm font-semibold text-white hover:bg-teal-800 cursor-pointer"
                  >
                    Submit Request
                  </button>
                </form>
              </div>
            </div>
          )}

          {activeTab === 'requests' && (
            <div className="rounded-xl border border-slate-200 bg-white overflow-hidden">
              <div className="border-b border-slate-200 px-5 py-3.5 text-sm font-semibold text-slate-900">
                Shelter Shortage &amp; Verification Status
              </div>
              <div className="divide-y divide-slate-200">
                {data.requests.map((r) => (
                  <div key={r.requestId} className="p-5 flex flex-wrap items-start justify-between gap-4">
                    <div>
                      <div className="flex items-center gap-2.5">
                        <span className="font-mono text-xs font-bold text-slate-500">{r.requestId}</span>
                        <StatusTag label={r.validityStatus} />
                        <StatusTag label={r.urgencyLevel} />
                      </div>
                      <div className="mt-1 font-semibold text-slate-900">
                        {r.category} · Required: {r.requestedQty} · Stock at Request:{' '}
                        {r.availableStockAtRequest} · Net Shortage:{' '}
                        <span className="font-mono text-amber-700 tabular-nums">
                          {Math.max(0, r.actualShortage - r.fulfilledQty)}
                        </span>
                      </div>
                      {r.flagReason && (
                        <div className="mt-1 text-xs font-medium text-amber-800">{r.flagReason}</div>
                      )}
                      <div className="mt-1 text-xs text-slate-500">
                        Last confirmed: {new Date(r.lastConfirmedAt).toLocaleString()}
                      </div>
                    </div>
                    <button
                      onClick={() => handleReconfirmRequest(r.requestId)}
                      className="rounded-lg border border-slate-300 px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 cursor-pointer"
                    >
                      Reconfirm Need
                    </button>
                  </div>
                ))}
              </div>
            </div>
          )}

          {activeTab === 'deliveries' && (
            <div className="space-y-6">
              <div className="rounded-xl border border-slate-200 bg-white overflow-hidden">
                <div className="border-b border-slate-200 px-5 py-3.5 text-sm font-semibold text-slate-900">
                  Deliveries Awaiting Shelter Receipt Confirmation ({pendingDeliveries.length})
                </div>
                {pendingDeliveries.length === 0 ? (
                  <div className="p-6 text-sm text-slate-500">
                    No volunteer drop-offs awaiting confirmation right now.
                  </div>
                ) : (
                  <div className="divide-y divide-slate-200">
                    {pendingDeliveries.map((del) => (
                      <div key={del.deliveryId} className="p-5 space-y-3">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <div>
                            <span className="font-mono text-xs font-bold text-slate-500">
                              {del.deliveryId}
                            </span>
                            <div className="font-semibold text-slate-900">
                              {del.volunteerConfirmedQty} {del.category} delivered by {del.volunteerName}
                            </div>
                          </div>
                          <StatusTag label="Awaiting Confirmation" tone="orange" />
                        </div>
                        <div className="grid grid-cols-1 gap-3 sm:grid-cols-3 items-end">
                          <div>
                            <label className="block text-xs font-medium text-slate-700 mb-1">
                              Actual Quantity Received
                            </label>
                            <input
                              type="number"
                              min={0}
                              value={confirmQtys[del.deliveryId] ?? del.volunteerConfirmedQty}
                              onChange={(e) =>
                                setConfirmQtys((prev) => ({
                                  ...prev,
                                  [del.deliveryId]: Number(e.target.value),
                                }))
                              }
                              className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm font-mono tabular-nums"
                            />
                          </div>
                          <div>
                            <label className="block text-xs font-medium text-slate-700 mb-1">
                              Intake Note
                            </label>
                            <input
                              type="text"
                              value={confirmNotes[del.deliveryId] || ''}
                              onChange={(e) =>
                                setConfirmNotes((prev) => ({
                                  ...prev,
                                  [del.deliveryId]: e.target.value,
                                }))
                              }
                              placeholder="All units counted at shelter"
                              className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                            />
                          </div>
                          <button
                            onClick={() => handleConfirmDelivery(del.deliveryId)}
                            className="rounded-lg bg-teal-700 px-4 py-2 text-sm font-semibold text-white hover:bg-teal-800 cursor-pointer"
                          >
                            Confirm Receipt &amp; Verify
                          </button>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              <div className="rounded-xl border border-slate-200 bg-white overflow-hidden">
                <div className="border-b border-slate-200 px-5 py-3.5 text-sm font-semibold text-slate-900">
                  Incoming En-Route Allocations ({data.incomingAllocations.length})
                </div>
                <div className="divide-y divide-slate-200">
                  {data.incomingAllocations.length === 0 ? (
                    <div className="p-6 text-xs text-slate-500">No incoming allocations in transit.</div>
                  ) : (
                    data.incomingAllocations.map((a) => (
                      <div key={a.allocationId} className="p-4 flex items-center justify-between text-xs">
                        <div>
                          <span className="font-mono font-bold">{a.allocationId}</span> · {a.quantity}{' '}
                          {a.category} from {a.collectionPointName}
                        </div>
                        <StatusTag label={a.status} />
                      </div>
                    ))
                  )}
                </div>
              </div>

              <div className="rounded-xl border border-slate-200 bg-white overflow-hidden">
                <div className="border-b border-slate-200 px-5 py-3.5 text-sm font-semibold text-slate-900">
                  Previous Verified Deliveries ({pastDeliveries.length})
                </div>
                <div className="divide-y divide-slate-200">
                  {pastDeliveries.map((del) => (
                    <div key={del.deliveryId} className="p-4 flex items-center justify-between text-xs">
                      <div>
                        <span className="font-mono font-semibold">{del.deliveryId}</span> ·{' '}
                        {del.shelterConfirmedQty} {del.category} from {del.volunteerName}
                        <div className="text-slate-500">{del.shelterReceiptNote}</div>
                      </div>
                      <StatusTag label={del.disputeStatus === 'open' ? 'Dispute Open' : 'Verified'} />
                    </div>
                  ))}
                </div>
              </div>
            </div>
          )}

          {activeTab === 'vulnerable' && (
            <form onSubmit={handleUpdateDemographics} className="rounded-xl border border-slate-200 bg-white p-6 space-y-5">
              <div className="flex items-center gap-2 border-b border-slate-200 pb-4">
                <Users className="h-5 w-5 text-teal-700" />
                <div>
                  <h2 className="font-display text-lg font-semibold text-slate-900">
                    Aggregated Vulnerable Population Prioritization
                  </h2>
                  <p className="text-xs text-slate-500">
                    Aggregated counts inform Cold Score urgency without collecting any personal medical data.
                  </p>
                </div>
              </div>

              <div className="grid grid-cols-2 gap-4 sm:grid-cols-5">
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Total Residents</label>
                  <input
                    type="number"
                    min={0}
                    max={data.shelter.capacity}
                    value={residentsCount}
                    onChange={(e) => setResidentsCount(Number(e.target.value))}
                    className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm font-mono tabular-nums"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Pregnant Women</label>
                  <input
                    type="number"
                    min={0}
                    value={pregnantWomen}
                    onChange={(e) => setPregnantWomen(Number(e.target.value))}
                    className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm font-mono tabular-nums"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Senior Citizens</label>
                  <input
                    type="number"
                    min={0}
                    value={seniors}
                    onChange={(e) => setSeniors(Number(e.target.value))}
                    className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm font-mono tabular-nums"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Children</label>
                  <input
                    type="number"
                    min={0}
                    value={children}
                    onChange={(e) => setChildren(Number(e.target.value))}
                    className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm font-mono tabular-nums"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-700 mb-1">Disabilities</label>
                  <input
                    type="number"
                    min={0}
                    value={disabilities}
                    onChange={(e) => setDisabilities(Number(e.target.value))}
                    className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm font-mono tabular-nums"
                  />
                </div>
              </div>

              <label className="flex items-center gap-2 text-xs text-slate-700">
                <input
                  type="checkbox"
                  checked={publicVisibility}
                  onChange={(e) => setPublicVisibility(e.target.checked)}
                />
                Allow exact street address and coordinates on public shelter discovery map
              </label>

              <button
                type="submit"
                className="rounded-lg bg-slate-900 px-5 py-2.5 text-sm font-semibold text-white hover:bg-slate-800 cursor-pointer"
              >
                Save Shelter Demographics
              </button>
            </form>
          )}
        </div>
      )}
    </DashboardShell>
  );
}
