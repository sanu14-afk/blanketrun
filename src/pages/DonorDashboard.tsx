import React, { useCallback, useEffect, useState } from 'react';
import { Bell, CheckCircle2, Gem, MapPin, PackagePlus, ShieldAlert } from 'lucide-react';
import type {
  CollectionMethod,
  DonationEntity,
  DonorEntity,
  ItemCondition,
  NotificationEntity,
  ResourceCategory,
  RewardMilestone,
  RewardRedemptionEntity,
  RewardTransactionEntity,
} from '../types/reliefroute.ts';
import { useAuth } from '../context/AuthContext.tsx';
import { usePopup } from '../context/PopupContext.tsx';
import { DashboardShell } from '../components/DashboardShell.tsx';
import { ShelterMap, type MapCollectionPin, type MapShelterPin } from '../components/ShelterMap.tsx';
import { StatusTag } from '../components/StatusBadge.tsx';

interface DonorDashboardData {
  donor: DonorEntity;
  donations: DonationEntity[];
  collectionPoints: Array<
    MapCollectionPin & {
      distanceKm: number;
      operatingHours: string;
      stockByCategory: Record<ResourceCategory, { available: number; reserved: number }>;
    }
  >;
  nearbyShelters: MapShelterPin[];
  milestones: RewardMilestone[];
  rewardTransactions: RewardTransactionEntity[];
  redemptions: RewardRedemptionEntity[];
  notifications: NotificationEntity[];
}

