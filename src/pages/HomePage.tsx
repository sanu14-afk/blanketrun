import React, { useCallback, useEffect, useState } from 'react';
import {
  Activity,
  ArrowRight,
  Building2,
  Compass,
  HeartHandshake,
  MapPin,
  Navigation,
  PackageCheck,
  RefreshCw,
  ShieldCheck,
  ThermometerSnowflake,
  Truck,
  Users,
} from 'lucide-react';
import type { PublicImpactStats, ResourceCategory, UserRole } from '../types/reliefroute.ts';
import { useAuth } from '../context/AuthContext.tsx';
import { ShelterMap, type MapCollectionPin, type MapShelterPin } from '../components/ShelterMap.tsx';
import { StatusTag } from '../components/StatusBadge.tsx';

interface HomePageProps {
  onNavigateAuth: (mode: 'login' | 'register', role?: UserRole) => void;
  onOpenDashboard: () => void;
}

const WORKFLOW_STEPS = [
  {
    num: '01',
    title: 'Donor Registers Supplies',
    desc: 'Donors log blankets, jackets, or winter clothing with item condition and choose hub drop-off or pickup.',
    cardTone: 'bg-white border-stone-200',
    badgeTone: 'bg-teal-50 text-teal-800 border-teal-200',
  },
  {
    num: '02',
    title: 'Collection Point Intake',
    desc: 'Hub coordinators verify physical receipt and check items into trackable collection-point inventory.',
    cardTone: 'bg-teal-50/55 border-teal-200/80',
    badgeTone: 'bg-white text-teal-800 border-teal-200',
  },
  {
    num: '03',
    title: 'Intelligent Cold Score',
    desc: 'Our allocation engine combines Open-Meteo weather forecasts, verified shortages, and vulnerable counts.',
    cardTone: 'bg-emerald-50/55 border-emerald-200/80',
    badgeTone: 'bg-white text-emerald-800 border-emerald-200',
  },
  {
    num: '04',
    title: 'Atomic Volunteer Claim',
    desc: 'Eligible nearby volunteers atomically reserve bundles matching their vehicle capacity and delivery radius.',
    cardTone: 'bg-white border-stone-200',
    badgeTone: 'bg-slate-100 text-slate-800 border-slate-200',
  },
  {
    num: '05',
    title: 'Shelter Delivery & Count',
    desc: 'Volunteers deliver supplies and log drop-off, triggering an independent intake review by shelter staff.',
    cardTone: 'bg-teal-50/55 border-teal-200/80',
    badgeTone: 'bg-white text-teal-800 border-teal-200',
  },
  {
    num: '06',
    title: 'Verified Impact & Rewards',
    desc: 'Only after shelter receipt confirmation are inventories updated and donor diamond rewards credited.',
    cardTone: 'bg-amber-50/55 border-amber-200/80',
    badgeTone: 'bg-white text-amber-800 border-amber-200',
  },
];

