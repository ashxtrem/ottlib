const icons = {
  sparkle: <><path d="M10 3c.9 5.5 2.5 7.1 8 8-5.5.9-7.1 2.5-8 8-.9-5.5-2.5-7.1-8-8 5.5-.9 7.1-2.5 8-8Z"/><path d="M19 2v5m-2.5-2.5h5M18 16v6m-3-3h6"/></>,
  mic: <><rect x="9" y="2" width="6" height="13" rx="3"/><path d="M5 10v2a7 7 0 0 0 14 0v-2M12 19v3M9 22h6"/></>,
  send: <path d="M20 12H4m9-7 7 7-7 7"/>,
  history: <><path d="M3 10a9 9 0 1 1 2 8M3 5v5h5"/><path d="M12 7v5l3 2"/></>,
  liked: <path d="M20 5a5 5 0 0 0-7 0l-1 1-1-1a5 5 0 1 0-7 7l8 8 8-8a5 5 0 0 0 0-7Z"/>,
  dislike: <><circle cx="12" cy="12" r="9"/><path d="M8 12h8"/></>,
  arrow: <path d="m6 9 6 6 6-6"/>,
  check: <path d="m4 12 5 5L20 6"/>,
  undo: <path d="M9 5 3 11l6 6M4 11h10a6 6 0 0 1 6 6v2"/>,
  edit: <path d="m4 16-1 5 5-1L20 8a2.8 2.8 0 0 0-4-4ZM14 6l4 4"/>,
};

export function AskIcon({ name, className = 'size-5' }: { name: keyof typeof icons; className?: string }) {
  return <svg aria-hidden="true" viewBox="0 0 24 24" className={className + ' shrink-0'}
    stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" fill="none">{icons[name]}</svg>;
}

export function AskSpinner() {
  return <svg aria-hidden="true" viewBox="0 0 24 24" className="size-5 shrink-0 animate-spin text-accent motion-reduce:animate-none"
    stroke="currentColor" strokeWidth="2.5" fill="none">
    <circle cx="12" cy="12" r="9" opacity=".25"/><path d="M12 3a9 9 0 0 1 9 9" strokeLinecap="round"/>
  </svg>;
}