export function DonorDashboard({ onBackHome }: { onBackHome: () => void }) {
  const { apiFetch } = useAuth();
  const { showPopup } = usePopup();
  const [data, setData] = useState<DonorDashboardData | null>(null);
  const [activeTab, setActiveTab] = useState('overview');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [bannerMsg, setBannerMsg] = useState<string | null>(null);

  // New donation form
  const [category, setCategory] = useState<ResourceCategory>('Blankets');
  const [quantity, setQuantity] = useState(15);
  const [condition, setCondition] = useState<ItemCondition>('New');
  const [collectionMethod, setCollectionMethod] = useState<CollectionMethod>(
    'Drop-off at collection point'
  );
  const [collectionPointId, setCollectionPointId] = useState('cp-1');
  const [pickupAddress, setPickupAddress] = useState('');
  const [submitting, setSubmitting] = useState(false);

  const loadDashboard = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const res = await apiFetch<DonorDashboardData>('/api/donor/dashboard');
      setData(res);
      if (res.collectionPoints.length > 0 && !res.collectionPoints.some((c) => c.collectionPointId === collectionPointId)) {
        setCollectionPointId(res.collectionPoints[0].collectionPointId);
      }
      if (!pickupAddress && res.donor.location) {
        setPickupAddress(res.donor.location);
      }
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setLoading(false);
    }
  }, [apiFetch, collectionPointId, pickupAddress]);

  useEffect(() => {
    loadDashboard();
  }, [loadDashboard]);

  const handleRegisterDonation = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setBannerMsg(null);
    setSubmitting(true);
    try {
      const res = await apiFetch<{ donation: DonationEntity }>('/api/donor/donations', {
        method: 'POST',
        body: JSON.stringify({
          category,
          quantity,
          condition,
          collectionMethod,
          collectionPointId,
          pickupAddress,
        }),
      });
      setBannerMsg(
        `Donation ${res.donation.donationId} registered (${quantity} ${category}). Track live progress in Donation Tracking.`
      );
      showPopup({
        title: 'Warmth Pledged! 🎉',
        message: `Woohoo! ${quantity} ${category} officially logged — some freezing toes just got way happier! 🧣✨`,
        emoji: '🧣',
        tone: 'emerald',
      });
      await loadDashboard();
      setActiveTab('donations');
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setSubmitting(false);
    }
  };

  const handleCancelDonation = async (donationId: string) => {
    setError(null);
    try {
      await apiFetch(`/api/donor/donations/${donationId}/cancel`, { method: 'POST' });
      setBannerMsg(`Donation ${donationId} cancelled. No diamond points were credited.`);
      showPopup({
        title: 'Bundle Cancelled',
        message: 'No worries at all! ✌️ Come back anytime your closet has spare warmth to share.',
        emoji: '✌️',
        tone: 'navy',
      });
      await loadDashboard();
    } catch (err) {
      setError((err as Error).message);
    }
  };

  const handleRedeem = async (milestoneId: string) => {
    setError(null);
    setBannerMsg(null);
    try {
      const res = await apiFetch<{ redemption: RewardRedemptionEntity }>('/api/donor/rewards/redeem', {
        method: 'POST',
        body: JSON.stringify({ milestoneId }),
      });
      setBannerMsg(
        `Redeemed ${res.redemption.milestoneTitle}! Voucher Code: ${res.redemption.voucherCode}`
      );
      showPopup({
        title: 'Treat Yourself, Legend! 💎',
        message: `${res.redemption.milestoneTitle} unlocked (Code: ${res.redemption.voucherCode}) — kindness looks great on you! 🎁`,
        emoji: '💎',
        tone: 'amber',
      });
      await loadDashboard();
    } catch (err) {
      setError((err as Error).message);
    }
  };

  const handleMarkNotificationsRead = async () => {
    await apiFetch('/api/notifications/read', { method: 'POST' });
    await loadDashboard();
  };

  const unreadCount = (data?.notifications || []).filter((n) => !n.read).length;

  return (
    <DashboardShell
      roleLabel="Donor Portal"
      breadcrumb={`Donor Dashboard / ${activeTab.charAt(0).toUpperCase() + activeTab.slice(1)}`}
      activeTab={activeTab}
      onTabChange={setActiveTab}
      onBackHome={onBackHome}
      onRefresh={loadDashboard}
      refreshing={loading}
      navItems={[
        { id: 'overview', label: 'Overview & Donate' },
        { id: 'donations', label: 'Donation Tracking', badge: data?.donations?.length },
        { id: 'nearby', label: 'Nearby Hubs & Shelters' },
        { id: 'rewards', label: 'Diamond Rewards', badge: data?.donor.diamondBalance },
        { id: 'notifications', label: 'Notifications', badge: unreadCount },
      ]}
    >
      {error && (
        <div className="mb-5 flex items-center gap-2 rounded-lg border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-800">
          <ShieldAlert className="h-4 w-4 shrink-0" />
          <span>{error}</span>
        </div>
      )}
      {bannerMsg && (
        <div className="mb-5 flex items-center gap-2 rounded-lg border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-900">
          <CheckCircle2 className="h-4 w-4 shrink-0" />
          <span>{bannerMsg}</span>
        </div>
      )}

      {!data && loading ? (
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
          {[1, 2, 3].map((i) => (
            <div key={i} className="h-28 animate-pulse rounded-xl border border-slate-200 bg-white" />
          ))}
        </div>
      ) : (
        data && (
          <>
            {activeTab === 'overview' && (
              <div className="space-y-6">
                {/* Summary Strip */}
                <div className="grid grid-cols-1 gap-4 sm:grid-cols-4">
                  <div className="rounded-xl border border-slate-200 bg-white p-5">
                    <div className="text-xs text-slate-500">Donor Profile</div>
                    <div className="mt-1 font-semibold text-slate-900">{data.donor.fullName}</div>
                    <div className="mt-0.5 text-xs text-slate-500">
                      {data.donor.location} · PIN {data.donor.pinCode}
                    </div>
                  </div>
                  <div className="rounded-xl border border-slate-200 bg-white p-5">
                    <div className="text-xs text-slate-500">Verified Donations</div>
                    <div className="mt-1 font-mono text-2xl font-bold tabular-nums text-slate-900">
                      {data.donor.totalDonationsVerified}
                    </div>
                    <div className="mt-0.5 text-xs text-slate-500">Confirmed by shelters</div>
                  </div>
                  <div className="rounded-xl border border-slate-200 bg-white p-5">
                    <div className="text-xs text-slate-500">Active / In-Flight Bundles</div>
                    <div className="mt-1 font-mono text-2xl font-bold tabular-nums text-teal-700">
                      {
                        (data.donations || []).filter(
                          (d) => !['Verified', 'Cancelled'].includes(d.status)
                        ).length
                      }
                    </div>
                    <div className="mt-0.5 text-xs text-slate-500">Tracked end-to-end</div>
                  </div>
                  <div className="rounded-xl border border-slate-200 bg-slate-900 p-5 text-white">
                    <div className="flex items-center gap-1.5 text-xs text-teal-300">
                      <Gem className="h-3.5 w-3.5" /> Diamond Balance
                    </div>
                    <div className="mt-1 font-mono text-2xl font-bold tabular-nums">
                      {data.donor.diamondBalance}
                    </div>
                    <div className="mt-0.5 text-xs text-slate-300">
                      1 verified donation = 1 diamond
                    </div>
                  </div>
                </div>

                {/* Recent Milestone Notifications Preview */}
                {(data.notifications || []).length > 0 && (
                  <div className="rounded-xl border border-teal-200 bg-teal-50/50 p-4">
                    <div className="flex items-center justify-between gap-3">
                      <div className="flex items-center gap-2 text-xs font-semibold text-teal-900">
                        <Bell className="h-4 w-4 text-teal-700" />
                        Latest Milestone Alerts ({unreadCount} unread)
                      </div>
                      <button
                        type="button"
                        onClick={() => setActiveTab('notifications')}
                        className="text-xs font-semibold text-teal-800 hover:underline cursor-pointer"
                      >
                        View all notifications
                      </button>
                    </div>
                    <div className="mt-3 grid grid-cols-1 gap-2 sm:grid-cols-2">
                      {(data.notifications || []).slice(0, 2).map((n) => (
                        <div
                          key={n.notificationId}
                          className="rounded-lg border border-teal-200/80 bg-white px-3.5 py-2.5"
                        >
                          <div className="text-xs font-semibold text-slate-900">{n.title}</div>
                          <div className="mt-0.5 text-xs text-slate-600">{n.message}</div>
                        </div>
                      ))}
                    </div>
                  </div>
                )}

                {/* Register Donation Form */}
                <div className="rounded-xl border border-slate-200 bg-white p-6">
                  <div className="flex items-center gap-2 border-b border-slate-200 pb-4">
                    <PackagePlus className="h-5 w-5 text-teal-700" />
                    <div>
                      <h2 className="font-display text-lg font-semibold text-slate-900">
                        Register a New Donation
                      </h2>
                      <p className="text-xs text-slate-500">
                        Supplies enter intelligent allocation once received at your selected collection hub.
                      </p>
                    </div>
                  </div>

                  <form onSubmit={handleRegisterDonation} className="mt-5 grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
                    <div>
                      <label className="block text-xs font-medium text-slate-700 mb-1">
                        Donation Category
                      </label>
                      <select
                        value={category}
                        onChange={(e) => setCategory(e.target.value as ResourceCategory)}
                        className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm"
                      >
                        <option value="Blankets">Blankets</option>
                        <option value="Jackets">Jackets</option>
                        <option value="Winter Clothing">Winter Clothing</option>
                      </select>
                    </div>

                    <div>
                      <label className="block text-xs font-medium text-slate-700 mb-1">Quantity (units)</label>
                      <input
                        type="number"
                        min={1}
                        max={2000}
                        required
                        value={quantity}
                        onChange={(e) => setQuantity(Number(e.target.value))}
                        className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm font-mono tabular-nums"
                      />
                    </div>

                    <div>
                      <label className="block text-xs font-medium text-slate-700 mb-1">Item Condition</label>
                      <select
                        value={condition}
                        onChange={(e) => setCondition(e.target.value as ItemCondition)}
                        className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm"
                      >
                        <option value="New">New</option>
                        <option value="Good">Good</option>
                        <option value="Usable">Usable</option>
                      </select>
                    </div>

                    <div>
                      <label className="block text-xs font-medium text-slate-700 mb-1">Collection Method</label>
                      <select
                        value={collectionMethod}
                        onChange={(e) => setCollectionMethod(e.target.value as CollectionMethod)}
                        className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm"
                      >
                        <option value="Drop-off at collection point">Drop-off at a collection point</option>
                        <option value="Eligible pickup">Request an eligible pickup</option>
                      </select>
                    </div>

                    <div>
                      <label className="block text-xs font-medium text-slate-700 mb-1">
                        Destination Collection Point
                      </label>
                      <select
                        value={collectionPointId}
                        onChange={(e) => setCollectionPointId(e.target.value)}
                        className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm"
                      >
                        {data.collectionPoints.map((cp) => (
                          <option key={cp.collectionPointId} value={cp.collectionPointId}>
                            {cp.name} ({cp.distanceKm} km)
                          </option>
                        ))}
                      </select>
                    </div>

                    {collectionMethod === 'Eligible pickup' && (
                      <div>
                        <label className="block text-xs font-medium text-slate-700 mb-1">
                          Pickup Address
                        </label>
                        <input
                          type="text"
                          required
                          value={pickupAddress}
                          onChange={(e) => setPickupAddress(e.target.value)}
                          className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                        />
                      </div>
                    )}

                    <div className="sm:col-span-2 lg:col-span-3 pt-2">
                      <button
                        type="submit"
                        disabled={submitting}
                        className="rounded-lg bg-teal-700 px-5 py-2.5 text-sm font-semibold text-white hover:bg-teal-800 disabled:opacity-60 cursor-pointer"
                      >
                        {submitting ? 'Registering...' : 'Submit Donation'}
                      </button>
                    </div>
                  </form>
                </div>
              </div>
            )}

            {activeTab === 'donations' && (
              <div className="space-y-4">
                <div className="flex items-center justify-between">
                  <h2 className="font-display text-xl font-bold text-slate-900">
                    Donation History &amp; Live Status Tracking
                  </h2>
                  <button
                    onClick={() => setActiveTab('overview')}
                    className="rounded-lg bg-slate-900 px-3.5 py-2 text-xs font-semibold text-white cursor-pointer"
                  >
                    + Register Donation
                  </button>
                </div>

                {(data.donations || []).length === 0 ? (
                  <div className="rounded-xl border border-slate-200 bg-white p-8 text-center text-sm text-slate-500">
                    No donations registered yet. Register your first bundle in Overview.
                  </div>
                ) : (
                  <div className="space-y-4">
                    {(data.donations || []).map((d) => (
                      <div key={d.donationId} className="rounded-xl border border-slate-200 bg-white p-5">
                        <div className="flex flex-wrap items-start justify-between gap-3">
                          <div>
                            <div className="flex items-center gap-2.5">
                              <span className="font-mono text-sm font-bold text-slate-900">
                                {d.donationId}
                              </span>
                              <StatusTag label={d.status} />
                            </div>
                            <div className="mt-1 text-sm text-slate-700">
                              <strong className="font-mono tabular-nums">{d.quantity}</strong> {d.category} ·{' '}
                              Condition: {d.condition} · {d.collectionMethod}
                            </div>
                            <div className="mt-0.5 text-xs text-slate-500">
                              Hub: {d.collectionPointName} · Registered {new Date(d.createdAt).toLocaleString()}
                            </div>
                          </div>

                          {['Registered', 'Awaiting collection'].includes(d.status) && (
                            <button
                              onClick={() => handleCancelDonation(d.donationId)}
                              className="rounded-lg border border-slate-300 px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 cursor-pointer"
                            >
                              Cancel Donation
                            </button>
                          )}
                        </div>

                        {/* Status Timeline */}
                        <div className="mt-4 border-t border-slate-100 pt-3">
                          <div className="text-xs font-semibold text-slate-700 mb-2">
                            Closed-Loop Audit Trail
                          </div>
                          <div className="space-y-1.5">
                            {(d.statusHistory || []).map((h, idx) => (
                              <div key={idx} className="flex flex-wrap items-baseline gap-2 text-xs">
                                <span className="font-mono text-slate-400">
                                  {new Date(h.timestamp).toLocaleString()}
                                </span>
                                <span className="font-semibold text-slate-800">{h.status}</span>
                                <span className="text-slate-600">— {h.note}</span>
                              </div>
                            ))}
                          </div>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}

            {activeTab === 'nearby' && (
              <div className="space-y-6">
                <ShelterMap
                  shelters={data.nearbyShelters}
                  collectionPoints={data.collectionPoints}
                  origin={{ lat: data.donor.lat, lng: data.donor.lng }}
                  heightClass="h-[380px]"
                />

                <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
                  <div className="rounded-xl border border-slate-200 bg-white overflow-hidden">
                    <div className="border-b border-slate-200 px-5 py-3.5 font-semibold text-sm text-slate-900">
                      Nearby Collection Points
                    </div>
                    <div className="divide-y divide-slate-200">
                      {data.collectionPoints.map((cp) => (
                        <div key={cp.collectionPointId} className="p-4">
                          <div className="flex items-center justify-between">
                            <span className="font-semibold text-sm text-slate-900">{cp.name}</span>
                            <span className="font-mono text-xs text-teal-700 tabular-nums">
                              {cp.distanceKm} km
                            </span>
                          </div>
                          <div className="mt-0.5 text-xs text-slate-500 flex items-center gap-1">
                            <MapPin className="h-3.5 w-3.5" /> {cp.address} · {cp.operatingHours}
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>

                  <div className="rounded-xl border border-slate-200 bg-white overflow-hidden">
                    <div className="border-b border-slate-200 px-5 py-3.5 font-semibold text-sm text-slate-900">
                      Nearby Shelters &amp; Verified Blanket Needs
                    </div>
                    <div className="divide-y divide-slate-200">
                      {data.nearbyShelters.map((s) => (
                        <div key={s.shelterId} className="p-4 flex items-center justify-between gap-3">
                          <div>
                            <div className="font-semibold text-sm text-slate-900">{s.name}</div>
                            <div className="text-xs text-slate-500">
                              {s.neighborhood} · {s.distanceKm} km · Shortage:{' '}
                              <span className="font-mono font-semibold text-amber-700 tabular-nums">
                                {s.shortage}
                              </span>
                            </div>
                          </div>
                          <StatusTag label={s.urgency} />
                        </div>
                      ))}
                    </div>
                  </div>
                </div>
              </div>
            )}

            {activeTab === 'rewards' && (
              <div className="space-y-6">
                <div className="rounded-xl border border-slate-200 bg-white p-6 flex flex-wrap items-center justify-between gap-4">
                  <div>
                    <div className="text-xs font-medium text-teal-700">Verified Diamond Program</div>
                    <h2 className="mt-1 font-display text-2xl font-bold text-slate-900">
                      <span className="font-mono tabular-nums">{data.donor.diamondBalance}</span> Diamonds Available
                    </h2>
                    <p className="mt-1 text-xs text-slate-500">
                      Every 1 verified donation intake earns 1 Diamond. Redeem at 100 (Food Voucher worth ₹500),
                      150 (Weekend Getaway), or 200 (Trip to Maldives). Lifetime earned:{' '}
                      {data.donor.lifetimeDiamondsEarned}.
                    </p>
                  </div>
                  {data.donor.referralCode && (
                    <div className="rounded-lg border border-slate-200 bg-slate-50 px-4 py-3 text-right">
                      <div className="text-[11px] font-medium text-slate-500">Your Referral Code</div>
                      <div className="mt-0.5 font-mono text-sm font-bold text-slate-900">
                        {data.donor.referralCode}
                      </div>
                      <div className="mt-0.5 text-[11px] text-teal-700">
                        {data.donor.referralCount || 0} referred donors
                      </div>
                    </div>
                  )}
                </div>

                <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
                  {data.milestones.map((m) => {
                    const eligible = m.active && data.donor.diamondBalance >= m.diamondsRequired;
                    return (
                      <div key={m.id} className="rounded-xl border border-slate-200 bg-white p-5 flex flex-col justify-between">
                        <div>
                          <div className="flex items-center justify-between">
                            <span className="font-mono text-xs font-semibold text-teal-700">
                              Level {m.level} · {m.diamondsRequired} Diamonds
                            </span>
                            <StatusTag label={m.active ? 'Active' : 'Paused'} />
                          </div>
                          <h3 className="mt-2 font-display text-base font-bold text-slate-900">{m.title}</h3>
                          <p className="mt-1.5 text-xs text-slate-600">{m.description}</p>
                          <p className="mt-2 text-[11px] text-slate-500">Partner: {m.rewardPartner}</p>
                        </div>

                        <button
                          onClick={() => handleRedeem(m.id)}
                          disabled={!eligible}
                          className="mt-4 w-full rounded-lg bg-slate-900 px-4 py-2 text-xs font-semibold text-white hover:bg-slate-800 disabled:bg-slate-200 disabled:text-slate-500 cursor-pointer"
                        >
                          {eligible
                            ? `Redeem (${m.diamondsRequired} Diamonds)`
                            : `Need ${Math.max(0, m.diamondsRequired - data.donor.diamondBalance)} more diamonds`}
                        </button>
                      </div>
                    );
                  })}
                </div>

                <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
                  <div className="rounded-xl border border-slate-200 bg-white overflow-hidden">
                    <div className="border-b border-slate-200 px-5 py-3.5 text-sm font-semibold text-slate-900">
                      Reward Redemption History
                    </div>
                    <div className="divide-y divide-slate-200">
                      {data.redemptions.length === 0 ? (
                        <div className="p-6 text-xs text-slate-500">No rewards redeemed yet.</div>
                      ) : (
                        data.redemptions.map((r) => (
                          <div key={r.redemptionId} className="p-4 flex items-center justify-between text-xs">
                            <div>
                              <div className="font-semibold text-slate-900">{r.milestoneTitle}</div>
                              <div className="text-slate-500">
                                Voucher: <span className="font-mono font-semibold text-teal-700">{r.voucherCode}</span> ·{' '}
                                {new Date(r.createdAt).toLocaleDateString()}
                              </div>
                            </div>
                            <span className="font-mono font-semibold text-slate-700 tabular-nums">
                              -{r.diamondsSpent} ◆
                            </span>
                          </div>
                        ))
                      )}
                    </div>
                  </div>

                  <div className="rounded-xl border border-slate-200 bg-white overflow-hidden">
                    <div className="border-b border-slate-200 px-5 py-3.5 text-sm font-semibold text-slate-900">
                      Diamond Ledger
                    </div>
                    <div className="divide-y divide-slate-200">
                      {data.rewardTransactions.length === 0 ? (
                        <div className="p-6 text-xs text-slate-500">No diamond transactions yet.</div>
                      ) : (
                        data.rewardTransactions.map((tx) => (
                          <div key={tx.transactionId} className="p-4 flex items-center justify-between gap-3 text-xs">
                            <div>
                              <div className="text-slate-800">{tx.description}</div>
                              <div className="text-slate-400">{new Date(tx.createdAt).toLocaleString()}</div>
                            </div>
                            <span
                              className={`font-mono font-bold tabular-nums ${
                                tx.diamonds > 0 ? 'text-emerald-700' : 'text-slate-600'
                              }`}
                            >
                              {tx.diamonds > 0 ? `+${tx.diamonds}` : tx.diamonds} ◆
                            </span>
                          </div>
                        ))
                      )}
                    </div>
                  </div>
                </div>
              </div>
            )}

            {activeTab === 'notifications' && (
              <div className="rounded-xl border border-slate-200 bg-white overflow-hidden">
                <div className="border-b border-slate-200 px-5 py-4 flex items-center justify-between">
                  <div className="flex items-center gap-2 font-semibold text-slate-900 text-sm">
                    <Bell className="h-4 w-4 text-teal-700" /> Status Notifications
                  </div>
                  <button
                    onClick={handleMarkNotificationsRead}
                    className="text-xs font-medium text-teal-700 hover:text-teal-800 cursor-pointer"
                  >
                    Mark all read
                  </button>
                </div>
                <div className="divide-y divide-slate-200">
                  {data.notifications.length === 0 ? (
                    <div className="p-6 text-sm text-slate-500">No notifications yet.</div>
                  ) : (
                    data.notifications.map((n) => (
                      <div key={n.notificationId} className={`p-4 ${n.read ? 'bg-white' : 'bg-teal-50/40'}`}>
                        <div className="flex items-center justify-between">
                          <span className="text-sm font-semibold text-slate-900">{n.title}</span>
                          <span className="text-xs text-slate-400">
                            {new Date(n.createdAt).toLocaleString()}
                          </span>
                        </div>
                        <p className="mt-1 text-xs text-slate-600">{n.message}</p>
                      </div>
                    ))
                  )}
                </div>
              </div>
            )}
          </>
        )
      )}
    </DashboardShell>
  );
}
