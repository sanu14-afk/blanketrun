import React, { useEffect, useState } from 'react';
import {
  ArrowLeft,
  ArrowRight,
  Building2,
  CheckCircle2,
  HeartHandshake,
  KeyRound,
  Lock,
  PhoneCall,
  ShieldAlert,
  ShieldCheck,
  Truck,
  UserCheck,
} from 'lucide-react';
import type { UserRole } from '../types/reliefroute.ts';
import { type AuthUser, useAuth } from '../context/AuthContext.tsx';
import { usePopup } from '../context/PopupContext.tsx';
import { PasswordInput } from '../components/PasswordInput.tsx';

interface AuthPageProps {
  initialMode: 'login' | 'register';
  initialRole: UserRole;
  onBackHome: () => void;
  onSuccess: (role: UserRole) => void;
}

interface RoleConfig {
  role: UserRole;
  label: string;
  tagline: string;
  headline: string;
  accentText: string;
  accentBorder: string;
  icon: React.ComponentType<{ className?: string }>;
  journey: Array<{ step: string; title: string; detail: string }>;
}

const ROLE_CONFIGS: RoleConfig[] = [
  {
    role: 'donor',
    label: 'Donor',
    tagline: 'Pledge winter supplies, track hub intake & earn verified diamonds',
    headline: 'Turn spare warmth into verified night-shelter relief.',
    accentText: 'text-teal-300',
    accentBorder: 'border-teal-500/40',
    icon: HeartHandshake,
    journey: [
      {
        step: '01',
        title: 'Register Your Bundle',
        detail: 'Log blankets, jackets, or winter kits and choose hub drop-off or pickup.',
      },
      {
        step: '02',
        title: 'Hub Confirms Intake',
        detail: 'Once the coordinator scans and counts your bundle, +1 Diamond is credited.',
      },
      {
        step: '03',
        title: 'Track Every Kilometer',
        detail: 'Follow live Cold Score routing until the shelter confirms final receipt.',
      },
    ],
  },
  {
    role: 'volunteer',
    label: 'Volunteer',
    tagline: 'Claim conflict-free delivery routes matched to your vehicle & radius',
    headline: 'Be the last-mile link between warm hubs and freezing nights.',
    accentText: 'text-emerald-300',
    accentBorder: 'border-emerald-500/40',
    icon: Truck,
    journey: [
      {
        step: '01',
        title: 'Atomic Route Lock',
        detail: 'Claim an approved dispatch ticket — locked exclusively to your vehicle.',
      },
      {
        step: '02',
        title: 'Hub Pickup Scan',
        detail: 'Load verified stock at the collection hub and switch status to In Transit.',
      },
      {
        step: '03',
        title: 'Shelter Drop-Off',
        detail: 'Deliver directly to shelter leads and log completed route milestones.',
      },
    ],
  },
  {
    role: 'shelter',
    label: 'Shelter',
    tagline: 'Submit verified shortages, inspect incoming dispatches & confirm drops',
    headline: 'Request exact winter capacity with zero duplicate guesswork.',
    accentText: 'text-amber-300',
    accentBorder: 'border-amber-500/40',
    icon: Building2,
    journey: [
      {
        step: '01',
        title: 'Submit Real Shortage',
        detail: 'Enter resident counts and current stock — validated against shelter capacity.',
      },
      {
        step: '02',
        title: 'Automatic Cold Priority',
        detail: 'Open-Meteo forecasts prioritize shelters with highest cold person-hours.',
      },
      {
        step: '03',
        title: 'Count & Confirm Receipt',
        detail: 'Verify delivered blankets so cupboard stock updates live across the network.',
      },
    ],
  },
  {
    role: 'admin',
    label: 'Admin',
    tagline: 'Verify shelters, confirm hub intake & audit Cold Score weights',
    headline: 'Govern network trust, intake verification, and dispatch math.',
    accentText: 'text-sky-300',
    accentBorder: 'border-sky-500/40',
    icon: ShieldCheck,
    journey: [
      {
        step: '01',
        title: 'Verify Shelter & Hub Intake',
        detail: 'Approve new shelters and mark physical donor bundles received at hubs.',
      },
      {
        step: '02',
        title: 'Run Live Cold Allocation',
        detail: 'Match hub inventory to freezing shelters via weather & vulnerability weights.',
      },
      {
        step: '03',
        title: 'Audit & Override Safely',
        detail: 'Inspect every dispatch decision, resolve disputes, and tune Cold Score weights.',
      },
    ],
  },
];

const inputClasses =
  'w-full rounded-lg border border-stone-300 bg-stone-50/60 px-3.5 py-2.5 text-sm text-slate-900 placeholder:text-slate-400 focus:bg-white focus:border-teal-700 focus:ring-2 focus:ring-teal-700/10 focus:outline-none';

