import { BlockedProfile } from './components/BlockedProfile';
import { ApiError } from './hooks/apiClient';
import { useAccessPinActions,useAuthStatus } from './hooks/useAccessPin';
import { HistoryPage } from './household/History';
import { Policies } from './household/Policies';
import { Remote } from './household/Remote';
import { useCurrentProfile,useDeselectProfile } from './hooks/useProfile';
import { button } from './catalog/Cards';
import { useBrowseAnchor } from './hooks/useBrowseAnchor';
import { useCapabilities, useRefreshCatalog } from './catalog/useCatalog';
import { Discover } from './catalog/Discover';
import { HomeSettings } from './catalog/HomeSettings';
import { Feed, FeedRow } from './catalog/Feed';
import { Title } from './catalog/Title';
import { Review } from './catalog/Review';
import { Link, NavLink, Route, Routes, useLocation, useNavigate } from 'react-router-dom';
import { useEffect, useRef, useState } from 'react';
import { ScanStatusBanner } from './components/ScanStatusBanner';
import { HomePage } from './pages/HomePage';
import { LibraryPage } from './pages/LibraryPage';
import { MovieDetailPage } from './pages/MovieDetailPage';
import { UnownedTitlePage } from './pages/UnownedTitlePage';
import { SettingsPage } from './pages/SettingsPage';
import { ShelvesPage } from './pages/ShelvesPage';
import { ShelfDetailPage } from './pages/ShelfDetailPage';
import { TorrentSearchPage } from './pages/TorrentSearchPage';
import { UpgradeFinderPage } from './pages/UpgradeFinderPage';
import { HiddenTitlesPage } from './pages/HiddenTitlesPage';
import { WatchPage } from './pages/WatchPage';
import { BackIcon, DownloadIcon, PlusIcon, ShelvesIcon } from './components/icons';
import { useBackToLibrary, useBackToLibraryLabel } from './hooks/useBackToLibrary';
import { focusRing, pressable } from './components/interactionStyles';
import { PinGate } from './components/PinGate';
import { ProfileGate } from './components/ProfileGate';
import { useMaintenanceRecheck, useMaintenanceStatus } from './hooks/useMaintenanceStatus';
import { ProfileMenu } from './components/ProfileMenu';
import { useFindMode } from './hooks/useFindMode';
import { FindButton } from './components/FindButton';
import { useSearchShortcut } from './hooks/useSearchShortcut';
import { AskProvider } from './ask/AskProvider';
import { AskPage } from './ask/AskPage';
import { useAskAccess } from './ask/context';

const floatingButtonClassName = `inline-flex h-14 w-14 items-center justify-center rounded-full bg-accent text-accent-foreground shadow-lg shadow-accent-soft/50 transition-[background-color,transform] duration-fast ease-emphasis hover:scale-105 hover:bg-accent-hover ${focusRing} ${pressable}`;

function FloatingNavigationButtons() {
  const { pathname } = useLocation();
  const navigate = useNavigate();
  const backToLibrary = useBackToLibrary();
  const backToLibraryLabel = useBackToLibraryLabel();
  const canMaintain = useMaintenanceStatus().data?.canMaintain === true;
  const findMode = useFindMode();
  const isShelfDetail = /^\/shelves\/\d+$/.test(pathname);
  const inCatalog=/^\/(catalog|titles|series|my-list|feed|rows|review|customize-home|suggested|ask)(\/|$)/.test(pathname);
  const onBack = inCatalog ? ()=>window.history.state?.idx>0?navigate(-1):navigate('/') : isShelfDetail ? () => navigate('/shelves') : backToLibrary;
  const backLabel = inCatalog?'Back':isShelfDetail ? 'Back to shelves' : backToLibraryLabel;
  const back = <button type="button" onClick={onBack} aria-label={backLabel} title={backLabel} className={`${floatingButtonClassName} animate-pop-in`}><BackIcon /><span className="sr-only">{backLabel}</span></button>;
  if (pathname === '/' || pathname === '/classic' || pathname === '/library') return <div key={pathname} className="fixed bottom-5 right-5 z-20 flex flex-col gap-3"><FindButton mode={findMode} label="Search torrents" title="Torrent search" icon={<DownloadIcon />} viewTransition className={`${floatingButtonClassName} animate-pop-in [animation-delay:80ms]`} /><Link to="/shelves" viewTransition aria-label="Open shelves" title="Shelves" className={`${floatingButtonClassName} animate-pop-in [animation-delay:40ms]`}><ShelvesIcon /><span className="sr-only">Open shelves</span></Link></div>;
  if (pathname === '/shelves') return <div key={pathname} className="fixed bottom-5 right-5 z-20 flex gap-3">{canMaintain && <Link to="/shelves?create=1" viewTransition aria-label="Create shelf" title="Create shelf" className={`${floatingButtonClassName} animate-pop-in [animation-delay:40ms]`}><PlusIcon /><span className="sr-only">Create shelf</span></Link>}{back}</div>;
  return <div key={pathname} className="fixed bottom-5 right-5 z-20">{back}</div>;
}

