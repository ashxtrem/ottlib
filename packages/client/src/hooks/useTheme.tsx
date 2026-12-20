import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';

export type ThemePreference = 'light' | 'dark' | 'system';

interface ThemeApi {
  preference: ThemePreference;
  largeText: boolean;
  reducedMotion: boolean;
  setLargeText(value: boolean): void;
  setReducedMotion(value: boolean): void;
  setPreference(preference: ThemePreference): void;
}

const storageKey = 'ottlib-theme-preference';
const ThemeContext = createContext<ThemeApi | undefined>(undefined);

function readPreference(): ThemePreference {
  try {
    const preference = window.localStorage.getItem(storageKey);
    return preference === 'light' || preference === 'dark' || preference === 'system' ? preference : 'dark';
  } catch {
    return 'dark';
  }
}

function resolvedTheme(preference: ThemePreference): 'light' | 'dark' {
  return preference === 'system' && window.matchMedia?.('(prefers-color-scheme: dark)').matches ? 'dark' : preference === 'system' ? 'light' : preference;
}

function applyTheme(preference: ThemePreference): void {
  const theme = resolvedTheme(preference);
  document.documentElement.classList.toggle('dark', theme === 'dark');
  document.documentElement.style.colorScheme = theme;
  document.querySelector('meta[name="theme-color"]')?.setAttribute('content', theme === 'dark' ? '#020617' : '#f8fafc');
}

function useDisplayOption(key: string, className: string) {
  const [enabled, setEnabled] = useState(() => {
    try { return localStorage.getItem(key) === 'true'; } catch { return false; }
  });
  useEffect(() => {
    document.documentElement.classList.toggle(className, enabled);
    try { localStorage.setItem(key, String(enabled)); } catch { /* Session only. */ }
  }, [className, enabled, key]);
  return [enabled, setEnabled] as const;
}

export function ThemeProvider({ children }: { children: ReactNode }) {
  const [preference, setPreferenceState] = useState<ThemePreference>(readPreference);

  useEffect(() => {
    applyTheme(preference);
    if (preference !== 'system') return;
    const mediaQuery = window.matchMedia('(prefers-color-scheme: dark)');
    const updateTheme = () => applyTheme(preference);
    mediaQuery.addEventListener('change', updateTheme);
    return () => mediaQuery.removeEventListener('change', updateTheme);
  }, [preference]);

  const setPreference = useCallback((nextPreference: ThemePreference) => {
    setPreferenceState(nextPreference);
    try { window.localStorage.setItem(storageKey, nextPreference); } catch { /* Theme still applies for this session. */ }
  }, []);
  const [largeText, setLargeText] = useDisplayOption('ottlib-large-text', 'text-[120%]');
  const [reducedMotion, setReducedMotion] = useDisplayOption('ottlib-reduce-motion', 'reduce-motion');
  const value = useMemo(() => ({ preference, setPreference, largeText, setLargeText, reducedMotion, setReducedMotion }),
    [preference, setPreference, largeText, setLargeText, reducedMotion, setReducedMotion]);

  return <ThemeContext.Provider value={value}>{children}</ThemeContext.Provider>;
}

export function useTheme(): ThemeApi {
  const theme = useContext(ThemeContext);
  if (!theme) throw new Error('useTheme must be used within a ThemeProvider');
  return theme;
}
