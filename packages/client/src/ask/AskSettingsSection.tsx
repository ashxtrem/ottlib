import { useEffect, useRef, useState } from 'react';
import { useLocation } from 'react-router-dom';
import { AskAdmin } from './AskAdmin';
import { AskPersonal } from './AskPersonal';
import { AskIcon } from './AskIcons';
import { useAskAccess, useAskViewer } from './context';

function Settings({ personal, admin }: { personal: boolean; admin: boolean }) {
  const { hash } = useLocation();
  const { session } = useAskViewer();
  const [expanded, setExpanded] = useState(hash === '#ask');
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    if (hash === '#ask') {
      setExpanded(true);
      heading.current?.scrollIntoView({ block: 'start' });
      heading.current?.focus({ preventScroll: true });
    }
  }, [hash]);
  return <section id="ask" aria-labelledby="ask-settings-heading" className="space-y-5 rounded-xl border border-border bg-surface p-5">
    <h2 ref={heading} id="ask-settings-heading" tabIndex={-1} className="flex scroll-mt-28 items-center gap-2 font-semibold outline-none">
      <AskIcon name="sparkle" className="size-5 text-accent"/>AI recommendations
    </h2>
    {personal && <AskPersonal key={session.key}/>}
    {admin && personal && <hr className="border-border"/>}
    {admin && <div>
      <button type="button" onClick={() => setExpanded(!expanded)} aria-expanded={expanded} aria-controls="ask-server"
        className="flex w-full items-center justify-between gap-3 rounded-lg py-1 text-left hover:text-accent">
        <span><span className="block font-semibold">Server settings</span>
          <span className="block text-sm text-muted">Enable Ask OttLib and choose profiles, a CLI provider and a model.</span></span>
        <AskIcon name="arrow" className={'size-5 ' + (expanded ? 'rotate-180' : '')}/>
      </button>
      <div id="ask-server" hidden={!expanded} className="pt-3">
        {expanded && <AskAdmin key={session.key}/>}
      </div>
    </div>}
  </section>;
}

export function AskSettingsSection({ maintenanceRestricted }: { maintenanceRestricted: boolean }) {
  const access = useAskAccess();
  if (!access) return null;
  const admin = access.admin && !maintenanceRestricted;
  if (!admin && !access.canAsk) return null;
  return <Settings personal={access.canAsk} admin={admin}/>;
}
