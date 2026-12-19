import crypto from 'crypto';
import { SNSClient, PublishCommand } from '@aws-sdk/client-sns';
import type { PhoneOtpEntity } from '../types/reliefroute.ts';
import { dbStore } from './dynamodbStore.ts';

export type PhoneValidationResult =
  | { ok: true; normalized: string; masked: string }
  | { ok: false; error: string };

const OTP_TTL_MS = 5 * 60 * 1000; // 5 minutes
const RESEND_COOLDOWN_MS = 30 * 1000; // 30 seconds
const VERIFY_TOKEN_TTL_MS = 15 * 60 * 1000; // 15 minutes
const MAX_OTP_ATTEMPTS = 5;

export function maskPhoneNumber(normalized: string): string {
  if (normalized.length <= 6) return normalized;
  const prefix = normalized.slice(0, 3);
  const last4 = normalized.slice(-4);
  return `${prefix} ******${last4}`;
}

/**
 * Normalizes and validates phone numbers (Indian 10-digit mobile numbers default to +91,
 * plus valid E.164 international mobile numbers).
 */
export function normalizeAndValidatePhone(rawPhone: unknown): PhoneValidationResult {
  if (typeof rawPhone !== 'string') {
    return { ok: false, error: 'Phone number is required.' };
  }

  const cleaned = rawPhone.replace(/[\s\-().]/g, '').trim();
  if (!cleaned) {
    return { ok: false, error: 'Phone number is required.' };
  }

  let normalized = '';
  const indianTen = cleaned.match(/^(?:\+91|91|0)?([6-9]\d{9})$/);
  if (indianTen) {
    normalized = `+91${indianTen[1]}`;
  } else if (/^\+91\d+$/.test(cleaned)) {
    return {
      ok: false,
      error: 'Please enter a valid 10-digit Indian mobile number starting with 6, 7, 8, or 9.',
    };
  } else if (/^\+[1-9]\d{7,14}$/.test(cleaned)) {
    normalized = cleaned;
  } else {
    return {
      ok: false,
      error: 'Please enter a valid 10-digit Indian mobile number (e.g. +91 98110 12345).',
    };
  }

  if (/^(\+91)?(\d)\2{9}$/.test(normalized.replace('+91', ''))) {
    return { ok: false, error: 'Please enter a valid active mobile number.' };
  }

  return {
    ok: true,
    normalized,
    masked: maskPhoneNumber(normalized),
  };
}

function hashSecret(value: string, salt: string): string {
  return crypto.createHmac('sha256', salt).update(value).digest('hex');
}

function timingSafeHexEqual(aHex: string, bHex: string): boolean {
  const aBuf = Buffer.from(aHex, 'hex');
  const bBuf = Buffer.from(bHex, 'hex');
  if (aBuf.length !== bBuf.length) return false;
  return crypto.timingSafeEqual(aBuf, bBuf);
}

async function dispatchSmsViaAwsSns(
  normalizedPhone: string,
  otp: string
): Promise<{ deliveryMode: 'sns' | 'sandbox_fallback'; notice?: string }> {
  const snsEnabled = process.env.AWS_SNS_SMS_ENABLED !== 'false';
  const region = process.env.AWS_REGION?.trim();
  const accessKeyId = process.env.AWS_ACCESS_KEY_ID?.trim();
  const secretAccessKey = process.env.AWS_SECRET_ACCESS_KEY?.trim();

  if (snsEnabled && region && accessKeyId && secretAccessKey) {
    try {
      const client = new SNSClient({ region });
      const senderId = (process.env.AWS_SNS_SENDER_ID || 'RLFRTE').replace(/[^A-Za-z0-9]/g, '').slice(0, 11);
      await client.send(
        new PublishCommand({
          PhoneNumber: normalizedPhone,
          Message: `Your ReliefRoute verification code is ${otp}. Valid for 5 minutes. Do not share this OTP with anyone.`,
          MessageAttributes: {
            'AWS.SNS.SMS.SMSType': {
              DataType: 'String',
              StringValue: 'Transactional',
            },
            ...(senderId
              ? {
                  'AWS.SNS.SMS.SenderID': {
                    DataType: 'String',
                    StringValue: senderId,
                  },
                }
              : {}),
          },
        })
      );
      return { deliveryMode: 'sns' };
    } catch (err) {
      console.warn('[ReliefRoute OTP] Amazon SNS publish failed, falling back to sandbox OTP mode:', err);
      return {
        deliveryMode: 'sandbox_fallback',
        notice:
          'Amazon SNS SMS delivery could not be reached from this environment. Sandbox OTP fallback is active for verification.',
      };
    }
  }

  console.info(`[ReliefRoute OTP Sandbox] Verification code for ${normalizedPhone}: ${otp}`);
  return {
    deliveryMode: 'sandbox_fallback',
    notice:
      'Amazon SNS SMS credentials are not configured in this environment. Sandbox OTP fallback is active so you can test phone verification.',
  };
}

