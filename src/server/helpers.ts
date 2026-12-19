import crypto from 'crypto';
import type {
  AllocationEntity,
  AuditLogEntity,
  CollectionPointEntity,
  ColdScoreWeights,
  DeliveryEntity,
  DonationEntity,
  DonorEntity,
  InventoryEntity,
  NotificationEntity,
  PublicImpactStats,
  ResourceCategory,
  ResourceRequestEntity,
  RewardMilestone,
  ShelterAllocationInput,
  ShelterEntity,
  SystemConfigEntity,
  UserRole,
  VolunteerEntity,
  WeatherSnapshotEntity,
} from '../types/reliefroute.ts';
import {
  computeAdaptiveAllocations,
  DEFAULT_COLD_SCORE_WEIGHTS,
  estimateDeliveryMinutes,
  haversineDistanceKm,
} from './allocationEngine.ts';
import { dbStore } from './dynamodbStore.ts';
import { getWeatherForShelter } from './weather.ts';

export async function recordAuditLog(
  actorId: string,
  actorRole: UserRole | 'system',
  action: string,
  targetEntity: string,
  details: string
): Promise<void> {
  const now = new Date().toISOString();
  const auditId = `AUD-${crypto.randomBytes(4).toString('hex').toUpperCase()}`;
  const item: AuditLogEntity = {
    PK: `AUDIT#${now}`,
    SK: `ID#${auditId}`,
    GSI1PK: 'ENTITY#AUDIT_LOG',
    GSI1SK: now,
    entityType: 'AUDIT_LOG',
    version: 1,
    createdAt: now,
    updatedAt: now,
    auditId,
    actorId,
    actorRole,
    action,
    targetEntity,
    details,
  };
  await dbStore.putItem(item);
}

export async function createNotification(
  userId: string,
  title: string,
  message: string,
  category: NotificationEntity['category']
): Promise<void> {
  const now = new Date().toISOString();
  const notificationId = `NTF-${crypto.randomBytes(4).toString('hex').toUpperCase()}`;
  const item: NotificationEntity = {
    PK: `NOTIF#${userId}`,
    SK: `TS#${now}#${notificationId}`,
    GSI1PK: 'ENTITY#NOTIFICATION',
    GSI1SK: userId,
    entityType: 'NOTIFICATION',
    version: 1,
    createdAt: now,
    updatedAt: now,
    notificationId,
    userId,
    title,
    message,
    category,
    read: false,
  };
  await dbStore.putItem(item);
}

async function tryUnlockAchievementAndNotify(
  donor: DonorEntity,
  achievementKey: string,
  title: string,
  message: string
): Promise<boolean> {
  const lockPK = `ACHIEVEMENT#DONOR#${donor.donorId}#${achievementKey}`;
  const existing = dbStore.getItem(lockPK, 'UNLOCKED');
  if (existing) return false;

  const now = new Date().toISOString();
  try {
    await dbStore.putItem(
      {
        PK: lockPK,
        SK: 'UNLOCKED',
        entityType: 'DONOR_ACHIEVEMENT',
        version: 1,
        createdAt: now,
        updatedAt: now,
        donorId: donor.donorId,
        achievementKey,
      },
      { conditionMustNotExist: true }
    );
  } catch {
    return false;
  }

  await createNotification(donor.userId, title, message, 'reward');
  return true;
}

export async function awardReferralMilestoneNotification(
  referrer: DonorEntity
): Promise<boolean> {
  return tryUnlockAchievementAndNotify(
    referrer,
    'REFERRAL_MILESTONE',
    'Referral Milestone',
    'Influencing people for GOOD. We love that.'
  );
}

