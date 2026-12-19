import React from 'react';

type Tone = 'navy' | 'teal' | 'green' | 'orange' | 'red' | 'slate';

const TONE_MAP: Record<Tone, string> = {
  navy: 'bg-[#0B131E] text-white border-[#0B131E]',
  teal: 'bg-teal-50 text-teal-800 border-teal-200',
  green: 'bg-emerald-50 text-emerald-800 border-emerald-200',
  orange: 'bg-amber-50 text-amber-800 border-amber-200',
  red: 'bg-rose-50 text-rose-800 border-rose-200',
  slate: 'bg-stone-100 text-slate-700 border-stone-200',
};

export function resolveStatusTone(status: string): Tone {
  const s = status.toLowerCase();
  if (['verified', 'approved', 'active', 'fulfilled', 'verified_by_shelter', 'resolved'].includes(s)) {
    return 'green';
  }
  if (['critical', 'rejected', 'flagged', 'open', 'cancelled'].includes(s)) {
    return s === 'cancelled' ? 'slate' : s === 'critical' || s === 'flagged' || s === 'open' ? 'orange' : 'red';
  }
  if (['high', 'pending', 'pending_review', 'awaiting collection', 'reserved'].includes(s)) {
    return 'orange';
  }
  if (
    [
      'allocated',
      'in transit',
      'in_transit',
      'picked_up',
      'volunteer assigned',
      'delivered',
      'delivered_by_volunteer',
    ].includes(s)
  ) {
    return 'teal';
  }
  return 'slate';
}

export function StatusTag({ label, tone }: { label: string; tone?: Tone }) {
  const resolved = tone || resolveStatusTone(label);
  return (
    <span
      className={`inline-flex items-center px-2 py-0.5 text-[11px] font-mono font-medium rounded-md border whitespace-nowrap ${TONE_MAP[resolved]}`}
    >
      {label}
    </span>
  );
}