export async function issuePhoneOtp(rawPhone: unknown): Promise<
  | {
      ok: true;
      normalizedPhone: string;
      maskedPhone: string;
      expiresInSeconds: number;
      resendCooldownSeconds: number;
      deliveryMode: 'sns' | 'sandbox_fallback';
      sandboxOtp?: string;
      notice?: string;
    }
  | { ok: false; status: number; error: string; retryAfterSeconds?: number }
> {
  const validated = normalizeAndValidatePhone(rawPhone);
  if (!validated.ok) {
    return { ok: false, status: 400, error: validated.error };
  }

  const pk = `OTP#${validated.normalized}`;
  const sk = 'PHONE_VERIFY';
  const existing = dbStore.getItem<PhoneOtpEntity>(pk, sk);
  const nowMs = Date.now();

  if (existing) {
    const resendAfterMs = new Date(existing.resendAvailableAt).getTime();
    if (resendAfterMs > nowMs) {
      const waitSec = Math.max(1, Math.ceil((resendAfterMs - nowMs) / 1000));
      return {
        ok: false,
        status: 429,
        error: `Please wait ${waitSec}s before requesting another OTP.`,
        retryAfterSeconds: waitSec,
      };
    }
  }

  const otp = crypto.randomInt(100000, 1000000).toString();
  const otpSalt = crypto.randomBytes(16).toString('hex');
  const otpHash = hashSecret(`${validated.normalized}:${otp}`, otpSalt);
  const nowIso = new Date(nowMs).toISOString();
  const expiresAt = new Date(nowMs + OTP_TTL_MS).toISOString();
  const resendAvailableAt = new Date(nowMs + RESEND_COOLDOWN_MS).toISOString();

  if (existing) {
    await dbStore.updateItem<PhoneOtpEntity>(pk, sk, existing.version, (cur) => ({
      ...cur,
      otpHash,
      otpSalt,
      expiresAt,
      resendAvailableAt,
      attempts: 0,
      maxAttempts: MAX_OTP_ATTEMPTS,
      verified: false,
      verificationTokenHash: undefined,
      verificationTokenExpiresAt: undefined,
    }));
  } else {
    const record: PhoneOtpEntity = {
      PK: pk,
      SK: sk,
      entityType: 'PHONE_OTP',
      version: 1,
      createdAt: nowIso,
      updatedAt: nowIso,
      phone: validated.normalized,
      otpHash,
      otpSalt,
      expiresAt,
      resendAvailableAt,
      attempts: 0,
      maxAttempts: MAX_OTP_ATTEMPTS,
      verified: false,
    };
    await dbStore.putItem(record);
  }

  const smsResult = await dispatchSmsViaAwsSns(validated.normalized, otp);
  return {
    ok: true,
    normalizedPhone: validated.normalized,
    maskedPhone: validated.masked,
    expiresInSeconds: Math.floor(OTP_TTL_MS / 1000),
    resendCooldownSeconds: Math.floor(RESEND_COOLDOWN_MS / 1000),
    deliveryMode: smsResult.deliveryMode,
    ...(smsResult.deliveryMode === 'sandbox_fallback' ? { sandboxOtp: otp } : {}),
    ...(smsResult.notice ? { notice: smsResult.notice } : {}),
  };
}

export async function verifyPhoneOtpCode(
  rawPhone: unknown,
  rawOtp: unknown
): Promise<
  | {
      ok: true;
      normalizedPhone: string;
      maskedPhone: string;
      phoneVerificationToken: string;
    }
  | { ok: false; status: number; error: string }