export async function evaluateDonorMilestoneNotifications(
  donor: DonorEntity,
  latestVerifiedCategory?: ResourceCategory
): Promise<string[]> {
  const unlocked: string[] = [];
  const verifiedCount = donor.totalDonationsVerified;

  if (verifiedCount >= 1) {
    if (
      await tryUnlockAchievementAndNotify(
        donor,
        'FIRST_DONATION',
        'First Donation Verified',
        "Not you becoming everyone's favourite human 🥹"
      )
    ) {
      unlocked.push('FIRST_DONATION');
    }
  }

  if (verifiedCount >= 5) {
    if (
      await tryUnlockAchievementAndNotify(
        donor,
        'FIVE_DONATIONS',
        '5 Verified Donations',
        'Okay, generosity is literally your personality.'
      )
    ) {
      unlocked.push('FIVE_DONATIONS');
    }
  }

  if (verifiedCount >= 10) {
    if (
      await tryUnlockAchievementAndNotify(
        donor,
        'TEN_DONATIONS',
        '10 Verified Donations',
        'Bro is collecting good karma like Pokémon.'
      )
    ) {
      unlocked.push('TEN_DONATIONS');
    }
  }

  const verifiedStatuses = new Set([
    'Available at collection point',
    'Allocated',
    'Volunteer assigned',
    'In transit',
    'Delivered',
    'Verified',
  ]);
  const verifiedDonations = dbStore
    .queryByGSI2<DonationEntity>(`DONOR#${donor.donorId}`)
    .filter((d) => d.entityType === 'DONATION' && verifiedStatuses.has(d.status));

  const distinctMonths = new Set(
    verifiedDonations.map((d) => (d.updatedAt || d.createdAt).slice(0, 7)).filter(Boolean)
  );
  if (distinctMonths.size >= 2) {
    if (
      await tryUnlockAchievementAndNotify(
        donor,
        'MONTHLY_STREAK',
        'Monthly Streak',
        'Consistency? In THIS economy? Iconic.'
      )
    ) {
      unlocked.push('MONTHLY_STREAK');
    }
  }

  const distinctCategories = new Set<string>(verifiedDonations.map((d) => d.category));
  if (latestVerifiedCategory) {
    distinctCategories.add(latestVerifiedCategory);
  }
  if (distinctCategories.size >= 2) {
    if (
      await tryUnlockAchievementAndNotify(
        donor,
        'MULTI_CAUSE',
        'Supporting Multiple Causes',
        'One person, multiple hearts. Slay!'
      )
    ) {
      unlocked.push('MULTI_CAUSE');
    }
  }

  return unlocked;
}

export function getColdScoreWeights(): ColdScoreWeights {
  const cfg = dbStore.getItem<SystemConfigEntity>('CONFIG#ALLOCATION_WEIGHTS', 'METADATA');
  return cfg?.coldScoreWeights || DEFAULT_COLD_SCORE_WEIGHTS;
}

export function getRewardMilestones(): RewardMilestone[] {
  const cfg = dbStore.getItem<SystemConfigEntity>('CONFIG#REWARD_MILESTONES', 'METADATA');
  return cfg?.rewardMilestones || [];
}

export function computePublicImpactStats(): PublicImpactStats {
  const donations = dbStore.queryByEntityType<DonationEntity>('DONATION');
  const deliveries = dbStore.queryByEntityType<DeliveryEntity>('DELIVERY');
  const shelters = dbStore.queryByEntityType<ShelterEntity>('SHELTER');
  const volunteers = dbStore.queryByEntityType<VolunteerEntity>('VOLUNTEER');
  const requests = dbStore.queryByEntityType<ResourceRequestEntity>('RESOURCE_REQUEST');
  const allocations = dbStore.queryByEntityType<AllocationEntity>('ALLOCATION');
  const cpInventories = dbStore
    .queryByEntityType<InventoryEntity>('INVENTORY')
    .filter((i) => i.ownerType === 'COLLECTION_POINT');

  const verifiedDonations = donations.filter((d) => d.status === 'Verified');
  const verifiedDeliveries = deliveries.filter((d) => d.shelterConfirmedQty !== undefined);

  const blanketsDelivered = verifiedDeliveries
    .filter((d) => d.category === 'Blankets')
    .reduce((sum, d) => sum + (d.shelterConfirmedQty || 0), 0);

  const jacketsDelivered = verifiedDeliveries
    .filter((d) => d.category === 'Jackets')
    .reduce((sum, d) => sum + (d.shelterConfirmedQty || 0), 0);

  const winterClothingDelivered = verifiedDeliveries
    .filter((d) => d.category === 'Winter Clothing')
    .reduce((sum, d) => sum + (d.shelterConfirmedQty || 0), 0);

  const activeShelters = shelters.filter((s) => s.verifiedStatus === 'approved').length;
  const activeVolunteers = volunteers.filter((v) => v.approved).length;

  const unfulfilledRequirements = requests
    .filter((r) => r.validityStatus === 'approved' || r.validityStatus === 'flagged')
    .reduce((sum, r) => sum + Math.max(0, r.actualShortage - r.fulfilledQty), 0);

  const verifiedColdPersonHoursPrevented = allocations
    .filter((a) => a.status === 'verified')
    .reduce((sum, a) => sum + a.coldPersonHoursPrevented, 0);

  const estimatedColdPersonHoursPrevented = allocations
    .filter((a) => a.status !== 'cancelled')
    .reduce((sum, a) => sum + a.coldPersonHoursPrevented, 0);

  const resourcesAwaitingAllocation = cpInventories.reduce(
    (sum, inv) => sum + Math.max(0, inv.availableStock),
    0
  );

  return {
    totalVerifiedDonations: verifiedDonations.length,
    blanketsDelivered,
    jacketsDelivered,
    winterClothingDelivered,
    activeShelters,
    activeVolunteers,
    unfulfilledRequirements,
    estimatedColdPersonHoursPrevented,
    verifiedColdPersonHoursPrevented,
    resourcesAwaitingAllocation,
  };
}