const sectionLinkClassName = ({ isActive }: { isActive: boolean }) => `rounded-full px-1.5 py-1.5 text-sm font-medium transition-colors min-[360px]:px-3 duration-fast ease-standard ${isActive ? 'bg-surface-raised text-foreground' : 'text-muted hover:text-foreground'} ${focusRing}`;

/** On grouped servers the file library moves to the profile menu. */
function SectionLinks() {
  const {catalog,caps,owner}=useCapabilities();
  const grouped=catalog && caps?.features.home===1;
  return <nav aria-label="Sections" className="flex min-w-0 flex-1 items-center gap-1 overflow-x-auto whitespace-nowrap py-1">
    <NavLink to="/" end viewTransition className={sectionLinkClassName}>Home</NavLink>
    {catalog && <NavLink to="/catalog" className={sectionLinkClassName}>Browse</NavLink>}
    {catalog && caps?.features.list===1 && <NavLink to="/my-list" className={sectionLinkClassName}>My List</NavLink>}
    {!grouped && !caps?.features.restricted && <NavLink to="/library" viewTransition className={sectionLinkClassName}>Library</NavLink>}
    {caps?.features.history===1 && <NavLink to="/history" className={sectionLinkClassName}>History</NavLink>}
    {caps?.features.pairing===1 && <NavLink to="/remote" className={sectionLinkClassName}>Remote</NavLink>}
    {owner && caps?.features.kids===1 && <NavLink to="/kids" className={sectionLinkClassName}>Kids profiles</NavLink>}
  </nav>;
}

/** The full-screen player sits outside the header layout but inside the access-PIN and profile gates. */
export function App() {
  useMaintenanceRecheck();
  return <PinGate><ProfileGate><AskProvider><Routes><Route path="/watch/:id" element={<WatchPage />} /><Route path="*" element={<HeaderLayout />} /></Routes></AskProvider></ProfileGate></PinGate>;
}

function CatalogueRoutes() {
  const {catalog,caps,scope,isPending,isError,refetch}=useCapabilities();
  useBrowseAnchor(scope ?? 'catalog');
  if(!catalog && caps?.features.restricted)return <p>Ask the owner to enable catalogue browsing.</p>;
  if(!catalog) return <p>{isPending?'Connecting…':isError?<button onClick={()=>refetch()}>Retry connection</button>:<Link to="/library">Open file library</Link>}</p>;
  return <Routes key={scope}>
    {caps?.features.home===1 && <>
      <Route path="/" element={<Feed/>}/>
      <Route path="/feed" element={<Feed/>}/>
      {caps.features.preferences===1 && <Route path="/customize-home" element={<HomeSettings/>}/>}
    </>}
    <Route path="/rows/:id" element={<FeedRow/>}/>
    <Route path="/catalog" element={<Discover/>}/>
    <Route path="/my-list" element={<Discover/>}/>
    <Route path="/series/:id/seasons/:seasonId" element={<Title/>}/>
    <Route path="/series/:id" element={<Title/>}/>
    <Route path="/titles/:id" element={<Title/>}/>
    {!caps?.features.restricted && <Route path="/review" element={<Review/>}/>}
    {caps?.features.restricted===1 && <Route path="*" element={<Discover/>}/>}
  </Routes>;
}

function HeaderLayout() {
  const {caps,scope,isPending,isError,error,refetch,owner}=useCapabilities(true);
  const {pathname}=useLocation();
  const current=useCurrentProfile();
  const deselect=useDeselectProfile();
  if(error instanceof ApiError && error.status===403)return <BlockedProfile selectedId={current.data?.profile.id}/>;
  if(current.data && (isPending || (isError && (!caps || caps.features.protectedMedia))))return <section className="space-y-3 p-6">
    <p>{isPending?'Connecting…':'Wake the server computer manually and check your network.'}</p>
    <button className={button} onClick={()=>refetch()}>Retry connection</button>
    <button className={button} onClick={()=>deselect.mutate()}>Switch profile</button>
  </section>;
  // Keep the owner editor mounted across classification changes, never across account or server changes.
  const key=pathname==='/kids' && owner && caps?.features.kids===1
    ?JSON.stringify([caps.installationId,caps.dataEpoch,caps.profileId,'policy-editor']):scope;
  return <Sections key={key} restricted={!!caps?.features.restricted}/>;
}

function ScanRefresh() {useRefreshCatalog();return <ScanStatusBanner/>;}

