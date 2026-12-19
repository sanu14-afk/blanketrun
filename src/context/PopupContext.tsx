import React, { createContext, useCallback, useContext, useState } from 'react';
import { Sparkles, X } from 'lucide-react';

export interface PopupMessage {
  id: string;
  title: string;
  message: string;
  emoji: string;
  tone?: 'teal' | 'amber' | 'emerald' | 'navy';
}

interface PopupContextValue {
  showPopup: (popup: Omit<PopupMessage, 'id'>) => void;
}

const PopupContext = createContext<PopupContextValue | null>(null);

const TONE_STYLES: Record<NonNullable<PopupMessage['tone']>, string> = {
  teal: 'border-teal-500/40 bg-[#0B131E] text-white',
  emerald: 'border-emerald-500/40 bg-[#0B131E] text-white',
  amber: 'border-amber-400/50 bg-[#0B131E] text-white',
  navy: 'border-sky-400/40 bg-[#0B131E] text-white',
};

const BADGE_STYLES: Record<NonNullable<PopupMessage['tone']>, string> = {
  teal: 'bg-teal-500/20 text-teal-300 border-teal-400/30',
  emerald: 'bg-emerald-500/20 text-emerald-300 border-emerald-400/30',
  amber: 'bg-amber-500/20 text-amber-300 border-amber-400/30',
  navy: 'bg-sky-500/20 text-sky-300 border-sky-400/30',
};

export function PopupProvider({ children }: { children: React.ReactNode }) {
  const [popups, setPopups] = useState<PopupMessage[]>([]);

  const dismiss = useCallback((id: string) => {
    setPopups((prev) => prev.filter((p) => p.id !== id));
  }, []);

  const showPopup = useCallback(
    (popup: Omit<PopupMessage, 'id'>) => {
      const id = `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
      setPopups((prev) => [...prev.slice(-2), { ...popup, id }]);
      window.setTimeout(() => {
        dismiss(id);
      }, 6500);
    },
    [dismiss]
  );

  return (
    <PopupContext.Provider value={{ showPopup }}>
      {children}

      {/* Floating Celebratory Toast Stack */}
      {popups.length > 0 && (
        <div
          aria-live="polite"
          className="fixed bottom-5 right-5 z-50 flex w-full max-w-sm flex-col gap-3 px-4 sm:px-0 pointer-events-none"
        >
          {popups.map((p) => {
            const tone = p.tone || 'teal';
            return (
              <div
                key={p.id}
                role="status"
                className={`pointer-events-auto animate-popup-in rounded-2xl border p-4 shadow-xl backdrop-blur-md ${TONE_STYLES[tone]}`}
              >
                <div className="flex items-start gap-3">
                  <div
                    className={`flex h-11 w-11 shrink-0 items-center justify-center rounded-full border text-xl ${BADGE_STYLES[tone]}`}
                    aria-hidden="true"
                  >
                    {p.emoji}
                  </div>
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wider text-amber-300">
                      <Sparkles className="h-3.5 w-3.5 shrink-0" />
                      <span>{p.title}</span>
                    </div>
                    <p className="mt-1 text-sm font-medium leading-snug text-white">
                      {p.message}
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => dismiss(p.id)}
                    aria-label="Close message"
                    className="rounded-full p-1 text-slate-400 hover:bg-white/10 hover:text-white cursor-pointer"
                  >
                    <X className="h-4 w-4" />
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </PopupContext.Provider>
  );
}

export function usePopup(): PopupContextValue {
  const ctx = useContext(PopupContext);
  if (!ctx) throw new Error('usePopup must be used within PopupProvider');
  return ctx;
}