> {
  const validated = normalizeAndValidatePhone(rawPhone);
  if (!validated.ok) {
    return { ok: false, status: 400, error: validated.error };
  }

  const otp = typeof rawOtp === 'string' ? rawOtp.replace(/\s+/g, '').trim() : '';
  if (!/^\d{6}$/.test(otp)) {
    return { ok: false, status: 400, error: 'Please enter the 6-digit numeric OTP code.' };
  }

  const pk = `OTP#${validated.normalized}`;
  const sk = 'PHONE_VERIFY';
  const record = dbStore.getItem<PhoneOtpEntity>(pk, sk);
  if (!record) {
    return { ok: false, status: 400, error: 'No active OTP found for this phone number. Please request a new OTP.' };
  }

  const nowMs = Date.now();
  if (new Date(record.expiresAt).getTime() < nowMs) {
    return { ok: false, status: 400, error: 'This OTP has expired. Please request a fresh OTP.' };
  }
  if (record.attempts >= record.maxAttempts) {
    return { ok: false, status: 429, error: 'Maximum OTP attempts reached. Please request a new OTP.' };
  }

  const candidateHash = hashSecret(`${validated.normalized}:${otp}`, record.otpSalt);
  if (!timingSafeHexEqual(candidateHash, record.otpHash)) {
    const nextAttempts = record.attempts + 1;
    await dbStore.updateItem<PhoneOtpEntity>(pk, sk, record.version, (cur) => ({
      ...cur,
      attempts: nextAttempts,
    }));
    const remaining = Math.max(0, record.maxAttempts - nextAttempts);
    return {
      ok: false,
      status: 400,
      error:
        remaining > 0
          ? `Incorrect OTP code. ${remaining} attempt${remaining === 1 ? '' : 's'} remaining.`
          : 'Incorrect OTP code. Maximum attempts reached — please request a new OTP.',
    };
  }

  const verificationToken = crypto.randomBytes(24).toString('hex');
  const verificationTokenHash = hashSecret(verificationToken, record.otpSalt);
  const verificationTokenExpiresAt = new Date(nowMs + VERIFY_TOKEN_TTL_MS).toISOString();

  await dbStore.updateItem<PhoneOtpEntity>(pk, sk, record.version, (cur) => ({
    ...cur,
    verified: true,
    verificationTokenHash,
    verificationTokenExpiresAt,
  }));

  return {
    ok: true,
    normalizedPhone: validated.normalized,
    maskedPhone: validated.masked,
    phoneVerificationToken: verificationToken,
  };
}

export async function consumePhoneVerificationToken(
  rawPhone: unknown,
  rawToken: unknown
): Promise<{ ok: true; normalizedPhone: string } | { ok: false; error: string }> {
  const validated = normalizeAndValidatePhone(rawPhone);
  if (!validated.ok) {
    return { ok: false, error: validated.error };
  }

  const token = typeof rawToken === 'string' ? rawToken.trim() : '';
  if (!token) {
    return {
      ok: false,
      error: 'Please verify your phone number with the 6-digit OTP before creating your account.',
    };
  }

  const pk = `OTP#${validated.normalized}`;
  const sk = 'PHONE_VERIFY';
  const record = dbStore.getItem<PhoneOtpEntity>(pk, sk);
  if (
    !record ||
    !record.verified ||
    !record.verificationTokenHash ||
    !record.verificationTokenExpiresAt
  ) {
    return {
      ok: false,
      error: 'Phone verification not found or incomplete. Please request and verify an OTP first.',
    };
  }

  if (new Date(record.verificationTokenExpiresAt).getTime() < Date.now()) {
    return {
      ok: false,
      error: 'Your phone verification expired. Please request and verify a fresh OTP.',
    };
  }

  const candidateHash = hashSecret(token, record.otpSalt);
  if (!timingSafeHexEqual(candidateHash, record.verificationTokenHash)) {
    return {
      ok: false,
      error: 'Phone verification token does not match this phone number. Please re-verify your OTP.',
    };
  }

  // Consume token so it cannot be replayed
  await dbStore.updateItem<PhoneOtpEntity>(pk, sk, record.version, (cur) => ({
    ...cur,
    verified: false,
    verificationTokenHash: undefined,
    verificationTokenExpiresAt: undefined,
  }));

  return { ok: true, normalizedPhone: validated.normalized };
}
