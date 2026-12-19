import React, { useCallback, useEffect, useState } from 'react';
import { CheckCircle2, Navigation, ShieldAlert, Truck } from 'lucide-react';
import type {
  AllocationEntity,
  VolunteerAssignmentEntity,
  VolunteerEntity,
} from '../types/reliefroute.ts';
import { useAuth } from '../context/AuthContext.tsx';
import { usePopup } from '../context/PopupContext.tsx';
import { DashboardShell } from '../components/DashboardShell.tsx';
import { ShelterMap, type MapCollectionPin, type MapShelterPin } from '../components/ShelterMap.tsx';
import { StatusTag } from '../components/StatusBadge.tsx';

interface AvailableAllocation extends AllocationEntity {
  collectionPointAddress: string;
  shelterAddress: string;
  pickupDistanceKm: number;
  routeDistanceKm: number;
  totalDistanceKm: number;
  estimatedMinutes: number;
  eligible: boolean;
  ineligibleReason?: string;
}

interface VolunteerDashboardData {
  volunteer: VolunteerEntity;
  availableAllocations: AvailableAllocation[];
  myAssignments: VolunteerAssignmentEntity[];
  nearbyCollectionPoints: Array<MapCollectionPin & { distanceKm: number; operatingHours: string }>;
  nearbyShelters: Array<{
    shelterId: string;
    name: string;
    neighborhood: string;
    address: string;
    lat: number;
    lng: number;
    distanceKm: number;
  }>;
}

