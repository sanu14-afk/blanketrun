export type UserRole = 'donor' | 'volunteer' | 'shelter' | 'admin';

export type AccountStatus = 'active' | 'pending' | 'rejected';

export type ResourceCategory = 'Blankets' | 'Jackets' | 'Winter Clothing';

export type ItemCondition = 'New' | 'Good' | 'Usable';

export type CollectionMethod = 'Drop-off at collection point' | 'Eligible pickup';

export type DonationStatus =
  | 'Registered'
  | 'Awaiting collection'
  | 'Available at collection point'
  | 'Allocated'
  | 'Volunteer assigned'
  | 'In transit'
  | 'Delivered'
  | 'Verified'
  | 'Cancelled';

export type UrgencyLevel = 'Critical' | 'High' | 'Moderate' | 'Low';

export type RequestValidityStatus =
  | 'pending_review'
  | 'approved'
  | 'flagged'
  | 'fulfilled'
  | 'rejected';

export interface VulnerableCounts {
  pregnantWomen: number;
  seniors: number;
  children: number;
  disabilities: number;
}

export interface DynamoRecordBase {
  PK: string;
  SK: string;
  GSI1PK?: string;
  GSI1SK?: string;
  GSI2PK?: string;
  GSI2SK?: string;
  entityType: string;
  version: number;
  createdAt: string;
  updatedAt: string;
}

export interface UserEntity extends DynamoRecordBase {
  entityType: 'USER';
  userId: string;
  email: string;
  passwordHash: string;
  role: UserRole;
  status: AccountStatus;
  fullName: string;
  phone: string;
  phoneVerified?: boolean;
  isDemo?: boolean;
}

export interface DonorEntity extends DynamoRecordBase {
  entityType: 'DONOR';
  donorId: string;
  userId: string;
  fullName: string;
  email: string;
  location: string;
  pinCode: string;
  lat: number;
  lng: number;
  preferredMethod: CollectionMethod;
  diamondBalance: number;
  lifetimeDiamondsEarned: number;
  totalDonationsVerified: number;
  referralCode?: string;
  referredByDonorId?: string;
  referralCount?: number;
}

export interface VolunteerEntity extends DynamoRecordBase {
  entityType: 'VOLUNTEER';
  volunteerId: string;
  userId: string;
  fullName: string;
  email: string;
  location: string;
  pinCode: string;
  lat: number;
  lng: number;
  transportation: 'Cargo Van' | 'SUV' | 'Hatchback' | 'Sedan' | 'E-Cargo Bike';
  capacityUnits: number;
  deliveryRadiusKm: number;
  availability: 'Available' | 'On Delivery' | 'Offline';
  approved: boolean;
  completedDeliveries: number;
}

export interface ShelterEntity extends DynamoRecordBase {
  entityType: 'SHELTER';
  shelterId: string;
  userId: string;
  name: string;
  registrationNumber: string;
  contactName: string;
  contactEmail: string;
  contactPhone: string;
  address: string;
  neighborhood: string;
  pinCode: string;
  lat: number;
  lng: number;
  publicVisibility: boolean;
  verifiedStatus: 'pending' | 'approved' | 'rejected';
  capacity: number;
  residentsCount: number;
  vulnerableCounts: VulnerableCounts;
  verificationDocName: string;
}

export interface CollectionPointEntity extends DynamoRecordBase {
  entityType: 'COLLECTION_POINT';
  collectionPointId: string;
  name: string;
  address: string;
  pinCode: string;
  lat: number;
  lng: number;
  operatingHours: string;
  capacity: number;
}

export interface InventoryEntity extends DynamoRecordBase {
  entityType: 'INVENTORY';
  ownerType: 'SHELTER' | 'COLLECTION_POINT';
  ownerId: string;
  category: ResourceCategory;
  availableStock: number;
  reservedStock: number;
  lastReportedStock: number;
  lastVerifiedAt: string;
}

export interface DonationEntity extends DynamoRecordBase {
  entityType: 'DONATION';
  donationId: string;
  donorId: string;
  donorName: string;
  category: ResourceCategory;
  quantity: number;
  allocatedQuantity: number;
  remainingQuantity: number;
  condition: ItemCondition;
  collectionMethod: CollectionMethod;
  collectionPointId: string;
  collectionPointName: string;
  pickupAddress?: string;
  status: DonationStatus;
  duplicateFingerprint: string;
  statusHistory: Array<{ status: DonationStatus; timestamp: string; note: string }>;
}

export interface ResourceRequestEntity extends DynamoRecordBase {
  entityType: 'RESOURCE_REQUEST';
  requestId: string;
  shelterId: string;
  shelterName: string;
  category: ResourceCategory;
  requestedQty: number;
  availableStockAtRequest: number;
  actualShortage: number;
  fulfilledQty: number;
  urgencyLevel: UrgencyLevel;
  deliveryPriority: number; // 1 (highest) to 5
  validityStatus: RequestValidityStatus;
  flagReason?: string;
  lastConfirmedAt: string;
  adminNotes?: string;
}

export interface AllocationEntity extends DynamoRecordBase {
  entityType: 'ALLOCATION';
  allocationId: string;
  donationId: string;
  collectionPointId: string;
  collectionPointName: string;
  shelterId: string;
  shelterName: string;
  requestId: string;
  category: ResourceCategory;
  quantity: number;
  coldScore: number;
  coldPersonHoursPrevented: number;
  distanceKm: number;
  estimatedMinutes: number;
  explanation: string;
  status: 'recommended' | 'approved' | 'reserved' | 'in_transit' | 'delivered' | 'verified' | 'cancelled';
  overriddenByAdmin: boolean;
  overrideReason?: string;
}