export async function buildShelterAllocationInputs(
  category: ResourceCategory = 'Blankets',
  originLat = 28.6315,
  originLng = 77.2167,
  refreshWeather = false
): Promise<ShelterAllocationInput[]> {
  const weights = getColdScoreWeights();
  const shelters = dbStore
    .queryByEntityType<ShelterEntity>('SHELTER')
    .filter((s) => s.verifiedStatus === 'approved');
  const requests = dbStore.queryByEntityType<ResourceRequestEntity>('RESOURCE_REQUEST');
  const allocations = dbStore.queryByEntityType<AllocationEntity>('ALLOCATION');

  const inputs: ShelterAllocationInput[] = [];

  for (const s of shelters) {
    const inv = dbStore.getItem<InventoryEntity>(`INV#SHELTER#${s.shelterId}`, `CAT#${category}`);
    const req = requests.find(
      (r) =>
        r.shelterId === s.shelterId &&
        r.category === category &&
        r.validityStatus !== 'rejected'
    );

    const pendingInFlight = allocations
      .filter(
        (a) =>
          a.shelterId === s.shelterId &&
          a.category === category &&
          ['approved', 'reserved', 'in_transit', 'delivered'].includes(a.status)
      )
      .reduce((sum, a) => sum + a.quantity, 0);

    const availableStock = inv ? inv.availableStock : 0;
    const requiredStock = req ? req.requestedQty : s.residentsCount;
    const rawShortage = req
      ? req.validityStatus === 'approved'
        ? Math.max(0, req.actualShortage - req.fulfilledQty)
        : 0
      : Math.max(0, requiredStock - availableStock);
    const verifiedShortage = Math.max(0, rawShortage - pendingInFlight);

    const weather = await getWeatherForShelter(s, weights.coldThresholdC, refreshWeather);
    const distanceKm = haversineDistanceKm(originLat, originLng, s.lat, s.lng);
    const estimatedMinutes = estimateDeliveryMinutes(distanceKm);

    inputs.push({
      shelterId: s.shelterId,
      shelterName: s.name,
      neighborhood: s.neighborhood,
      residentsCount: s.residentsCount,
      availableStock,
      requiredStock,
      verifiedShortage,
      vulnerableCounts: s.vulnerableCounts,
      temperatureC: weather.temperatureC,
      feelsLikeC: weather.feelsLikeC,
      precipitationProb: weather.precipitationProb,
      coldHoursNext12h: weather.coldHoursNext12h,
      weatherCondition: weather.conditionLabel,
      weatherSource: weather.source,
      distanceKm,
      estimatedMinutes,
      requestId: req?.requestId,
      urgencyLevel: req?.urgencyLevel || 'Moderate',
    });
  }

  return inputs;
}

