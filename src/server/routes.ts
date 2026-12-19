import crypto from 'crypto';
import express from 'express';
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
  ResourceCategory,
  ResourceRequestEntity,
  RewardMilestone,
  RewardRedemptionEntity,
  RewardTransactionEntity,
  ShelterAllocationInput,
  ShelterEntity,
  SystemConfigEntity,
  UserEntity,
  VolunteerAssignmentEntity,
  VolunteerEntity,
  WeatherSnapshotEntity,
} from '../types/reliefroute.ts';
import {
  computeAdaptiveAllocations,
  DEFAULT_COLD_SCORE_WEIGHTS,
  estimateDeliveryMinutes,
  haversineDistanceKm,
} from './allocationEngine.ts';
import {
  type AuthenticatedRequest,
  hashPassword,
  rateLimit,
  requireAuth,
  requireRole,
  sanitizePositiveInt,
  sanitizeText,
  signAuthToken,
  verifyPassword,
} from './auth.ts';
import { dbStore, type TransactOperation } from './dynamodbStore.ts';
import {
  awardReferralMilestoneNotification,
  buildShelterAllocationInputs,
  computeCollectionPointStockSummary,
  computeNetworkAutoDistributionPlan,
  computePublicImpactStats,
  createNotification,
  evaluateDonorMilestoneNotifications,
  getColdScoreWeights,
  getRewardMilestones,
  recordAuditLog,
  sanitizePublicShelterView,
} from './helpers.ts';
import { getWeatherForShelter } from './weather.ts';
import { isValidIndianPin, type ResolvedIndianPin, resolveIndianPinCode } from './indiaPincode.ts';
import {
  consumePhoneVerificationToken,
  issuePhoneOtp,
  normalizeAndValidatePhone,
  verifyPhoneOtpCode,
} from './phoneOtp.ts';

const VALID_CATEGORIES: ResourceCategory[] = ['Blankets', 'Jackets', 'Winter Clothing'];

async function resolveIndianCoords(
  pinCode?: string,
  lat?: number,
  lng?: number
): Promise<ResolvedIndianPin> {
  if (typeof lat === 'number' && typeof lng === 'number' && Number.isFinite(lat) && Number.isFinite(lng)) {
    return {
      pinCode: (pinCode || '').trim(),
      lat,
      lng,
      label: `GPS (${lat.toFixed(3)}, ${lng.toFixed(3)})`,
      state: 'India',
      source: 'default-india',
    };
  }
  return resolveIndianPinCode(pinCode);
}

