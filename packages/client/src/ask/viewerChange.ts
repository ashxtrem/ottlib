// Cancel while the original session is still valid. A server offline at logout must never trap a viewer.
const closing = new Set<() => Promise<void>>();

export function onAskViewerChange(close: () => Promise<void>) {
  closing.add(close);
  return () => { closing.delete(close); };
}

export async function closeAskBeforeSwitch() {
  if (!closing.size) return;
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    await Promise.race([
      Promise.allSettled([...closing].map(close => close())),
      new Promise<void>(resolve => { timer = setTimeout(resolve, 1200); }),
    ]);
  } finally {
    clearTimeout(timer);
  }
}
