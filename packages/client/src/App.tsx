import { useBrowseAnchor } from './hooks/useBrowseAnchor';
import { useCapabilities, useRefreshCatalog } from './catalog/useCatalog';
import { Discover } from './catalog/Discover';
import { Feed, FeedRow } from './catalog/Feed';
import { Title } from './catalog/Title';
import { Review } from './catalog/Review';
import { Link, NavLink, Route, Routes, useLocation, useNavigate } from 'react-router-dom';
import { useEffect, useRef, useState } from 'react';
import { ScanStatusBanner } from './components/ScanStatusBanner';
import { HomePage } from './pages/HomePage';
import { LibraryPage } from './pages/LibraryPage';
import { MovieDetailPage } from './pages/MovieDetailPage';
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

const floatingButtonClassName = `inline-flex h-14 w-14 items-center justify-center rounded-full bg-accent text-accent-foreground shadow-lg shadow-accent-soft/50 transition-[background-color,transform] duration-fast ease-emphasis hover:scale-105 hover:bg-accent-hover ${focusRing} ${pressable}`;

function FloatingNavigationButtons() {
  const { pathname } = useLocation();
  const navigate = useNavigate();
  const backToLibrary = useBackToLibrary();
  const backToLibraryLabel = useBackToLibraryLabel();
  const canMaintain = useMaintenanceStatus().data?.canMaintain === true;
  const findMode = useFindMode();
  const isShelfDetail = /^\/shelves\/\d+$/.test(pathname);
  const inCatalog=/^\/(catalog|titles|series|my-list|feed|rows|review)(\/|$)/.test(pathname);
  const onBack = inCatalog ? ()=>window.history.state?.idx>0?navigate(-1):navigate('/') : isShelfDetail ? () => navigate('/shelves') : backToLibrary;
  const backLabel = inCatalog?'Back':isShelfDetail ? 'Back to shelves' : backToLibraryLabel;
  const back = <button type="button" onClick={onBack} aria-label={backLabel} title={backLabel} className={`${floatingButtonClassName} animate-pop-in`}><BackIcon /><span className="sr-only">{backLabel}</span></button>;
  if (pathname === '/' || pathname === '/library') return <div key={pathname} className="fixed bottom-5 right-5 z-20 flex flex-col gap-3"><FindButton mode={findMode} label="Search torrents" title="Torrent search" icon={<DownloadIcon />} viewTransition className={`${floatingButtonClassName} animate-pop-in [animation-delay:80ms]`} /><Link to="/shelves" viewTransition aria-label="Open shelves" title="Shelves" className={`${floatingButtonClassName} animate-pop-in [animation-delay:40ms]`}><ShelvesIcon /><span className="sr-only">Open shelves</span></Link></div>;
  if (pathname === '/shelves') return <div key={pathname} className="fixed bottom-5 right-5 z-20 flex gap-3">{canMaintain && <Link to="/shelves?create=1" viewTransition aria-label="Create shelf" title="Create shelf" className={`${floatingButtonClassName} animate-pop-in [animation-delay:40ms]`}><PlusIcon /><span className="sr-only">Create shelf</span></Link>}{back}</div>;
  return <div key={pathname} className="fixed bottom-5 right-5 z-20">{back}</div>;
}

const sectionLinkClassName = ({ isActive }: { isActive: boolean }) => `rounded-full px-3 py-1.5 text-sm font-medium transition-colors duration-fast ease-standard ${isActive ? 'bg-surface-raised text-foreground' : 'text-muted hover:text-foreground'} ${focusRing}`;

/** Home (rows, like the TV and phone apps) first; the full library grid second. */
function SectionLinks() {
  const {catalog,caps}=useCapabilities();
  return <nav aria-label="Sections" className="flex flex-wrap items-center gap-1"><NavLink to="/" end viewTransition className={sectionLinkClassName}>Home</NavLink><NavLink to="/library" viewTransition className={sectionLinkClassName}>Library</NavLink>{catalog && <>
    <NavLink to="/catalog" className={sectionLinkClassName}>Browse</NavLink>
    {caps?.features.list===1 && <NavLink to="/my-list" className={sectionLinkClassName}>My List</NavLink>}
    {caps?.features.home===1 && <NavLink to="/feed" className={sectionLinkClassName}>For you</NavLink>}
  </>}</nav>;
}

/** The full-screen player sits outside the header layout but inside the access-PIN and profile gates. */
export function App() {
  useMaintenanceRecheck();
  return <PinGate><ProfileGate><Routes><Route path="/watch/:id" element={<WatchPage />} /><Route path="*" element={<HeaderLayout />} /></Routes></ProfileGate></PinGate>;
}

function CatalogueRoutes() {
  const {catalog,scope,isPending,isError,refetch}=useCapabilities();
  useBrowseAnchor(scope ?? 'catalog');
  if(!catalog) return <p>{isPending?'Connecting…':isError?<button onClick={()=>refetch()}>Retry connection</button>:<Link to="/library">Open file library</Link>}</p>;
  return <Routes key={scope}>
    <Route path="/feed" element={<Feed/>}/>
    <Route path="/rows/:id" element={<FeedRow/>}/>
    <Route path="/catalog" element={<Discover/>}/>
    <Route path="/my-list" element={<Discover/>}/>
    <Route path="/series/:id/seasons/:seasonId" element={<Title/>}/>
    <Route path="/series/:id" element={<Title/>}/>
    <Route path="/titles/:id" element={<Title/>}/>
    <Route path="/review" element={<Review/>}/>
  </Routes>;
}

function HeaderLayout() {
  useRefreshCatalog();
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
  return <div className="min-h-screen"><div ref={scrollSentinel} className="h-px" aria-hidden="true" /><header className={`sticky top-0 z-30 bg-canvas/95 px-4 py-3 transition-[border-color,box-shadow] duration-fast ease-standard ${scrolled ? 'border-b border-border shadow-sm' : 'border-b border-transparent'}`}><div className="mx-auto flex max-w-7xl flex-wrap items-center gap-3"><Link to="/" viewTransition className={`shrink-0 rounded-full transition-transform duration-fast ease-emphasis hover:scale-105 ${focusRing}`}><img src="/icons/ottlib-192.png" alt="OttLib home" className="h-10 w-10" /></Link><SectionLinks />{hasMediaToolbar && <div id="library-toolbar" className="order-last w-full min-w-0 sm:order-none sm:w-auto sm:flex-1" />}<ProfileMenu className="ml-auto" /></div></header><ScanStatusBanner /><main className="mx-auto max-w-7xl px-4 py-6 pb-24"><Routes><Route path="/" element={<HomePage />} /><Route path="/library" element={<LibraryPage />} /><Route path="/movie/:id" element={<MovieDetailPage />} /><Route path="/settings" element={<SettingsPage />} /><Route path="/torrents" element={<TorrentSearchPage />} /><Route path="/torrents/upgrades" element={<UpgradeFinderPage />} /><Route path="*" element={<CatalogueRoutes/>}/><Route path="/hidden" element={<HiddenTitlesPage />} /><Route path="/shelves" element={<ShelvesPage />} /><Route path="/shelves/:id" element={<ShelfDetailPage />} /></Routes></main><FloatingNavigationButtons /></div>;
}
