import type {
  AllocationRecommendation,
  ColdScoreBreakdown,
  ColdScoreWeights,
  ShelterAllocationInput,
} from '../types/reliefroute.ts';

export const DEFAULT_COLD_SCORE_WEIGHTS: ColdScoreWeights = {
  weatherWeight: 1.0,
  vulnerabilityWeight: 1.0,
  timeWeight: 1.0,
  distancePenaltyWeight: 1.0,
  coldThresholdC: 12.0,
};

export function haversineDistanceKm(
  lat1: number,
  lng1: number,
  lat2: number,
  lng2: number
): number {
  const R = 6371;
  const dLat = ((lat2 - lat1) * Math.PI) / 180;
  const dLng = ((lng2 - lng1) * Math.PI) / 180;
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos((lat1 * Math.PI) / 180) *
      Math.cos((lat2 * Math.PI) / 180) *
      Math.sin(dLng / 2) *
      Math.sin(dLng / 2);
  const c = 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  return Number((R * c).toFixed(1));
}

export function estimateDeliveryMinutes(distanceKm: number): number {
  // Urban road network factor (1.3x straight-line) + 12 min loading/handoff buffer
  const roadKm = distanceKm * 1.3;
  const travelMinutes = (roadKm / 32) * 60;
  return Math.max(15, Math.round(travelMinutes + 12));
}

/**
 * Transparent, explainable Cold Score & Adaptive Resource Allocation Engine.
 *
 * Conceptual decision-support model (not a medical assessment):
 * Cold Priority = Weather Urgency × Uncovered Population × Vulnerability Factor
 *                 × Time Sensitivity × Delivery Feasibility.
 *
 * Key guarantees:
 * 1. Never allocates more units than the available inventory pool.
 * 2. Never allocates more units than a shelter's verified shortage.
 * 3. Accounts for estimated arrival time so cold hours remaining AFTER arrival
 *    drive prevented cold person-hours (Quantity × Remaining Cold Hours).
 * 4. Produces human-readable explanations for every recommendation.
 */
export function computeColdScoreForShelter(
  shelter: ShelterAllocationInput,
  weights: ColdScoreWeights = DEFAULT_COLD_SCORE_WEIGHTS
): { priorityScore: number; breakdown: ColdScoreBreakdown } {
  const effectiveTemp = shelter.feelsLikeC ?? shelter.temperatureC;
  const rawWeatherUrgency =
    effectiveTemp < weights.coldThresholdC
      ? Math.max(0.35, (weights.coldThresholdC - effectiveTemp) / 8 + (shelter.precipitationProb >= 50 ? 0.25 : 0))
      : 0.2;
  const weatherUrgency = Number(Math.pow(rawWeatherUrgency, weights.weatherWeight).toFixed(2));

  const uncoveredPopulation = Math.max(0, shelter.verifiedShortage);

  const v = shelter.vulnerableCounts;
  const weightedVulnerable =
    v.pregnantWomen * 1.5 +
    v.seniors * 1.3 +
    v.children * 1.2 +
    v.disabilities * 1.4;
  const baseResidents = Math.max(1, shelter.residentsCount);
  const vulnRatio = Math.min(1.5, weightedVulnerable / baseResidents);
  const vulnerabilityFactor = Number(
    (1 + vulnRatio * 0.8 * weights.vulnerabilityWeight).toFixed(2)
  );

  const estimatedArrivalHours = Number((shelter.estimatedMinutes / 60).toFixed(2));
  const remainingColdHoursAfterArrival = Number(
    Math.max(0.5, shelter.coldHoursNext12h - estimatedArrivalHours).toFixed(1)
  );
  const timeSensitivity = Math.pow(remainingColdHoursAfterArrival, weights.timeWeight);

  const deliveryFeasibility = Number(
    Math.max(0.25, 1 - (shelter.distanceKm / 120) * weights.distancePenaltyWeight).toFixed(2)
  );

  const populationScale = uncoveredPopulation > 0 ? Math.log2(1 + uncoveredPopulation) : 0;

  const priorityScore =
    uncoveredPopulation <= 0
      ? 0
      : Number(
          (
            weatherUrgency *
            populationScale *
            vulnerabilityFactor *
            timeSensitivity *
            deliveryFeasibility *
            10
          ).toFixed(1)
        );

  return {
    priorityScore,
    breakdown: {
      weatherUrgency,
      uncoveredPopulation,
      vulnerabilityFactor,
      remainingColdHoursAfterArrival,
      deliveryFeasibility,
      estimatedArrivalHours,
    },
  };
}