export interface VolunteerAssignmentEntity extends DynamoRecordBase {
  entityType: 'VOLUNTEER_ASSIGNMENT';
  assignmentId: string;
  allocationId: string;
  donationId: string;
  volunteerId: string;
  volunteerName: string;
  collectionPointId: string;
  collectionPointName: string;
  collectionPointAddress: string;
  shelterId: string;
  shelterName: string;
  shelterAddress: string;
  category: ResourceCategory;
  quantity: number;
  distanceKm: number;
  estimatedMinutes: number;
  status: 'reserved' | 'picked_up' | 'delivered_by_volunteer' | 'verified_by_shelter' | 'cancelled';
  reservedAt: string;
  pickedUpAt?: string;
  deliveredAt?: string;
}

export interface DeliveryEntity extends DynamoRecordBase {
  entityType: 'DELIVERY';
  deliveryId: string;
  assignmentId: string;
  allocationId: string;
  donationId: string;
  shelterId: string;
  shelterName: string;
  volunteerId: string;
  volunteerName: string;
  category: ResourceCategory;
  dispatchedQty: number;
  volunteerConfirmedQty: number;
  volunteerConfirmedAt: string;
  shelterConfirmedQty?: number;
  shelterConfirmedAt?: string;
  shelterReceiptNote?: string;
  disputeStatus: 'none' | 'open' | 'resolved';
  disputeNote?: string;
}

export interface WeatherSnapshotEntity extends DynamoRecordBase {
  entityType: 'WEATHER_SNAPSHOT';
  shelterId: string;
  temperatureC: number;
  feelsLikeC: number;
  windSpeedKmh: number;
  precipitationProb: number;
  conditionLabel: string;
  coldHoursNext12h: number;
  source: 'open-meteo' | 'regional-fallback' | 'simulated';
  fetchedAt: string;
}

export interface RewardTransactionEntity extends DynamoRecordBase {
  entityType: 'REWARD_TRANSACTION';
  transactionId: string;
  donorId: string;
  donationId?: string;
  diamonds: number;
  type: 'earned' | 'redeemed';
  description: string;
}

export interface RewardRedemptionEntity extends DynamoRecordBase {
  entityType: 'REWARD_REDEMPTION';
  redemptionId: string;
  donorId: string;
  milestoneId: string;
  milestoneTitle: string;
  diamondsSpent: number;
  voucherCode: string;
  status: 'issued' | 'fulfilled';
}

export interface NotificationEntity extends DynamoRecordBase {
  entityType: 'NOTIFICATION';
  notificationId: string;
  userId: string;
  title: string;
  message: string;
  category: 'donation' | 'allocation' | 'delivery' | 'reward' | 'system';
  read: boolean;
}

export interface AuditLogEntity extends DynamoRecordBase {
  entityType: 'AUDIT_LOG';
  auditId: string;
  actorId: string;
  actorRole: UserRole | 'system';
  action: string;
  targetEntity: string;
  details: string;
}

export interface PhoneOtpEntity extends DynamoRecordBase {
  entityType: 'PHONE_OTP';
  phone: string;
  otpHash: string;
  otpSalt: string;
  expiresAt: string;
  resendAvailableAt: string;
  attempts: number;
  maxAttempts: number;
  verified: boolean;
  verificationTokenHash?: string;
  verificationTokenExpiresAt?: string;
}

export interface ColdScoreWeights {
  weatherWeight: number;       // default 1.0
  vulnerabilityWeight: number; // default 1.0
  timeWeight: number;          // default 1.0
  distancePenaltyWeight: number; // default 1.0
  coldThresholdC: number;      // default 12.0
}

export interface RewardMilestone {
  id: string;
  level: number;
  title: string;
  description: string;
  diamondsRequired: number;
  rewardPartner: string;
  active: boolean;
}

export interface SystemConfigEntity extends DynamoRecordBase {
  entityType: 'SYSTEM_CONFIG';
  configKey: 'ALLOCATION_WEIGHTS' | 'REWARD_MILESTONES';
  coldScoreWeights?: ColdScoreWeights;
  rewardMilestones?: RewardMilestone[];
}

export interface ColdScoreBreakdown {
  weatherUrgency: number;
  uncoveredPopulation: number;
  vulnerabilityFactor: number;
  remainingColdHoursAfterArrival: number;
  deliveryFeasibility: number;
  estimatedArrivalHours: number;
}

export interface ShelterAllocationInput {
  shelterId: string;
  shelterName: string;
  neighborhood: string;
  residentsCount: number;
  availableStock: number;
  requiredStock: number;
  verifiedShortage: number;
  vulnerableCounts: VulnerableCounts;
  temperatureC: number;
  feelsLikeC: number;
  precipitationProb: number;
  coldHoursNext12h: number;
  weatherCondition: string;
  weatherSource: 'open-meteo' | 'regional-fallback' | 'simulated';
  distanceKm: number;
  estimatedMinutes: number;
  requestId?: string;
  urgencyLevel?: UrgencyLevel;
}

export interface AllocationRecommendation {
  shelterId: string;
  shelterName: string;
  neighborhood: string;
  recommendedQty: number;
  verifiedShortage: number;
  shortageAfterAllocation: number;
  priorityScore: number;
  coldPersonHoursPrevented: number;
  distanceKm: number;
  estimatedMinutes: number;
  weatherSummary: string;
  breakdown: ColdScoreBreakdown;
  explanation: string;
}

export interface PublicImpactStats {
  totalVerifiedDonations: number;
  blanketsDelivered: number;
  jacketsDelivered: number;
  winterClothingDelivered: number;
  activeShelters: number;
  activeVolunteers: number;
  unfulfilledRequirements: number;
  estimatedColdPersonHoursPrevented: number;
  verifiedColdPersonHoursPrevented: number;
  resourcesAwaitingAllocation: number;
}