export function HomePage({ onNavigateAuth, onOpenDashboard }: HomePageProps) {
  const { user, apiFetch } = useAuth();
  const [impact, setImpact] = useState<PublicImpactStats | null>(null);
  const [shelters, setShelters] = useState<MapShelterPin[]>([]);
  const [collectionPoints, setCollectionPoints] = useState<MapCollectionPin[]>([]);
  const [origin, setOrigin] = useState<{
    lat: number;
    lng: number;
    label?: string;
    state?: string;
    pinCode?: string;
  }>({
    lat: 28.6315,
    lng: 77.2167,
    label: 'Connaught Place, New Delhi',
    state: 'Delhi',
    pinCode: '110001',
  });

  const [pinInput, setPinInput] = useState('110001');
  const [appliedPinCode, setAppliedPinCode] = useState('110001');
  const [category, setCategory] = useState<ResourceCategory>('Blankets');
  const [maxDistanceKm, setMaxDistanceKm] = useState(4000);
  const [urgency, setUrgency] = useState('All');
  const [availability, setAvailability] = useState('All');
  const [loadingShelters, setLoadingShelters] = useState(false);
  const [locationNotice, setLocationNotice] = useState<string | null>(null);
  const [pinError, setPinError] = useState<string | null>(null);
  const [heroImgFailed, setHeroImgFailed] = useState(false);
  const [shelterImgFailed, setShelterImgFailed] = useState(false);
  const [volImgFailed, setVolImgFailed] = useState(false);
  const [galleryFailed, setGalleryFailed] = useState<Record<string, boolean>>({});

  const loadImpactAndHubs = useCallback(async () => {
    try {
      const [impactData, cpData] = await Promise.all([
        apiFetch<PublicImpactStats>('/api/public/impact'),
        apiFetch<{ collectionPoints: MapCollectionPin[] }>('/api/public/collection-points'),
      ]);
      setImpact(impactData);
      setCollectionPoints(cpData.collectionPoints);
    } catch {
      // Keep UI resilient
    }
  }, [apiFetch]);

  const loadShelters = useCallback(
    async (customCoords?: { lat: number; lng: number }) => {
      setLoadingShelters(true);
      setPinError(null);
      try {
        const params = new URLSearchParams({
          category,
          maxDistanceKm: String(maxDistanceKm),
          urgency,
          availability,
        });
        if (customCoords) {
          params.set('lat', String(customCoords.lat));
          params.set('lng', String(customCoords.lng));
        } else if (appliedPinCode.trim()) {
          params.set('pinCode', appliedPinCode.trim());
        }
        const data = await apiFetch<{
          shelters: MapShelterPin[];
          origin: {
            lat: number;
            lng: number;
            label?: string;
            state?: string;
            pinCode?: string;
          };
        }>(`/api/public/shelters?${params.toString()}`);
        setShelters(data.shelters);
        setOrigin(data.origin);
        if (!customCoords && data.origin?.label) {
          setLocationNotice(
            `PIN ${data.origin.pinCode || appliedPinCode}: ${data.origin.label}${
              data.origin.state ? `, ${data.origin.state}` : ''
            }`
          );
        }
      } catch (err) {
        setPinError((err as Error).message);
      } finally {
        setLoadingShelters(false);
      }
    },
    [apiFetch, category, maxDistanceKm, urgency, availability, appliedPinCode]
  );

  useEffect(() => {
    loadImpactAndHubs();
  }, [loadImpactAndHubs]);

  useEffect(() => {
    loadShelters();
  }, [loadShelters]);

  const handlePinSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const cleaned = pinInput.trim();
    if (!/^[1-8][0-9]{5}$/.test(cleaned)) {
      setPinError('Enter a valid 6-digit Indian PIN code (e.g. 110001, 400001, 600001).');
      return;
    }
    setPinError(null);
    setAppliedPinCode(cleaned);
  };

  const handlePinChange = (val: string) => {
    const digitsOnly = val.replace(/[^0-9]/g, '').slice(0, 6);
    setPinInput(digitsOnly);
    setPinError(null);
    if (/^[1-8][0-9]{5}$/.test(digitsOnly)) {
      setAppliedPinCode(digitsOnly);
    }
  };

  const handleQuickPin = (pin: string) => {
    setPinInput(pin);
    setPinError(null);
    setAppliedPinCode(pin);
  };

  const handleBrowserLocation = () => {
    if (!navigator.geolocation) {
      setLocationNotice(
        'Browser location is unavailable. Enter any 6-digit Indian PIN code such as 110001, 400001, or 600001.'
      );
      return;
    }
    setLocationNotice('Detecting location...');
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        const coords = { lat: pos.coords.latitude, lng: pos.coords.longitude };
        setPinInput('');
        setAppliedPinCode('');
        setPinError(null);
        setLocationNotice(`Centered on your GPS coordinates (${coords.lat.toFixed(3)}, ${coords.lng.toFixed(3)})`);
        loadShelters(coords);
      },
      () => {
        setLocationNotice('Location permission declined. Using Indian PIN code lookup instead.');
      },
      { timeout: 6000 }
    );
  };

  return (
    <div className="min-h-screen bg-[#F8F7F4] text-slate-900">
      {/* Template Top Utility Strip (from Goodwish top bar) */}
      <div className="border-b border-white/10 bg-[#080F18] text-xs text-slate-300">
        <div className="mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-4 px-6 py-2">
          <div className="flex flex-wrap items-center gap-4">
            <span>ops@reliefroute.org</span>
            <span className="hidden sm:inline text-slate-600">|</span>
            <span className="hidden sm:inline text-slate-400">
              Every Donation Has a Destination. Every Destination Has a Need.
            </span>
          </div>
          <div className="flex items-center gap-4">
            <button
              type="button"
              onClick={() => onNavigateAuth('login', 'donor')}
              className="hover:text-white cursor-pointer"
            >
              Donor
            </button>
            <button
              type="button"
              onClick={() => onNavigateAuth('login', 'volunteer')}
              className="hover:text-white cursor-pointer"
            >
              Volunteer
            </button>
            <button
              type="button"
              onClick={() => onNavigateAuth('login', 'shelter')}
              className="hover:text-white cursor-pointer"
            >
              Shelter
            </button>
            <button
              type="button"
              onClick={() => onNavigateAuth('login', 'admin')}
              className="text-amber-400 hover:text-amber-300 font-medium cursor-pointer"
            >
              Admin
            </button>
          </div>
        </div>
      </div>

      {/* Main Sticky Navbar (from Goodwish overlay bar + Coffeé clean underline links) */}
      <header className="sticky top-0 z-30 border-b border-white/10 bg-[#0B131E]/95 text-white backdrop-blur-md">
        <div className="mx-auto flex max-w-7xl items-center justify-between gap-8 px-6 py-4">
          <a
            href="#top"
            className="font-display text-xl font-extrabold tracking-tight text-white whitespace-nowrap shrink-0"
          >
            ReliefRoute
          </a>

          <nav aria-label="Primary" className="hidden md:flex items-center gap-7 text-sm font-medium text-slate-300">
            <a
              href="#top"
              className="border-b-2 border-amber-500 pb-0.5 text-white whitespace-nowrap shrink-0"
            >
              Home
            </a>
            <a href="#impact" className="hover:text-white pb-0.5 whitespace-nowrap shrink-0">
              Impact
            </a>
            <a href="#how-it-works" className="hover:text-white pb-0.5 whitespace-nowrap shrink-0">
              How It Works
            </a>
            <a href="#shelters" className="hover:text-white pb-0.5 whitespace-nowrap shrink-0">
              Shelters
            </a>
            <a href="#about" className="hover:text-white pb-0.5 whitespace-nowrap shrink-0">
              About Us
            </a>
          </nav>

          <div className="flex items-center gap-3 shrink-0">
            {user ? (
              <button
                onClick={onOpenDashboard}
                className="rounded-full bg-teal-600 px-5 py-2 text-xs font-semibold text-white hover:bg-teal-500 whitespace-nowrap shrink-0 cursor-pointer"
              >
                Open Dashboard
              </button>
            ) : (
              <>
                <button
                  onClick={() => onNavigateAuth('login', 'donor')}
                  className="hidden sm:inline-block rounded-full border border-white/25 px-4 py-1.5 text-xs font-semibold text-white hover:bg-white/10 whitespace-nowrap shrink-0 cursor-pointer"
                >
                  Login
                </button>
                <button
                  onClick={() => onNavigateAuth('register', 'donor')}
                  className="rounded-full bg-teal-600 px-5 py-2 text-xs font-semibold text-white hover:bg-teal-500 whitespace-nowrap shrink-0 cursor-pointer"
                >
                  Register
                </button>
              </>
            )}
          </div>
        </div>
      </header>

      {/* Template Hero Banner: Full-width visual with left typographic overlay + rounded-full CTA */}
      <section id="top" className="relative overflow-hidden bg-[#0B131E] text-white">
        {!heroImgFailed && (
          <img
            src="/src/assets/images/children_winter_warmth_1797682535913.jpg"
            alt="Smiling Indian children wrapped in warm knit sweaters and thermal blankets"
            referrerPolicy="no-referrer"
            onError={() => setHeroImgFailed(true)}
            className="absolute inset-0 h-full w-full object-cover object-center opacity-55"
          />
        )}
        <div className="absolute inset-0 bg-gradient-to-r from-[#0B131E]/95 via-[#0B131E]/75 to-[#0B131E]/25" />

        <div className="relative mx-auto max-w-7xl px-6 py-20 lg:py-28">
          <div className="max-w-2xl">
            <p className="text-xs font-semibold uppercase tracking-widest text-teal-300">
              Every Donation Has a Destination. Every Destination Has a Need.
            </p>
            <h1
              className="mt-4 font-display font-extrabold tracking-tight text-white"
              style={{ fontSize: 'clamp(2.35rem, 4.5vw, 3.85rem)', lineHeight: 1.07 }}
            >
              Don&apos;t Just Donate.{' '}
              <span className="text-amber-400">Deliver Where It Matters Most.</span>
            </h1>
            <p className="mt-5 max-w-xl text-base leading-relaxed text-slate-200">
              ReliefRoute connects donors, shelters and volunteers through intelligent resource
              allocation, ensuring essential supplies reach the people who need them most.
            </p>

            <div className="mt-8 flex flex-wrap items-center gap-3.5">
              <button
                onClick={() => onNavigateAuth('register', 'donor')}
                className="inline-flex items-center gap-2 rounded-full bg-teal-600 px-7 py-3 text-sm font-semibold text-white shadow-sm hover:bg-teal-500 whitespace-nowrap shrink-0 cursor-pointer"
              >
                Start Donating
                <ArrowRight className="h-4 w-4" />
              </button>
              <a
                href="#shelters"
                className="inline-flex items-center gap-2 rounded-full border-2 border-white/80 px-7 py-2.5 text-sm font-semibold text-white hover:bg-white hover:text-[#0B131E] whitespace-nowrap shrink-0"
              >
                Find Nearby Shelters
              </a>
              <button
                onClick={() => onNavigateAuth('register', 'volunteer')}
                className="inline-flex items-center gap-2 rounded-full border border-teal-400/60 bg-teal-950/60 px-6 py-2.5 text-sm font-semibold text-teal-200 hover:bg-teal-900/70 whitespace-nowrap shrink-0 cursor-pointer"
              >
                Join as Volunteer
              </button>
            </div>
          </div>
        </div>
      </section>

      {/* Template 3-Column Edge-to-Edge Portal Strip (Directly attached under Hero from Goodwish) */}
      <section aria-label="Portal Access Bars" className="grid grid-cols-1 md:grid-cols-3">
        {/* Panel 1: Donor (Urgent Amber Accent + Photo Wash) */}
        <div className="relative overflow-hidden bg-[#B45309] px-8 py-9 text-white">
          {!galleryFailed.stripDonor && (
            <img
              src="/src/assets/images/donor_blanket_handover_1797682535491.jpg"
              alt=""
              aria-hidden="true"
              referrerPolicy="no-referrer"
              onError={() => setGalleryFailed((p) => ({ ...p, stripDonor: true }))}
              className="absolute inset-0 h-full w-full object-cover opacity-25 mix-blend-multiply"
            />
          )}
          <div className="relative z-10 flex h-full flex-col justify-between">
            <div>
              <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-amber-100">
                <HeartHandshake className="h-4 w-4" /> Donor Portal
              </div>
              <h2 className="mt-2 font-display text-xl font-bold leading-snug text-white">
                Register winter supplies and track every step to verified shelter delivery.
              </h2>
            </div>
            <div className="mt-6 flex flex-wrap items-center gap-3">
              <button
                type="button"
                onClick={() =>
                  user?.role === 'donor' ? onOpenDashboard() : onNavigateAuth('login', 'donor')
                }
                className="rounded-full bg-white px-6 py-2 text-xs font-bold text-[#0B131E] shadow-sm hover:bg-stone-100 cursor-pointer"
              >
                {user?.role === 'donor' ? 'Open Donor Portal' : 'Donor Login'}
              </button>
              <button
                type="button"
                onClick={() => onNavigateAuth('register', 'donor')}
                className="rounded-full border border-white/50 px-5 py-2 text-xs font-semibold text-white hover:bg-white/15 cursor-pointer"
              >
                Register
              </button>
            </div>
          </div>
        </div>

        {/* Panel 2: Volunteer (Deep Navy + Photo Wash) */}
        <div className="relative overflow-hidden bg-[#0F172A] px-8 py-9 text-white">
          {!galleryFailed.stripVol && (
            <img
              src="/src/assets/images/volunteer_youth_team_1797682535677.jpg"
              alt=""
              aria-hidden="true"
              referrerPolicy="no-referrer"
              onError={() => setGalleryFailed((p) => ({ ...p, stripVol: true }))}
              className="absolute inset-0 h-full w-full object-cover opacity-25"
            />
          )}
          <div className="relative z-10 flex h-full flex-col justify-between">
            <div>
              <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-slate-300">
                <Truck className="h-4 w-4" /> Volunteer Portal
              </div>
              <h2 className="mt-2 font-display text-xl font-bold leading-snug text-white">
                Claim conflict-free delivery routes matching your vehicle capacity and radius.
              </h2>
            </div>
            <div className="mt-6 flex flex-wrap items-center gap-3">
              <button
                type="button"
                onClick={() =>
                  user?.role === 'volunteer'
                    ? onOpenDashboard()
                    : onNavigateAuth('login', 'volunteer')
                }
                className="rounded-full bg-white px-6 py-2 text-xs font-bold text-[#0B131E] shadow-sm hover:bg-stone-100 cursor-pointer"
              >
                {user?.role === 'volunteer' ? 'Open Volunteer Portal' : 'Volunteer Login'}
              </button>
              <button
                type="button"
                onClick={() => onNavigateAuth('register', 'volunteer')}
                className="rounded-full border border-white/40 px-5 py-2 text-xs font-semibold text-white hover:bg-white/15 cursor-pointer"
              >
                Join Fleet
              </button>
            </div>
          </div>
        </div>

        {/* Panel 3: Shelter & Admin (Teal / Muted Green + Photo Wash) */}
        <div className="relative overflow-hidden bg-[#0F766E] px-8 py-9 text-white">
          {!galleryFailed.stripShelter && (
            <img
              src="/src/assets/images/shelter_children_care_1797682536823.jpg"
              alt=""
              aria-hidden="true"
              referrerPolicy="no-referrer"
              onError={() => setGalleryFailed((p) => ({ ...p, stripShelter: true }))}
              className="absolute inset-0 h-full w-full object-cover opacity-25 mix-blend-multiply"
            />
          )}
          <div className="relative z-10 flex h-full flex-col justify-between">
            <div>
              <div className="flex items-center gap-2 text-xs font-semibold uppercase tracking-wider text-teal-100">
                <Building2 className="h-4 w-4" /> Shelter &amp; Admin Portals
              </div>
              <h2 className="mt-2 font-display text-xl font-bold leading-snug text-white">
                Submit real shelter shortages, confirm drops, or govern Cold Score routing.
              </h2>
            </div>
            <div className="mt-6 flex flex-wrap items-center gap-3">
              <button
                type="button"
                onClick={() =>
                  user?.role === 'shelter' ? onOpenDashboard() : onNavigateAuth('login', 'shelter')
                }
                className="rounded-full bg-white px-6 py-2 text-xs font-bold text-[#0B131E] shadow-sm hover:bg-stone-100 cursor-pointer"
              >
                {user?.role === 'shelter' ? 'Open Shelter Portal' : 'Shelter Login'}
              </button>
              <button
                type="button"
                onClick={() =>
                  user?.role === 'admin' ? onOpenDashboard() : onNavigateAuth('login', 'admin')
                }
                className="rounded-full border border-white/50 px-5 py-2 text-xs font-semibold text-white hover:bg-white/15 cursor-pointer"
              >
                {user?.role === 'admin' ? 'Open Admin' : 'Admin Console'}
              </button>
            </div>
          </div>
        </div>
      </section>

      {/* Live Impact Statistics Strip (Template circular icon badges + centered header) */}
      <section id="impact" className="border-b border-stone-200 bg-white py-14">
        <div className="mx-auto max-w-7xl px-6">
          <div className="text-center">
            <h2 className="font-display text-2xl font-bold tracking-tight text-slate-900 sm:text-3xl">
              Live Network Impact Snapshot
            </h2>
            <div className="section-accent-bar mt-3" />
            <div className="mt-3">
              <button
                onClick={loadImpactAndHubs}
                className="inline-flex items-center gap-1.5 rounded-full border border-stone-200 bg-stone-50 px-4 py-1 text-xs font-medium text-teal-700 hover:bg-teal-50 cursor-pointer"
              >
                <RefreshCw className="h-3.5 w-3.5" /> Refresh from database
              </button>
            </div>
          </div>

          <div className="mt-8 grid grid-cols-2 gap-4 sm:grid-cols-3 lg:grid-cols-5">
            <div className="rounded-2xl border border-stone-200 bg-[#F8F7F4] p-5 shadow-xs">
              <div className="flex items-center gap-3">
                <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-teal-100 text-teal-800">
                  <PackageCheck className="h-5 w-5" />
                </div>
                <p className="text-xs font-medium text-slate-600">Verified Donations</p>
              </div>
              <p className="mt-3 font-mono text-2xl font-bold tabular-nums text-slate-900">
                {impact ? impact.totalVerifiedDonations.toLocaleString() : '—'}
              </p>
            </div>

            <div className="rounded-2xl border border-stone-200 bg-[#F8F7F4] p-5 shadow-xs">
              <div className="flex items-center gap-3">
                <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-emerald-100 text-emerald-800">
                  <HeartHandshake className="h-5 w-5" />
                </div>
                <p className="text-xs font-medium text-slate-600">Blankets Delivered</p>
              </div>
              <p className="mt-3 font-mono text-2xl font-bold tabular-nums text-teal-700">
                {impact ? impact.blanketsDelivered.toLocaleString() : '—'}
              </p>
            </div>

            <div className="rounded-2xl border border-stone-200 bg-[#F8F7F4] p-5 shadow-xs">
              <div className="flex items-center gap-3">
                <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-slate-200 text-slate-800">
                  <Building2 className="h-5 w-5" />
                </div>
                <p className="text-xs font-medium text-slate-600">Active Shelters</p>
              </div>
              <p className="mt-3 font-mono text-2xl font-bold tabular-nums text-slate-900">
                {impact ? impact.activeShelters.toLocaleString() : '—'}
              </p>
            </div>

            <div className="rounded-2xl border border-stone-200 bg-[#F8F7F4] p-5 shadow-xs">
              <div className="flex items-center gap-3">
                <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-teal-100 text-teal-800">
                  <Users className="h-5 w-5" />
                </div>
                <p className="text-xs font-medium text-slate-600">Active Volunteers</p>
              </div>
              <p className="mt-3 font-mono text-2xl font-bold tabular-nums text-slate-900">
                {impact ? impact.activeVolunteers.toLocaleString() : '—'}
              </p>
            </div>

            <div className="col-span-2 rounded-2xl border border-stone-200 bg-[#F8F7F4] p-5 shadow-xs sm:col-span-1">
              <div className="flex items-center gap-3">
                <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-amber-100 text-amber-800">
                  <Activity className="h-5 w-5" />
                </div>
                <p className="text-xs font-medium text-slate-600">Unfulfilled Requirements</p>
              </div>
              <p className="mt-3 font-mono text-2xl font-bold tabular-nums text-amber-700">
                {impact ? impact.unfulfilledRequirements.toLocaleString() : '—'}
              </p>
            </div>
          </div>
        </div>
      </section>

      {/* How ReliefRoute Works (Centered Header + Accent Bar + 3-Photo Community Strip + 6-Stage Cards) */}
      <section id="how-it-works" className="mx-auto max-w-7xl px-6 py-16 lg:py-20">
        <div className="mx-auto max-w-2xl text-center">
          <h2 className="font-display text-3xl font-bold tracking-tight text-slate-900">
            How ReliefRoute Closes the Loop
          </h2>
          <p className="mt-3 text-base text-slate-600">
            Every donation travels through a six-stage verified chain so supplies never disappear into
            untracked storage or duplicate already-fulfilled shelter requests.
          </p>
          <div className="section-accent-bar mt-4" />
        </div>

        {/* 3-Column Humanitarian Photo Cards (mirroring Goodwish "Who We Are" 3-photo row) */}
        <div className="mt-10 grid grid-cols-1 gap-6 md:grid-cols-3">
          <article className="overflow-hidden rounded-2xl border border-stone-200 bg-white shadow-xs">
            <div className="aspect-[4/3] w-full overflow-hidden bg-stone-100">
              {!galleryFailed.cardDonor ? (
                <img
                  src="/src/assets/images/donor_blanket_handover_1797682535491.jpg"
                  alt="Donor handing freshly folded thermal blankets and winter jacket to a hub coordinator"
                  referrerPolicy="no-referrer"
                  onError={() => setGalleryFailed((p) => ({ ...p, cardDonor: true }))}
                  className="h-full w-full object-cover"
                />
              ) : (
                <div className="flex h-full items-center justify-center text-xs text-slate-500">
                  Community Hub Intake
                </div>
              )}
            </div>
            <div className="p-5">
              <h3 className="font-display text-base font-bold text-slate-900">
                Verified Blanket Handovers
              </h3>
              <p className="mt-1.5 text-xs leading-relaxed text-slate-600">
                Kind donors bring warm coats and blankets straight to neighborhood collection points
                for counted intake.
              </p>
            </div>
          </article>

          <article className="overflow-hidden rounded-2xl border border-stone-200 bg-white shadow-xs">
            <div className="aspect-[4/3] w-full overflow-hidden bg-stone-100">
              {!galleryFailed.cardVol ? (
                <img
                  src="/src/assets/images/volunteer_youth_team_1797682535677.jpg"
                  alt="Young volunteers loading labeled winter relief boxes of blankets and coats"
                  referrerPolicy="no-referrer"
                  onError={() => setGalleryFailed((p) => ({ ...p, cardVol: true }))}
                  className="h-full w-full object-cover"
                />
              ) : (
                <div className="flex h-full items-center justify-center text-xs text-slate-500">
                  Volunteer Dispatch Fleet
                </div>
              )}
            </div>
            <div className="p-5">
              <h3 className="font-display text-base font-bold text-slate-900">
                Volunteers on Every Route
              </h3>
              <p className="mt-1.5 text-xs leading-relaxed text-slate-600">
                Local drivers reserve Cold-Score tickets matched to their vehicle capacity and deliver
                without duplicate trips.
              </p>
            </div>
          </article>

          <article className="overflow-hidden rounded-2xl border border-stone-200 bg-white shadow-xs">
            <div className="aspect-[4/3] w-full overflow-hidden bg-stone-100">
              {!galleryFailed.cardShelter ? (
                <img
                  src="/src/assets/images/shelter_children_care_1797682536823.jpg"
                  alt="Children and elderly resident smiling in warm woollen beanies and blankets inside a night shelter"
                  referrerPolicy="no-referrer"
                  onError={() => setGalleryFailed((p) => ({ ...p, cardShelter: true }))}
                  className="h-full w-full object-cover"
                />
              ) : (
                <div className="flex h-full items-center justify-center text-xs text-slate-500">
                  Night Shelter Warmth
                </div>
              )}
            </div>
            <div className="p-5">
              <h3 className="font-display text-base font-bold text-slate-900">
                Warm Nights for Children &amp; Elders
              </h3>
              <p className="mt-1.5 text-xs leading-relaxed text-slate-600">
                Shelters count and confirm every drop-off so children and seniors stay warm when
                temperatures plunge.
              </p>
            </div>
          </article>
        </div>

        <div className="mt-10 grid grid-cols-1 gap-6 sm:grid-cols-2 lg:grid-cols-3">
          {WORKFLOW_STEPS.map((step) => (
            <div
              key={step.num}
              className={`rounded-2xl border p-6 shadow-xs transition-all hover:shadow-md ${step.cardTone}`}
            >
              <span
                className={`inline-flex items-center rounded-full border px-3 py-1 font-mono text-xs font-semibold ${step.badgeTone}`}
              >
                Step {step.num}
              </span>
              <h3 className="mt-4 font-display text-lg font-bold text-slate-900">{step.title}</h3>
              <p className="mt-2 text-sm leading-relaxed text-slate-600">{step.desc}</p>
            </div>
          ))}
        </div>
      </section>

      {/* Intelligent Cold Score Allocation Section */}
      <section className="border-y border-stone-200 bg-[#0B131E] bg-editorial-grid text-white">
        <div className="mx-auto max-w-7xl px-6 py-16 lg:py-20">
          <div className="grid grid-cols-1 gap-10 lg:grid-cols-12 lg:items-stretch">
            <div className="flex flex-col justify-center lg:col-span-7">
              <div className="inline-flex items-center gap-2 text-sm font-medium text-teal-300">
                <ThermometerSnowflake className="h-4 w-4" />
                Intelligent Cold Score Engine
              </div>
              <h2 className="mt-3 font-display text-3xl font-bold tracking-tight text-white">
                Allocating Blankets by Prevented Cold Person-Hours
              </h2>
              <p className="mt-4 text-sm leading-relaxed text-slate-300">
                Instead of first-come-first-served distribution, ReliefRoute calculates where every
                available blanket prevents the most cold exposure after accounting for travel time,
                hourly Open-Meteo temperature forecasts, vulnerable residents, and verified stock.
              </p>

              <div className="mt-6 rounded-2xl border border-slate-700 bg-slate-800/70 p-5 sm:p-6">
                <div className="text-xs font-medium text-teal-300">
                  Real Decision Example · 30 Blankets Available
                </div>
                <div className="mt-4 grid grid-cols-1 gap-4 sm:grid-cols-2">
                  <div className="rounded-xl border border-slate-700 bg-slate-900/75 p-4">
                    <div className="text-sm font-semibold text-white">Shelter A</div>
                    <p className="mt-1 text-xs text-slate-300">
                      60 uncovered · 2 cold hours remaining after arrival
                    </p>
                    <p className="mt-3 font-mono text-lg font-bold tabular-nums text-slate-200">
                      30 × 2 = 60 cold person-hours
                    </p>
                  </div>
                  <div className="rounded-xl border border-teal-500/40 bg-teal-950/50 p-4">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-sm font-semibold text-white">Shelter B (Priority)</span>
                      <StatusTag label="Recommended" tone="teal" />
                    </div>
                    <p className="mt-1 text-xs text-slate-200">
                      30 uncovered · 9 cold hours remaining after arrival
                    </p>
                    <p className="mt-3 font-mono text-lg font-bold tabular-nums text-teal-300">
                      30 × 9 = 270 cold person-hours
                    </p>
                  </div>
                </div>
                <p className="mt-4 text-xs text-slate-400">
                  Decision-support model only; not a medical assessment. Admins can inspect every weight
                  or override allocations with a mandatory audit record.
                </p>
              </div>
            </div>

            <div className="lg:col-span-5">
              <div className="h-full min-h-[290px] overflow-hidden rounded-2xl border border-slate-700 bg-slate-800">
                {!shelterImgFailed ? (
                  <img
                    src="/src/assets/images/shelter_winter_care_1797528623874.jpg"
                    alt="Warm community winter shelter interior with neatly arranged thermal wool blankets"
                    referrerPolicy="no-referrer"
                    onError={() => setShelterImgFailed(true)}
                    className="h-full w-full object-cover"
                  />
                ) : (
                  <div className="flex h-full items-center justify-center p-8 text-center text-slate-300">
                    Verified Winter Shelter Care
                  </div>
                )}
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* Nearby Shelter Discovery */}
      <section id="shelters" className="mx-auto max-w-7xl px-6 py-16 lg:py-20">
        <div className="flex flex-col gap-4 md:flex-row md:items-end md:justify-between">
          <div>
            <h2 className="font-display text-3xl font-bold tracking-tight text-slate-900">
              Nearby Shelter Discovery
            </h2>
            <p className="mt-2 max-w-2xl text-sm text-slate-600">
              Search verified shelters and collection points by PIN code or browser location. Private
              shelters display approximate neighborhood zones until public visibility is enabled.
            </p>
          </div>
          <button
            onClick={handleBrowserLocation}
            className="inline-flex items-center gap-2 rounded-full border border-stone-300 bg-white px-5 py-2.5 text-sm font-medium text-slate-800 shadow-xs hover:bg-stone-50 whitespace-nowrap shrink-0 cursor-pointer"
          >
            <Navigation className="h-4 w-4 text-teal-700" />
            Use My Location
          </button>
        </div>

        {/* Filters */}
        <div className="mt-6 grid grid-cols-1 gap-3 rounded-2xl border border-stone-200 bg-white p-5 shadow-xs sm:grid-cols-2 lg:grid-cols-5">
          <form onSubmit={handlePinSubmit}>
            <label className="block text-xs font-medium text-slate-600 mb-1">
              Indian PIN Code (6 digits)
            </label>
            <div className="flex items-center gap-1.5">
              <input
                type="text"
                inputMode="numeric"
                maxLength={6}
                value={pinInput}
                onChange={(e) => handlePinChange(e.target.value)}
                placeholder="e.g. 110001"
                className="w-full rounded-xl border border-stone-300 px-3 py-2 font-mono text-sm text-slate-900 focus:border-teal-700 focus:outline-none"
              />
              <button
                type="submit"
                className="rounded-full bg-[#0B131E] px-4 py-2 text-xs font-semibold text-white hover:bg-slate-800 whitespace-nowrap shrink-0 cursor-pointer"
              >
                Go
              </button>
            </div>
          </form>

          <div>
            <label className="block text-xs font-medium text-slate-600 mb-1">Resource Category</label>
            <select
              value={category}
              onChange={(e) => setCategory(e.target.value as ResourceCategory)}
              className="w-full rounded-xl border border-stone-300 bg-white px-3 py-2 text-sm text-slate-900 focus:border-teal-700 focus:outline-none"
            >
              <option value="Blankets">Blankets</option>
              <option value="Jackets">Jackets</option>
              <option value="Winter Clothing">Winter Clothing</option>
            </select>
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-600 mb-1">Max Distance</label>
            <select
              value={maxDistanceKm}
              onChange={(e) => setMaxDistanceKm(Number(e.target.value))}
              className="w-full rounded-xl border border-stone-300 bg-white px-3 py-2 text-sm text-slate-900 focus:border-teal-700 focus:outline-none"
            >
              <option value={4000}>All India</option>
              <option value={50}>Within 50 km</option>
              <option value={250}>Within 250 km</option>
              <option value={500}>Within 500 km</option>
              <option value={1500}>Within 1,500 km</option>
            </select>
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-600 mb-1">Urgency</label>
            <select
              value={urgency}
              onChange={(e) => setUrgency(e.target.value)}
              className="w-full rounded-xl border border-stone-300 bg-white px-3 py-2 text-sm text-slate-900 focus:border-teal-700 focus:outline-none"
            >
              <option value="All">All Urgency Levels</option>
              <option value="Critical">Critical</option>
              <option value="High">High</option>
              <option value="Moderate">Moderate</option>
            </select>
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-600 mb-1">Availability</label>
            <select
              value={availability}
              onChange={(e) => setAvailability(e.target.value)}
              className="w-full rounded-xl border border-stone-300 bg-white px-3 py-2 text-sm text-slate-900 focus:border-teal-700 focus:outline-none"
            >
              <option value="All">All Shelters</option>
              <option value="Has Shortage">Has Unmet Shortage</option>
              <option value="Capacity Open">Has Resident Capacity</option>
            </select>
          </div>
        </div>

        {/* Quick PIN Jump Strip across India */}
        <div className="mt-3.5 flex flex-wrap items-center gap-2 text-xs">
          <span className="font-medium text-slate-500">Quick Indian PINs:</span>
          {[
            ['110001', 'Delhi'],
            ['400001', 'Mumbai'],
            ['560001', 'Bengaluru'],
            ['600001', 'Chennai'],
            ['700001', 'Kolkata'],
            ['500001', 'Hyderabad'],
            ['302001', 'Jaipur'],
            ['171001', 'Shimla'],
          ].map(([code, city]) => (
            <button
              key={code}
              type="button"
              onClick={() => handleQuickPin(code)}
              className={`rounded-full border px-3 py-1 font-medium transition-colors cursor-pointer ${
                appliedPinCode === code
                  ? 'border-teal-700 bg-teal-50 text-teal-800'
                  : 'border-stone-200 bg-white text-slate-700 hover:bg-stone-100'
              }`}
            >
              {code} · {city}
            </button>
          ))}
        </div>

        {pinError && (
          <p className="mt-2 rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-xs font-medium text-rose-700">
            {pinError}
          </p>
        )}

        {locationNotice && !pinError && (
          <p className="mt-2 text-xs text-teal-800 font-medium">{locationNotice}</p>
        )}

        <div className="mt-6 grid grid-cols-1 gap-6 lg:grid-cols-12">
          <div className="lg:col-span-6">
            <ShelterMap
              shelters={shelters}
              collectionPoints={collectionPoints}
              origin={origin}
              heightClass="h-[430px]"
            />
          </div>

          <div className="lg:col-span-6">
            <div className="overflow-hidden rounded-2xl border border-stone-200 bg-white shadow-xs">
              <div className="border-b border-stone-200 px-5 py-3.5 flex items-center justify-between">
                <span className="text-sm font-semibold text-slate-900">
                  Verified Shelters ({shelters.length})
                </span>
                <span className="text-xs text-slate-500">
                  {loadingShelters ? 'Updating...' : `Showing ${category}`}
                </span>
              </div>
              <div className="max-h-[430px] overflow-y-auto divide-y divide-stone-200">
                {shelters.length === 0 ? (
                  <div className="p-8 text-center text-sm text-slate-500">
                    No verified shelters match the current distance or urgency filters.
                  </div>
                ) : (
                  shelters.map((s) => (
                    <div key={s.shelterId} className="p-4 hover:bg-stone-50 transition-colors">
                      <div className="flex items-start justify-between gap-3">
                        <div>
                          <div className="font-semibold text-slate-900">{s.name}</div>
                          <div className="mt-0.5 flex flex-wrap items-center gap-2 text-xs text-slate-500">
                            <span className="inline-flex items-center gap-1">
                              <MapPin className="h-3.5 w-3.5" /> {s.address}
                            </span>
                            <span>·</span>
                            <span className="font-mono tabular-nums">{s.distanceKm} km</span>
                          </div>
                        </div>
                        <StatusTag label={s.urgency} />
                      </div>

                      <div className="mt-3 grid grid-cols-3 gap-2 rounded-xl bg-stone-50 p-2.5 text-xs">
                        <div>
                          <span className="text-slate-500 block">Available</span>
                          <span className="font-mono font-semibold tabular-nums text-slate-900">
                            {s.availableStock}
                          </span>
                        </div>
                        <div>
                          <span className="text-slate-500 block">Required</span>
                          <span className="font-mono font-semibold tabular-nums text-slate-900">
                            {s.requiredStock}
                          </span>
                        </div>
                        <div>
                          <span className="text-slate-500 block">Shortage</span>
                          <span className="font-mono font-semibold tabular-nums text-amber-700">
                            {s.shortage}
                          </span>
                        </div>
                      </div>

                      <div className="mt-2 flex flex-wrap items-center justify-between gap-2 text-xs text-slate-500">
                        <span>
                          Verified Shelter
                          {s.temperatureC !== undefined ? ` · ${s.temperatureC}°C ${s.weatherCondition}` : ''}
                        </span>
                        {!s.publicVisibility && (
                          <span className="text-slate-500">Approximate zone (privacy protected)</span>
                        )}
                      </div>
                    </div>
                  ))
                )}
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* About Us (Template Split Image + Narrative Layout from Coffeé) */}
      <section id="about" className="border-t border-stone-200 bg-white">
        <div className="mx-auto max-w-7xl px-6 py-16 lg:py-20">
          <div className="grid grid-cols-1 gap-10 lg:grid-cols-12 lg:items-center">
            <div className="lg:col-span-5">
              <div className="h-full min-h-[280px] overflow-hidden rounded-2xl border border-stone-200 bg-stone-100 shadow-xs">
                {!volImgFailed ? (
                  <img
                    src="/src/assets/images/volunteer_delivery_route_1797528621103.jpg"
                    alt="Volunteer loading thermal winter blanket crates for direct shelter delivery"
                    referrerPolicy="no-referrer"
                    onError={() => setVolImgFailed(true)}
                    className="h-full w-full object-cover"
                  />
                ) : (
                  <div className="flex h-full items-center justify-center p-8 text-slate-500">
                    Volunteer Delivery Fleet
                  </div>
                )}
              </div>
            </div>

            <div className="flex flex-col justify-center lg:col-span-7">
              <h2 className="font-display text-3xl font-bold tracking-tight text-slate-900">
                About ReliefRoute
              </h2>
              <p className="mt-4 text-base leading-relaxed text-slate-600">
                Traditional donation drives often overwhelm well-known shelters while leaving smaller
                or colder foothill facilities short on essential winter gear. ReliefRoute was built to
                replace guesswork with verifiable supply intelligence.
              </p>
              <div className="mt-6 grid grid-cols-1 gap-4 sm:grid-cols-2">
                <div className="rounded-2xl border border-stone-200 bg-[#F8F7F4] p-4">
                  <div className="flex items-center gap-2 text-sm font-semibold text-slate-900">
                    <div className="flex h-8 w-8 items-center justify-center rounded-full bg-teal-100 text-teal-800">
                      <Compass className="h-4 w-4" />
                    </div>
                    Verified Need Accountability
                  </div>
                  <p className="mt-2 text-xs leading-relaxed text-slate-600">
                    Shelter requests are cross-checked against prior stock and incoming deliveries to
                    prevent duplicate stockpiling.
                  </p>
                </div>
                <div className="rounded-2xl border border-stone-200 bg-[#F8F7F4] p-4">
                  <div className="flex items-center gap-2 text-sm font-semibold text-slate-900">
                    <div className="flex h-8 w-8 items-center justify-center rounded-full bg-emerald-100 text-emerald-800">
                      <Truck className="h-4 w-4" />
                    </div>
                    Conflict-Free Dispatch
                  </div>
                  <p className="mt-2 text-xs leading-relaxed text-slate-600">
                    Atomic reservation locks ensure two volunteers never claim the same relief bundle,
                    while shelters independently confirm final arrival.
                  </p>
                </div>
              </div>

              <div className="mt-6">
                <button
                  onClick={() => onNavigateAuth('register', 'donor')}
                  className="inline-flex items-center gap-2 rounded-full border border-slate-300 bg-[#F8F7F4] px-6 py-2.5 text-xs font-semibold text-slate-900 hover:bg-stone-200/70 cursor-pointer"
                >
                  Start Donating <ArrowRight className="h-3.5 w-3.5" />
                </button>
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* Template Dark Grounded Footer */}
      <footer className="border-t border-white/10 bg-[#0B131E] text-slate-300">
        <div className="mx-auto flex max-w-7xl flex-col gap-6 px-6 py-10 sm:flex-row sm:items-center sm:justify-between">
          <div className="flex items-center gap-4">
            <ShieldCheck className="h-5 w-5 text-teal-400 shrink-0" />
            <div>
              <div className="font-display text-lg font-bold text-white">ReliefRoute</div>
              <p className="mt-0.5 text-xs text-slate-400">
                The Need-First Resource Intelligence Network · Open-Meteo Weather &amp; OpenStreetMap Discovery
              </p>
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-6 text-xs text-slate-400 sm:justify-end">
            <a href="#how-it-works" className="hover:text-white">How It Works</a>
            <a href="#impact" className="hover:text-white">Impact</a>
            <a href="#shelters" className="hover:text-white">Shelters</a>
            <span>ops@reliefroute.org</span>
            <span>&copy; {new Date().getFullYear()} ReliefRoute</span>
          </div>
        </div>
      </footer>
    </div>
  );
}