function RestrictedSession() {
  const deselect=useDeselectProfile();
  const auth=useAuthStatus();
  const {caps,catalog}=useCapabilities();
  const {logout}=useAccessPinActions();
  return <div className="order-last ml-auto flex w-full flex-wrap gap-2 sm:w-auto">
    {catalog && caps?.features.home===1 && caps.features.preferences===1 &&
      <Link className={button} to="/customize-home">Customize Home</Link>}
    <button className={button} disabled={deselect.isPending} onClick={()=>deselect.mutate()}>Switch profile</button>
    {auth.data?.pinEnabled && <button className={button} disabled={logout.isPending} onClick={()=>logout.mutate()}>Sign out</button>}
    {logout.error && <p role="alert">{logout.error.message}</p>}
  </div>;
}

function Sections({restricted}:{restricted:boolean}) {
  const {caps,owner,catalog}=useCapabilities();
  const ask = useAskAccess();
  const { pathname } = useLocation();
  useSearchShortcut();
  const scrollSentinel = useRef<HTMLDivElement>(null);
  const [scrolled, setScrolled] = useState(false);
  useEffect(() => {
    const sentinel = scrollSentinel.current;
    if (!sentinel) return;
    const observer = new IntersectionObserver(([entry]) => setScrolled(!entry.isIntersecting), { threshold: 1 });
    observer.observe(sentinel);
    return () => observer.disconnect();
  }, []);
  const hasMediaToolbar = pathname === '/library' || /^\/shelves\/\d+$/.test(pathname);
  const grouped = catalog && caps?.features.home === 1;
  const groupedHome = grouped && (pathname === '/' || pathname === '/feed');
  const gutters = 'pl-[calc(1rem+env(safe-area-inset-left))] pr-[calc(1rem+env(safe-area-inset-right))]';
  return <div className="min-h-screen">
    <div ref={scrollSentinel} className="h-px" aria-hidden="true" />
    <header className={`sticky top-0 z-30 border-b bg-canvas pb-3 pt-[calc(0.75rem+env(safe-area-inset-top))] ${gutters}
      transition-[border-color,box-shadow] duration-fast ease-standard ${scrolled ? 'border-border shadow-sm' : 'border-transparent'}`}>
      <div className="mx-auto flex max-w-7xl flex-wrap items-center gap-1 min-[360px]:gap-3">
        <Link to="/" viewTransition className={`shrink-0 rounded-full transition-transform duration-fast ease-emphasis hover:scale-105 ${focusRing}`}>
          <img src="/icons/ottlib-192.png" alt="OttLib home" className="h-8 w-8 min-[360px]:h-10 min-[360px]:w-10" />
        </Link>
        <SectionLinks />
        {hasMediaToolbar && <div id="library-toolbar" className="order-last w-full min-w-0 lg:order-none lg:w-auto lg:flex-1" />}
        {restricted ? <RestrictedSession/> : <ProfileMenu className="ml-auto" />}
      </div>
    </header>
    {!restricted && <ScanRefresh/>}
    <main className={`mx-auto max-w-7xl pt-6 pb-[calc(6rem+env(safe-area-inset-bottom))] ${gutters}`}>
    <Routes>
    {!restricted && ask?.canAsk && <Route path="/ask" element={<AskPage key={ask.session.key} />} />}
    {caps?.features.history===1 && <Route path="/history" element={<HistoryPage/>}/>}
    {caps?.features.pairing===1 && <Route path="/remote" element={<Remote/>}/>}
    {owner && caps?.features.kids===1 && <Route path="/kids" element={<Policies/>}/>}
    {grouped
      ? <Route path="/" element={<CatalogueRoutes/>}/>
      : <Route path="/" element={caps?.features.protectedMedia && catalog?<Discover/>:restricted?<p>Enable catalogue browsing to continue.</p>:<HomePage />} />}
    {!restricted && !caps?.features.protectedMedia && <Route path="/classic" element={<HomePage/>}/>}
    <Route path="*" element={<CatalogueRoutes/>}/>
    {!restricted && <><Route path="/library" element={<LibraryPage />} /><Route path="/movie/:id" element={<MovieDetailPage />} /><Route path="/suggested/:mediaType/:tmdbId" element={<UnownedTitlePage />} /><Route path="/settings" element={<SettingsPage />} /><Route path="/torrents" element={<TorrentSearchPage />} /><Route path="/torrents/upgrades" element={<UpgradeFinderPage />} /><Route path="/hidden" element={<HiddenTitlesPage />} /><Route path="/shelves" element={<ShelvesPage />} /><Route path="/shelves/:id" element={<ShelfDetailPage />} /></>}
    </Routes>
    </main>
    {!restricted && !groupedHome && <FloatingNavigationButtons />}
  </div>;
}