export interface AutoPlannedAllocationItem {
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

export interface ShelterAutoDistributionRow {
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
  vulnerableCounts: ShelterAllocationInput['vulnerableCounts'];
  explanation: string;
}

export async function computeNetworkAutoDistributionPlan(options?: {
  category?: ResourceCategory | 'All';
  collectionPointId?: string | 'All';
  refreshWeather?: boolean;
  weightsOverride?: ColdScoreWeights;
  overrideSupply?: number;
}) {
  const weights = options?.weightsOverride || getColdScoreWeights();
  const refreshWeather = Boolean(options?.refreshWeather);
  const categories: ResourceCategory[] =
    options?.category && options.category !== 'All'
      ? [options.category]
      : ['Blankets', 'Jackets', 'Winter Clothing'];

  const allCps = dbStore.queryByEntityType<CollectionPointEntity>('COLLECTION_POINT');
  const cps =
    options?.collectionPointId && options.collectionPointId !== 'All'
      ? allCps.filter((c) => c.collectionPointId === options.collectionPointId)
      : allCps;

  const shelters = dbStore
    .queryByEntityType<ShelterEntity>('SHELTER')
    .filter((s) => s.verifiedStatus === 'approved');
  const requests = dbStore.queryByEntityType<ResourceRequestEntity>('RESOURCE_REQUEST');
  const activeAllocs = dbStore
    .queryByEntityType<AllocationEntity>('ALLOCATION')
    .filter((a) => ['approved', 'reserved', 'in_transit', 'delivered'].includes(a.status));

  // Fetch live Open-Meteo weather once per shelter automatically
  const weatherByShelter = new Map<string, WeatherSnapshotEntity>();
  await Promise.all(
    shelters.map(async (s) => {
      const w = await getWeatherForShelter(s, weights.coldThresholdC, refreshWeather);
      weatherByShelter.set(s.shelterId, w);
    })
  );

  // Track uncovered shortage per shelter+category across hubs so multi-hub allocation never duplicates
  const remainingShortageMap = new Map<string, number>();
  const baseStockMap = new Map<string, { avail: number; reqQty: number; reqId?: string; urgency: ShelterAllocationInput['urgencyLevel'] }>();

  for (const cat of categories) {
    for (const s of shelters) {
      const inv = dbStore.getItem<InventoryEntity>(`INV#SHELTER#${s.shelterId}`, `CAT#${cat}`);
      const req = requests.find(
        (r) =>
          r.shelterId === s.shelterId &&
          r.category === cat &&
          r.validityStatus !== 'rejected'
      );
      const pendingInFlight = activeAllocs
        .filter((a) => a.shelterId === s.shelterId && a.category === cat)
        .reduce((sum, a) => sum + a.quantity, 0);

      const avail = inv ? inv.availableStock : 0;
      const reqQty = req ? req.requestedQty : s.residentsCount;
      const rawShortage = req
        ? req.validityStatus === 'approved'
          ? Math.max(0, req.actualShortage - req.fulfilledQty)
          : 0
        : Math.max(0, reqQty - avail);
      const netShortage = Math.max(0, rawShortage - pendingInFlight);

      const key = `${s.shelterId}#${cat}`;
      remainingShortageMap.set(key, netShortage);
      baseStockMap.set(key, {
        avail,
        reqQty,
        reqId: req?.requestId,
        urgency: req?.urgencyLevel || 'Moderate',
      });
    }
  }

  const distributions: AutoPlannedAllocationItem[] = [];
  let totalUnitsAvailable = 0;
  let totalUnitsPlanned = 0;
  let totalColdPersonHoursPrevented = 0;

  for (const cat of categories) {
    for (const cp of cps) {
      const cpInv = dbStore.getItem<InventoryEntity>(
        `INV#COLLECTION_POINT#${cp.collectionPointId}`,
        `CAT#${cat}`
      );
      const hubStock =
        options?.overrideSupply !== undefined &&
        options?.collectionPointId &&
        options.collectionPointId !== 'All' &&
        categories.length === 1
          ? Math.max(0, options.overrideSupply)
          : cpInv?.availableStock ?? 0;

      totalUnitsAvailable += hubStock;
      if (hubStock <= 0) continue;

      const inputs: ShelterAllocationInput[] = shelters.map((s) => {
        const w = weatherByShelter.get(s.shelterId)!;
        const key = `${s.shelterId}#${cat}`;
        const meta = baseStockMap.get(key)!;
        const remainingShortage = remainingShortageMap.get(key) ?? 0;
        const distKm = haversineDistanceKm(cp.lat, cp.lng, s.lat, s.lng);
        const estimatedMinutes = estimateDeliveryMinutes(distKm);

        return {
          shelterId: s.shelterId,
          shelterName: s.name,
          neighborhood: s.neighborhood,
          residentsCount: s.residentsCount,
          availableStock: meta.avail,
          requiredStock: meta.reqQty,
          verifiedShortage: remainingShortage,
          vulnerableCounts: s.vulnerableCounts,
          temperatureC: w.temperatureC,
          feelsLikeC: w.feelsLikeC,
          precipitationProb: w.precipitationProb,
          coldHoursNext12h: w.coldHoursNext12h,
          weatherCondition: w.conditionLabel,
          weatherSource: w.source,
          distanceKm: distKm,
          estimatedMinutes,
          requestId: meta.reqId,
          urgencyLevel: meta.urgency,
        };
      });

      const result = computeAdaptiveAllocations(hubStock, inputs, weights);

      for (const rec of result.recommendations) {
        if (rec.recommendedQty <= 0) continue;
        const key = `${rec.shelterId}#${cat}`;
        const prevRem = remainingShortageMap.get(key) ?? 0;
        remainingShortageMap.set(key, Math.max(0, prevRem - rec.recommendedQty));

        const w = weatherByShelter.get(rec.shelterId)!;
        distributions.push({
          collectionPointId: cp.collectionPointId,
          collectionPointName: cp.name,
          shelterId: rec.shelterId,
          shelterName: rec.shelterName,
          neighborhood: rec.neighborhood,
          category: cat,
          quantity: rec.recommendedQty,
          temperatureC: w.temperatureC,
          coldHoursNext12h: w.coldHoursNext12h,
          weatherCondition: w.conditionLabel,
          weatherSource: w.source,
          distanceKm: rec.distanceKm,
          estimatedMinutes: rec.estimatedMinutes,
          coldScore: rec.priorityScore,
          coldPersonHoursPrevented: rec.coldPersonHoursPrevented,
          verifiedShortageBefore: rec.verifiedShortage,
          shortageAfter: rec.shortageAfterAllocation,
          explanation: rec.explanation,
        });

        totalUnitsPlanned += rec.recommendedQty;
        totalColdPersonHoursPrevented += rec.coldPersonHoursPrevented;
      }
    }
  }

  distributions.sort((a, b) => b.coldScore - a.coldScore);

  // Build per-shelter summary rows for the primary/selected category (or aggregated across categories)
  const primaryCat: ResourceCategory =
    options?.category && options.category !== 'All' ? options.category : 'Blankets';
  const refCp = cps[0];

  const shelterRows: ShelterAutoDistributionRow[] = shelters
    .map((s) => {
      const w = weatherByShelter.get(s.shelterId)!;
      const distKm = refCp ? haversineDistanceKm(refCp.lat, refCp.lng, s.lat, s.lng) : 0;
      const estimatedMinutes = estimateDeliveryMinutes(distKm);

      let availSum = 0;
      let reqSum = 0;
      let initialShortageSum = 0;
      for (const cat of categories) {
        const meta = baseStockMap.get(`${s.shelterId}#${cat}`)!;
        availSum += meta.avail;
        reqSum += meta.reqQty;
        // Initial shortage = remaining + what distributions planned
        const plannedForCat = distributions
          .filter((d) => d.shelterId === s.shelterId && d.category === cat)
          .reduce((sum, d) => sum + d.quantity, 0);
        const remForCat = remainingShortageMap.get(`${s.shelterId}#${cat}`) ?? 0;
        initialShortageSum += remForCat + plannedForCat;
      }

      const plannedTotal = distributions
        .filter((d) => d.shelterId === s.shelterId)
        .reduce((sum, d) => sum + d.quantity, 0);

      // Compute representative Cold Score for this shelter automatically
      const singleEval = computeAdaptiveAllocations(
        Math.max(1, initialShortageSum),
        [
          {
            shelterId: s.shelterId,
            shelterName: s.name,
            neighborhood: s.neighborhood,
            residentsCount: s.residentsCount,
            availableStock: availSum,
            requiredStock: reqSum,
            verifiedShortage: Math.max(1, initialShortageSum),
            vulnerableCounts: s.vulnerableCounts,
            temperatureC: w.temperatureC,
            feelsLikeC: w.feelsLikeC,
            precipitationProb: w.precipitationProb,
            coldHoursNext12h: w.coldHoursNext12h,
            weatherCondition: w.conditionLabel,
            weatherSource: w.source,
            distanceKm: distKm,
            estimatedMinutes,
            urgencyLevel: baseStockMap.get(`${s.shelterId}#${primaryCat}`)?.urgency || 'Moderate',
          },
        ],
        weights
      );
      const rec = singleEval.recommendations[0];
      const maxPlanScore = distributions
        .filter((d) => d.shelterId === s.shelterId)
        .reduce((max, d) => Math.max(max, d.coldScore), 0);

      return {
        shelterId: s.shelterId,
        shelterName: s.name,
        neighborhood: s.neighborhood,
        pinCode: s.pinCode,
        residentsCount: s.residentsCount,
        availableStock: availSum,
        requiredStock: reqSum,
        verifiedShortage: initialShortageSum,
        plannedIncoming: plannedTotal,
        shortageRemaining: Math.max(0, initialShortageSum - plannedTotal),
        coldScore: maxPlanScore || rec?.priorityScore || 0,
        temperatureC: w.temperatureC,
        feelsLikeC: w.feelsLikeC,
        coldHoursNext12h: w.coldHoursNext12h,
        weatherCondition: w.conditionLabel,
        weatherSource: w.source,
        distanceKm: distKm,
        estimatedMinutes,
        vulnerableCounts: s.vulnerableCounts,
        explanation:
          distributions.find((d) => d.shelterId === s.shelterId)?.explanation ||
          rec?.explanation ||
          'No uncovered shortage remaining.',
      };
    })
    .sort((a, b) => b.coldScore - a.coldScore);

  return {
    weights,
    summary: {
      totalUnitsAvailable,
      totalUnitsPlanned,
      totalColdPersonHoursPrevented,
      sheltersCovered: new Set(distributions.map((d) => d.shelterId)).size,
      activeHubs: cps.length,
      calculatedAt: new Date().toISOString(),
    },
    distributions,
    shelterRows,
  };
}

export function sanitizePublicShelterView(
  shelter: ShelterEntity,
  distanceKm: number,
  category: ResourceCategory,
  availableStock: number,
  requiredStock: number,
  shortage: number,
  urgency: string,
  temperatureC?: number,
  weatherCondition?: string
) {
  // Privacy-conscious location handling: mask exact coordinates & street address unless publicVisibility is approved
  const safeLat = shelter.publicVisibility ? shelter.lat : Number(shelter.lat.toFixed(2));
  const safeLng = shelter.publicVisibility ? shelter.lng : Number(shelter.lng.toFixed(2));

  return {
    shelterId: shelter.shelterId,
    name: shelter.name,
    neighborhood: shelter.neighborhood,
    address: shelter.publicVisibility ? shelter.address : `${shelter.neighborhood} (Approximate Zone)`,
    pinCode: shelter.pinCode,
    lat: safeLat,
    lng: safeLng,
    publicVisibility: shelter.publicVisibility,
    verifiedStatus: shelter.verifiedStatus,
    category,
    distanceKm,
    availableStock,
    requiredStock,
    shortage,
    urgency,
    residentsCount: shelter.residentsCount,
    temperatureC,
    weatherCondition,
  };
}

export function computeCollectionPointStockSummary(cp: CollectionPointEntity) {
  const cats: ResourceCategory[] = ['Blankets', 'Jackets', 'Winter Clothing'];
  const stockByCategory: Record<ResourceCategory, { available: number; reserved: number }> = {
    Blankets: { available: 0, reserved: 0 },
    Jackets: { available: 0, reserved: 0 },
    'Winter Clothing': { available: 0, reserved: 0 },
  };
  for (const cat of cats) {
    const inv = dbStore.getItem<InventoryEntity>(`INV#COLLECTION_POINT#${cp.collectionPointId}`, `CAT#${cat}`);
    if (inv) {
      stockByCategory[cat] = { available: inv.availableStock, reserved: inv.reservedStock };
    }
  }
  return {
    ...cp,
    stockByCategory,
  };
}