export function createApiRouter(): express.Router {
  const router = express.Router();

  // =========================================================================
  // PUBLIC ROUTES
  // =========================================================================

  router.get('/health', (_req, res) => {
    res.json({
      status: 'ok',
      service: 'ReliefRoute API',
      awsLiveDynamoDB: dbStore.isAwsLiveEnabled(),
      recordsCount: dbStore.count(),
      timestamp: new Date().toISOString(),
    });
  });

  router.get('/public/impact', (_req, res) => {
    res.json(computePublicImpactStats());
  });

  router.get('/public/collection-points', (_req, res) => {
    const cps = dbStore.queryByEntityType<CollectionPointEntity>('COLLECTION_POINT');
    res.json({
      collectionPoints: cps.map(computeCollectionPointStockSummary),
    });
  });

  router.get('/public/pincode/:pin', async (req, res) => {
    try {
      const pin = sanitizeText(req.params.pin || '', 12);
      if (!isValidIndianPin(pin)) {
        res.status(400).json({
          error: 'Please enter a valid 6-digit Indian PIN code (e.g. 110001, 400001, 600001).',
        });
        return;
      }
      const resolved = await resolveIndianPinCode(pin);
      res.json(resolved);
    } catch (err) {
      res.status(500).json({ error: (err as Error).message });
    }
  });

  router.get('/public/shelters', async (req, res) => {
    try {
      const categoryParam = sanitizeText(req.query.category || 'Blankets', 40) as ResourceCategory;
      const category: ResourceCategory = VALID_CATEGORIES.includes(categoryParam)
        ? categoryParam
        : 'Blankets';
      const pinCode = sanitizeText(req.query.pinCode || '', 12);
      const queryLat = req.query.lat ? Number(req.query.lat) : undefined;
      const queryLng = req.query.lng ? Number(req.query.lng) : undefined;
      const maxDistanceKm = req.query.maxDistanceKm ? Number(req.query.maxDistanceKm) : 4000;
      const urgencyFilter = sanitizeText(req.query.urgency || 'All', 20);
      const availabilityFilter = sanitizeText(req.query.availability || 'All', 30);

      if (pinCode && (queryLat === undefined || queryLng === undefined) && !isValidIndianPin(pinCode)) {
        res.status(400).json({
          error: 'Please enter a valid 6-digit Indian PIN code (e.g. 110001, 400001, 600001).',
        });
        return;
      }

      const origin = await resolveIndianCoords(pinCode, queryLat, queryLng);
      const shelters = dbStore
        .queryByEntityType<ShelterEntity>('SHELTER')
        .filter((s) => s.verifiedStatus === 'approved');
      const requests = dbStore.queryByEntityType<ResourceRequestEntity>('RESOURCE_REQUEST');

      const results = [];
      for (const s of shelters) {
        const inv = dbStore.getItem<InventoryEntity>(`INV#SHELTER#${s.shelterId}`, `CAT#${category}`);
        const reqItem = requests.find(
          (r) => r.shelterId === s.shelterId && r.category === category && r.validityStatus !== 'rejected'
        );
        const availableStock = inv ? inv.availableStock : 0;
        const requiredStock = reqItem ? reqItem.requestedQty : s.residentsCount;
        const shortage = reqItem
          ? Math.max(0, reqItem.actualShortage - reqItem.fulfilledQty)
          : Math.max(0, requiredStock - availableStock);
        const urgency = reqItem?.urgencyLevel || (shortage > 40 ? 'Critical' : shortage > 15 ? 'High' : 'Moderate');
        const dist = haversineDistanceKm(origin.lat, origin.lng, s.lat, s.lng);

        const weather = dbStore
          .queryByPKPrefix<WeatherSnapshotEntity>(`WEATHER#${s.shelterId}`)
          .sort((a, b) => b.fetchedAt.localeCompare(a.fetchedAt))[0];

        if (dist > maxDistanceKm) continue;
        if (urgencyFilter !== 'All' && urgency !== urgencyFilter) continue;
        if (availabilityFilter === 'Has Shortage' && shortage <= 0) continue;
        if (availabilityFilter === 'Capacity Open' && s.residentsCount >= s.capacity) continue;

        results.push(
          sanitizePublicShelterView(
            s,
            dist,
            category,
            availableStock,
            requiredStock,
            shortage,
            urgency,
            weather?.temperatureC,
            weather?.conditionLabel
          )
        );
      }

      results.sort((a, b) => a.distanceKm - b.distanceKm);
      res.json({ shelters: results, origin });
    } catch (err) {
      res.status(500).json({ error: (err as Error).message });
    }
  });

  router.post('/public/weather/refresh', rateLimit(15, 60_000), async (_req, res) => {
    try {
      const weights = getColdScoreWeights();
      const shelters = dbStore
        .queryByEntityType<ShelterEntity>('SHELTER')
        .filter((s) => s.verifiedStatus === 'approved');
      const snapshots = await Promise.all(
        shelters.map((s) => getWeatherForShelter(s, weights.coldThresholdC, true))
      );
      res.json({ snapshots });
    } catch (err) {
      res.status(500).json({ error: (err as Error).message });
    }
  });

  // =========================================================================
  // AUTHENTICATION ROUTES
  // =========================================================================

  router.get('/auth/admin-status', (_req, res) => {
    const admins = dbStore.queryByGSI2<UserEntity>('ROLE#admin');
    res.json({
      hasAdmin: admins.length > 0,
      envPasscodeConfigured: Boolean(process.env.ADMIN_BOOTSTRAP_PASSCODE?.trim()),
    });
  });

  router.post('/auth/admin-bootstrap', rateLimit(10, 60_000), async (req, res) => {
    try {
      const email = sanitizeText(req.body.email, 120).toLowerCase();
      const fullName = sanitizeText(req.body.fullName || 'Platform Administrator', 100);
      const password = typeof req.body.password === 'string' ? req.body.password : '';
      const passcode = typeof req.body.passcode === 'string' ? req.body.passcode : '';

      if (!email || !email.includes('@')) {
        res.status(400).json({ error: 'Valid administrator email is required.' });
        return;
      }
      if (password.length < 8) {
        res.status(400).json({ error: 'Password must be at least 8 characters.' });
        return;
      }

      const envPasscode = process.env.ADMIN_BOOTSTRAP_PASSCODE?.trim();
      const existingAdmins = dbStore.queryByGSI2<UserEntity>('ROLE#admin');

      if (envPasscode) {
        if (passcode !== envPasscode) {
          res.status(403).json({ error: 'Invalid administrative bootstrap passcode.' });
          return;
        }
      } else if (existingAdmins.length > 0) {
        res.status(403).json({
          error: 'First-run admin setup is already locked. Please sign in with your admin credentials.',
        });
        return;
      }

      const existingEmail = dbStore.queryByGSI1<UserEntity>('ENTITY#USER', `EMAIL#${email}`)[0];
      if (existingEmail) {
        res.status(409).json({ error: 'An account with this email already exists.' });
        return;
      }

      const now = new Date().toISOString();
      const userId = `admin-${crypto.randomBytes(4).toString('hex')}`;
      const adminUser: UserEntity = {
        PK: `USER#${userId}`,
        SK: 'PROFILE',
        GSI1PK: 'ENTITY#USER',
        GSI1SK: `EMAIL#${email}`,
        GSI2PK: 'ROLE#admin',
        GSI2SK: userId,
        entityType: 'USER',
        version: 1,
        createdAt: now,
        updatedAt: now,
        userId,
        email,
        passwordHash: hashPassword(password),
        role: 'admin',
        status: 'active',
        fullName,
        phone: sanitizeText(req.body.phone || '+91-98110-12345', 30),
      };

      await dbStore.putItem(adminUser, { conditionMustNotExist: true });
      await recordAuditLog(userId, 'admin', 'ADMIN_BOOTSTRAP_CLAIMED', `USER#${userId}`, `Admin account initialized for ${email}`);

      const token = signAuthToken(adminUser);
      res.status(201).json({
        token,
        user: {
          userId: adminUser.userId,
          email: adminUser.email,
          role: adminUser.role,
          status: adminUser.status,
          fullName: adminUser.fullName,
        },
      });
    } catch (err) {
      res.status(500).json({ error: (err as Error).message });
    }
  });

  router.post('/auth/admin-reset', rateLimit(10, 60_000), async (req, res) => {
    try {
      const email = sanitizeText(req.body.email, 120).toLowerCase();
      const newPassword = typeof req.body.newPassword === 'string' ? req.body.newPassword : '';
      const passcode = typeof req.body.passcode === 'string' ? req.body.passcode : '';
      const envPasscode = process.env.ADMIN_BOOTSTRAP_PASSCODE?.trim();

      if (!envPasscode) {
        res.status(403).json({
          error:
            'Self-service admin reset requires ADMIN_BOOTSTRAP_PASSCODE to be configured in server environment secrets.',
        });
        return;
      }

      const passBuf = Buffer.from(passcode);
      const envBuf = Buffer.from(envPasscode);
      if (passBuf.length !== envBuf.length || !crypto.timingSafeEqual(passBuf, envBuf)) {
        res.status(403).json({ error: 'Invalid administrative bootstrap passcode.' });
        return;
      }

      if (!email || !email.includes('@')) {
        res.status(400).json({ error: 'Valid administrator email is required.' });
        return;
      }
      if (newPassword.length < 8) {
        res.status(400).json({ error: 'New password must be at least 8 characters.' });
        return;
      }

      const user = dbStore.queryByGSI1<UserEntity>('ENTITY#USER', `EMAIL#${email}`)[0];
      if (!user || user.role !== 'admin') {
        res.status(404).json({ error: 'Administrator account not found for that email.' });
        return;
      }

      const updated = await dbStore.updateItem<UserEntity>(user.PK, user.SK, user.version, (cur) => ({
        ...cur,
        passwordHash: hashPassword(newPassword),
      }));

      await recordAuditLog(
        updated.userId,
        'admin',
        'ADMIN_PASSWORD_RESET',
        updated.PK,
        `Administrator password reset via bootstrap passcode for ${email}`
      );

      const token = signAuthToken(updated);
      res.json({
        token,
        user: {
          userId: updated.userId,
          email: updated.email,
          role: updated.role,
          status: updated.status,
          fullName: updated.fullName,
        },
      });
    } catch (err) {
      res.status(500).json({ error: (err as Error).message });
    }
  });

  router.post('/auth/phone/send-otp', rateLimit(10, 60_000), async (req, res) => {
    try {
      const result = await issuePhoneOtp(req.body.phone);
      if (!result.ok) {
        res.status(result.status).json({
          error: result.error,
          retryAfterSeconds: result.retryAfterSeconds,
        });
        return;
      }
      res.json(result);
    } catch (err) {
      res.status(500).json({ error: (err as Error).message });
    }
  });

  router.post('/auth/phone/verify-otp', rateLimit(15, 60_000), async (req, res) => {
    try {
      const result = await verifyPhoneOtpCode(req.body.phone, req.body.otp);
      if (!result.ok) {
        res.status(result.status).json({ error: result.error });
        return;
      }
      res.json(result);
    } catch (err) {
      res.status(500).json({ error: (err as Error).message });
    }
  });

  router.post('/auth/register', rateLimit(15, 60_000), async (req, res) => {
    try {
      const role = sanitizeText(req.body.role, 20);
      if (role === 'admin') {
        res.status(403).json({ error: 'Public registration for admin role is prohibited.' });
        return;
      }
      if (!['donor', 'volunteer', 'shelter'].includes(role)) {
        res.status(400).json({ error: 'Invalid role selected.' });
        return;
      }

      const email = sanitizeText(req.body.email, 120).toLowerCase();
      const password = typeof req.body.password === 'string' ? req.body.password : '';
      const fullName = sanitizeText(req.body.fullName || req.body.contactName || req.body.shelterName, 120);
      const rawPhone = sanitizeText(req.body.phone, 30);

      if (!email || !email.includes('@')) {
        res.status(400).json({ error: 'Please provide a valid email address.' });
        return;
      }
      if (password.length < 8) {
        res.status(400).json({ error: 'Password must be at least 8 characters.' });
        return;
      }
      if (!fullName || !rawPhone) {
        res.status(400).json({ error: 'Full name and phone number are required.' });
        return;
      }

      const phoneValidation = normalizeAndValidatePhone(rawPhone);
      if (!phoneValidation.ok) {
        res.status(400).json({ error: phoneValidation.error });
        return;
      }

      const existing = dbStore.queryByGSI1<UserEntity>('ENTITY#USER', `EMAIL#${email}`)[0];
      if (existing) {
        res.status(409).json({ error: 'An account with this email is already registered.' });
        return;
      }

      const otpCheck = await consumePhoneVerificationToken(
        phoneValidation.normalized,
        req.body.phoneVerificationToken
      );
      if (!otpCheck.ok) {
        res.status(400).json({ error: otpCheck.error });
        return;
      }
      const phone = otpCheck.normalizedPhone;

      const now = new Date().toISOString();
      const userId = `user-${role}-${crypto.randomBytes(4).toString('hex')}`;
      const pinCode = sanitizeText(req.body.pinCode || '110001', 12);
      const coords = await resolveIndianCoords(
        pinCode,
        req.body.lat ? Number(req.body.lat) : undefined,
        req.body.lng ? Number(req.body.lng) : undefined
      );

      const accountStatus = role === 'donor' ? 'active' : 'pending';

      const user: UserEntity = {
        PK: `USER#${userId}`,
        SK: 'PROFILE',
        GSI1PK: 'ENTITY#USER',
        GSI1SK: `EMAIL#${email}`,
        GSI2PK: `ROLE#${role}`,
        GSI2SK: userId,
        entityType: 'USER',
        version: 1,
        createdAt: now,
        updatedAt: now,
        userId,
        email,
        passwordHash: hashPassword(password),
        role: role as UserEntity['role'],
        status: accountStatus,
        fullName,
        phone,
        phoneVerified: true,
      };

      const ops: TransactOperation[] = [{ type: 'put', item: user, conditionMustNotExist: true }];

      let matchedReferrer: DonorEntity | undefined;
      if (role === 'donor') {
        const donorId = `donor-${crypto.randomBytes(4).toString('hex')}`;
        const rawRef = sanitizeText(req.body.referralCode || '', 30).toUpperCase();
        if (rawRef) {
          matchedReferrer = dbStore
            .queryByEntityType<DonorEntity>('DONOR')
            .find((d) => (d.referralCode || '').toUpperCase() === rawRef);
        }

        const donor: DonorEntity = {
          PK: `DONOR#${donorId}`,
          SK: 'METADATA',
          GSI1PK: 'ENTITY#DONOR',
          GSI1SK: donorId,
          GSI2PK: `USER#${userId}`,
          GSI2SK: donorId,
          entityType: 'DONOR',
          version: 1,
          createdAt: now,
          updatedAt: now,
          donorId,
          userId,
          fullName,
          email,
          location: sanitizeText(req.body.location || 'New Delhi, India', 120),
          pinCode,
          lat: coords.lat,
          lng: coords.lng,
          preferredMethod:
            req.body.preferredMethod === 'Eligible pickup'
              ? 'Eligible pickup'
              : 'Drop-off at collection point',
          diamondBalance: 0,
          lifetimeDiamondsEarned: 0,
          totalDonationsVerified: 0,
          referralCode: `RR-${donorId.replace('donor-', '').toUpperCase()}`,
          referredByDonorId: matchedReferrer?.donorId,
          referralCount: 0,
        };
        ops.push({ type: 'put', item: donor, conditionMustNotExist: true });

        if (matchedReferrer) {
          ops.push({
            type: 'update',
            PK: matchedReferrer.PK,
            SK: matchedReferrer.SK,
            expectedVersion: matchedReferrer.version,
            updater: (cur) => {
              const ref = cur as DonorEntity;
              return {
                ...ref,
                referralCount: (ref.referralCount || 0) + 1,
              };
            },
          });
        }
      } else if (role === 'volunteer') {
        const volId = `vol-${crypto.randomBytes(4).toString('hex')}`;
        const validVehicles = ['Cargo Van', 'SUV', 'Hatchback', 'Sedan', 'E-Cargo Bike'];
        const vehicle = validVehicles.includes(req.body.transportation)
          ? req.body.transportation
          : 'Hatchback';
        const capMap: Record<string, number> = {
          'Cargo Van': 100,
          SUV: 55,
          Hatchback: 35,
          Sedan: 25,
          'E-Cargo Bike': 18,
        };
        const volunteer: VolunteerEntity = {
          PK: `VOLUNTEER#${volId}`,
          SK: 'METADATA',
          GSI1PK: 'ENTITY#VOLUNTEER',
          GSI1SK: `pending#${volId}`,
          GSI2PK: `USER#${userId}`,
          GSI2SK: volId,
          entityType: 'VOLUNTEER',
          version: 1,
          createdAt: now,
          updatedAt: now,
          volunteerId: volId,
          userId,
          fullName,
          email,
          location: sanitizeText(req.body.location || 'New Delhi, India', 120),
          pinCode,
          lat: coords.lat,
          lng: coords.lng,
          transportation: vehicle,
          capacityUnits: sanitizePositiveInt(req.body.capacityUnits, capMap[vehicle] || 35),
          deliveryRadiusKm: Math.max(5, sanitizePositiveInt(req.body.deliveryRadiusKm, 25)),
          availability: req.body.availability === 'Offline' ? 'Offline' : 'Available',
          approved: false,
          completedDeliveries: 0,
        };
        ops.push({ type: 'put', item: volunteer, conditionMustNotExist: true });
      } else if (role === 'shelter') {
        const shelterId = `shelter-${crypto.randomBytes(4).toString('hex')}`;
        const shelterName = sanitizeText(req.body.shelterName || fullName, 120);
        const capacity = Math.max(10, sanitizePositiveInt(req.body.capacity, 60));
        const residents = Math.min(capacity, sanitizePositiveInt(req.body.residentsCount, 40));
        const blanketsInv = sanitizePositiveInt(req.body.currentBlankets, 10);
        const jacketsInv = sanitizePositiveInt(req.body.currentJackets, 10);
        const clothingInv = sanitizePositiveInt(req.body.currentWinterClothing, 10);

        const shelter: ShelterEntity = {
          PK: `SHELTER#${shelterId}`,
          SK: 'METADATA',
          GSI1PK: 'ENTITY#SHELTER',
          GSI1SK: `pending#${shelterId}`,
          GSI2PK: `USER#${userId}`,
          GSI2SK: shelterId,
          entityType: 'SHELTER',
          version: 1,
          createdAt: now,
          updatedAt: now,
          shelterId,
          userId,
          name: shelterName,
          registrationNumber: sanitizeText(req.body.registrationNumber || 'REG-PENDING', 60),
          contactName: fullName,
          contactEmail: email,
          contactPhone: phone,
          address: sanitizeText(req.body.address || 'Address pending verification', 200),
          neighborhood: sanitizeText(req.body.neighborhood || req.body.location || 'Metro Area', 80),
          pinCode,
          lat: coords.lat,
          lng: coords.lng,
          publicVisibility: Boolean(req.body.publicVisibility),
          verifiedStatus: 'pending',
          capacity,
          residentsCount: residents,
          vulnerableCounts: {
            pregnantWomen: sanitizePositiveInt(req.body.pregnantWomen, 0),
            seniors: sanitizePositiveInt(req.body.seniors, 0),
            children: sanitizePositiveInt(req.body.children, 0),
            disabilities: sanitizePositiveInt(req.body.disabilities, 0),
          },
          verificationDocName: sanitizeText(req.body.verificationDocName || 'shelter_registration.pdf', 120),
        };
        ops.push({ type: 'put', item: shelter, conditionMustNotExist: true });

        const invSeeds: Array<[ResourceCategory, number]> = [
          ['Blankets', blanketsInv],
          ['Jackets', jacketsInv],
          ['Winter Clothing', clothingInv],
        ];
        for (const [cat, qty] of invSeeds) {
          const invItem: InventoryEntity = {
            PK: `INV#SHELTER#${shelterId}`,
            SK: `CAT#${cat}`,
            GSI1PK: 'ENTITY#INVENTORY',
            GSI1SK: `SHELTER#${shelterId}#${cat}`,
            entityType: 'INVENTORY',
            version: 1,
            createdAt: now,
            updatedAt: now,
            ownerType: 'SHELTER',
            ownerId: shelterId,
            category: cat,
            availableStock: qty,
            reservedStock: 0,
            lastReportedStock: qty,
            lastVerifiedAt: now,
          };
          ops.push({ type: 'put', item: invItem, conditionMustNotExist: true });
        }
      }

      await dbStore.transactWrite(ops);
      if (matchedReferrer) {
        await awardReferralMilestoneNotification(matchedReferrer);
      }
      await recordAuditLog(userId, user.role, 'USER_REGISTERED', `USER#${userId}`, `Registered ${role} account (${email})`);

      const token = signAuthToken(user);
      res.status(201).json({
        token,
        user: {
          userId: user.userId,
          email: user.email,
          role: user.role,
          status: user.status,
          fullName: user.fullName,
        },
        message:
          role === 'shelter'
            ? 'Shelter registration submitted. Your shelter awaits administrator verification before receiving allocations.'
            : role === 'volunteer'
            ? 'Volunteer registration submitted. An administrator will verify your account before you can claim delivery bundles.'
            : 'Donor account created successfully.',
      });
    } catch (err) {
      res.status(500).json({ error: (err as Error).message });
    }
  });

  router.post('/auth/login', rateLimit(20, 60_000), async (req, res) => {
    try {
      const email = sanitizeText(req.body.email, 120).toLowerCase();
      const password = typeof req.body.password === 'string' ? req.body.password : '';
      const expectedRole = sanitizeText(req.body.role || '', 20);

      if (!email || !password) {
        res.status(400).json({ error: 'Email and password are required.' });
        return;
      }

      const user = dbStore.queryByGSI1<UserEntity>('ENTITY#USER', `EMAIL#${email}`)[0];
      if (!user || !verifyPassword(password, user.passwordHash)) {
        res.status(401).json({ error: 'Invalid email or password.' });
        return;
      }

      if (expectedRole && user.role !== expectedRole) {
        res.status(403).json({
          error: `This account is registered under the ${user.role} role, not ${expectedRole}. Please use the ${user.role} login portal.`,
        });
        return;
      }

      if (user.status === 'rejected') {
        res.status(403).json({ error: 'This account has been rejected by an administrator.' });
        return;
      }

      const token = signAuthToken(user);
      res.json({
        token,
        user: {
          userId: user.userId,
          email: user.email,
          role: user.role,
          status: user.status,
          fullName: user.fullName,
        },
      });
    } catch (err) {
      res.status(500).json({ error: (err as Error).message });
    }
  });

  router.get('/auth/me', requireAuth, (req: AuthenticatedRequest, res) => {
    const user = dbStore.getItem<UserEntity>(`USER#${req.user!.userId}`, 'PROFILE');
    if (!user) {
      res.status(404).json({ error: 'User not found.' });
      return;
    }
    res.json({
      user: {
        userId: user.userId,
        email: user.email,
        role: user.role,
        status: user.status,
        fullName: user.fullName,
        phone: user.phone,
        phoneVerified: Boolean(user.phoneVerified),
      },
    });
  });

  router.post('/notifications/read', requireAuth, async (req: AuthenticatedRequest, res) => {
    const notifs = dbStore.queryByPKPrefix<NotificationEntity>(`NOTIF#${req.user!.userId}`);
    for (const n of notifs) {
      if (!n.read) {
        await dbStore.updateItem<NotificationEntity>(n.PK, n.SK, n.version, (cur) => ({
          ...cur,
          read: true,
        }));
      }
    }
    res.json({ ok: true });
  });

  // =========================================================================
  // DONOR ROUTES
  // =========================================================================

  router.get('/donor/dashboard', requireAuth, requireRole('donor'), async (req: AuthenticatedRequest, res) => {
    const donor = dbStore.queryByGSI2<DonorEntity>(`USER#${req.user!.userId}`)[0];
    if (!donor) {
      res.status(404).json({ error: 'Donor profile not found.' });
      return;
    }

    const donations = dbStore
      .queryByGSI2<DonationEntity>(`DONOR#${donor.donorId}`)
      .filter((d) => d.entityType === 'DONATION')
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt));

    const collectionPoints = dbStore
      .queryByEntityType<CollectionPointEntity>('COLLECTION_POINT')
      .map((cp) => ({
        ...computeCollectionPointStockSummary(cp),
        distanceKm: haversineDistanceKm(donor.lat, donor.lng, cp.lat, cp.lng),
      }))
      .sort((a, b) => a.distanceKm - b.distanceKm);

    const shelters = dbStore
      .queryByEntityType<ShelterEntity>('SHELTER')
      .filter((s) => s.verifiedStatus === 'approved');
    const requests = dbStore.queryByEntityType<ResourceRequestEntity>('RESOURCE_REQUEST');

    const nearbyShelters = shelters
      .map((s) => {
        const inv = dbStore.getItem<InventoryEntity>(`INV#SHELTER#${s.shelterId}`, 'CAT#Blankets');
        const reqItem = requests.find(
          (r) => r.shelterId === s.shelterId && r.category === 'Blankets' && r.validityStatus === 'approved'
        );
        const avail = inv?.availableStock ?? 0;
        const reqQty = reqItem?.requestedQty ?? s.residentsCount;
        const shortage = reqItem ? Math.max(0, reqItem.actualShortage - reqItem.fulfilledQty) : Math.max(0, reqQty - avail);
        const dist = haversineDistanceKm(donor.lat, donor.lng, s.lat, s.lng);
        return sanitizePublicShelterView(
          s,
          dist,
          'Blankets',
          avail,
          reqQty,
          shortage,
          reqItem?.urgencyLevel || 'Moderate'
        );
      })
      .sort((a, b) => a.distanceKm - b.distanceKm);

    const rewardTransactions = dbStore
      .queryByGSI2<RewardTransactionEntity>(`DONOR#${donor.donorId}`)
      .filter((t) => t.entityType === 'REWARD_TRANSACTION')
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt));

    const redemptions = dbStore
      .queryByGSI2<RewardRedemptionEntity>(`DONOR#${donor.donorId}`)
      .filter((r) => r.entityType === 'REWARD_REDEMPTION')
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt));

    const notifications = dbStore
      .queryByPKPrefix<NotificationEntity>(`NOTIF#${req.user!.userId}`)
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt));

    res.json({
      donor,
      donations,
      collectionPoints,
      nearbyShelters,
      milestones: getRewardMilestones(),
      rewardTransactions,
      redemptions,
      notifications,
    });
  });

  router.post('/donor/donations', requireAuth, requireRole('donor'), rateLimit(15, 60_000), async (req: AuthenticatedRequest, res) => {
    try {
      const donor = dbStore.queryByGSI2<DonorEntity>(`USER#${req.user!.userId}`)[0];
      if (!donor) {
        res.status(404).json({ error: 'Donor profile not found.' });
        return;
      }

      const category = sanitizeText(req.body.category, 40) as ResourceCategory;
      const quantity = sanitizePositiveInt(req.body.quantity, 0);
      const condition = sanitizeText(req.body.condition, 20);
      const collectionMethod = sanitizeText(req.body.collectionMethod, 40);
      const collectionPointId = sanitizeText(req.body.collectionPointId, 40);
      const pickupAddress = sanitizeText(req.body.pickupAddress || donor.location, 200);

      if (!VALID_CATEGORIES.includes(category)) {
        res.status(400).json({ error: 'Invalid resource category.' });
        return;
      }
      if (quantity < 1 || quantity > 2000) {
        res.status(400).json({ error: 'Quantity must be between 1 and 2,000 units.' });
        return;
      }
      if (!['New', 'Good', 'Usable'].includes(condition)) {
        res.status(400).json({ error: 'Invalid item condition.' });
        return;
      }
      if (!['Drop-off at collection point', 'Eligible pickup'].includes(collectionMethod)) {
        res.status(400).json({ error: 'Invalid collection method.' });
        return;
      }

      const cp = dbStore.getItem<CollectionPointEntity>(`CP#${collectionPointId}`, 'METADATA');
      if (!cp) {
        res.status(400).json({ error: 'Please select a valid collection point.' });
        return;
      }

      // Duplicate donation guard (same donor + category + qty + CP within 2 minutes)
      const twoMinutesAgo = Date.now() - 120_000;
      const recent = dbStore
        .queryByGSI2<DonationEntity>(`DONOR#${donor.donorId}`)
        .filter((d) => d.entityType === 'DONATION' && d.status !== 'Cancelled');
      const dup = recent.find(
        (d) =>
          d.category === category &&
          d.quantity === quantity &&
          d.collectionPointId === collectionPointId &&
          new Date(d.createdAt).getTime() > twoMinutesAgo
      );
      if (dup) {
        res.status(409).json({
          error: `Duplicate donation detected (${dup.donationId}). Please wait before submitting an identical bundle.`,
        });
        return;
      }

      const now = new Date().toISOString();
      const donationId = `DON-2026-${crypto.randomBytes(2).toString('hex').toUpperCase()}${Math.floor(10 + Math.random() * 89)}`;
      const initialStatus =
        collectionMethod === 'Eligible pickup' ? 'Awaiting collection' : 'Registered';

      const donation: DonationEntity = {
        PK: `DONATION#${donationId}`,
        SK: 'METADATA',
        GSI1PK: 'ENTITY#DONATION',
        GSI1SK: `${initialStatus}#${category}`,
        GSI2PK: `DONOR#${donor.donorId}`,
        GSI2SK: donationId,
        entityType: 'DONATION',
        version: 1,
        createdAt: now,
        updatedAt: now,
        donationId,
        donorId: donor.donorId,
        donorName: donor.fullName,
        category,
        quantity,
        allocatedQuantity: 0,
        remainingQuantity: quantity,
        condition: condition as DonationEntity['condition'],
        collectionMethod: collectionMethod as DonationEntity['collectionMethod'],
        collectionPointId: cp.collectionPointId,
        collectionPointName: cp.name,
        pickupAddress: collectionMethod === 'Eligible pickup' ? pickupAddress : undefined,
        status: initialStatus,
        duplicateFingerprint: `${donor.donorId}:${category}:${quantity}:${cp.collectionPointId}:${Math.floor(Date.now() / 120000)}`,
        statusHistory: [
          {
            status: initialStatus,
            timestamp: now,
            note:
              collectionMethod === 'Eligible pickup'
                ? `Pickup requested from ${pickupAddress} routed via ${cp.name}.`
                : `Registered for drop-off at ${cp.name}.`,
          },
        ],
      };

      await dbStore.putItem(donation, { conditionMustNotExist: true });
      await createNotification(
        req.user!.userId,
        'Donation Registered',
        `Donation ${donationId} (${quantity} ${category}) registered for ${cp.name}. Diamonds are credited once shelter receipt is verified.`,
        'donation'
      );
      await recordAuditLog(
        req.user!.userId,
        'donor',
        'DONATION_REGISTERED',
        donation.PK,
        `${quantity} ${category} (${condition}) registered via ${collectionMethod}`
      );

      res.status(201).json({ donation });
    } catch (err) {
      res.status(500).json({ error: (err as Error).message });
    }
  });

  router.post('/donor/donations/:donationId/cancel', requireAuth, requireRole('donor'), async (req: AuthenticatedRequest, res) => {
    try {
      const donor = dbStore.queryByGSI2<DonorEntity>(`USER#${req.user!.userId}`)[0];
      const donation = dbStore.getItem<DonationEntity>(`DONATION#${req.params.donationId}`, 'METADATA');
      if (!donor || !donation || donation.donorId !== donor.donorId) {
        res.status(404).json({ error: 'Donation not found.' });
        return;
      }
      if (!['Registered', 'Awaiting collection'].includes(donation.status)) {
        res.status(400).json({
          error: 'Only donations not yet checked into collection point inventory can be cancelled by the donor.',
        });
        return;
      }

      const now = new Date().toISOString();
      const updated = await dbStore.updateItem<DonationEntity>(
        donation.PK,
        donation.SK,
        donation.version,
        (cur) => ({
          ...cur,
          status: 'Cancelled',
          remainingQuantity: 0,
          GSI1SK: `Cancelled#${cur.category}`,
          statusHistory: [
            ...cur.statusHistory,
            { status: 'Cancelled', timestamp: now, note: 'Cancelled by donor prior to collection check-in.' },
          ],
        })
      );

      await recordAuditLog(req.user!.userId, 'donor', 'DONATION_CANCELLED', donation.PK, `Cancelled ${donation.donationId}`);
      res.json({ donation: updated });
    } catch (err) {
      res.status(500).json({ error: (err as Error).message });
    }
  });

  router.post('/donor/rewards/redeem', requireAuth, requireRole('donor'), async (req: AuthenticatedRequest, res) => {
    try {
      const donor = dbStore.queryByGSI2<DonorEntity>(`USER#${req.user!.userId}`)[0];
      if (!donor) {
        res.status(404).json({ error: 'Donor profile not found.' });
        return;
      }
      const milestoneId = sanitizeText(req.body.milestoneId, 60);
      const milestone = getRewardMilestones().find((m) => m.id === milestoneId && m.active);
      if (!milestone) {
        res.status(404).json({ error: 'Reward milestone not found or inactive.' });
        return;
      }
      if (donor.diamondBalance < milestone.diamondsRequired) {
        res.status(400).json({
          error: `Insufficient diamonds. Need ${milestone.diamondsRequired}, current balance is ${donor.diamondBalance}.`,
        });
        return;
      }

      const now = new Date().toISOString();
      const redemptionId = `RED-${crypto.randomBytes(3).toString('hex').toUpperCase()}`;
      const txId = `RTX-${crypto.randomBytes(3).toString('hex').toUpperCase()}`;
      const voucherCode = `RR-${milestone.level}X-${crypto.randomBytes(2).toString('hex').toUpperCase()}`;

      const redemption: RewardRedemptionEntity = {
        PK: `REDEEM#${redemptionId}`,
        SK: `DONOR#${donor.donorId}`,
        GSI1PK: 'ENTITY#REWARD_REDEMPTION',
        GSI1SK: donor.donorId,
        GSI2PK: `DONOR#${donor.donorId}`,
        GSI2SK: redemptionId,
        entityType: 'REWARD_REDEMPTION',
        version: 1,
        createdAt: now,
        updatedAt: now,
        redemptionId,
        donorId: donor.donorId,
        milestoneId: milestone.id,
        milestoneTitle: milestone.title,
        diamondsSpent: milestone.diamondsRequired,
        voucherCode,
        status: 'issued',
      };

      const tx: RewardTransactionEntity = {
        PK: `REWARD_TX#${txId}`,
        SK: `DONOR#${donor.donorId}`,
        GSI1PK: 'ENTITY#REWARD_TRANSACTION',
        GSI1SK: donor.donorId,
        GSI2PK: `DONOR#${donor.donorId}`,
        GSI2SK: txId,
        entityType: 'REWARD_TRANSACTION',
        version: 1,
        createdAt: now,
        updatedAt: now,
        transactionId: txId,
        donorId: donor.donorId,
        diamonds: -milestone.diamondsRequired,
        type: 'redeemed',
        description: `Redeemed Level ${milestone.level}: ${milestone.title} (${voucherCode})`,
      };

      await dbStore.transactWrite([
        {
          type: 'update',
          PK: donor.PK,
          SK: donor.SK,
          expectedVersion: donor.version,
          updater: (cur) => {
            const d = cur as DonorEntity;
            if (d.diamondBalance < milestone.diamondsRequired) {
              throw new Error('Insufficient diamond balance.');
            }
            return {
              ...d,
              diamondBalance: d.diamondBalance - milestone.diamondsRequired,
            };
          },
        },
        { type: 'put', item: redemption, conditionMustNotExist: true },
        { type: 'put', item: tx, conditionMustNotExist: true },
      ]);

      await recordAuditLog(req.user!.userId, 'donor', 'REWARD_REDEEMED', redemption.PK, `${milestone.title} (${voucherCode})`);
      res.status(201).json({ redemption });
    } catch (err) {
      res.status(500).json({ error: (err as Error).message });
    }
  });

  // =========================================================================
  // VOLUNTEER ROUTES
  // =========================================================================

  router.get('/volunteer/dashboard', requireAuth, requireRole('volunteer'), (req: AuthenticatedRequest, res) => {
    const volunteer = dbStore.queryByGSI2<VolunteerEntity>(`USER#${req.user!.userId}`)[0];
    if (!volunteer) {
      res.status(404).json({ error: 'Volunteer profile not found.' });
      return;
    }

    const cps = dbStore.queryByEntityType<CollectionPointEntity>('COLLECTION_POINT');
    const shelters = dbStore.queryByEntityType<ShelterEntity>('SHELTER');

    const availableAllocations = dbStore
      .queryByEntityType<AllocationEntity>('ALLOCATION')
      .filter((a) => a.status === 'approved')
      .map((a) => {
        const cp = cps.find((c) => c.collectionPointId === a.collectionPointId);
        const sh = shelters.find((s) => s.shelterId === a.shelterId);
        const distToCp = cp ? haversineDistanceKm(volunteer.lat, volunteer.lng, cp.lat, cp.lng) : 5;
        const routeDist = cp && sh ? haversineDistanceKm(cp.lat, cp.lng, sh.lat, sh.lng) : a.distanceKm;
        const totalDist = Number((distToCp + routeDist).toFixed(1));
        const withinRadius = totalDist <= volunteer.deliveryRadiusKm;
        const withinCapacity = a.quantity <= volunteer.capacityUnits;
        return {
          ...a,
          collectionPointAddress: cp?.address || '',
          shelterAddress: sh?.address || '',
          pickupDistanceKm: distToCp,
          routeDistanceKm: routeDist,
          totalDistanceKm: totalDist,
          estimatedMinutes: estimateDeliveryMinutes(totalDist),
          eligible: volunteer.approved && withinRadius && withinCapacity && volunteer.availability === 'Available',
          ineligibleReason: !volunteer.approved
            ? 'Pending admin approval'
            : volunteer.availability !== 'Available'
            ? `Status is ${volunteer.availability}`
            : !withinCapacity
            ? `Bundle (${a.quantity}) exceeds vehicle capacity (${volunteer.capacityUnits})`
            : !withinRadius
            ? `Route (${totalDist} km) exceeds radius (${volunteer.deliveryRadiusKm} km)`
            : undefined,
        };
      });

    const myAssignments = dbStore
      .queryByGSI2<VolunteerAssignmentEntity>(`VOLUNTEER#${volunteer.volunteerId}`)
      .filter((a) => a.entityType === 'VOLUNTEER_ASSIGNMENT')
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt));

    const nearbyCollectionPoints = cps
      .map((cp) => ({
        ...computeCollectionPointStockSummary(cp),
        distanceKm: haversineDistanceKm(volunteer.lat, volunteer.lng, cp.lat, cp.lng),
      }))
      .sort((a, b) => a.distanceKm - b.distanceKm);

    const nearbyShelters = shelters
      .filter((s) => s.verifiedStatus === 'approved')
      .map((s) => ({
        shelterId: s.shelterId,
        name: s.name,
        neighborhood: s.neighborhood,
        address: s.publicVisibility ? s.address : `${s.neighborhood} (Address shared on assignment)`,
        lat: s.publicVisibility ? s.lat : Number(s.lat.toFixed(2)),
        lng: s.publicVisibility ? s.lng : Number(s.lng.toFixed(2)),
        distanceKm: haversineDistanceKm(volunteer.lat, volunteer.lng, s.lat, s.lng),
      }))
      .sort((a, b) => a.distanceKm - b.distanceKm);

    const notifications = dbStore
      .queryByPKPrefix<NotificationEntity>(`NOTIF#${req.user!.userId}`)
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt));

    res.json({
      volunteer,
      availableAllocations,
      myAssignments,
      nearbyCollectionPoints,
      nearbyShelters,
      notifications,
    });
  });

  router.patch('/volunteer/availability', requireAuth, requireRole('volunteer'), async (req: AuthenticatedRequest, res) => {
    try {
      const volunteer = dbStore.queryByGSI2<VolunteerEntity>(`USER#${req.user!.userId}`)[0];
      if (!volunteer) {
        res.status(404).json({ error: 'Volunteer profile not found.' });
        return;
      }
      const nextAvail = req.body.availability;
      if (!['Available', 'Offline'].includes(nextAvail)) {
        res.status(400).json({ error: 'Availability must be Available or Offline.' });
        return;
      }
      const updated = await dbStore.updateItem<VolunteerEntity>(
        volunteer.PK,
        volunteer.SK,
        volunteer.version,
        (cur) => ({
          ...cur,
          availability: nextAvail,
        })
      );
      res.json({ volunteer: updated });
    } catch (err) {
      res.status(500).json({ error: (err as Error).message });
    }
  });

  // Atomic volunteer reservation preventing two volunteers from claiming the same allocation
  router.post('/volunteer/assignments/:allocationId/claim', requireAuth, requireRole('volunteer'), async (req: AuthenticatedRequest, res) => {
    try {
      const volunteer = dbStore.queryByGSI2<VolunteerEntity>(`USER#${req.user!.userId}`)[0];
      if (!volunteer) {
        res.status(404).json({ error: 'Volunteer profile not found.' });
        return;
      }
      if (!volunteer.approved) {
        res.status(403).json({ error: 'Your volunteer account is awaiting administrator approval.' });
        return;
      }

      const allocation = dbStore.getItem<AllocationEntity>(`ALLOC#${req.params.allocationId}`, 'METADATA');
      if (!allocation) {
        res.status(404).json({ error: 'Allocation not found.' });
        return;
      }
      if (allocation.status !== 'approved') {
        res.status(409).json({ error: 'This delivery bundle has already been reserved by another volunteer.' });
        return;
      }
      if (allocation.quantity > volunteer.capacityUnits) {
        res.status(400).json({
          error: `Bundle quantity (${allocation.quantity}) exceeds your vehicle capacity (${volunteer.capacityUnits}).`,
        });
        return;
      }

      const cp = dbStore.getItem<CollectionPointEntity>(`CP#${allocation.collectionPointId}`, 'METADATA');
      const shelter = dbStore.getItem<ShelterEntity>(`SHELTER#${allocation.shelterId}`, 'METADATA');
      const donation = dbStore.getItem<DonationEntity>(`DONATION#${allocation.donationId}`, 'METADATA');

      if (!cp || !shelter) {
        res.status(404).json({ error: 'Related collection hub or shelter missing.' });
        return;
      }

      const now = new Date().toISOString();
      const assignmentId = `ASN-${crypto.randomBytes(3).toString('hex').toUpperCase()}`;
      const routeDist = haversineDistanceKm(cp.lat, cp.lng, shelter.lat, shelter.lng);
      const estMinutes = estimateDeliveryMinutes(routeDist);

      const assignment: VolunteerAssignmentEntity = {
        PK: `ASSIGN#${assignmentId}`,
        SK: `ALLOC#${allocation.allocationId}`,
        GSI1PK: 'ENTITY#VOLUNTEER_ASSIGNMENT',
        GSI1SK: `reserved#${volunteer.volunteerId}`,
        GSI2PK: `VOLUNTEER#${volunteer.volunteerId}`,
        GSI2SK: assignmentId,
        entityType: 'VOLUNTEER_ASSIGNMENT',
        version: 1,
        createdAt: now,
        updatedAt: now,
        assignmentId,
        allocationId: allocation.allocationId,
        donationId: allocation.donationId,
        volunteerId: volunteer.volunteerId,
        volunteerName: volunteer.fullName,
        collectionPointId: cp.collectionPointId,
        collectionPointName: cp.name,
        collectionPointAddress: cp.address,
        shelterId: shelter.shelterId,
        shelterName: shelter.name,
        shelterAddress: shelter.address,
        category: allocation.category,
        quantity: allocation.quantity,
        distanceKm: routeDist,
        estimatedMinutes: estMinutes,
        status: 'reserved',
        reservedAt: now,
      };

      // Conditional lock record ensures atomic exclusivity in DynamoDB
      const lockRecord = {
        PK: `LOCK#ALLOC#${allocation.allocationId}`,
        SK: 'RESERVATION',
        entityType: 'ALLOCATION_LOCK',
        version: 1,
        createdAt: now,
        updatedAt: now,
        assignmentId,
        volunteerId: volunteer.volunteerId,
      };

      const claimOps: TransactOperation[] = [
        { type: 'put', item: lockRecord, conditionMustNotExist: true },
        {
          type: 'update',
          PK: allocation.PK,
          SK: allocation.SK,
          expectedVersion: allocation.version,
          updater: (cur) => {
            const a = cur as AllocationEntity;
            if (a.status !== 'approved') throw new Error('Allocation already claimed.');
            return { ...a, status: 'reserved', GSI1SK: `reserved#${a.shelterId}` };
          },
        },
        {
          type: 'update',
          PK: volunteer.PK,
          SK: volunteer.SK,
          expectedVersion: volunteer.version,
          updater: (cur) => ({ ...cur, availability: 'On Delivery' }),
        },
        { type: 'put', item: assignment, conditionMustNotExist: true },
      ];

      if (donation) {
        claimOps.push({
          type: 'update',
          PK: donation.PK,
          SK: donation.SK,
          expectedVersion: donation.version,
          updater: (cur) => {
            const d = cur as DonationEntity;
            return {
              ...d,
              status: 'Volunteer assigned',
              GSI1SK: `Volunteer assigned#${d.category}`,
              statusHistory: [
                ...d.statusHistory,
                {
                  status: 'Volunteer assigned',
                  timestamp: now,
                  note: `Reserved by volunteer ${volunteer.fullName} (${volunteer.transportation}).`,
                },
              ],
            };
          },
        });
      }

      await dbStore.transactWrite(claimOps);

      const donor = donation
        ? dbStore.getItem<DonorEntity>(`DONOR#${donation.donorId}`, 'METADATA')
        : undefined;
      if (donor) {
        await createNotification(
          donor.userId,
          'Volunteer Assigned',
          `${volunteer.fullName} claimed delivery of your ${allocation.quantity} ${allocation.category} to ${shelter.name}.`,
          'delivery'
        );
      }
      await recordAuditLog(req.user!.userId, 'volunteer', 'ALLOCATION_RESERVED', assignment.PK, `Reserved ${allocation.allocationId} (${allocation.quantity} ${allocation.category})`);

      res.status(201).json({ assignment });
    } catch (err) {
      const msg = (err as Error).message;
      res.status(msg.includes('ConditionalCheckFailed') || msg.includes('TransactionCanceled') ? 409 : 500).json({
        error: msg.includes('ConditionalCheckFailed') || msg.includes('TransactionCanceled')
          ? 'Another volunteer just claimed this delivery bundle.'
          : msg,
      });
    }
  });

  router.post('/volunteer/assignments/:assignmentId/pickup', requireAuth, requireRole('volunteer'), async (req: AuthenticatedRequest, res) => {
    try {
      const volunteer = dbStore.queryByGSI2<VolunteerEntity>(`USER#${req.user!.userId}`)[0];
      const assignment = dbStore
        .queryByPKPrefix<VolunteerAssignmentEntity>(`ASSIGN#${req.params.assignmentId}`)[0];
      if (!volunteer || !assignment || assignment.volunteerId !== volunteer.volunteerId) {
        res.status(404).json({ error: 'Assignment not found.' });
        return;
      }
      if (assignment.status !== 'reserved') {
        res.status(400).json({ error: 'Assignment must be in reserved status to confirm pickup.' });
        return;
      }

      const allocation = dbStore.getItem<AllocationEntity>(`ALLOC#${assignment.allocationId}`, 'METADATA')!;
      const donation = dbStore.getItem<DonationEntity>(`DONATION#${assignment.donationId}`, 'METADATA');
      const cpInv = dbStore.getItem<InventoryEntity>(
        `INV#COLLECTION_POINT#${assignment.collectionPointId}`,
        `CAT#${assignment.category}`
      );
      const now = new Date().toISOString();

      const ops: Parameters<typeof dbStore.transactWrite>[0] = [
        {
          type: 'update',
          PK: assignment.PK,
          SK: assignment.SK,
          expectedVersion: assignment.version,
          updater: (cur) => ({
            ...cur,
            status: 'picked_up',
            pickedUpAt: now,
            GSI1SK: `picked_up#${volunteer.volunteerId}`,
          }),
        },
        {
          type: 'update',
          PK: allocation.PK,
          SK: allocation.SK,
          expectedVersion: allocation.version,
          updater: (cur) => ({ ...cur, status: 'in_transit', GSI1SK: `in_transit#${allocation.shelterId}` }),
        },
      ];

      if (donation) {
        ops.push({
          type: 'update',
          PK: donation.PK,
          SK: donation.SK,
          expectedVersion: donation.version,
          updater: (cur) => {
            const d = cur as DonationEntity;
            return {
              ...d,
              status: 'In transit',
              GSI1SK: `In transit#${d.category}`,
              statusHistory: [
                ...d.statusHistory,
                {
                  status: 'In transit',
                  timestamp: now,
                  note: `Picked up from ${assignment.collectionPointName}; en route to ${assignment.shelterName}.`,
                },
              ],
            };
          },
        });
      }

      if (cpInv) {
        ops.push({
          type: 'update',
          PK: cpInv.PK,
          SK: cpInv.SK,
          expectedVersion: cpInv.version,
          updater: (cur) => {
            const inv = cur as InventoryEntity;
            return {
              ...inv,
              reservedStock: Math.max(0, inv.reservedStock - assignment.quantity),
            };
          },
        });
      }

      await dbStore.transactWrite(ops);
      await recordAuditLog(req.user!.userId, 'volunteer', 'BUNDLE_PICKED_UP', assignment.PK, `Picked up ${assignment.quantity} ${assignment.category}`);
      res.json({ ok: true });
    } catch (err) {
      res.status(500).json({ error: (err as Error).message });
    }
  });

  router.post('/volunteer/assignments/:assignmentId/deliver', requireAuth, requireRole('volunteer'), async (req: AuthenticatedRequest, res) => {
    try {
      const volunteer = dbStore.queryByGSI2<VolunteerEntity>(`USER#${req.user!.userId}`)[0];
      const assignment = dbStore
        .queryByPKPrefix<VolunteerAssignmentEntity>(`ASSIGN#${req.params.assignmentId}`)[0];
      if (!volunteer || !assignment || assignment.volunteerId !== volunteer.volunteerId) {
        res.status(404).json({ error: 'Assignment not found.' });
        return;
      }
      if (assignment.status !== 'picked_up') {
        res.status(400).json({ error: 'Confirm pickup from collection point before marking delivery.' });
        return;
      }

      const deliveredQty = sanitizePositiveInt(req.body.deliveredQty, assignment.quantity);
      const allocation = dbStore.getItem<AllocationEntity>(`ALLOC#${assignment.allocationId}`, 'METADATA')!;
      const donation = dbStore.getItem<DonationEntity>(`DONATION#${assignment.donationId}`, 'METADATA');
      const shelter = dbStore.getItem<ShelterEntity>(`SHELTER#${assignment.shelterId}`, 'METADATA')!;
      const now = new Date().toISOString();
      const deliveryId = `DEL-${crypto.randomBytes(3).toString('hex').toUpperCase()}`;

      const delivery: DeliveryEntity = {
        PK: `DELIVERY#${deliveryId}`,
        SK: 'METADATA',
        GSI1PK: 'ENTITY#DELIVERY',
        GSI1SK: `awaiting_shelter#${shelter.shelterId}`,
        GSI2PK: `SHELTER#${shelter.shelterId}`,
        GSI2SK: deliveryId,
        entityType: 'DELIVERY',
        version: 1,
        createdAt: now,
        updatedAt: now,
        deliveryId,
        assignmentId: assignment.assignmentId,
        allocationId: allocation.allocationId,
        donationId: assignment.donationId,
        shelterId: shelter.shelterId,
        shelterName: shelter.name,
        volunteerId: volunteer.volunteerId,
        volunteerName: volunteer.fullName,
        category: assignment.category,
        dispatchedQty: assignment.quantity,
        volunteerConfirmedQty: deliveredQty,
        volunteerConfirmedAt: now,
        disputeStatus: 'none',
      };

      const deliverOps: TransactOperation[] = [
        {
          type: 'update',
          PK: assignment.PK,
          SK: assignment.SK,
          expectedVersion: assignment.version,
          updater: (cur) => ({
            ...cur,
            status: 'delivered_by_volunteer',
            deliveredAt: now,
            GSI1SK: `delivered_by_volunteer#${volunteer.volunteerId}`,
          }),
        },
        {
          type: 'update',
          PK: allocation.PK,
          SK: allocation.SK,
          expectedVersion: allocation.version,
          updater: (cur) => ({ ...cur, status: 'delivered', GSI1SK: `delivered#${shelter.shelterId}` }),
        },
        {
          type: 'update',
          PK: volunteer.PK,
          SK: volunteer.SK,
          expectedVersion: volunteer.version,
          updater: (cur) => ({
            ...cur,
            availability: 'Available',
            completedDeliveries: (cur as VolunteerEntity).completedDeliveries + 1,
          }),
        },
        { type: 'put', item: delivery, conditionMustNotExist: true },
      ];

      if (donation) {
        deliverOps.push({
          type: 'update',
          PK: donation.PK,
          SK: donation.SK,
          expectedVersion: donation.version,
          updater: (cur) => {
            const d = cur as DonationEntity;
            return {
              ...d,
              status: 'Delivered',
              GSI1SK: `Delivered#${d.category}`,
              statusHistory: [
                ...d.statusHistory,
                {
                  status: 'Delivered',
                  timestamp: now,
                  note: `Volunteer confirmed drop-off of ${deliveredQty} ${assignment.category} at ${shelter.name}. Awaiting shelter receipt verification.`,
                },
              ],
            };
          },
        });
      }

      await dbStore.transactWrite(deliverOps);

      await createNotification(
        shelter.userId,
        'Incoming Delivery Ready for Receipt Confirmation',
        `Volunteer ${volunteer.fullName} dropped off ${deliveredQty} ${assignment.category}. Please verify quantity in your Shelter Dashboard.`,
        'delivery'
      );
      await recordAuditLog(req.user!.userId, 'volunteer', 'DELIVERY_DROPPED_OFF', delivery.PK, `Dropped off ${deliveredQty} ${assignment.category} at ${shelter.name}`);

      res.status(201).json({ delivery });
    } catch (err) {
      res.status(500).json({ error: (err as Error).message });
    }
  });

  router.post('/volunteer/assignments/:assignmentId/cancel', requireAuth, requireRole('volunteer'), async (req: AuthenticatedRequest, res) => {
    try {
      const volunteer = dbStore.queryByGSI2<VolunteerEntity>(`USER#${req.user!.userId}`)[0];
      const assignment = dbStore
        .queryByPKPrefix<VolunteerAssignmentEntity>(`ASSIGN#${req.params.assignmentId}`)[0];
      if (!volunteer || !assignment || assignment.volunteerId !== volunteer.volunteerId) {
        res.status(404).json({ error: 'Assignment not found.' });
        return;
      }
      if (assignment.status !== 'reserved') {
        res.status(400).json({ error: 'Only uncollected reserved assignments can be cancelled safely.' });
        return;
      }

      const allocation = dbStore.getItem<AllocationEntity>(`ALLOC#${assignment.allocationId}`, 'METADATA')!;
      const donation = dbStore.getItem<DonationEntity>(`DONATION#${assignment.donationId}`, 'METADATA');
      const now = new Date().toISOString();

      const cancelOps: TransactOperation[] = [
        { type: 'delete', PK: `LOCK#ALLOC#${allocation.allocationId}`, SK: 'RESERVATION' },
        {
          type: 'update',
          PK: assignment.PK,
          SK: assignment.SK,
          expectedVersion: assignment.version,
          updater: (cur) => ({ ...cur, status: 'cancelled', GSI1SK: `cancelled#${volunteer.volunteerId}` }),
        },
        {
          type: 'update',
          PK: allocation.PK,
          SK: allocation.SK,
          expectedVersion: allocation.version,
          updater: (cur) => ({ ...cur, status: 'approved', GSI1SK: `approved#${allocation.shelterId}` }),
        },
        {
          type: 'update',
          PK: volunteer.PK,
          SK: volunteer.SK,
          expectedVersion: volunteer.version,
          updater: (cur) => ({ ...cur, availability: 'Available' }),
        },
      ];

      if (donation) {
        cancelOps.push({
          type: 'update',
          PK: donation.PK,
          SK: donation.SK,
          expectedVersion: donation.version,
          updater: (cur) => {
            const d = cur as DonationEntity;
            return {
              ...d,
              status: 'Allocated',
              GSI1SK: `Allocated#${d.category}`,
              statusHistory: [
                ...d.statusHistory,
                {
                  status: 'Allocated',
                  timestamp: now,
                  note: 'Volunteer released reservation; bundle returned to available assignment pool.',
                },
              ],
            };
          },
        });
      }

      await dbStore.transactWrite(cancelOps);

      await recordAuditLog(req.user!.userId, 'volunteer', 'ASSIGNMENT_RELEASED', assignment.PK, `Released reservation for ${allocation.allocationId}`);
      res.json({ ok: true });
    } catch (err) {
      res.status(500).json({ error: (err as Error).message });
    }
  });

  // =========================================================================
  // SHELTER ROUTES
  // =========================================================================

  router.get('/shelter/dashboard', requireAuth, requireRole('shelter'), async (req: AuthenticatedRequest, res) => {
    const shelter = dbStore.queryByGSI2<ShelterEntity>(`USER#${req.user!.userId}`)[0];
    if (!shelter) {
      res.status(404).json({ error: 'Shelter profile not found.' });
      return;
    }

    const inventories = dbStore.queryByPKPrefix<InventoryEntity>(`INV#SHELTER#${shelter.shelterId}`);
    const requests = dbStore
      .queryByGSI2<ResourceRequestEntity>(`SHELTER#${shelter.shelterId}`)
      .filter((r) => r.entityType === 'RESOURCE_REQUEST')
      .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));

    const deliveries = dbStore
      .queryByGSI2<DeliveryEntity>(`SHELTER#${shelter.shelterId}`)
      .filter((d) => d.entityType === 'DELIVERY')
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt));

    const allocations = dbStore
      .queryByGSI2<AllocationEntity>(`SHELTER#${shelter.shelterId}`)
      .filter((a) => a.entityType === 'ALLOCATION' && ['approved', 'reserved', 'in_transit'].includes(a.status));

    const weather = await getWeatherForShelter(shelter, getColdScoreWeights().coldThresholdC);
    const notifications = dbStore
      .queryByPKPrefix<NotificationEntity>(`NOTIF#${req.user!.userId}`)
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt));

    res.json({
      shelter,
      inventories,
      requests,
      deliveries,
      incomingAllocations: allocations,
      weather,
      notifications,
    });
  });

  router.put('/shelter/profile', requireAuth, requireRole('shelter'), async (req: AuthenticatedRequest, res) => {
    try {
      const shelter = dbStore.queryByGSI2<ShelterEntity>(`USER#${req.user!.userId}`)[0];
      if (!shelter) {
        res.status(404).json({ error: 'Shelter profile not found.' });
        return;
      }

      const residentsCount = Math.min(
        shelter.capacity,
        sanitizePositiveInt(req.body.residentsCount, shelter.residentsCount)
      );
      const vulnerableCounts = {
        pregnantWomen: sanitizePositiveInt(req.body.pregnantWomen, shelter.vulnerableCounts.pregnantWomen),
        seniors: sanitizePositiveInt(req.body.seniors, shelter.vulnerableCounts.seniors),
        children: sanitizePositiveInt(req.body.children, shelter.vulnerableCounts.children),
        disabilities: sanitizePositiveInt(req.body.disabilities, shelter.vulnerableCounts.disabilities),
      };
      const publicVisibility =
        typeof req.body.publicVisibility === 'boolean'
          ? req.body.publicVisibility
          : shelter.publicVisibility;

      const updated = await dbStore.updateItem<ShelterEntity>(
        shelter.PK,
        shelter.SK,
        shelter.version,
        (cur) => ({
          ...cur,
          residentsCount,
          vulnerableCounts,
          publicVisibility,
        })
      );

      await recordAuditLog(req.user!.userId, 'shelter', 'SHELTER_PROFILE_UPDATED', shelter.PK, `Residents: ${residentsCount}`);
      res.json({ shelter: updated });
    } catch (err) {
      res.status(500).json({ error: (err as Error).message });
    }
  });

  router.put('/shelter/inventory', requireAuth, requireRole('shelter'), async (req: AuthenticatedRequest, res) => {
    try {
      const shelter = dbStore.queryByGSI2<ShelterEntity>(`USER#${req.user!.userId}`)[0];
      if (!shelter) {
        res.status(404).json({ error: 'Shelter profile not found.' });
        return;
      }
      const category = sanitizeText(req.body.category, 40) as ResourceCategory;
      const newStock = sanitizePositiveInt(req.body.availableStock, -1);
      if (!VALID_CATEGORIES.includes(category) || newStock < 0) {
        res.status(400).json({ error: 'Invalid category or stock value.' });
        return;
      }

      const inv = dbStore.getItem<InventoryEntity>(`INV#SHELTER#${shelter.shelterId}`, `CAT#${category}`);
      if (!inv) {
        res.status(404).json({ error: 'Inventory record not found.' });
        return;
      }

      // Discrepancy / anomaly verification check
      const dropAmount = inv.availableStock - newStock;
      const suspiciousDrop = dropAmount > Math.max(15, Math.floor(shelter.residentsCount * 0.25));

      const updatedInv = await dbStore.updateItem<InventoryEntity>(
        inv.PK,
        inv.SK,
        inv.version,
        (cur) => ({
          ...cur,
          lastReportedStock: cur.availableStock,
          availableStock: newStock,
        })
      );

      if (suspiciousDrop) {
        const reqs = dbStore
          .queryByGSI2<ResourceRequestEntity>(`SHELTER#${shelter.shelterId}`)
          .filter((r) => r.entityType === 'RESOURCE_REQUEST' && r.category === category);
        for (const r of reqs) {
          await dbStore.updateItem<ResourceRequestEntity>(r.PK, r.SK, r.version, (cur) => ({
            ...cur,
            validityStatus: 'flagged',
            GSI1SK: `flagged#${category}`,
            flagReason: `Unexplained inventory drop of ${dropAmount} ${category} (from ${inv.availableStock} to ${newStock}). Flagged for Admin verification.`,
          }));
        }
        await recordAuditLog(
          req.user!.userId,
          'shelter',
          'INVENTORY_DISCREPANCY_FLAGGED',
          inv.PK,
          `Stock dropped by ${dropAmount} units; open requests flagged for admin review.`
        );
      }

      res.json({ inventory: updatedInv, flaggedForReview: suspiciousDrop });
    } catch (err) {
      res.status(500).json({ error: (err as Error).message });
    }
  });

  router.post('/shelter/requests', requireAuth, requireRole('shelter'), async (req: AuthenticatedRequest, res) => {
    try {
      const shelter = dbStore.queryByGSI2<ShelterEntity>(`USER#${req.user!.userId}`)[0];
      if (!shelter) {
        res.status(404).json({ error: 'Shelter profile not found.' });
        return;
      }
      if (shelter.verifiedStatus !== 'approved') {
        res.status(403).json({ error: 'Only verified shelters can submit active resource requests.' });
        return;
      }

      const category = sanitizeText(req.body.category, 40) as ResourceCategory;
      const requestedQty = sanitizePositiveInt(req.body.requestedQty, 0);
      const urgencyLevel = sanitizeText(req.body.urgencyLevel || 'High', 20) as ResourceRequestEntity['urgencyLevel'];

      if (!VALID_CATEGORIES.includes(category) || requestedQty < 1) {
        res.status(400).json({ error: 'Valid category and positive quantity required.' });
        return;
      }

      const inv = dbStore.getItem<InventoryEntity>(`INV#SHELTER#${shelter.shelterId}`, `CAT#${category}`);
      const availableStock = inv?.availableStock ?? 0;

      // Enforce request verification against existing inventory & capacity
      const maxAllowableRequest = shelter.capacity * 2;
      const actualShortage = Math.max(0, requestedQty - availableStock);
      const exceedsCapacity = requestedQty > maxAllowableRequest;

      const now = new Date().toISOString();
      const requestId = `REQ-${crypto.randomBytes(3).toString('hex').toUpperCase()}`;

      const item: ResourceRequestEntity = {
        PK: `REQ#${requestId}`,
        SK: `SHELTER#${shelter.shelterId}`,
        GSI1PK: 'ENTITY#RESOURCE_REQUEST',
        GSI1SK: `${exceedsCapacity ? 'flagged' : 'approved'}#${category}`,
        GSI2PK: `SHELTER#${shelter.shelterId}`,
        GSI2SK: requestId,
        entityType: 'RESOURCE_REQUEST',
        version: 1,
        createdAt: now,
        updatedAt: now,
        requestId,
        shelterId: shelter.shelterId,
        shelterName: shelter.name,
        category,
        requestedQty,
        availableStockAtRequest: availableStock,
        actualShortage,
        fulfilledQty: 0,
        urgencyLevel: ['Critical', 'High', 'Moderate', 'Low'].includes(urgencyLevel) ? urgencyLevel : 'High',
        deliveryPriority: urgencyLevel === 'Critical' ? 1 : urgencyLevel === 'High' ? 2 : 3,
        validityStatus: exceedsCapacity ? 'flagged' : 'approved',
        flagReason: exceedsCapacity
          ? `Requested ${requestedQty} units exceeds 2x shelter capacity (${shelter.capacity}). Requires Admin review.`
          : undefined,
        lastConfirmedAt: now,
      };

      await dbStore.putItem(item, { conditionMustNotExist: true });
      await recordAuditLog(req.user!.userId, 'shelter', 'RESOURCE_REQUEST_CREATED', item.PK, `${requestedQty} ${category} (actual shortage: ${actualShortage})`);
      res.status(201).json({ request: item });
    } catch (err) {
      res.status(500).json({ error: (err as Error).message });
    }
  });

  router.post('/shelter/requests/:requestId/reconfirm', requireAuth, requireRole('shelter'), async (req: AuthenticatedRequest, res) => {
    try {
      const shelter = dbStore.queryByGSI2<ShelterEntity>(`USER#${req.user!.userId}`)[0];
      const reqItem = dbStore.getItem<ResourceRequestEntity>(`REQ#${req.params.requestId}`, `SHELTER#${shelter?.shelterId}`);
      if (!shelter || !reqItem) {
        res.status(404).json({ error: 'Resource request not found.' });
        return;
      }
      const inv = dbStore.getItem<InventoryEntity>(`INV#SHELTER#${shelter.shelterId}`, `CAT#${reqItem.category}`);
      const avail = inv?.availableStock ?? reqItem.availableStockAtRequest;
      const now = new Date().toISOString();
      const updated = await dbStore.updateItem<ResourceRequestEntity>(reqItem.PK, reqItem.SK, reqItem.version, (cur) => ({
        ...cur,
        availableStockAtRequest: avail,
        actualShortage: Math.max(0, cur.requestedQty - avail),
        lastConfirmedAt: now,
      }));
      res.json({ request: updated });
    } catch (err) {
      res.status(500).json({ error: (err as Error).message });
    }
  });

  // CLOSED-LOOP STEP 9–12: Shelter confirms delivery receipt -> updates inventory, verifies donation, credits 1 Diamond
  router.post('/shelter/deliveries/:deliveryId/confirm', requireAuth, requireRole('shelter'), async (req: AuthenticatedRequest, res) => {
    try {
      const shelter = dbStore.queryByGSI2<ShelterEntity>(`USER#${req.user!.userId}`)[0];
      const delivery = dbStore.getItem<DeliveryEntity>(`DELIVERY#${req.params.deliveryId}`, 'METADATA');
      if (!shelter || !delivery || delivery.shelterId !== shelter.shelterId) {
        res.status(404).json({ error: 'Delivery record not found.' });
        return;
      }
      if (delivery.shelterConfirmedAt) {
        res.status(409).json({ error: 'This delivery has already been confirmed.' });
        return;
      }

      const receivedQty = sanitizePositiveInt(req.body.receivedQty, delivery.volunteerConfirmedQty);
      const receiptNote = sanitizeText(req.body.receiptNote || 'Verified received at shelter intake.', 240);
      const hasDiscrepancy = receivedQty !== delivery.dispatchedQty;

      const allocation = dbStore.getItem<AllocationEntity>(`ALLOC#${delivery.allocationId}`, 'METADATA')!;
      const assignment = dbStore.getItem<VolunteerAssignmentEntity>(`ASSIGN#${delivery.assignmentId}`, `ALLOC#${delivery.allocationId}`)!;
      const donation = dbStore.getItem<DonationEntity>(`DONATION#${delivery.donationId}`, 'METADATA');
      const donor = donation ? dbStore.getItem<DonorEntity>(`DONOR#${donation.donorId}`, 'METADATA') : undefined;
      const inv = dbStore.getItem<InventoryEntity>(`INV#SHELTER#${shelter.shelterId}`, `CAT#${delivery.category}`);
      const reqItem = dbStore.getItem<ResourceRequestEntity>(`REQ#${allocation.requestId}`, `SHELTER#${shelter.shelterId}`);

      const now = new Date().toISOString();
      const rewardClaimLock = donation
        ? {
            PK: `REWARD_CLAIM#DONATION#${donation.donationId}`,
            SK: 'CREDIT',
            entityType: 'REWARD_LOCK',
            version: 1,
            createdAt: now,
            updatedAt: now,
            donorId: donor?.donorId || donation.donorId,
          }
        : null;
      const alreadyCredited = rewardClaimLock
        ? Boolean(dbStore.getItem(rewardClaimLock.PK, rewardClaimLock.SK))
        : true;

      const ops: Parameters<typeof dbStore.transactWrite>[0] = [
        {
          type: 'update',
          PK: delivery.PK,
          SK: delivery.SK,
          expectedVersion: delivery.version,
          updater: (cur) => ({
            ...cur,
            shelterConfirmedQty: receivedQty,
            shelterConfirmedAt: now,
            shelterReceiptNote: receiptNote,
            disputeStatus: hasDiscrepancy ? 'open' : 'none',
            disputeNote: hasDiscrepancy
              ? `Dispatched ${delivery.dispatchedQty}, volunteer reported ${delivery.volunteerConfirmedQty}, shelter confirmed ${receivedQty}.`
              : undefined,
            GSI1SK: `verified#${shelter.shelterId}`,
          }),
        },
        {
          type: 'update',
          PK: assignment.PK,
          SK: assignment.SK,
          expectedVersion: assignment.version,
          updater: (cur) => ({
            ...cur,
            status: 'verified_by_shelter',
            GSI1SK: `verified_by_shelter#${assignment.volunteerId}`,
          }),
        },
        {
          type: 'update',
          PK: allocation.PK,
          SK: allocation.SK,
          expectedVersion: allocation.version,
          updater: (cur) => ({ ...cur, status: 'verified', GSI1SK: `verified#${shelter.shelterId}` }),
        },
      ];

      if (donation) {
        ops.push({
          type: 'update',
          PK: donation.PK,
          SK: donation.SK,
          expectedVersion: donation.version,
          updater: (cur) => {
            const d = cur as DonationEntity;
            return {
              ...d,
              status: 'Verified',
              GSI1SK: `Verified#${d.category}`,
              statusHistory: [
                ...d.statusHistory,
                {
                  status: 'Verified',
                  timestamp: now,
                  note: `${shelter.name} confirmed receipt of ${receivedQty} ${delivery.category}.`,
                },
              ],
            };
          },
        });
      }

      if (inv) {
        ops.push({
          type: 'update',
          PK: inv.PK,
          SK: inv.SK,
          expectedVersion: inv.version,
          updater: (cur) => {
            const i = cur as InventoryEntity;
            return {
              ...i,
              availableStock: i.availableStock + receivedQty,
              lastReportedStock: i.availableStock + receivedQty,
              lastVerifiedAt: now,
            };
          },
        });
      }

      if (reqItem) {
        ops.push({
          type: 'update',
          PK: reqItem.PK,
          SK: reqItem.SK,
          expectedVersion: reqItem.version,
          updater: (cur) => {
            const r = cur as ResourceRequestEntity;
            const nextFulfilled = r.fulfilledQty + receivedQty;
            const nextShortage = Math.max(0, r.actualShortage - receivedQty);
            return {
              ...r,
              fulfilledQty: nextFulfilled,
              actualShortage: nextShortage,
              validityStatus: nextShortage === 0 ? 'fulfilled' : r.validityStatus,
            };
          },
        });
      }

      let diamondAwarded = false;
      if (donation && donor && rewardClaimLock && !alreadyCredited && receivedQty > 0 && donation.status !== 'Cancelled') {
        const txId = `RTX-${crypto.randomBytes(3).toString('hex').toUpperCase()}`;
        const tx: RewardTransactionEntity = {
          PK: `REWARD_TX#${txId}`,
          SK: `DONOR#${donor.donorId}`,
          GSI1PK: 'ENTITY#REWARD_TRANSACTION',
          GSI1SK: donor.donorId,
          GSI2PK: `DONOR#${donor.donorId}`,
          GSI2SK: txId,
          entityType: 'REWARD_TRANSACTION',
          version: 1,
          createdAt: now,
          updatedAt: now,
          transactionId: txId,
          donorId: donor.donorId,
          donationId: donation.donationId,
          diamonds: 1,
          type: 'earned',
          description: `Verified delivery of ${receivedQty} ${delivery.category} to ${shelter.name} (${donation.donationId}).`,
        };
        ops.push({ type: 'put', item: rewardClaimLock, conditionMustNotExist: true });
        ops.push({ type: 'put', item: tx, conditionMustNotExist: true });
        ops.push({
          type: 'update',
          PK: donor.PK,
          SK: donor.SK,
          expectedVersion: donor.version,
          updater: (cur) => {
            const d = cur as DonorEntity;
            return {
              ...d,
              diamondBalance: d.diamondBalance + 1,
              lifetimeDiamondsEarned: d.lifetimeDiamondsEarned + 1,
              totalDonationsVerified: d.totalDonationsVerified + 1,
            };
          },
        });
        diamondAwarded = true;
      }

      await dbStore.transactWrite(ops);

      if (donor && donation) {
        await createNotification(
          donor.userId,
          'Delivery Verified at Shelter',
          `${shelter.name} confirmed receipt of ${receivedQty} ${delivery.category} (${donation.donationId}).${
            diamondAwarded ? ' 1 Diamond has been credited to your account!' : ''
          }`,
          'reward'
        );
        if (diamondAwarded) {
          const freshDonor = dbStore.getItem<DonorEntity>(donor.PK, donor.SK);
          if (freshDonor) {
            await evaluateDonorMilestoneNotifications(freshDonor, delivery.category);
          }
        }
      }

      await recordAuditLog(
        req.user!.userId,
        'shelter',
        'DELIVERY_VERIFIED',
        delivery.PK,
        `Confirmed ${receivedQty} ${delivery.category}; diamondAwarded=${diamondAwarded}; dispute=${hasDiscrepancy}`
      );

      res.json({ ok: true, diamondAwarded, hasDiscrepancy });
    } catch (err) {
      res.status(500).json({ error: (err as Error).message });
    }
  });

  // =========================================================================
  // ADMIN ROUTES
  // =========================================================================

  router.get('/admin/overview', requireAuth, requireRole('admin'), async (_req, res) => {
    const users = dbStore.queryByEntityType<UserEntity>('USER').map((u) => ({
      userId: u.userId,
      email: u.email,
      role: u.role,
      status: u.status,
      fullName: u.fullName,
      phone: u.phone,
      createdAt: u.createdAt,
    }));
    const donors = dbStore.queryByEntityType<DonorEntity>('DONOR');
    const volunteers = dbStore.queryByEntityType<VolunteerEntity>('VOLUNTEER');
    const shelters = dbStore.queryByEntityType<ShelterEntity>('SHELTER');
    const collectionPoints = dbStore
      .queryByEntityType<CollectionPointEntity>('COLLECTION_POINT')
      .map(computeCollectionPointStockSummary);
    const donations = dbStore
      .queryByEntityType<DonationEntity>('DONATION')
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
    const inventories = dbStore.queryByEntityType<InventoryEntity>('INVENTORY');
    const requests = dbStore
      .queryByEntityType<ResourceRequestEntity>('RESOURCE_REQUEST')
      .sort((a, b) => a.deliveryPriority - b.deliveryPriority);
    const allocations = dbStore
      .queryByEntityType<AllocationEntity>('ALLOCATION')
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
    const assignments = dbStore
      .queryByEntityType<VolunteerAssignmentEntity>('VOLUNTEER_ASSIGNMENT')
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
    const deliveries = dbStore
      .queryByEntityType<DeliveryEntity>('DELIVERY')
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
    const auditLogs = dbStore
      .queryByEntityType<AuditLogEntity>('AUDIT_LOG')
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
      .slice(0, 80);

    const weatherSnapshots: Record<string, WeatherSnapshotEntity> = {};
    for (const s of shelters) {
      const snap = dbStore
        .queryByPKPrefix<WeatherSnapshotEntity>(`WEATHER#${s.shelterId}`)
        .sort((a, b) => b.fetchedAt.localeCompare(a.fetchedAt))[0];
      if (snap) weatherSnapshots[s.shelterId] = snap;
    }

    res.json({
      impactStats: computePublicImpactStats(),
      users,
      donors,
      volunteers,
      shelters,
      collectionPoints,
      donations,
      inventories,
      requests,
      allocations,
      assignments,
      deliveries,
      auditLogs,
      weatherSnapshots,
      coldScoreWeights: getColdScoreWeights(),
      rewardMilestones: getRewardMilestones(),
    });
  });

  router.post('/admin/shelters/:shelterId/verify', requireAuth, requireRole('admin'), async (req: AuthenticatedRequest, res) => {
    try {
      const shelter = dbStore.getItem<ShelterEntity>(`SHELTER#${req.params.shelterId}`, 'METADATA');
      if (!shelter) {
        res.status(404).json({ error: 'Shelter not found.' });
        return;
      }
      const decision = req.body.decision;
      if (!['approved', 'rejected'].includes(decision)) {
        res.status(400).json({ error: 'Decision must be approved or rejected.' });
        return;
      }

      const user = dbStore.getItem<UserEntity>(`USER#${shelter.userId}`, 'PROFILE')!;
      await dbStore.transactWrite([
        {
          type: 'update',
          PK: shelter.PK,
          SK: shelter.SK,
          expectedVersion: shelter.version,
          updater: (cur) => ({ ...cur, verifiedStatus: decision, GSI1SK: `${decision}#${shelter.shelterId}` }),
        },
        {
          type: 'update',
          PK: user.PK,
          SK: user.SK,
          expectedVersion: user.version,
          updater: (cur) => ({ ...cur, status: decision === 'approved' ? 'active' : 'rejected' }),
        },
      ]);

      await createNotification(
        user.userId,
        `Shelter Verification ${decision === 'approved' ? 'Approved' : 'Rejected'}`,
        decision === 'approved'
          ? `${shelter.name} is now verified and eligible to receive intelligent Cold Score allocations.`
          : `${shelter.name} verification was declined. Contact ReliefRoute administration.`,
        'system'
      );
      await recordAuditLog(req.user!.userId, 'admin', `SHELTER_${decision.toUpperCase()}`, shelter.PK, `${shelter.name} ${decision}`);
      res.json({ ok: true });
    } catch (err) {
      res.status(500).json({ error: (err as Error).message });
    }
  });

  router.post('/admin/volunteers/:volunteerId/verify', requireAuth, requireRole('admin'), async (req: AuthenticatedRequest, res) => {
    try {
      const vol = dbStore.getItem<VolunteerEntity>(`VOLUNTEER#${req.params.volunteerId}`, 'METADATA');
      if (!vol) {
        res.status(404).json({ error: 'Volunteer not found.' });
        return;
      }
      const approve = Boolean(req.body.approve);
      const user = dbStore.getItem<UserEntity>(`USER#${vol.userId}`, 'PROFILE')!;

      await dbStore.transactWrite([
        {
          type: 'update',
          PK: vol.PK,
          SK: vol.SK,
          expectedVersion: vol.version,
          updater: (cur) => ({
            ...cur,
            approved: approve,
            GSI1SK: `${approve ? 'approved' : 'rejected'}#${vol.volunteerId}`,
          }),
        },
        {
          type: 'update',
          PK: user.PK,
          SK: user.SK,
          expectedVersion: user.version,
          updater: (cur) => ({ ...cur, status: approve ? 'active' : 'rejected' }),
        },
      ]);

      await recordAuditLog(req.user!.userId, 'admin', approve ? 'VOLUNTEER_APPROVED' : 'VOLUNTEER_REJECTED', vol.PK, `${vol.fullName}`);
      res.json({ ok: true });
    } catch (err) {
      res.status(500).json({ error: (err as Error).message });
    }
  });

  // Closed-loop Step 2: Confirm physical intake of donor donation into collection point inventory
  router.post('/admin/donations/:donationId/receive', requireAuth, requireRole('admin'), async (req: AuthenticatedRequest, res) => {
    try {
      const donation = dbStore.getItem<DonationEntity>(`DONATION#${req.params.donationId}`, 'METADATA');
      if (!donation) {
        res.status(404).json({ error: 'Donation not found.' });
        return;
      }
      if (!['Registered', 'Awaiting collection'].includes(donation.status)) {
        res.status(400).json({ error: 'Donation is already checked into inventory or processed.' });
        return;
      }

      const cpInv = dbStore.getItem<InventoryEntity>(
        `INV#COLLECTION_POINT#${donation.collectionPointId}`,
        `CAT#${donation.category}`
      );
      if (!cpInv) {
        res.status(404).json({ error: 'Collection point inventory bucket not found.' });
        return;
      }

      const donor = dbStore.getItem<DonorEntity>(`DONOR#${donation.donorId}`, 'METADATA');
      const now = new Date().toISOString();
      const rewardClaimLock = {
        PK: `REWARD_CLAIM#DONATION#${donation.donationId}`,
        SK: 'CREDIT',
        entityType: 'REWARD_LOCK',
        version: 1,
        createdAt: now,
        updatedAt: now,
        donorId: donor?.donorId || donation.donorId,
      };
      const alreadyCredited = Boolean(dbStore.getItem(rewardClaimLock.PK, rewardClaimLock.SK));

      const ops: TransactOperation[] = [
        {
          type: 'update',
          PK: donation.PK,
          SK: donation.SK,
          expectedVersion: donation.version,
          updater: (cur) => {
            const d = cur as DonationEntity;
            return {
              ...d,
              status: 'Available at collection point',
              GSI1SK: `Available at collection point#${d.category}`,
              statusHistory: [
                ...d.statusHistory,
                {
                  status: 'Available at collection point',
                  timestamp: now,
                  note: `Physical receipt confirmed at ${d.collectionPointName}; added to allocatable inventory.`,
                },
              ],
            };
          },
        },
        {
          type: 'update',
          PK: cpInv.PK,
          SK: cpInv.SK,
          expectedVersion: cpInv.version,
          updater: (cur) => {
            const inv = cur as InventoryEntity;
            return {
              ...inv,
              availableStock: inv.availableStock + donation.quantity,
              lastReportedStock: inv.availableStock + donation.quantity,
              lastVerifiedAt: now,
            };
          },
        },
      ];

      let diamondAwarded = false;
      if (donor && !alreadyCredited && donation.quantity > 0 && donation.status !== 'Cancelled') {
        const txId = `RTX-${crypto.randomBytes(3).toString('hex').toUpperCase()}`;
        const tx: RewardTransactionEntity = {
          PK: `REWARD_TX#${txId}`,
          SK: `DONOR#${donor.donorId}`,
          GSI1PK: 'ENTITY#REWARD_TRANSACTION',
          GSI1SK: donor.donorId,
          GSI2PK: `DONOR#${donor.donorId}`,
          GSI2SK: txId,
          entityType: 'REWARD_TRANSACTION',
          version: 1,
          createdAt: now,
          updatedAt: now,
          transactionId: txId,
          donorId: donor.donorId,
          donationId: donation.donationId,
          diamonds: 1,
          type: 'earned',
          description: `Confirmed hub intake of ${donation.quantity} ${donation.category} at ${donation.collectionPointName} (${donation.donationId}).`,
        };
        ops.push({ type: 'put', item: rewardClaimLock, conditionMustNotExist: true });
        ops.push({ type: 'put', item: tx, conditionMustNotExist: true });
        ops.push({
          type: 'update',
          PK: donor.PK,
          SK: donor.SK,
          expectedVersion: donor.version,
          updater: (cur) => {
            const d = cur as DonorEntity;
            return {
              ...d,
              diamondBalance: d.diamondBalance + 1,
              lifetimeDiamondsEarned: d.lifetimeDiamondsEarned + 1,
              totalDonationsVerified: d.totalDonationsVerified + 1,
            };
          },
        });
        diamondAwarded = true;
      }

      await dbStore.transactWrite(ops);

      if (donor) {
        await createNotification(
          donor.userId,
          diamondAwarded
            ? 'Donation Received at Collection Hub (+1 Diamond)'
            : 'Donation Received at Collection Hub',
          `Your ${donation.quantity} ${donation.category} (${donation.donationId}) arrived at ${donation.collectionPointName} and is ready for Cold Score allocation.${
            diamondAwarded ? ' 1 Diamond has been credited to your account!' : ''
          }`,
          diamondAwarded ? 'reward' : 'donation'
        );
        if (diamondAwarded) {
          const freshDonor = dbStore.getItem<DonorEntity>(donor.PK, donor.SK);
          if (freshDonor) {
            await evaluateDonorMilestoneNotifications(freshDonor, donation.category);
          }
        }
      }
      await recordAuditLog(
        req.user!.userId,
        'admin',
        'COLLECTION_POINT_RECEIPT',
        donation.PK,
        `+${donation.quantity} ${donation.category} into ${donation.collectionPointName}; diamondAwarded=${diamondAwarded}`
      );
      res.json({ ok: true, diamondAwarded });
    } catch (err) {
      res.status(500).json({ error: (err as Error).message });
    }
  });

  router.post('/admin/collection-points', requireAuth, requireRole('admin'), async (req: AuthenticatedRequest, res) => {
    try {
      const name = sanitizeText(req.body.name, 120);
      const address = sanitizeText(req.body.address, 200);
      const pinCode = sanitizeText(req.body.pinCode || '110001', 12);
      const capacity = Math.max(50, sanitizePositiveInt(req.body.capacity, 250));
      const operatingHours = sanitizeText(req.body.operatingHours || '08:00 – 20:00 Daily', 60);
      if (!name || !address) {
        res.status(400).json({ error: 'Collection point name and address are required.' });
        return;
      }
      const coords = await resolveIndianCoords(
        pinCode,
        req.body.lat ? Number(req.body.lat) : undefined,
        req.body.lng ? Number(req.body.lng) : undefined
      );
      const now = new Date().toISOString();
      const cpId = `cp-${crypto.randomBytes(3).toString('hex')}`;
      const cp: CollectionPointEntity = {
        PK: `CP#${cpId}`,
        SK: 'METADATA',
        GSI1PK: 'ENTITY#COLLECTION_POINT',
        GSI1SK: cpId,
        entityType: 'COLLECTION_POINT',
        version: 1,
        createdAt: now,
        updatedAt: now,
        collectionPointId: cpId,
        name,
        address,
        pinCode,
        lat: coords.lat,
        lng: coords.lng,
        operatingHours,
        capacity,
      };
      const ops: Parameters<typeof dbStore.transactWrite>[0] = [
        { type: 'put', item: cp, conditionMustNotExist: true },
      ];
      for (const cat of VALID_CATEGORIES) {
        const inv: InventoryEntity = {
          PK: `INV#COLLECTION_POINT#${cpId}`,
          SK: `CAT#${cat}`,
          GSI1PK: 'ENTITY#INVENTORY',
          GSI1SK: `CP#${cpId}#${cat}`,
          entityType: 'INVENTORY',
          version: 1,
          createdAt: now,
          updatedAt: now,
          ownerType: 'COLLECTION_POINT',
          ownerId: cpId,
          category: cat,
          availableStock: 0,
          reservedStock: 0,
          lastReportedStock: 0,
          lastVerifiedAt: now,
        };
        ops.push({ type: 'put', item: inv, conditionMustNotExist: true });
      }
      await dbStore.transactWrite(ops);
      await recordAuditLog(req.user!.userId, 'admin', 'COLLECTION_POINT_CREATED', cp.PK, `${name} (${address})`);
      res.status(201).json({ collectionPoint: computeCollectionPointStockSummary(cp) });
    } catch (err) {
      res.status(500).json({ error: (err as Error).message });
    }
  });

  // Admin-controlled resource request updates
  router.patch('/admin/requests/:requestId', requireAuth, requireRole('admin'), async (req: AuthenticatedRequest, res) => {
    try {
      const reqItems = dbStore.queryByPKPrefix<ResourceRequestEntity>(`REQ#${req.params.requestId}`);
      const existing = reqItems[0];
      if (!existing) {
        res.status(404).json({ error: 'Resource request not found.' });
        return;
      }

      const requestedQty = sanitizePositiveInt(req.body.requestedQty, existing.requestedQty);
      const availableStockAtRequest = sanitizePositiveInt(req.body.availableStockAtRequest, existing.availableStockAtRequest);
      const actualShortage =
        req.body.actualShortage !== undefined
          ? sanitizePositiveInt(req.body.actualShortage, existing.actualShortage)
          : Math.max(0, requestedQty - availableStockAtRequest);
      const urgencyLevel = sanitizeText(req.body.urgencyLevel || existing.urgencyLevel, 20) as ResourceRequestEntity['urgencyLevel'];
      const deliveryPriority = Math.min(5, Math.max(1, sanitizePositiveInt(req.body.deliveryPriority, existing.deliveryPriority)));
      const validityStatus = sanitizeText(req.body.validityStatus || existing.validityStatus, 20) as ResourceRequestEntity['validityStatus'];
      const adminNotes = sanitizeText(req.body.adminNotes || existing.adminNotes || '', 300);

      const inv = dbStore.getItem<InventoryEntity>(`INV#SHELTER#${existing.shelterId}`, `CAT#${existing.category}`);
      const ops: Parameters<typeof dbStore.transactWrite>[0] = [
        {
          type: 'update',
          PK: existing.PK,
          SK: existing.SK,
          expectedVersion: existing.version,
          updater: (cur) => ({
            ...cur,
            requestedQty,
            availableStockAtRequest,
            actualShortage,
            urgencyLevel,
            deliveryPriority,
            validityStatus,
            flagReason: validityStatus === 'approved' ? undefined : (cur as ResourceRequestEntity).flagReason,
            adminNotes,
            GSI1SK: `${validityStatus}#${existing.category}`,
          }),
        },
      ];

      if (inv && req.body.availableStockAtRequest !== undefined) {
        ops.push({
          type: 'update',
          PK: inv.PK,
          SK: inv.SK,
          expectedVersion: inv.version,
          updater: (cur) => ({
            ...cur,
            availableStock: availableStockAtRequest,
            lastReportedStock: availableStockAtRequest,
            lastVerifiedAt: new Date().toISOString(),
          }),
        });
      }

      await dbStore.transactWrite(ops);
      await recordAuditLog(
        req.user!.userId,
        'admin',
        'RESOURCE_REQUEST_UPDATED',
        existing.PK,
        `Status: ${validityStatus}, Shortage: ${actualShortage}, Priority: ${deliveryPriority}`
      );
      res.json({ ok: true });
    } catch (err) {
      res.status(500).json({ error: (err as Error).message });
    }
  });

  // Live Cold Score Allocation Engine Recommendation
  router.post('/admin/allocations/recommend', requireAuth, requireRole('admin'), async (req, res) => {
    try {
      const category = (sanitizeText(req.body.category || 'Blankets', 40) as ResourceCategory);
      const collectionPointId = sanitizeText(req.body.collectionPointId || 'cp-1', 40);
      const cp = dbStore.getItem<CollectionPointEntity>(`CP#${collectionPointId}`, 'METADATA');
      const cpInv = dbStore.getItem<InventoryEntity>(`INV#COLLECTION_POINT#${collectionPointId}`, `CAT#${category}`);

      const availableUnits =
        req.body.overrideSupply !== undefined
          ? Math.min(cpInv?.availableStock ?? 0, sanitizePositiveInt(req.body.overrideSupply, 0))
          : cpInv?.availableStock ?? 0;

      const inputs = await buildShelterAllocationInputs(
        category,
        cp?.lat ?? 28.6315,
        cp?.lng ?? 77.2167,
        Boolean(req.body.refreshWeather)
      );

      const weights = getColdScoreWeights();
      const result = computeAdaptiveAllocations(availableUnits, inputs, weights);

      res.json({
        category,
        collectionPoint: cp,
        availableUnits,
        weights,
        ...result,
      });
    } catch (err) {
      res.status(500).json({ error: (err as Error).message });
    }
  });

  // Fully Automatic Open-Meteo Weather + Cold Score Distribution Plan (zero manual inputs)
  router.get('/admin/allocations/auto-plan', requireAuth, requireRole('admin'), async (req, res) => {
    try {
      const rawCat = sanitizeText(req.query.category || 'All', 40);
      const category: ResourceCategory | 'All' = VALID_CATEGORIES.includes(rawCat as ResourceCategory)
        ? (rawCat as ResourceCategory)
        : 'All';
      const collectionPointId = sanitizeText(req.query.collectionPointId || 'All', 40) || 'All';
      const refreshWeather = req.query.refreshWeather === 'true';

      const plan = await computeNetworkAutoDistributionPlan({
        category,
        collectionPointId,
        refreshWeather,
      });
      res.json(plan);
    } catch (err) {
      res.status(500).json({ error: (err as Error).message });
    }
  });

  router.post('/admin/allocations/auto-plan', requireAuth, requireRole('admin'), async (req, res) => {
    try {
      const rawCat = sanitizeText(req.body.category || 'All', 40);
      const category: ResourceCategory | 'All' = VALID_CATEGORIES.includes(rawCat as ResourceCategory)
        ? (rawCat as ResourceCategory)
        : 'All';
      const collectionPointId = sanitizeText(req.body.collectionPointId || 'All', 40) || 'All';
      const refreshWeather = Boolean(req.body.refreshWeather);
      const overrideSupply =
        req.body.overrideSupply !== undefined ? Math.max(0, sanitizePositiveInt(req.body.overrideSupply, 0)) : undefined;
      const weightsOverride = req.body.weights
        ? ({ ...getColdScoreWeights(), ...req.body.weights } as ColdScoreWeights)
        : undefined;

      const plan = await computeNetworkAutoDistributionPlan({
        category,
        collectionPointId,
        refreshWeather,
        weightsOverride,
        overrideSupply,
      });
      res.json(plan);
    } catch (err) {
      res.status(500).json({ error: (err as Error).message });
    }
  });

  // One-click Automatic Dispatch across all hubs/shelters using Cold Score
  router.post('/admin/allocations/auto-distribute', requireAuth, requireRole('admin'), async (req: AuthenticatedRequest, res) => {
    try {
      const rawCat = sanitizeText(req.body.category || 'All', 40);
      const category: ResourceCategory | 'All' = VALID_CATEGORIES.includes(rawCat as ResourceCategory)
        ? (rawCat as ResourceCategory)
        : 'All';
      const collectionPointId = sanitizeText(req.body.collectionPointId || 'All', 40) || 'All';

      const plan = await computeNetworkAutoDistributionPlan({
        category,
        collectionPointId,
        refreshWeather: true,
      });

      if (plan.distributions.length === 0) {
        res.json({
          committedCount: 0,
          totalUnitsDistributed: 0,
          totalColdPersonHoursPrevented: 0,
          allocations: [],
          message: 'No uncovered verified shortages or available hub stock to dispatch right now.',
        });
        return;
      }

      const committed: AllocationEntity[] = [];
      const now = new Date().toISOString();

      for (const item of plan.distributions) {
        const cpInv = dbStore.getItem<InventoryEntity>(
          `INV#COLLECTION_POINT#${item.collectionPointId}`,
          `CAT#${item.category}`
        );
        const shelter = dbStore.getItem<ShelterEntity>(`SHELTER#${item.shelterId}`, 'METADATA');
        const reqItem = dbStore
          .queryByGSI2<ResourceRequestEntity>(`SHELTER#${item.shelterId}`)
          .find(
            (r) =>
              r.entityType === 'RESOURCE_REQUEST' &&
              r.category === item.category &&
              r.validityStatus === 'approved'
          );

        if (!cpInv || !shelter || cpInv.availableStock < item.quantity) continue;

        const matchingDonation = dbStore
          .queryByEntityType<DonationEntity>('DONATION')
          .find(
            (d) =>
              d.collectionPointId === item.collectionPointId &&
              d.category === item.category &&
              d.remainingQuantity > 0 &&
              ['Available at collection point', 'Allocated'].includes(d.status)
          );

        const allocQty = item.quantity;
        const allocationId = `ALLOC-2026-${crypto.randomBytes(2).toString('hex').toUpperCase()}`;

        const allocation: AllocationEntity = {
          PK: `ALLOC#${allocationId}`,
          SK: 'METADATA',
          GSI1PK: 'ENTITY#ALLOCATION',
          GSI1SK: `approved#${shelter.shelterId}`,
          GSI2PK: `SHELTER#${shelter.shelterId}`,
          GSI2SK: allocationId,
          entityType: 'ALLOCATION',
          version: 1,
          createdAt: now,
          updatedAt: now,
          allocationId,
          donationId: matchingDonation ? matchingDonation.donationId : `HUB-STOCK-${item.collectionPointId}`,
          collectionPointId: item.collectionPointId,
          collectionPointName: item.collectionPointName,
          shelterId: shelter.shelterId,
          shelterName: shelter.name,
          requestId: reqItem?.requestId || `req-${shelter.shelterId}`,
          category: item.category,
          quantity: allocQty,
          coldScore: item.coldScore,
          coldPersonHoursPrevented: item.coldPersonHoursPrevented,
          distanceKm: item.distanceKm,
          estimatedMinutes: item.estimatedMinutes,
          explanation: item.explanation,
          status: 'approved',
          overriddenByAdmin: false,
        };

        const txOps: TransactOperation[] = [
          {
            type: 'update',
            PK: cpInv.PK,
            SK: cpInv.SK,
            expectedVersion: cpInv.version,
            updater: (cur) => {
              const inv = cur as InventoryEntity;
              if (inv.availableStock < allocQty) throw new Error('Negative inventory blocked.');
              return {
                ...inv,
                availableStock: inv.availableStock - allocQty,
                reservedStock: inv.reservedStock + allocQty,
              };
            },
          },
          { type: 'put', item: allocation, conditionMustNotExist: true },
        ];

        if (matchingDonation && matchingDonation.remainingQuantity >= allocQty) {
          txOps.push({
            type: 'update',
            PK: matchingDonation.PK,
            SK: matchingDonation.SK,
            expectedVersion: matchingDonation.version,
            updater: (cur) => {
              const d = cur as DonationEntity;
              return {
                ...d,
                allocatedQuantity: d.allocatedQuantity + allocQty,
                remainingQuantity: d.remainingQuantity - allocQty,
                status: 'Allocated',
                GSI1SK: `Allocated#${d.category}`,
                statusHistory: [
                  ...d.statusHistory,
                  {
                    status: 'Allocated',
                    timestamp: now,
                    note: `Auto-allocated ${allocQty} ${item.category} to ${shelter.name} (${allocationId}).`,
                  },
                ],
              };
            },
          });
        }

        await dbStore.transactWrite(txOps);
        committed.push(allocation);

        await createNotification(
          shelter.userId,
          `Automatic Cold Score Dispatch (${allocQty} ${item.category})`,
          `${allocQty} ${item.category} from ${item.collectionPointName} auto-assigned via live weather Cold Score (${item.coldScore}). Ready for volunteer pickup.`,
          'allocation'
        );
      }

      const totalUnitsDistributed = committed.reduce((sum, a) => sum + a.quantity, 0);
      const totalColdPersonHoursPrevented = committed.reduce(
        (sum, a) => sum + a.coldPersonHoursPrevented,
        0
      );

      await recordAuditLog(
        req.user!.userId,
        'admin',
        'AUTO_DISTRIBUTION_EXECUTED',
        'ALLOCATION#BATCH',
        `Auto-distributed ${totalUnitsDistributed} units across ${committed.length} shelter routes (${totalColdPersonHoursPrevented} cold person-hours prevented).`
      );

      res.status(201).json({
        committedCount: committed.length,
        totalUnitsDistributed,
        totalColdPersonHoursPrevented,
        allocations: committed,
      });
    } catch (err) {
      res.status(500).json({ error: (err as Error).message });
    }
  });

  // Commit allocation atomically (supports admin override with audit log)
  router.post('/admin/allocations/commit', requireAuth, requireRole('admin'), async (req: AuthenticatedRequest, res) => {
    try {
      const category = sanitizeText(req.body.category || 'Blankets', 40) as ResourceCategory;
      const collectionPointId = sanitizeText(req.body.collectionPointId, 40);
      const shelterId = sanitizeText(req.body.shelterId, 40);
      const quantity = sanitizePositiveInt(req.body.quantity, 0);
      const overriddenByAdmin = Boolean(req.body.overriddenByAdmin);
      const overrideReason = sanitizeText(req.body.overrideReason || '', 260);
      const coldScore = Number(req.body.coldScore || 0);
      const coldPersonHoursPrevented = Number(req.body.coldPersonHoursPrevented || 0);
      const explanation = sanitizeText(req.body.explanation || '', 500);

      if (!VALID_CATEGORIES.includes(category) || quantity < 1) {
        res.status(400).json({ error: 'Valid category and positive quantity are required.' });
        return;
      }
      if (overriddenByAdmin && overrideReason.length < 5) {
        res.status(400).json({ error: 'An audit reason is required when overriding the Cold Score recommendation.' });
        return;
      }

      const cp = dbStore.getItem<CollectionPointEntity>(`CP#${collectionPointId}`, 'METADATA');
      const cpInv = dbStore.getItem<InventoryEntity>(`INV#COLLECTION_POINT#${collectionPointId}`, `CAT#${category}`);
      const shelter = dbStore.getItem<ShelterEntity>(`SHELTER#${shelterId}`, 'METADATA');
      const reqItem = dbStore
        .queryByGSI2<ResourceRequestEntity>(`SHELTER#${shelterId}`)
        .find((r) => r.entityType === 'RESOURCE_REQUEST' && r.category === category && r.validityStatus === 'approved');

      if (!cp || !cpInv || !shelter || shelter.verifiedStatus !== 'approved') {
        res.status(404).json({ error: 'Collection point or verified shelter not found.' });
        return;
      }
      if (cpInv.availableStock < quantity) {
        res.status(400).json({ error: `Insufficient available stock at ${cp.name} (${cpInv.availableStock} available).` });
        return;
      }

      const verifiedShortage = reqItem
        ? Math.max(0, reqItem.actualShortage - reqItem.fulfilledQty)
        : Math.max(0, shelter.residentsCount - (dbStore.getItem<InventoryEntity>(`INV#SHELTER#${shelterId}`, `CAT#${category}`)?.availableStock ?? 0));

      if (quantity > verifiedShortage) {
        res.status(400).json({
          error: `Cannot allocate ${quantity} units: exceeds shelter's verified shortage of ${verifiedShortage} units.`,
        });
        return;
      }

      // Pick matching available donation batch at this collection point (or reserve hub stock directly)
      const matchingDonation = dbStore
        .queryByEntityType<DonationEntity>('DONATION')
        .find(
          (d) =>
            d.collectionPointId === collectionPointId &&
            d.category === category &&
            d.remainingQuantity >= quantity &&
            ['Available at collection point', 'Allocated'].includes(d.status)
        );

      const fallbackDonation =
        matchingDonation ||
        dbStore
          .queryByEntityType<DonationEntity>('DONATION')
          .find(
            (d) =>
              d.collectionPointId === collectionPointId &&
              d.category === category &&
              d.remainingQuantity > 0 &&
              ['Available at collection point', 'Allocated'].includes(d.status)
          );

      const allocQty = fallbackDonation
        ? Math.min(quantity, fallbackDonation.remainingQuantity)
        : quantity;
      const now = new Date().toISOString();
      const allocationId = `ALLOC-2026-${crypto.randomBytes(2).toString('hex').toUpperCase()}`;
      const distKm = haversineDistanceKm(cp.lat, cp.lng, shelter.lat, shelter.lng);
      const estMinutes = estimateDeliveryMinutes(distKm);

      const allocation: AllocationEntity = {
        PK: `ALLOC#${allocationId}`,
        SK: 'METADATA',
        GSI1PK: 'ENTITY#ALLOCATION',
        GSI1SK: `approved#${shelter.shelterId}`,
        GSI2PK: `SHELTER#${shelter.shelterId}`,
        GSI2SK: allocationId,
        entityType: 'ALLOCATION',
        version: 1,
        createdAt: now,
        updatedAt: now,
        allocationId,
        donationId: fallbackDonation ? fallbackDonation.donationId : `HUB-STOCK-${cp.collectionPointId}`,
        collectionPointId: cp.collectionPointId,
        collectionPointName: cp.name,
        shelterId: shelter.shelterId,
        shelterName: shelter.name,
        requestId: reqItem?.requestId || `req-${shelter.shelterId}`,
        category,
        quantity: allocQty,
        coldScore,
        coldPersonHoursPrevented,
        distanceKm: distKm,
        estimatedMinutes: estMinutes,
        explanation:
          explanation ||
          `Allocated ${allocQty} ${category} from ${cp.name} to ${shelter.name} (${distKm} km).`,
        status: 'approved',
        overriddenByAdmin,
        overrideReason: overriddenByAdmin ? overrideReason : undefined,
      };

      const txOps: TransactOperation[] = [
        {
          type: 'update',
          PK: cpInv.PK,
          SK: cpInv.SK,
          expectedVersion: cpInv.version,
          updater: (cur) => {
            const inv = cur as InventoryEntity;
            if (inv.availableStock < allocQty) throw new Error('Negative inventory blocked.');
            return {
              ...inv,
              availableStock: inv.availableStock - allocQty,
              reservedStock: inv.reservedStock + allocQty,
            };
          },
        },
        { type: 'put', item: allocation, conditionMustNotExist: true },
      ];

      if (fallbackDonation) {
        txOps.push({
          type: 'update',
          PK: fallbackDonation.PK,
          SK: fallbackDonation.SK,
          expectedVersion: fallbackDonation.version,
          updater: (cur) => {
            const d = cur as DonationEntity;
            return {
              ...d,
              allocatedQuantity: d.allocatedQuantity + allocQty,
              remainingQuantity: d.remainingQuantity - allocQty,
              status: 'Allocated',
              GSI1SK: `Allocated#${d.category}`,
              statusHistory: [
                ...d.statusHistory,
                {
                  status: 'Allocated',
                  timestamp: now,
                  note: `Allocated ${allocQty} ${category} to ${shelter.name} (${allocationId}).`,
                },
              ],
            };
          },
        });
      }

      await dbStore.transactWrite(txOps);

      await recordAuditLog(
        req.user!.userId,
        'admin',
        overriddenByAdmin ? 'ALLOCATION_ADMIN_OVERRIDE' : 'ALLOCATION_COMMITTED',
        allocation.PK,
        `${allocQty} ${category} -> ${shelter.name}${overriddenByAdmin ? ` | Override: ${overrideReason}` : ''}`
      );

      res.status(201).json({ allocation });
    } catch (err) {
      res.status(500).json({ error: (err as Error).message });
    }
  });

  router.post('/admin/deliveries/:deliveryId/resolve', requireAuth, requireRole('admin'), async (req: AuthenticatedRequest, res) => {
    try {
      const delivery = dbStore.getItem<DeliveryEntity>(`DELIVERY#${req.params.deliveryId}`, 'METADATA');
      if (!delivery) {
        res.status(404).json({ error: 'Delivery not found.' });
        return;
      }
      const note = sanitizeText(req.body.resolutionNote || 'Dispute reviewed and reconciled by administrator.', 300);
      const updated = await dbStore.updateItem<DeliveryEntity>(delivery.PK, delivery.SK, delivery.version, (cur) => ({
        ...cur,
        disputeStatus: 'resolved',
        disputeNote: `${cur.disputeNote || ''} | Admin Resolution: ${note}`,
      }));
      await recordAuditLog(req.user!.userId, 'admin', 'DELIVERY_DISPUTE_RESOLVED', delivery.PK, note);
      res.json({ delivery: updated });
    } catch (err) {
      res.status(500).json({ error: (err as Error).message });
    }
  });

  router.put('/admin/config/weights', requireAuth, requireRole('admin'), async (req: AuthenticatedRequest, res) => {
    try {
      const cfg = dbStore.getItem<SystemConfigEntity>('CONFIG#ALLOCATION_WEIGHTS', 'METADATA')!;
      const nextWeights: ColdScoreWeights = {
        weatherWeight: Math.max(0.2, Math.min(3, Number(req.body.weatherWeight ?? DEFAULT_COLD_SCORE_WEIGHTS.weatherWeight))),
        vulnerabilityWeight: Math.max(0.2, Math.min(3, Number(req.body.vulnerabilityWeight ?? DEFAULT_COLD_SCORE_WEIGHTS.vulnerabilityWeight))),
        timeWeight: Math.max(0.2, Math.min(3, Number(req.body.timeWeight ?? DEFAULT_COLD_SCORE_WEIGHTS.timeWeight))),
        distancePenaltyWeight: Math.max(0.2, Math.min(3, Number(req.body.distancePenaltyWeight ?? DEFAULT_COLD_SCORE_WEIGHTS.distancePenaltyWeight))),
        coldThresholdC: Math.max(0, Math.min(20, Number(req.body.coldThresholdC ?? DEFAULT_COLD_SCORE_WEIGHTS.coldThresholdC))),
      };
      await dbStore.updateItem<SystemConfigEntity>(cfg.PK, cfg.SK, cfg.version, (cur) => ({
        ...cur,
        coldScoreWeights: nextWeights,
      }));
      await recordAuditLog(req.user!.userId, 'admin', 'ALLOCATION_WEIGHTS_UPDATED', cfg.PK, JSON.stringify(nextWeights));
      res.json({ coldScoreWeights: nextWeights });
    } catch (err) {
      res.status(500).json({ error: (err as Error).message });
    }
  });

  router.put('/admin/config/rewards', requireAuth, requireRole('admin'), async (req: AuthenticatedRequest, res) => {
    try {
      const cfg = dbStore.getItem<SystemConfigEntity>('CONFIG#REWARD_MILESTONES', 'METADATA')!;
      const milestones = Array.isArray(req.body.milestones) ? (req.body.milestones as RewardMilestone[]) : [];
      if (milestones.length === 0) {
        res.status(400).json({ error: 'At least one reward milestone is required.' });
        return;
      }
      const cleaned: RewardMilestone[] = milestones.map((m, idx) => ({
        id: sanitizeText(m.id || `milestone-${idx + 1}`, 40),
        level: idx + 1,
        title: sanitizeText(m.title, 100),
        description: sanitizeText(m.description, 240),
        diamondsRequired: Math.max(1, sanitizePositiveInt(m.diamondsRequired, 10)),
        rewardPartner: sanitizeText(m.rewardPartner || 'ReliefRoute Partner', 80),
        active: Boolean(m.active),
      }));
      await dbStore.updateItem<SystemConfigEntity>(cfg.PK, cfg.SK, cfg.version, (cur) => ({
        ...cur,
        rewardMilestones: cleaned,
      }));
      await recordAuditLog(req.user!.userId, 'admin', 'REWARD_MILESTONES_UPDATED', cfg.PK, `Updated ${cleaned.length} reward tiers.`);
      res.json({ rewardMilestones: cleaned });
    } catch (err) {
      res.status(500).json({ error: (err as Error).message });
    }
  });

  router.post('/admin/create-admin', requireAuth, requireRole('admin'), async (req: AuthenticatedRequest, res) => {
    try {
      const email = sanitizeText(req.body.email, 120).toLowerCase();
      const fullName = sanitizeText(req.body.fullName, 100);
      const password = typeof req.body.password === 'string' ? req.body.password : '';
      if (!email || !email.includes('@') || password.length < 8 || !fullName) {
        res.status(400).json({ error: 'Valid name, email, and 8+ character password are required.' });
        return;
      }
      const existing = dbStore.queryByGSI1<UserEntity>('ENTITY#USER', `EMAIL#${email}`)[0];
      if (existing) {
        res.status(409).json({ error: 'Email already registered.' });
        return;
      }
      const now = new Date().toISOString();
      const userId = `admin-${crypto.randomBytes(4).toString('hex')}`;
      const user: UserEntity = {
        PK: `USER#${userId}`,
        SK: 'PROFILE',
        GSI1PK: 'ENTITY#USER',
        GSI1SK: `EMAIL#${email}`,
        GSI2PK: 'ROLE#admin',
        GSI2SK: userId,
        entityType: 'USER',
        version: 1,
        createdAt: now,
        updatedAt: now,
        userId,
        email,
        passwordHash: hashPassword(password),
        role: 'admin',
        status: 'active',
        fullName,
        phone: sanitizeText(req.body.phone || '+91-98110-12345', 30),
      };
      await dbStore.putItem(user, { conditionMustNotExist: true });
      await recordAuditLog(req.user!.userId, 'admin', 'ADMIN_CREATED', user.PK, `Created admin ${email}`);
      res.status(201).json({ ok: true });
    } catch (err) {
      res.status(500).json({ error: (err as Error).message });
    }
  });

  // ALLOCATION SIMULATOR (uses exact same computeAdaptiveAllocations engine)
  router.post('/admin/simulator/run', requireAuth, requireRole('admin'), (req, res) => {
    try {
      const availableBlankets = sanitizePositiveInt(req.body.availableBlankets, 100);
      const customWeights = req.body.weights
        ? ({ ...getColdScoreWeights(), ...req.body.weights } as ColdScoreWeights)
        : getColdScoreWeights();

      const customShelters = Array.isArray(req.body.shelters) ? req.body.shelters : [];
      const inputs: ShelterAllocationInput[] = customShelters.map((s: Record<string, unknown>) => {
        const residentsCount = Math.max(1, sanitizePositiveInt(s.residentsCount, 80));
        const availableStock = sanitizePositiveInt(s.availableStock, 0);
        const requiredStock = sanitizePositiveInt(s.requiredStock, residentsCount);
        const verifiedShortage = Math.max(0, requiredStock - availableStock);
        const tempC = Number(s.temperatureC ?? 4.0);
        const coldHoursNext12h = Math.max(0, Math.min(12, Number(s.coldHoursNext12h ?? 6)));
        const distanceKm = Math.max(0.5, Number(s.distanceKm ?? 5));
        const estimatedMinutes = Math.max(10, Number(s.estimatedMinutes ?? estimateDeliveryMinutes(distanceKm)));

        return {
          shelterId: sanitizeText(s.shelterId, 40),
          shelterName: sanitizeText(s.shelterName, 120),
          neighborhood: sanitizeText(s.neighborhood || 'Simulated District', 80),
          residentsCount,
          availableStock,
          requiredStock,
          verifiedShortage,
          vulnerableCounts: {
            pregnantWomen: sanitizePositiveInt((s.vulnerableCounts as Record<string, unknown>)?.pregnantWomen, 2),
            seniors: sanitizePositiveInt((s.vulnerableCounts as Record<string, unknown>)?.seniors, 10),
            children: sanitizePositiveInt((s.vulnerableCounts as Record<string, unknown>)?.children, 10),
            disabilities: sanitizePositiveInt((s.vulnerableCounts as Record<string, unknown>)?.disabilities, 5),
          },
          temperatureC: tempC,
          feelsLikeC: Number((tempC - 2.0).toFixed(1)),
          precipitationProb: tempC < 3 ? 65 : 25,
          coldHoursNext12h,
          weatherCondition: tempC < 2 ? 'Simulated Freezing Mix' : 'Simulated Cold Overcast',
          weatherSource: 'simulated',
          distanceKm,
          estimatedMinutes,
        };
      });

      const result = computeAdaptiveAllocations(availableBlankets, inputs, customWeights);
      res.json({
        simulated: true,
        availableBlankets,
        weights: customWeights,
        ...result,
      });
    } catch (err) {
      res.status(500).json({ error: (err as Error).message });
    }
  });

  router.get('/admin/reports/export', requireAuth, requireRole('admin'), (_req, res) => {
    const stats = computePublicImpactStats();
    const shelters = dbStore.queryByEntityType<ShelterEntity>('SHELTER');
    const deliveries = dbStore.queryByEntityType<DeliveryEntity>('DELIVERY');
    res.json({
      generatedAt: new Date().toISOString(),
      platformStats: stats,
      shelterFulfillment: shelters
        .filter((s) => s.verifiedStatus === 'approved')
        .map((s) => {
          const inv = dbStore.getItem<InventoryEntity>(`INV#SHELTER#${s.shelterId}`, 'CAT#Blankets');
          const avail = inv?.availableStock ?? 0;
          const pct = Math.min(100, Math.round((avail / Math.max(1, s.residentsCount)) * 100));
          return {
            shelterId: s.shelterId,
            name: s.name,
            residentsCount: s.residentsCount,
            blanketsAvailable: avail,
            fulfillmentPercent: pct,
          };
        }),
      verifiedDeliveriesCount: deliveries.filter((d) => d.shelterConfirmedQty !== undefined).length,
    });
  });

  return router;
}
