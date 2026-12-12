import { createContext, useEffect, useState } from 'react';

export const Smashmas = createContext(false);
export const preferenceKey = 'nemesis.smashmas';

export function seasonalMode(value: string | null) {
  return value === 'on' || value === 'off' ? value : 'auto';
}
export type SeasonalMode = ReturnType<typeof seasonalMode>;

export function readSeason(): SeasonalMode {
  try {
    return seasonalMode(localStorage.getItem(preferenceKey));
  } catch {
    return 'auto';
  }
}

// A venue display can stay open across midnight. Use the local calendar, including DST.
export function useSmashmas(mode: SeasonalMode) {
  const [december, setDecember] = useState(() => new Date().getMonth() === 11);
  useEffect(() => {
    let timer: number;
    function check() {
      clearTimeout(timer);
      const now = new Date();
      setDecember(now.getMonth() === 11);
      const midnight = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1);
      timer = window.setTimeout(check, midnight.getTime() - now.getTime());
    }
    check();
    document.addEventListener('visibilitychange', check);
    return () => {
      clearTimeout(timer);
      document.removeEventListener('visibilitychange', check);
    };
  }, []);
  return mode === 'auto' ? december : mode === 'on';
}
