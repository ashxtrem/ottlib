import { Link } from 'react-router-dom';
import { useAskAccess } from './context';
import { AskIcon } from './AskIcons';

export function AskShortcut({ compact = false }: { compact?: boolean }) {
  if (!useAskAccess()?.canAsk) return null;
  if (compact) return <Link to="/ask" className="inline-flex shrink-0 items-center gap-1.5 rounded-lg border border-accent-soft-border bg-accent-soft px-3 py-2 text-sm font-semibold text-accent-soft-foreground hover:border-accent">
    <AskIcon name="sparkle" className="size-4" />Ask OttLib
  </Link>;
  return <Link to="/ask" className="group flex items-center gap-3 rounded-2xl border border-accent-soft-border bg-gradient-to-r from-accent-soft via-surface to-surface px-4 py-3 transition-colors hover:border-accent sm:gap-4 sm:px-5">
    <AskIcon name="sparkle" className="size-6 text-accent-soft-foreground"/>
    <span className="min-w-0"><strong className="block">Ask OttLib</strong>
      <span className="block text-sm text-muted">Describe what you feel like watching.</span></span>
    <AskIcon name="send" className="ml-auto size-5 text-accent-soft-foreground transition-transform group-hover:translate-x-1"/>
  </Link>;
}