export function computeAdaptiveAllocations(
  availableUnits: number,
  shelters: ShelterAllocationInput[],
  weights: ColdScoreWeights = DEFAULT_COLD_SCORE_WEIGHTS
): {
  recommendations: AllocationRecommendation[];
  totalAllocated: number;
  totalRemainingSupply: number;
  totalColdPersonHoursPrevented: number;
} {
  let remainingSupply = Math.max(0, Math.floor(availableUnits));

  const scored = shelters
    .map((shelter) => {
      const { priorityScore, breakdown } = computeColdScoreForShelter(shelter, weights);
      return {
        shelter,
        priorityScore,
        breakdown,
      };
    })
    .filter((entry) => entry.shelter.verifiedShortage > 0 && entry.priorityScore > 0)
    .sort((a, b) => {
      if (b.priorityScore !== a.priorityScore) return b.priorityScore - a.priorityScore;
      return (
        b.breakdown.remainingColdHoursAfterArrival - a.breakdown.remainingColdHoursAfterArrival
      );
    });

  const recommendations: AllocationRecommendation[] = [];

  for (let idx = 0; idx < scored.length; idx++) {
    const { shelter, priorityScore, breakdown } = scored[idx];
    const allocateQty = Math.min(remainingSupply, shelter.verifiedShortage);
    remainingSupply -= allocateQty;

    const coldPersonHoursPrevented = Math.round(
      allocateQty * breakdown.remainingColdHoursAfterArrival
    );
    const shortageAfterAllocation = Math.max(0, shelter.verifiedShortage - allocateQty);

    const vulnTotal =
      shelter.vulnerableCounts.pregnantWomen +
      shelter.vulnerableCounts.seniors +
      shelter.vulnerableCounts.children +
      shelter.vulnerableCounts.disabilities;

    let explanation: string;
    if (allocateQty > 0) {
      const nextPeer = scored[idx + 1];
      const peerComparison =
        nextPeer && nextPeer.shelter.verifiedShortage > 0
          ? ` Compared with ${nextPeer.shelter.shelterName} (${Math.round(
              Math.min(allocateQty, nextPeer.shelter.verifiedShortage) *
                nextPeer.breakdown.remainingColdHoursAfterArrival
            )} estimated cold person-hours for the same bundle), ${shelter.shelterName} yields higher cold-exposure relief.`
          : '';

      explanation = `${shelter.shelterName} receives ${
        idx === 0 ? 'top priority' : `rank #${idx + 1} allocation`
      } because delivering ${allocateQty} units is estimated to prevent ${coldPersonHoursPrevented} cold person-hours (${breakdown.remainingColdHoursAfterArrival}h remaining cold exposure after ${breakdown.estimatedArrivalHours}h transit, ${shelter.temperatureC}°C, ${vulnTotal} vulnerable residents, verified shortage ${shelter.verifiedShortage}).${peerComparison}`;
    } else {
      explanation = `${shelter.shelterName} still needs ${shelter.verifiedShortage} units (${breakdown.remainingColdHoursAfterArrival}h cold exposure remaining at ${shelter.temperatureC}°C), but the current available supply pool of ${availableUnits} units was exhausted by higher-priority shortages.`;
    }

    recommendations.push({
      shelterId: shelter.shelterId,
      shelterName: shelter.shelterName,
      neighborhood: shelter.neighborhood,
      recommendedQty: allocateQty,
      verifiedShortage: shelter.verifiedShortage,
      shortageAfterAllocation,
      priorityScore,
      coldPersonHoursPrevented,
      distanceKm: shelter.distanceKm,
      estimatedMinutes: shelter.estimatedMinutes,
      weatherSummary: `${shelter.temperatureC}°C (feels ${shelter.feelsLikeC}°C) · ${shelter.weatherCondition}`,
      breakdown,
      explanation,
    });
  }

  const totalAllocated = recommendations.reduce((sum, r) => sum + r.recommendedQty, 0);
  const totalColdPersonHoursPrevented = recommendations.reduce(
    (sum, r) => sum + r.coldPersonHoursPrevented,
    0
  );

  return {
    recommendations,
    totalAllocated,
    totalRemainingSupply: Math.max(0, availableUnits - totalAllocated),
    totalColdPersonHoursPrevented,
  };
}