export function VolunteerDashboard({ onBackHome }: { onBackHome: () => void }) {
  const { apiFetch } = useAuth();
  const { showPopup } = usePopup();
  const [data, setData] = useState<VolunteerDashboardData | null>(null);
  const [activeTab, setActiveTab] = useState('assignments');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const loadDashboard = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await apiFetch<VolunteerDashboardData>('/api/volunteer/dashboard');
      setData(res);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setLoading(false);
    }
  }, [apiFetch]);

  useEffect(() => {
    loadDashboard();
  }, [loadDashboard]);

  const handleToggleAvailability = async () => {
    if (!data) return;
    const next = data.volunteer.availability === 'Available' ? 'Offline' : 'Available';
    try {
      await apiFetch('/api/volunteer/availability', {
        method: 'PATCH',
        body: JSON.stringify({ availability: next }),
      });
      showPopup({
        title: next === 'Available' ? 'Radar Active! 🟢' : 'Break Mode ON ☕',
        message:
          next === 'Available'
            ? "You're LIVE for dispatch! Ready to rescue freezing nights! 🚐💨"
            : 'Take a breather, hero — open routes will be waiting when you return! 🛌',
        emoji: next === 'Available' ? '🚐' : '☕',
        tone: next === 'Available' ? 'teal' : 'navy',
      });
      await loadDashboard();
    } catch (err) {
      setError((err as Error).message);
    }
  };

  const handleClaim = async (allocationId: string) => {
    setError(null);
    setNotice(null);
    try {
      await apiFetch(`/api/volunteer/assignments/${allocationId}/claim`, { method: 'POST' });
      setNotice(`Atomically reserved bundle ${allocationId}. Proceed to collection hub for pickup.`);
      showPopup({
        title: 'Dibs! Route Locked! 🔒',
        message: `Grab the keys, hero — bundle ${allocationId} is locked exclusively for your trip! 🚐⚡`,
        emoji: '🔒',
        tone: 'amber',
      });
      await loadDashboard();
      setActiveTab('active');
    } catch (err) {
      setError((err as Error).message);
    }
  };

  const handlePickup = async (assignmentId: string) => {
    setError(null);
    setNotice(null);
    try {
      await apiFetch(`/api/volunteer/assignments/${assignmentId}/pickup`, { method: 'POST' });
      setNotice(`Confirmed pickup for ${assignmentId}. Status is now In Transit.`);
      showPopup({
        title: 'Loaded & Rolling! 📦',
        message: 'Trunk packed with warmth! Drive safe — those blankets are officially on a rescue mission! 🔥',
        emoji: '📦',
        tone: 'teal',
      });
      await loadDashboard();
    } catch (err) {
      setError((err as Error).message);
    }
  };

  const handleDeliver = async (assignmentId: string, qty: number) => {
    setError(null);
    setNotice(null);
    try {
      await apiFetch(`/api/volunteer/assignments/${assignmentId}/deliver`, {
        method: 'POST',
        body: JSON.stringify({ deliveredQty: qty }),
      });
      setNotice(
        `Drop-off recorded for ${assignmentId}. Shelter confirmation is required before inventory & donor rewards update.`
      );
      showPopup({
        title: 'BOOM! Drop-off Complete! 🙌',
        message: `You delivered ${qty} warm units! Waiting on the shelter's happy count confirmation! 🏠✨`,
        emoji: '🎉',
        tone: 'emerald',
      });
      await loadDashboard();
    } catch (err) {
      setError((err as Error).message);
    }
  };

  const handleCancelReservation = async (assignmentId: string) => {
    setError(null);
    setNotice(null);
    try {
      await apiFetch(`/api/volunteer/assignments/${assignmentId}/cancel`, { method: 'POST' });
      setNotice(`Reservation ${assignmentId} released safely back to the open pool.`);
      showPopup({
        title: 'Lane Opened Safely 🔄',
        message: 'Thanks for keeping the queue clean — another volunteer can grab this trip right away! 👍',
        emoji: '🔄',
        tone: 'navy',
      });
      await loadDashboard();
    } catch (err) {
      setError((err as Error).message);
    }
  };

  const activeAssignments =
    data?.myAssignments.filter((a) => ['reserved', 'picked_up'].includes(a.status)) || [];
  const historyAssignments =
    data?.myAssignments.filter((a) => !['reserved', 'picked_up'].includes(a.status)) || [];

  const mapShelters: MapShelterPin[] =
    data?.nearbyShelters.map((s) => ({
      shelterId: s.shelterId,
      name: s.name,
      neighborhood: s.neighborhood,
      address: s.address,
      lat: s.lat,
      lng: s.lng,
      distanceKm: s.distanceKm,
      availableStock: 0,
      requiredStock: 0,
      shortage: 0,
      urgency: 'Moderate',
      publicVisibility: true,
    })) || [];

  return (
    <DashboardShell
      roleLabel="Volunteer Portal"
      breadcrumb={`Volunteer Dashboard / ${activeTab}`}
      activeTab={activeTab}
      onTabChange={setActiveTab}
      onBackHome={onBackHome}
      onRefresh={loadDashboard}
      refreshing={loading}
      navItems={[
        { id: 'assignments', label: 'Available Routes', badge: data?.availableAllocations.length },
        { id: 'active', label: 'Active Deliveries', badge: activeAssignments.length },
        { id: 'map', label: 'Nearby Hubs & Shelters' },
        { id: 'history', label: 'Delivery History', badge: historyAssignments.length },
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
          {!data.volunteer.approved && (
            <div className="rounded-lg border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-900">
              Your volunteer account is awaiting administrator verification. Once approved, you can
              reserve available delivery routes.
            </div>
          )}

          {/* Volunteer Profile Strip */}
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-4">
            <div className="rounded-xl border border-slate-200 bg-white p-4">
              <div className="text-xs text-slate-500">Volunteer &amp; Location</div>
              <div className="mt-1 font-semibold text-slate-900">{data.volunteer.fullName}</div>
              <div className="text-xs text-slate-500">
                {data.volunteer.location} · PIN {data.volunteer.pinCode}
              </div>
            </div>
            <div className="rounded-xl border border-slate-200 bg-white p-4">
              <div className="text-xs text-slate-500">Vehicle &amp; Capacity</div>
              <div className="mt-1 font-semibold text-slate-900">{data.volunteer.transportation}</div>
              <div className="text-xs font-mono text-slate-600 tabular-nums">
                Max {data.volunteer.capacityUnits} units · {data.volunteer.deliveryRadiusKm} km radius
              </div>
            </div>
            <div className="rounded-xl border border-slate-200 bg-white p-4">
              <div className="text-xs text-slate-500">Completed Deliveries</div>
              <div className="mt-1 font-mono text-2xl font-bold tabular-nums text-teal-700">
                {data.volunteer.completedDeliveries}
              </div>
            </div>
            <div className="rounded-xl border border-slate-200 bg-white p-4 flex items-center justify-between">
              <div>
                <div className="text-xs text-slate-500">Availability</div>
                <div className="mt-1">
                  <StatusTag label={data.volunteer.availability} />
                </div>
              </div>
              {data.volunteer.availability !== 'On Delivery' && (
                <button
                  onClick={handleToggleAvailability}
                  className="rounded-lg border border-slate-300 px-3 py-1.5 text-xs font-medium text-slate-800 hover:bg-slate-50 cursor-pointer"
                >
                  Set {data.volunteer.availability === 'Available' ? 'Offline' : 'Available'}
                </button>
              )}
            </div>
          </div>

          {activeTab === 'assignments' && (
            <div className="space-y-4">
              <h2 className="font-display text-xl font-bold text-slate-900">
                Available Delivery Assignments
              </h2>
              {data.availableAllocations.length === 0 ? (
                <div className="rounded-xl border border-slate-200 bg-white p-8 text-center text-sm text-slate-500">
                  No open allocations awaiting transport right now.
                </div>
              ) : (
                <div className="space-y-4">
                  {data.availableAllocations.map((a) => (
                    <div key={a.allocationId} className="rounded-xl border border-slate-200 bg-white p-5">
                      <div className="flex flex-wrap items-start justify-between gap-4">
                        <div className="space-y-1">
                          <div className="flex items-center gap-2.5">
                            <span className="font-mono text-xs font-bold text-slate-500">
                              {a.allocationId}
                            </span>
                            <StatusTag label={a.eligible ? 'Eligible' : 'Restricted'} tone={a.eligible ? 'green' : 'orange'} />
                          </div>
                          <div className="font-display text-base font-bold text-slate-900">
                            {a.quantity} {a.category} · {a.collectionPointName} → {a.shelterName}
                          </div>
                          <div className="text-xs text-slate-600">
                            Pickup: {a.collectionPointAddress} · Drop-off: {a.shelterAddress}
                          </div>
                          <div className="flex flex-wrap items-center gap-3 text-xs font-mono text-slate-600 tabular-nums pt-1">
                            <span>Route: {a.routeDistanceKm} km (Total {a.totalDistanceKm} km)</span>
                            <span>·</span>
                            <span>Est. Travel: {a.estimatedMinutes} min</span>
                            <span>·</span>
                            <span>Cold Score: {a.coldScore}</span>
                          </div>
                          <p className="pt-1 text-xs text-slate-600">{a.explanation}</p>
                          {a.ineligibleReason && (
                            <p className="pt-1 text-xs font-medium text-amber-700">
                              Cannot claim: {a.ineligibleReason}
                            </p>
                          )}
                        </div>

                        <button
                          onClick={() => handleClaim(a.allocationId)}
                          disabled={!a.eligible}
                          className="rounded-lg bg-teal-700 px-4 py-2 text-xs font-semibold text-white hover:bg-teal-800 disabled:bg-slate-200 disabled:text-slate-500 whitespace-nowrap shrink-0 cursor-pointer"
                        >
                          Claim &amp; Reserve Bundle
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}

          {activeTab === 'active' && (
            <div className="space-y-4">
              <h2 className="font-display text-xl font-bold text-slate-900">
                Active Assigned Pickups &amp; Routes
              </h2>
              {activeAssignments.length === 0 ? (
                <div className="rounded-xl border border-slate-200 bg-white p-8 text-center text-sm text-slate-500">
                  No active reserved deliveries. Browse Available Routes to claim a bundle.
                </div>
              ) : (
                activeAssignments.map((asn) => (
                  <div key={asn.assignmentId} className="rounded-xl border border-slate-200 bg-white p-5 space-y-4">
                    <div className="flex flex-wrap items-start justify-between gap-4">
                      <div>
                        <div className="flex items-center gap-2.5">
                          <span className="font-mono text-sm font-bold text-slate-900">
                            {asn.assignmentId}
                          </span>
                          <StatusTag label={asn.status} />
                        </div>
                        <div className="mt-1 font-semibold text-slate-900">
                          {asn.quantity} {asn.category}
                        </div>
                      </div>
                      <div className="text-right font-mono text-xs text-slate-600 tabular-nums">
                        <div>{asn.distanceKm} km route</div>
                        <div>~{asn.estimatedMinutes} min</div>
                      </div>
                    </div>

                    <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 rounded-lg bg-slate-50 p-4 text-xs">
                      <div>
                        <div className="font-semibold text-slate-700 flex items-center gap-1.5">
                          <Navigation className="h-3.5 w-3.5 text-teal-700" /> Step 1: Pickup Location
                        </div>
                        <div className="mt-1 font-medium text-slate-900">{asn.collectionPointName}</div>
                        <div className="text-slate-600">{asn.collectionPointAddress}</div>
                      </div>
                      <div>
                        <div className="font-semibold text-slate-700 flex items-center gap-1.5">
                          <Truck className="h-3.5 w-3.5 text-amber-700" /> Step 2: Shelter Destination
                        </div>
                        <div className="mt-1 font-medium text-slate-900">{asn.shelterName}</div>
                        <div className="text-slate-600">{asn.shelterAddress}</div>
                      </div>
                    </div>

                    <div className="flex flex-wrap items-center gap-3">
                      {asn.status === 'reserved' && (
                        <>
                          <button
                            onClick={() => handlePickup(asn.assignmentId)}
                            className="rounded-lg bg-slate-900 px-4 py-2 text-xs font-semibold text-white hover:bg-slate-800 cursor-pointer"
                          >
                            Confirm Pickup at Hub
                          </button>
                          <button
                            onClick={() => handleCancelReservation(asn.assignmentId)}
                            className="rounded-lg border border-slate-300 px-4 py-2 text-xs font-medium text-slate-700 hover:bg-slate-50 cursor-pointer"
                          >
                            Cancel &amp; Release Reservation
                          </button>
                        </>
                      )}
                      {asn.status === 'picked_up' && (
                        <button
                          onClick={() => handleDeliver(asn.assignmentId, asn.quantity)}
                          className="rounded-lg bg-teal-700 px-4 py-2 text-xs font-semibold text-white hover:bg-teal-800 cursor-pointer"
                        >
                          Mark Delivered at Shelter
                        </button>
                      )}
                    </div>
                  </div>
                ))
              )}
            </div>
          )}

          {activeTab === 'map' && (
            <div className="space-y-6">
              <ShelterMap
                shelters={mapShelters}
                collectionPoints={data.nearbyCollectionPoints}
                origin={{ lat: data.volunteer.lat, lng: data.volunteer.lng }}
                heightClass="h-[380px]"
              />
              <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
                <div className="rounded-xl border border-slate-200 bg-white overflow-hidden">
                  <div className="border-b border-slate-200 px-4 py-3 text-sm font-semibold">
                    Nearby Collection Points
                  </div>
                  <div className="divide-y divide-slate-200">
                    {data.nearbyCollectionPoints.map((cp) => (
                      <div key={cp.collectionPointId} className="p-4 flex justify-between text-xs">
                        <div>
                          <div className="font-semibold text-slate-900">{cp.name}</div>
                          <div className="text-slate-500">{cp.address}</div>
                        </div>
                        <span className="font-mono text-teal-700 tabular-nums">{cp.distanceKm} km</span>
                      </div>
                    ))}
                  </div>
                </div>
                <div className="rounded-xl border border-slate-200 bg-white overflow-hidden">
                  <div className="border-b border-slate-200 px-4 py-3 text-sm font-semibold">
                    Nearby Verified Shelters
                  </div>
                  <div className="divide-y divide-slate-200">
                    {data.nearbyShelters.map((sh) => (
                      <div key={sh.shelterId} className="p-4 flex justify-between text-xs">
                        <div>
                          <div className="font-semibold text-slate-900">{sh.name}</div>
                          <div className="text-slate-500">{sh.address}</div>
                        </div>
                        <span className="font-mono text-slate-700 tabular-nums">{sh.distanceKm} km</span>
                      </div>
                    ))}
                  </div>
                </div>
              </div>
            </div>
          )}

          {activeTab === 'history' && (
            <div className="rounded-xl border border-slate-200 bg-white overflow-hidden">
              <div className="border-b border-slate-200 px-5 py-3.5 text-sm font-semibold text-slate-900">
                Volunteer Delivery History
              </div>
              <div className="overflow-x-auto">
                <table className="w-full text-left text-xs">
                  <thead className="border-b border-slate-200 bg-slate-50 text-slate-600">
                    <tr>
                      <th className="px-4 py-3">Assignment ID</th>
                      <th className="px-4 py-3">Route</th>
                      <th className="px-4 py-3">Items</th>
                      <th className="px-4 py-3 text-right">Distance</th>
                      <th className="px-4 py-3">Status</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200">
                    {historyAssignments.length === 0 ? (
                      <tr>
                        <td colSpan={5} className="px-4 py-6 text-center text-slate-500">
                          No completed or cancelled assignments yet.
                        </td>
                      </tr>
                    ) : (
                      historyAssignments.map((h) => (
                        <tr key={h.assignmentId}>
                          <td className="px-4 py-3 font-mono font-medium">{h.assignmentId}</td>
                          <td className="px-4 py-3">
                            {h.collectionPointName} → {h.shelterName}
                          </td>
                          <td className="px-4 py-3 font-mono tabular-nums">
                            {h.quantity} {h.category}
                          </td>
                          <td className="px-4 py-3 text-right font-mono tabular-nums">
                            {h.distanceKm} km
                          </td>
                          <td className="px-4 py-3">
                            <StatusTag label={h.status} />
                          </td>
                        </tr>
                      ))
                    )}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </div>
      )}
    </DashboardShell>
  );
}