export function AuthPage({
  initialMode,
  initialRole,
  onBackHome,
  onSuccess,
}: AuthPageProps) {
  const { setSession, apiFetch } = useAuth();
  const { showPopup } = usePopup();
  const [mode, setMode] = useState<'login' | 'register'>(initialMode);
  const [role, setRole] = useState<UserRole>(
    initialMode === 'register' && initialRole === 'admin' ? 'donor' : initialRole
  );
  const [error, setError] = useState<string | null>(null);
  const [info, setInfo] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  // Admin bootstrap status
  const [adminStatus, setAdminStatus] = useState<{
    hasAdmin: boolean;
    envPasscodeConfigured: boolean;
  } | null>(null);
  const [adminBootstrapPasscode, setAdminBootstrapPasscode] = useState('');
  const [showAdminReset, setShowAdminReset] = useState(false);

  // Shared login/register fields
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [fullName, setFullName] = useState('');
  const [phone, setPhone] = useState('');
  const [location, setLocation] = useState('Connaught Place, New Delhi');
  const [pinCode, setPinCode] = useState('110001');

  // Donor fields
  const [preferredMethod, setPreferredMethod] = useState<'Drop-off at collection point' | 'Eligible pickup'>(
    'Drop-off at collection point'
  );
  const [referralCode, setReferralCode] = useState('');

  // Volunteer fields
  const [transportation, setTransportation] = useState('SUV');
  const [deliveryRadiusKm, setDeliveryRadiusKm] = useState(25);
  const [availability, setAvailability] = useState('Available');

  // Shelter fields
  const [shelterName, setShelterName] = useState('');
  const [registrationNumber, setRegistrationNumber] = useState('');
  const [address, setAddress] = useState('');
  const [neighborhood, setNeighborhood] = useState('');
  const [capacity, setCapacity] = useState(80);
  const [residentsCount, setResidentsCount] = useState(60);
  const [currentBlankets, setCurrentBlankets] = useState(15);
  const [currentJackets, setCurrentJackets] = useState(10);
  const [currentWinterClothing, setCurrentWinterClothing] = useState(12);
  const [pregnantWomen, setPregnantWomen] = useState(2);
  const [seniors, setSeniors] = useState(14);
  const [children, setChildren] = useState(12);
  const [disabilities, setDisabilities] = useState(5);
  const [verificationDocName, setVerificationDocName] = useState('ngo_darpan_shelter_cert.pdf');
  const [publicVisibility, setPublicVisibility] = useState(true);

  // Phone OTP verification state (registration)
  const [otpCode, setOtpCode] = useState('');
  const [otpSent, setOtpSent] = useState(false);
  const [otpSending, setOtpSending] = useState(false);
  const [otpVerifying, setOtpVerifying] = useState(false);
  const [resendCooldown, setResendCooldown] = useState(0);
  const [phoneVerified, setPhoneVerified] = useState(false);
  const [phoneVerificationToken, setPhoneVerificationToken] = useState('');
  const [sandboxOtpNotice, setSandboxOtpNotice] = useState<{ code?: string; notice?: string } | null>(
    null
  );

  useEffect(() => {
    apiFetch<{ hasAdmin: boolean; envPasscodeConfigured: boolean }>('/api/auth/admin-status')
      .then(setAdminStatus)
      .catch(() => setAdminStatus({ hasAdmin: false, envPasscodeConfigured: false }));
  }, [apiFetch]);

  useEffect(() => {
    if (resendCooldown <= 0) return;
    const timer = window.setInterval(() => {
      setResendCooldown((prev) => (prev > 1 ? prev - 1 : 0));
    }, 1000);
    return () => window.clearInterval(timer);
  }, [resendCooldown]);

  const resetPhoneVerification = () => {
    setOtpCode('');
    setOtpSent(false);
    setResendCooldown(0);
    setPhoneVerified(false);
    setPhoneVerificationToken('');
    setSandboxOtpNotice(null);
  };

  const switchRole = (nextRole: UserRole) => {
    setRole(nextRole);
    setError(null);
    setInfo(null);
    setShowAdminReset(false);
    if (nextRole === 'admin' && mode === 'register') {
      setMode('login');
    }
  };

  const handlePhoneChange = (nextVal: string) => {
    setPhone(nextVal);
    if (otpSent || phoneVerified || phoneVerificationToken) {
      resetPhoneVerification();
    }
  };

  const handleSendOtp = async () => {
    setError(null);
    setInfo(null);
    setOtpSending(true);
    try {
      const res = await apiFetch<{
        ok: boolean;
        normalizedPhone: string;
        maskedPhone: string;
        expiresInSeconds: number;
        resendCooldownSeconds: number;
        deliveryMode: 'sns' | 'sandbox_fallback';
        sandboxOtp?: string;
        notice?: string;
      }>('/api/auth/phone/send-otp', {
        method: 'POST',
        body: JSON.stringify({ phone }),
      });
      setPhone(res.normalizedPhone);
      setOtpSent(true);
      setPhoneVerified(false);
      setPhoneVerificationToken('');
      setOtpCode('');
      setResendCooldown(res.resendCooldownSeconds || 30);
      setSandboxOtpNotice(
        res.deliveryMode === 'sandbox_fallback'
          ? { code: res.sandboxOtp, notice: res.notice }
          : null
      );
      setInfo(`6-digit OTP sent to ${res.maskedPhone}. Valid for 5 minutes.`);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setOtpSending(false);
    }
  };

  const handleVerifyOtp = async () => {
    setError(null);
    setInfo(null);
    setOtpVerifying(true);
    try {
      const res = await apiFetch<{
        ok: boolean;
        normalizedPhone: string;
        maskedPhone: string;
        phoneVerificationToken: string;
      }>('/api/auth/phone/verify-otp', {
        method: 'POST',
        body: JSON.stringify({ phone, otp: otpCode }),
      });
      setPhone(res.normalizedPhone);
      setPhoneVerified(true);
      setPhoneVerificationToken(res.phoneVerificationToken);
      setSandboxOtpNotice(null);
      setInfo(`Mobile number ${res.maskedPhone} verified successfully.`);
      showPopup({
        title: 'OTP Verified!',
        message: 'Boom! Your phone is verified and ready to join the warmth squad! 📱✨',
        emoji: '✅',
        tone: 'teal',
      });
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setOtpVerifying(false);
    }
  };

  const handleLoginSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setInfo(null);
    setSubmitting(true);
    try {
      const data = await apiFetch<{ token: string; user: AuthUser }>('/api/auth/login', {
        method: 'POST',
        body: JSON.stringify({ email, password, role }),
      });
      setSession(data.token, data.user);
      showPopup({
        title: 'Welcome Back, Legend!',
        message: `Signed into ${data.user.role.charAt(0).toUpperCase() + data.user.role.slice(1)} Portal — let's outrun the winter chill! 🔥🧣`,
        emoji: '🙌',
        tone: 'teal',
      });
      onSuccess(data.user.role);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setSubmitting(false);
    }
  };

  const handleAdminBootstrapSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setSubmitting(true);
    try {
      const data = await apiFetch<{ token: string; user: AuthUser }>('/api/auth/admin-bootstrap', {
        method: 'POST',
        body: JSON.stringify({
          email,
          fullName: fullName || 'ReliefRoute Administrator',
          password,
          passcode: adminBootstrapPasscode,
        }),
      });
      setSession(data.token, data.user);
      showPopup({
        title: 'Admin Console Claimed!',
        message: 'Welcome to command center, Boss! 🛡️❄️ Ready to keep the whole network warm!',
        emoji: '👑',
        tone: 'navy',
      });
      onSuccess('admin');
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setSubmitting(false);
    }
  };

  const handleAdminResetSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setInfo(null);
    setSubmitting(true);
    try {
      const data = await apiFetch<{ token: string; user: AuthUser }>('/api/auth/admin-reset', {
        method: 'POST',
        body: JSON.stringify({
          email,
          newPassword: password,
          passcode: adminBootstrapPasscode,
        }),
      });
      setSession(data.token, data.user);
      onSuccess('admin');
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setSubmitting(false);
    }
  };

  const handleRegisterSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setInfo(null);
    if (role === 'admin') {
      setError('Public admin registration is disabled.');
      return;
    }
    if (!phoneVerified || !phoneVerificationToken) {
      setError('Please verify your mobile number using the 6-digit OTP before creating your account.');
      return;
    }
    setSubmitting(true);
    try {
      const payload =
        role === 'donor'
          ? {
              role,
              fullName,
              email,
              phone,
              phoneVerificationToken,
              password,
              location,
              pinCode,
              preferredMethod,
              referralCode,
            }
          : role === 'volunteer'
          ? {
              role,
              fullName,
              email,
              phone,
              phoneVerificationToken,
              password,
              location,
              pinCode,
              transportation,
              deliveryRadiusKm,
              availability,
            }
          : {
              role,
              shelterName,
              registrationNumber,
              fullName,
              email,
              phone,
              phoneVerificationToken,
              password,
              address,
              neighborhood,
              pinCode,
              capacity,
              residentsCount,
              currentBlankets,
              currentJackets,
              currentWinterClothing,
              pregnantWomen,
              seniors,
              children,
              disabilities,
              verificationDocName,
              publicVisibility,
            };

      const data = await apiFetch<{ token: string; user: AuthUser; message?: string }>(
        '/api/auth/register',
        {
          method: 'POST',
          body: JSON.stringify(payload),
        }
      );
      setSession(data.token, data.user);
      const joinLine =
        data.user.role === 'donor'
          ? 'Thank you for joining our family! Official Warmth Dealer unlocked — blankets are cheering already! 🫶🧣'
          : data.user.role === 'volunteer'
          ? 'Thank you for joining our family! Cape optional, trunk space mandatory — let us outrun the cold! 🚐💨'
          : 'Thank you for joining our family! Your shelter is in the express verification queue — warmth is on the way! 🏠✨';
      showPopup({
        title: 'Welcome to the ReliefRoute Family!',
        message: joinLine,
        emoji: data.user.role === 'donor' ? '🫶' : data.user.role === 'volunteer' ? '🚐' : '🏠',
        tone: 'emerald',
      });
      onSuccess(data.user.role);
    } catch (err) {
      setError((err as Error).message);
    } finally {
      setSubmitting(false);
    }
  };

  const showFirstRunAdminSetup =
    role === 'admin' &&
    mode === 'login' &&
    adminStatus &&
    !adminStatus.hasAdmin;

  const activeRoleConfig = ROLE_CONFIGS.find((c) => c.role === role) || ROLE_CONFIGS[0];
  const ActiveRoleIcon = activeRoleConfig.icon;
  const visibleRoles = ROLE_CONFIGS.filter((t) => !(mode === 'register' && t.role === 'admin'));

  return (
    <div className="min-h-screen bg-[#F8F7F4] text-slate-900 px-4 py-6 sm:px-6 lg:py-10">
      <div className="mx-auto max-w-6xl">
        {/* Clean Minimal Top Bar */}
        <div className="mb-6 flex items-center justify-between gap-4">
          <button
            onClick={onBackHome}
            className="inline-flex items-center gap-2 rounded-full border border-stone-300 bg-white px-4 py-2 text-xs font-semibold text-slate-700 shadow-xs hover:bg-stone-50 hover:text-slate-900 cursor-pointer"
          >
            <ArrowLeft className="h-3.5 w-3.5" /> Back to ReliefRoute
          </button>
          <span className="font-display text-lg font-bold tracking-tight text-slate-900 whitespace-nowrap shrink-0">
            ReliefRoute
          </span>
        </div>

        {/* Split-Stage Portal Architecture */}
        <div className="grid grid-cols-1 overflow-hidden rounded-2xl border border-stone-200 bg-white shadow-sm lg:grid-cols-12">
          {/* Left Adaptive Command Stage */}
          <aside className="flex flex-col justify-between bg-[#0B131E] bg-editorial-grid p-7 text-white sm:p-9 lg:col-span-5">
            <div>
              <div className="flex items-center justify-between gap-3">
                <div className="inline-flex items-center gap-2.5">
                  <div className={`flex h-9 w-9 items-center justify-center rounded-full border bg-white/5 ${activeRoleConfig.accentBorder}`}>
                    <ActiveRoleIcon className={`h-4 w-4 ${activeRoleConfig.accentText}`} />
                  </div>
                  <span className={`font-mono text-xs font-semibold uppercase tracking-widest ${activeRoleConfig.accentText}`}>
                    {activeRoleConfig.label} Portal
                  </span>
                </div>
                <span className="font-mono text-[11px] text-slate-400">
                  {mode === 'login' ? 'AUTH / SIGN IN' : 'AUTH / ONBOARD'}
                </span>
              </div>

              <h2 className="mt-6 font-display text-2xl font-bold leading-tight tracking-tight text-white sm:text-3xl">
                {activeRoleConfig.headline}
              </h2>
              <p className="mt-2.5 text-sm leading-relaxed text-slate-300">
                {activeRoleConfig.tagline}.
              </p>

              {/* Dynamic Role Journey Breakdown */}
              <div className="mt-8 border-t border-white/10 pt-6 space-y-5">
                <div className="text-[11px] font-mono uppercase tracking-widest text-slate-400">
                  Inside the {activeRoleConfig.label} Workspace
                </div>
                {activeRoleConfig.journey.map((item) => (
                  <div key={item.step} className="flex items-start gap-3.5">
                    <span className={`font-mono text-xs font-semibold pt-0.5 ${activeRoleConfig.accentText}`}>
                      {item.step}
                    </span>
                    <div>
                      <div className="text-sm font-semibold text-white">{item.title}</div>
                      <p className="mt-0.5 text-xs leading-relaxed text-slate-400">{item.detail}</p>
                    </div>
                  </div>
                ))}
              </div>
            </div>

            <div className="mt-10 border-t border-white/10 pt-5 text-[11px] font-mono text-slate-400">
              OTP-Verified Identity · Role-Locked Session · Live Weather Dispatch
            </div>
          </aside>

          {/* Right Form Workspace */}
          <div className="p-6 sm:p-8 lg:col-span-7 lg:p-10">
            {/* Header + Segmented Sign In / Create Account */}
            <div className="flex flex-wrap items-center justify-between gap-4">
              <div>
                <h1 className="font-display text-2xl font-bold tracking-tight text-slate-900">
                  {mode === 'login' ? 'Access Your Workspace' : 'Create Verified Account'}
                </h1>
                <p className="mt-1 text-xs text-slate-500">
                  Pick your role dock below — each portal isolates strictly to your permissions.
                </p>
              </div>

              <div
                role="tablist"
                aria-label="Authentication mode"
                className="inline-flex items-center rounded-full border border-stone-200 bg-stone-100 p-1"
              >
                <button
                  type="button"
                  role="tab"
                  aria-selected={mode === 'login'}
                  onClick={() => {
                    setMode('login');
                    setError(null);
                  }}
                  className={`rounded-full px-4 py-1.5 text-xs font-semibold transition-all cursor-pointer ${
                    mode === 'login'
                      ? 'bg-[#0B131E] text-white shadow-sm'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  Sign In
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={mode === 'register'}
                  onClick={() => {
                    setMode('register');
                    if (role === 'admin') setRole('donor');
                    setError(null);
                  }}
                  className={`rounded-full px-4 py-1.5 text-xs font-semibold transition-all cursor-pointer ${
                    mode === 'register'
                      ? 'bg-[#0B131E] text-white shadow-sm'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  Create Account
                </button>
              </div>
            </div>

            {/* Distinctive Role Portal Switcher Dock */}
            <div className="mt-6">
              <div className="mb-2 flex items-center justify-between text-[11px] font-mono uppercase tracking-wider text-slate-500">
                <span>Select Portal Role</span>
                <span>{visibleRoles.length} Active Portals</span>
              </div>
              <div
                role="tablist"
                aria-label="Portal role selector"
                className={`grid gap-1.5 rounded-2xl border border-stone-200 bg-stone-100/90 p-1.5 ${
                  visibleRoles.length === 4 ? 'grid-cols-2 sm:grid-cols-4' : 'grid-cols-3'
                }`}
              >
                {visibleRoles.map((t) => {
                  const Icon = t.icon;
                  const active = role === t.role;
                  return (
                    <button
                      key={t.role}
                      type="button"
                      role="tab"
                      aria-selected={active}
                      onClick={() => switchRole(t.role)}
                      className={`group relative flex items-center justify-center gap-2 rounded-full px-3 py-2.5 text-xs font-semibold transition-all cursor-pointer ${
                        active
                          ? 'bg-white text-slate-900 shadow-sm ring-1 ring-stone-200/80'
                          : 'text-slate-600 hover:bg-white/60 hover:text-slate-900'
                      }`}
                    >
                      <Icon
                        className={`h-4 w-4 shrink-0 ${
                          active ? 'text-teal-700' : 'text-slate-400 group-hover:text-slate-700'
                        }`}
                      />
                      <span>{t.label}</span>
                      {active && (
                        <span className="absolute bottom-0.5 left-1/2 h-0.5 w-8 -translate-x-1/2 rounded-full bg-amber-500" />
                      )}
                    </button>
                  );
                })}
              </div>
            </div>

            {error && (
              <div className="mt-5 flex items-start gap-2.5 rounded-xl border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-800">
                <ShieldAlert className="h-4 w-4 mt-0.5 shrink-0" />
                <span>{error}</span>
              </div>
            )}
            {info && (
              <div className="mt-5 flex items-start gap-2.5 rounded-xl border border-teal-200 bg-teal-50 px-4 py-3 text-sm text-teal-800">
                <UserCheck className="h-4 w-4 mt-0.5 shrink-0" />
                <span>{info}</span>
              </div>
            )}

            {/* First-Run Admin Claim Form OR Standard Login */}
            {showFirstRunAdminSetup ? (
              <form onSubmit={handleAdminBootstrapSubmit} className="mt-6 space-y-4">
                <div className="rounded-xl border border-amber-200 bg-amber-50 p-4 text-xs text-amber-900">
                  <div className="flex items-center gap-2 font-semibold">
                    <KeyRound className="h-4 w-4" /> First-Run Administrator Claim
                  </div>
                  <p className="mt-1">
                    No administrator account has been claimed yet. Choose your administrator email and
                    password below to initialize and lock the Admin Console.
                    {adminStatus?.envPasscodeConfigured &&
                      ' Enter the configured ADMIN_BOOTSTRAP_PASSCODE to verify.'}
                  </p>
                </div>

                <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1.5">Admin Full Name</label>
                    <input
                      type="text"
                      required
                      value={fullName}
                      onChange={(e) => setFullName(e.target.value)}
                      placeholder="Operations Director"
                      className={inputClasses}
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1.5">Admin Email</label>
                    <input
                      type="email"
                      required
                      value={email}
                      onChange={(e) => setEmail(e.target.value)}
                      placeholder="admin@yourdomain.org"
                      className={inputClasses}
                    />
                  </div>
                </div>

                <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1.5">
                      Choose Admin Password (8+ chars)
                    </label>
                    <PasswordInput
                      required
                      minLength={8}
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                    />
                  </div>
                  {adminStatus?.envPasscodeConfigured && (
                    <div>
                      <label className="block text-xs font-medium text-slate-700 mb-1.5">
                        Bootstrap Passcode
                      </label>
                      <PasswordInput
                        required
                        toggleLabel="passcode"
                        value={adminBootstrapPasscode}
                        onChange={(e) => setAdminBootstrapPasscode(e.target.value)}
                      />
                    </div>
                  )}
                </div>

                <button
                  type="submit"
                  disabled={submitting}
                  className="inline-flex items-center gap-2 rounded-full bg-[#0B131E] px-6 py-2.5 text-sm font-semibold text-white hover:bg-slate-800 disabled:opacity-60 cursor-pointer"
                >
                  {submitting ? 'Initializing Admin...' : 'Claim Administrator Account'}
                  <ArrowRight className="h-4 w-4" />
                </button>
              </form>
            ) : mode === 'login' && role === 'admin' && showAdminReset ? (
              <form onSubmit={handleAdminResetSubmit} className="mt-6 space-y-4">
                <div className="rounded-xl border border-amber-200 bg-amber-50 p-4 text-xs text-amber-900">
                  <div className="flex items-center gap-2 font-semibold">
                    <KeyRound className="h-4 w-4" /> Reset Administrator Password
                  </div>
                  <p className="mt-1">
                    {adminStatus?.envPasscodeConfigured
                      ? 'Enter your administrator email, the configured ADMIN_BOOTSTRAP_PASSCODE, and a new password.'
                      : 'Set ADMIN_BOOTSTRAP_PASSCODE in AI Studio Settings → Secrets first, then enter it here to reset your administrator password.'}
                  </p>
                </div>

                <div className="grid grid-cols-1 gap-4 sm:grid-cols-3">
                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1.5">Admin Email</label>
                    <input
                      type="email"
                      required
                      value={email}
                      onChange={(e) => setEmail(e.target.value)}
                      placeholder="admin@yourdomain.org"
                      className={inputClasses}
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1.5">
                      Bootstrap Passcode
                    </label>
                    <PasswordInput
                      required
                      toggleLabel="passcode"
                      value={adminBootstrapPasscode}
                      onChange={(e) => setAdminBootstrapPasscode(e.target.value)}
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1.5">
                      New Password (8+ chars)
                    </label>
                    <PasswordInput
                      required
                      minLength={8}
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                    />
                  </div>
                </div>

                <div className="flex items-center gap-3">
                  <button
                    type="submit"
                    disabled={submitting}
                    className="rounded-full bg-[#0B131E] px-6 py-2.5 text-sm font-semibold text-white hover:bg-slate-800 disabled:opacity-60 cursor-pointer"
                  >
                    {submitting ? 'Resetting...' : 'Reset Admin Password'}
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setShowAdminReset(false);
                      setError(null);
                    }}
                    className="rounded-full border border-stone-300 px-5 py-2.5 text-sm font-medium text-slate-700 hover:bg-stone-50 cursor-pointer"
                  >
                    Back to Sign In
                  </button>
                </div>
              </form>
            ) : mode === 'login' ? (
              <form onSubmit={handleLoginSubmit} className="mt-6 space-y-5">
                {role === 'admin' && (
                  <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-stone-200 bg-stone-50 px-4 py-3 text-xs text-slate-600">
                    <span className="flex items-center gap-2">
                      <Lock className="h-4 w-4 text-slate-700 shrink-0" />
                      Admin accounts are provisioned exclusively by existing administrators or secure bootstrap.
                    </span>
                    <button
                      type="button"
                      onClick={() => {
                        setShowAdminReset(true);
                        setError(null);
                      }}
                      className="font-semibold text-teal-700 hover:text-teal-800 cursor-pointer"
                    >
                      Forgot password?
                    </button>
                  </div>
                )}

                <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1.5">Email Address</label>
                    <input
                      type="email"
                      required
                      value={email}
                      onChange={(e) => setEmail(e.target.value)}
                      placeholder="you@example.com"
                      className={inputClasses}
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1.5">Password</label>
                    <PasswordInput
                      required
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                    />
                  </div>
                </div>

                <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
                  <button
                    type="submit"
                    disabled={submitting}
                    className="inline-flex items-center gap-2 rounded-full bg-[#0B131E] px-7 py-2.5 text-sm font-semibold text-white hover:bg-slate-800 disabled:opacity-60 cursor-pointer"
                  >
                    {submitting ? 'Signing In...' : `Sign In to ${activeRoleConfig.label} Portal`}
                    <ArrowRight className="h-4 w-4" />
                  </button>

                  {role !== 'admin' && (
                    <button
                      type="button"
                      onClick={() => {
                        setMode('register');
                        setError(null);
                      }}
                      className="text-xs font-medium text-slate-600 hover:text-teal-700 cursor-pointer"
                    >
                      New {activeRoleConfig.label.toLowerCase()}? Create account &rarr;
                    </button>
                  )}
                </div>
              </form>
            ) : (
              <form onSubmit={handleRegisterSubmit} className="mt-6 space-y-5">
                {/* Common Registration Fields */}
                <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1.5">
                      {role === 'shelter' ? 'Primary Contact Name' : 'Full Name'}
                    </label>
                    <input
                      type="text"
                      required
                      value={fullName}
                      onChange={(e) => setFullName(e.target.value)}
                      className={inputClasses}
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1.5">Email Address</label>
                    <input
                      type="email"
                      required
                      value={email}
                      onChange={(e) => setEmail(e.target.value)}
                      className={inputClasses}
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1.5">
                      Mobile Phone (OTP Verification Required)
                    </label>
                    <div className="flex gap-2">
                      <input
                        type="tel"
                        required
                        disabled={phoneVerified}
                        value={phone}
                        onChange={(e) => handlePhoneChange(e.target.value)}
                        placeholder="+91 98110 12345"
                        className={`${inputClasses} disabled:bg-stone-100 disabled:text-slate-600`}
                      />
                      {phoneVerified ? (
                        <button
                          type="button"
                          onClick={resetPhoneVerification}
                          className="shrink-0 rounded-lg border border-stone-300 bg-white px-3 py-2 text-xs font-semibold text-slate-700 hover:bg-stone-50 cursor-pointer"
                        >
                          Change
                        </button>
                      ) : (
                        <button
                          type="button"
                          disabled={otpSending || resendCooldown > 0 || !phone.trim()}
                          onClick={handleSendOtp}
                          className="shrink-0 inline-flex items-center gap-1.5 rounded-lg bg-[#0B131E] px-3.5 py-2 text-xs font-semibold text-white hover:bg-slate-800 disabled:bg-stone-200 disabled:text-slate-500 cursor-pointer"
                        >
                          <PhoneCall className="h-3.5 w-3.5" />
                          {otpSending
                            ? 'Sending...'
                            : resendCooldown > 0
                            ? `Resend (${resendCooldown}s)`
                            : otpSent
                            ? 'Resend OTP'
                            : 'Send OTP'}
                        </button>
                      )}
                    </div>

                    {phoneVerified && (
                      <div className="mt-2 inline-flex items-center gap-1.5 text-xs font-semibold text-emerald-700">
                        <CheckCircle2 className="h-4 w-4" /> Phone verified ({phone})
                      </div>
                    )}

                    {otpSent && !phoneVerified && (
                      <div className="mt-2.5 rounded-xl border border-stone-200 bg-stone-50 p-3 space-y-2.5">
                        <div className="flex flex-wrap items-center gap-2">
                          <input
                            type="text"
                            inputMode="numeric"
                            maxLength={6}
                            value={otpCode}
                            onChange={(e) => setOtpCode(e.target.value.replace(/\D/g, '').slice(0, 6))}
                            placeholder="Enter 6-digit OTP"
                            className="w-40 rounded-lg border border-stone-300 bg-white px-3 py-1.5 font-mono text-sm tracking-widest focus:border-teal-700 focus:outline-none"
                          />
                          <button
                            type="button"
                            disabled={otpVerifying || otpCode.length !== 6}
                            onClick={handleVerifyOtp}
                            className="rounded-lg bg-teal-700 px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-teal-800 disabled:bg-stone-200 disabled:text-slate-500 cursor-pointer"
                          >
                            {otpVerifying ? 'Verifying...' : 'Verify OTP'}
                          </button>
                        </div>
                        {sandboxOtpNotice && (
                          <div className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-[11px] text-amber-900">
                            <div>{sandboxOtpNotice.notice}</div>
                            {sandboxOtpNotice.code && (
                              <div className="mt-1">
                                Sandbox Verification Code:{' '}
                                <code className="font-mono font-bold text-slate-900">
                                  {sandboxOtpNotice.code}
                                </code>
                              </div>
                            )}
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                  <div>
                    <label className="block text-xs font-medium text-slate-700 mb-1.5">
                      Password (minimum 8 characters)
                    </label>
                    <PasswordInput
                      required
                      minLength={8}
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                    />
                  </div>
                </div>

                {role === 'donor' && (
                  <div className="grid grid-cols-1 gap-4 border-t border-stone-200 pt-5 sm:grid-cols-2 lg:grid-cols-4">
                    <div>
                      <label className="block text-xs font-medium text-slate-700 mb-1.5">Location / Area</label>
                      <input
                        type="text"
                        required
                        value={location}
                        onChange={(e) => setLocation(e.target.value)}
                        className={inputClasses}
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-medium text-slate-700 mb-1.5">Indian PIN Code</label>
                      <input
                        type="text"
                        required
                        value={pinCode}
                        onChange={(e) => setPinCode(e.target.value)}
                        className={`${inputClasses} font-mono`}
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-medium text-slate-700 mb-1.5">Preferred Method</label>
                      <select
                        value={preferredMethod}
                        onChange={(e) =>
                          setPreferredMethod(e.target.value as 'Drop-off at collection point' | 'Eligible pickup')
                        }
                        className={inputClasses}
                      >
                        <option value="Drop-off at collection point">Drop-off at collection point</option>
                        <option value="Eligible pickup">Eligible pickup</option>
                      </select>
                    </div>
                    <div>
                      <label className="block text-xs font-medium text-slate-700 mb-1.5">
                        Referral Code (Optional)
                      </label>
                      <input
                        type="text"
                        value={referralCode}
                        onChange={(e) => setReferralCode(e.target.value)}
                        placeholder="e.g. RR-DONOR1"
                        className={`${inputClasses} font-mono uppercase`}
                      />
                    </div>
                  </div>
                )}

                {role === 'volunteer' && (
                  <div className="grid grid-cols-1 gap-4 border-t border-stone-200 pt-5 sm:grid-cols-3">
                    <div>
                      <label className="block text-xs font-medium text-slate-700 mb-1.5">Current Location</label>
                      <input
                        type="text"
                        required
                        value={location}
                        onChange={(e) => setLocation(e.target.value)}
                        className={inputClasses}
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-medium text-slate-700 mb-1.5">PIN / ZIP Code</label>
                      <input
                        type="text"
                        required
                        value={pinCode}
                        onChange={(e) => setPinCode(e.target.value)}
                        className={`${inputClasses} font-mono`}
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-medium text-slate-700 mb-1.5">Transportation</label>
                      <select
                        value={transportation}
                        onChange={(e) => setTransportation(e.target.value)}
                        className={inputClasses}
                      >
                        <option value="Cargo Van">Cargo Van (100 units)</option>
                        <option value="SUV">SUV (55 units)</option>
                        <option value="Hatchback">Hatchback (35 units)</option>
                        <option value="Sedan">Sedan (25 units)</option>
                        <option value="E-Cargo Bike">E-Cargo Bike (18 units)</option>
                      </select>
                    </div>
                    <div>
                      <label className="block text-xs font-medium text-slate-700 mb-1.5">Delivery Radius (km)</label>
                      <input
                        type="number"
                        min={5}
                        max={100}
                        value={deliveryRadiusKm}
                        onChange={(e) => setDeliveryRadiusKm(Number(e.target.value))}
                        className={`${inputClasses} font-mono`}
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-medium text-slate-700 mb-1.5">Availability</label>
                      <select
                        value={availability}
                        onChange={(e) => setAvailability(e.target.value)}
                        className={inputClasses}
                      >
                        <option value="Available">Available</option>
                        <option value="Offline">Offline</option>
                      </select>
                    </div>
                  </div>
                )}

                {role === 'shelter' && (
                  <div className="space-y-4 border-t border-stone-200 pt-5">
                    <div className="rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-xs text-amber-900">
                      Shelter accounts remain in <strong>pending verification</strong> until approved by an
                      administrator. Aggregated vulnerable counts only — never submit personal medical data.
                    </div>
                    <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                      <div>
                        <label className="block text-xs font-medium text-slate-700 mb-1.5">Shelter Name</label>
                        <input
                          type="text"
                          required
                          value={shelterName}
                          onChange={(e) => setShelterName(e.target.value)}
                          className={inputClasses}
                        />
                      </div>
                      <div>
                        <label className="block text-xs font-medium text-slate-700 mb-1.5">
                          Registration / Tax ID
                        </label>
                        <input
                          type="text"
                          required
                          value={registrationNumber}
                          onChange={(e) => setRegistrationNumber(e.target.value)}
                          placeholder="DL-SHL-8410"
                          className={inputClasses}
                        />
                      </div>
                      <div>
                        <label className="block text-xs font-medium text-slate-700 mb-1.5">Street Address</label>
                        <input
                          type="text"
                          required
                          value={address}
                          onChange={(e) => setAddress(e.target.value)}
                          className={inputClasses}
                        />
                      </div>
                      <div className="grid grid-cols-2 gap-3">
                        <div>
                          <label className="block text-xs font-medium text-slate-700 mb-1.5">Neighborhood</label>
                          <input
                            type="text"
                            required
                            value={neighborhood}
                            onChange={(e) => setNeighborhood(e.target.value)}
                            className={inputClasses}
                          />
                        </div>
                        <div>
                          <label className="block text-xs font-medium text-slate-700 mb-1.5">PIN / ZIP</label>
                          <input
                            type="text"
                            required
                            value={pinCode}
                            onChange={(e) => setPinCode(e.target.value)}
                            className={`${inputClasses} font-mono`}
                          />
                        </div>
                      </div>
                    </div>

                    <div className="grid grid-cols-2 gap-3 sm:grid-cols-5">
                      <div>
                        <label className="block text-xs font-medium text-slate-700 mb-1.5">Capacity</label>
                        <input
                          type="number"
                          min={10}
                          value={capacity}
                          onChange={(e) => setCapacity(Number(e.target.value))}
                          className={inputClasses}
                        />
                      </div>
                      <div>
                        <label className="block text-xs font-medium text-slate-700 mb-1.5">Residents</label>
                        <input
                          type="number"
                          min={0}
                          value={residentsCount}
                          onChange={(e) => setResidentsCount(Number(e.target.value))}
                          className={inputClasses}
                        />
                      </div>
                      <div>
                        <label className="block text-xs font-medium text-slate-700 mb-1.5">Blankets Stock</label>
                        <input
                          type="number"
                          min={0}
                          value={currentBlankets}
                          onChange={(e) => setCurrentBlankets(Number(e.target.value))}
                          className={inputClasses}
                        />
                      </div>
                      <div>
                        <label className="block text-xs font-medium text-slate-700 mb-1.5">Jackets Stock</label>
                        <input
                          type="number"
                          min={0}
                          value={currentJackets}
                          onChange={(e) => setCurrentJackets(Number(e.target.value))}
                          className={inputClasses}
                        />
                      </div>
                      <div>
                        <label className="block text-xs font-medium text-slate-700 mb-1.5">Winter Cloth.</label>
                        <input
                          type="number"
                          min={0}
                          value={currentWinterClothing}
                          onChange={(e) => setCurrentWinterClothing(Number(e.target.value))}
                          className={inputClasses}
                        />
                      </div>
                    </div>

                    <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
                      <div>
                        <label className="block text-xs font-medium text-slate-700 mb-1.5">Pregnant Women</label>
                        <input
                          type="number"
                          min={0}
                          value={pregnantWomen}
                          onChange={(e) => setPregnantWomen(Number(e.target.value))}
                          className={inputClasses}
                        />
                      </div>
                      <div>
                        <label className="block text-xs font-medium text-slate-700 mb-1.5">Seniors (65+)</label>
                        <input
                          type="number"
                          min={0}
                          value={seniors}
                          onChange={(e) => setSeniors(Number(e.target.value))}
                          className={inputClasses}
                        />
                      </div>
                      <div>
                        <label className="block text-xs font-medium text-slate-700 mb-1.5">Children</label>
                        <input
                          type="number"
                          min={0}
                          value={children}
                          onChange={(e) => setChildren(Number(e.target.value))}
                          className={inputClasses}
                        />
                      </div>
                      <div>
                        <label className="block text-xs font-medium text-slate-700 mb-1.5">Disabilities</label>
                        <input
                          type="number"
                          min={0}
                          value={disabilities}
                          onChange={(e) => setDisabilities(Number(e.target.value))}
                          className={inputClasses}
                        />
                      </div>
                    </div>

                    <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 items-center">
                      <div>
                        <label className="block text-xs font-medium text-slate-700 mb-1.5">
                          Verification Document Reference (S3 Key)
                        </label>
                        <input
                          type="text"
                          required
                          value={verificationDocName}
                          onChange={(e) => setVerificationDocName(e.target.value)}
                          className={inputClasses}
                        />
                      </div>
                      <label className="flex items-center gap-2 text-xs text-slate-700 pt-4">
                        <input
                          type="checkbox"
                          checked={publicVisibility}
                          onChange={(e) => setPublicVisibility(e.target.checked)}
                          className="rounded border-stone-300 text-teal-700 focus:ring-teal-700"
                        />
                        Approve public street-level map visibility (uncheck to mask exact address)
                      </label>
                    </div>
                  </div>
                )}

                <div className="flex flex-wrap items-center gap-3 pt-1">
                  <button
                    type="submit"
                    disabled={submitting || !phoneVerified}
                    className="inline-flex items-center gap-2 rounded-full bg-teal-700 px-7 py-2.5 text-sm font-semibold text-white hover:bg-teal-800 disabled:bg-stone-200 disabled:text-slate-500 cursor-pointer"
                  >
                    {submitting ? 'Creating Account...' : `Register as ${activeRoleConfig.label}`}
                    <ArrowRight className="h-4 w-4" />
                  </button>
                  {!phoneVerified && (
                    <span className="text-xs text-slate-500">
                      Verify your mobile number via OTP above to enable account creation.
                    </span>
                  )}
                </div>
              </form>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
