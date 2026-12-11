import { useCallback, useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import {
  Clock,
  Disc,
  Gamepad2,
  Heart,
  Layers,
  LayoutGrid,
  List,
  Package,
  Play,
  Search,
  Settings2,
  ShieldCheck,
  Terminal,
  Tv,
  Users,
} from 'lucide-react';
import { getSystemById } from '@shared/systems.config';
import { api, type AuthMeResponse, type ProfileDto } from '../api/client';
import { useAppStore } from '../store/useAppStore';
import { GameArtImage } from '../components/ProceduralArt';
import { ProfileAvatar } from '../components/ProfileAvatar';
import { GameDetailDrawer } from '../components/GameDetailDrawer';
import { AdminModal } from '../components/AdminModal';
import { formatRelativeTime } from '../components/SavesDrawer';
import { FilterSelect } from '../components/FilterSelect';
import { NavHintBar, type NavHintItem } from '../components/NavHintBar';
import { useNavAction, useNavBackHandler, useSpatialNav } from '../input/SpatialNavProvider';

interface LibraryPageProps {
  authData: AuthMeResponse;
  profile: ProfileDto;
}

const LIBRARY_HINTS: NavHintItem[] = [
  { gamepadKey: 'D-Pad', remoteKey: '▲▼◄►', label: 'Browse' },
  { gamepadKey: 'A', remoteKey: 'OK', label: 'Open', tone: 'primary' },
  { gamepadKey: 'LB / RB', label: 'Systems' },
  { gamepadKey: 'X', label: 'Favorites', tone: 'accent' },
  { gamepadKey: 'Y', label: 'Search' },
  { gamepadKey: 'B', remoteKey: 'Back', label: 'Back', tone: 'danger' },
];

export function LibraryPage({ authData, profile }: LibraryPageProps) {
  const navigate = useNavigate();
  const galleryView = useAppStore((s) => s.galleryView);
  const setGalleryView = useAppStore((s) => s.setGalleryView);
  const artType = useAppStore((s) => s.artType);
  const setArtType = useAppStore((s) => s.setArtType);
  const selectedSystem = useAppStore((s) => s.selectedSystem);
  const setSelectedSystem = useAppStore((s) => s.setSelectedSystem);
  const setTvModePreference = useAppStore((s) => s.setTvModePreference);
  const addToast = useAppStore((s) => s.addToast);
  const { isTvMode, connectedGamepadName } = useSpatialNav();

  const searchInputRef = useRef<HTMLInputElement | null>(null);
  const systemBarRef = useRef<HTMLDivElement | null>(null);

  const [search, setSearch] = useState('');
  const [genre, setGenre] = useState('all');
  const [onlyFavorites, setOnlyFavorites] = useState(false);
  const [onlyRecent, setOnlyRecent] = useState(false);
  const [onlyModded, setOnlyModded] = useState(false);
  const [sort, setSort] = useState<'title' | 'recent' | 'year'>('title');
  const [selectedGameId, setSelectedGameId] = useState<string | null>(null);
  const [showAdmin, setShowAdmin] = useState(false);

  const isAdmin = authData.user.role === 'admin' && profile.profileRole === 'admin';
  const canManageProfiles = !profile.isKidLocked;
  const hasMultipleProfiles = authData.profiles.length > 1;
  const hasOpenModal = Boolean(selectedGameId) || showAdmin;

  const { data: systemsData } = useQuery({
    queryKey: ['systems'],
    queryFn: api.getSystems,
  });

  const { data: gamesData, isLoading } = useQuery({
    queryKey: [
      'games',
      profile.id,
      selectedSystem,
      genre,
      search,
      onlyFavorites,
      onlyRecent,
      onlyModded,
      sort,
    ],
    queryFn: () =>
      api.getGames({
        system: selectedSystem,
        genre,
        q: search,
        favorite: onlyFavorites,
        recent: onlyRecent,
        modded: onlyModded,
        profileId: profile.id,
        sort,
      }),
  });

  const enabledSystems = systemsData?.systems ?? [];
  const systemIds = useMemo(
    () => ['all', ...enabledSystems.map((s) => s.id)],
    [enabledSystems],
  );
  const totalGamesCount = useMemo(
    () => enabledSystems.reduce((sum, s) => sum + s.gameCount, 0),
    [enabledSystems],
  );

  const games = gamesData?.games ?? [];
  const genres = gamesData?.genres ?? [];
  const continuePlaying = gamesData?.continuePlaying ?? [];

  const cycleSystem = useCallback(
    (delta: number) => {
      if (systemIds.length <= 1) return;
      const idx = systemIds.indexOf(selectedSystem);
      const nextIdx = (idx === -1 ? 0 : idx + delta + systemIds.length) % systemIds.length;
      setSelectedSystem(systemIds[nextIdx]);
    },
    [selectedSystem, setSelectedSystem, systemIds],
  );

  // Controller & TV Remote shortcuts on LibraryPage
  useNavAction('LB', () => cycleSystem(-1), !hasOpenModal);
  useNavAction('RB', () => cycleSystem(1), !hasOpenModal);
  useNavAction('X', () => setOnlyFavorites((v) => !v), !hasOpenModal);
  useNavAction(
    'Y',
    () => {
      searchInputRef.current?.focus();
      searchInputRef.current?.scrollIntoView({ behavior: 'smooth', block: 'center' });
    },
    !hasOpenModal,
  );

  useNavBackHandler(() => {
    if (search) {
      setSearch('');
      return;
    }
    if (window.scrollY > 40) {
      window.scrollTo({ top: 0, behavior: 'smooth' });
      const firstSysBtn = systemBarRef.current?.querySelector<HTMLElement>('button');
      firstSysBtn?.focus({ preventScroll: true });
      return;
    }
    if (hasMultipleProfiles) {
      navigate('/');
    }
  }, !hasOpenModal);

  const handleQuickResume = (item: (typeof continuePlaying)[number]) => {
    const sp = new URLSearchParams();
    if (item.lastModId) sp.set('modId', item.lastModId);
    if (item.latestSaveId) sp.set('saveId', item.latestSaveId);
    const qs = sp.toString();
    navigate(`/play/${item.id}${qs ? `?${qs}` : ''}`);
  };

  const toggleTvMode = () => {
    const next = isTvMode ? 'off' : 'on';
    setTvModePreference(next);
    addToast({
      type: 'info',
      title: next === 'on' ? 'TV Mode Enabled' : 'TV Mode Disabled',
      detail:
        next === 'on'
          ? 'Optimized for Onn 4K Pro / Google TV with 10-foot UI and remote/controller browsing.'
          : 'Standard desktop/mobile layout restored.',
    });
  };

  const genreOptions = useMemo(
    () => [
      { value: 'all', label: 'All Genres' },
      ...genres.map((g) => ({ value: g, label: g })),
    ],
    [genres],
  );

  const sortOptions = useMemo(
    () => [
      { value: 'title', label: 'Sort: A–Z' },
      { value: 'recent', label: 'Sort: Recently Played' },
      { value: 'year', label: 'Sort: Release Year' },
    ],
    [],
  );

  return (
    <div className="pv-nav-bottom-pad flex min-h-[100dvh] flex-col bg-[#0b1120]">
      {/* Top Navigation Bar */}
      <header className="sticky top-0 z-30 border-b border-slate-800/90 bg-[#0b1120]/90 backdrop-blur-md">
        <div className="pv-tv-safe mx-auto flex max-w-7xl items-center justify-between gap-3 px-4 py-3 sm:px-6">
          <div className="flex items-center gap-3">
            <button
              type="button"
              onClick={() => (hasMultipleProfiles ? navigate('/') : setShowAdmin(true))}
              className="flex items-center gap-2.5 rounded-xl text-left"
            >
              <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-slate-900 ring-1 ring-slate-700/80">
                <Gamepad2 className="h-5 w-5 text-indigo-400" />
              </div>
              <span className="hidden text-base font-extrabold tracking-tight text-white sm:inline">
                PocketVault
              </span>
            </button>

            {connectedGamepadName && (
              <span className="hidden items-center gap-1.5 rounded-full border border-emerald-500/35 bg-emerald-950/40 px-2.5 py-1 text-[11px] font-semibold text-emerald-300 md:inline-flex">
                <Gamepad2 className="h-3.5 w-3.5" /> Controller Ready
              </span>
            )}
          </div>

          <div data-nav-group="header-actions" data-nav-group-axis="x" className="flex items-center gap-2">
            <button
              type="button"
              onClick={toggleTvMode}
              className={`inline-flex items-center gap-1.5 rounded-xl border px-2.5 py-1.5 text-xs font-semibold transition sm:px-3 ${
                isTvMode
                  ? 'border-indigo-500/70 bg-indigo-600/25 text-indigo-200'
                  : 'border-slate-800 bg-slate-900 text-slate-300 hover:border-slate-700 hover:bg-slate-800 hover:text-white'
              }`}
              title="Toggle Google TV / Big-Screen Mode"
              aria-label="Toggle TV Mode"
            >
              <Tv className="h-3.5 w-3.5 text-indigo-400" />
              <span className="hidden sm:inline">{isTvMode ? 'TV On' : 'TV'}</span>
            </button>

            {canManageProfiles && (
              <button
                type="button"
                onClick={() => setShowAdmin(true)}
                className="inline-flex items-center gap-1.5 rounded-xl border border-slate-800 bg-slate-900 px-3 py-1.5 text-xs font-semibold text-slate-200 transition hover:border-slate-700 hover:bg-slate-800"
              >
                <Settings2 className="h-3.5 w-3.5 text-indigo-400" />
                <span className="hidden sm:inline">{isAdmin ? 'Admin & Profiles' : 'Profiles'}</span>
              </button>
            )}

            <button
              type="button"
              onClick={() => {
                if (hasMultipleProfiles) {
                  navigate('/');
                } else if (canManageProfiles) {
                  setShowAdmin(true);
                }
              }}
              className="inline-flex items-center gap-2 rounded-xl border border-slate-800 bg-slate-900 py-1 pl-1.5 pr-3 text-xs font-semibold text-slate-100 transition hover:border-slate-700 hover:bg-slate-800"
              title={hasMultipleProfiles ? 'Switch Profile' : 'Profile Settings & Sub-Profiles'}
            >
              <ProfileAvatar
                avatarKey={profile.avatarKey}
                accentColor={profile.accentColor}
                size="sm"
                className="!h-7 !w-7 !rounded-lg"
              />
              <span className="max-w-[100px] truncate">{profile.displayName}</span>
              {profile.isKidLocked && (
                <ShieldCheck className="h-3.5 w-3.5 text-teal-400" aria-label="Kid-Lock active" />
              )}
              {hasMultipleProfiles && <Users className="h-3.5 w-3.5 text-slate-400" />}
            </button>
          </div>
        </div>

        {/* System Switcher Bar (strictly enabled systems only — zero placeholders) */}
        <div
          ref={systemBarRef}
          data-nav-group="systems"
          data-nav-group-axis="x"
          className="pv-tv-safe mx-auto flex max-w-7xl items-center gap-1.5 overflow-x-auto px-4 pb-3 sm:px-6"
        >
          <button
            type="button"
            onClick={() => setSelectedSystem('all')}
            className={`inline-flex shrink-0 items-center gap-2 rounded-xl px-3.5 py-1.5 text-xs font-bold transition ${
              selectedSystem === 'all'
                ? 'bg-slate-100 text-slate-950 shadow'
                : 'bg-slate-900 text-slate-300 ring-1 ring-slate-800 hover:bg-slate-800'
            }`}
          >
            All Systems
            <span className="rounded-md bg-black/15 px-1.5 py-0.5 text-[10px]">
              {totalGamesCount}
            </span>
          </button>

          {enabledSystems.map((sys) => {
            const active = selectedSystem === sys.id;
            return (
              <button
                key={sys.id}
                type="button"
                onClick={() => setSelectedSystem(sys.id)}
                className={`inline-flex shrink-0 items-center gap-2 rounded-xl px-3.5 py-1.5 text-xs font-bold transition ${
                  active
                    ? 'text-white shadow-md'
                    : 'bg-slate-900 text-slate-300 ring-1 ring-slate-800 hover:bg-slate-800'
                }`}
                style={active ? { backgroundColor: sys.accentColor } : undefined}
              >
                <span
                  className="h-2 w-2 rounded-full"
                  style={{ backgroundColor: active ? '#ffffff' : sys.accentColor }}
                />
                {sys.name}
                <span className="rounded-md bg-black/20 px-1.5 py-0.5 text-[10px]">
                  {sys.gameCount}
                </span>
              </button>
            );
          })}
        </div>
      </header>

      <main className="pv-tv-safe mx-auto w-full max-w-7xl flex-1 space-y-6 px-4 py-6 sm:px-6">
        {/* Continue Playing Shelf */}
        {continuePlaying.length > 0 && (
          <section>
            <div className="mb-3 flex items-center justify-between">
              <h2 className="flex items-center gap-2 text-sm font-bold uppercase tracking-wider text-slate-300">
                <Clock className="h-4 w-4 text-indigo-400" /> Continue Playing
              </h2>
            </div>
            <div
              data-nav-group="continue-playing"
              data-nav-group-axis="x"
              className="flex gap-3.5 overflow-x-auto px-1 pb-2 pt-1"
            >
              {continuePlaying.map((item, idx) => {
                const sys = getSystemById(item.systemId);
                return (
                  <button
                    key={item.id}
                    type="button"
                    data-nav-card="true"
                    data-nav-autofocus={idx === 0 ? 'true' : undefined}
                    onClick={() => handleQuickResume(item)}
                    className="group flex w-60 shrink-0 flex-col overflow-hidden rounded-2xl border border-slate-800 bg-slate-900/90 text-left transition hover:-translate-y-0.5 hover:border-indigo-500/60"
                  >
                    <div className="relative h-28 w-full overflow-hidden bg-slate-950">
                      {item.latestSaveThumbnailUrl ? (
                        <img
                          src={item.latestSaveThumbnailUrl}
                          alt={item.title}
                          className="h-full w-full object-cover transition duration-300 group-hover:scale-105"
                        />
                      ) : (
                        <GameArtImage
                          gameId={item.id}
                          title={item.title}
                          systemId={item.systemId}
                          hasBoxArt={item.hasBoxArt}
                          hasCartArt={item.hasCartArt}
                          artType="box"
                          className="h-full w-full"
                        />
                      )}
                      <div className="absolute inset-0 bg-gradient-to-t from-slate-950/90 via-transparent to-transparent" />
                      <div className="absolute bottom-2 right-2 flex h-8 w-8 items-center justify-center rounded-full bg-indigo-600 text-white shadow-lg transition group-hover:scale-110">
                        <Play className="h-3.5 w-3.5 fill-current pl-0.5" />
                      </div>
                      <div className="absolute left-2 top-2 flex items-center gap-1">
                        {sys && (
                          <span className={`rounded border px-1.5 py-0.5 text-[10px] font-bold ${sys.badgeClass}`}>
                            {sys.shortName}
                          </span>
                        )}
                        {item.lastModId && (
                          <span className="rounded bg-fuchsia-600/85 px-1.5 py-0.5 text-[10px] font-bold text-white">
                            MOD
                          </span>
                        )}
                      </div>
                    </div>
                    <div className="p-3">
                      <p className="truncate text-sm font-bold text-white">{item.title}</p>
                      <p className="mt-0.5 truncate text-[11px] text-slate-400">
                        {item.latestSaveLabel ? `${item.latestSaveLabel} · ` : ''}
                        {formatRelativeTime(item.lastPlayedAt)}
                      </p>
                    </div>
                  </button>
                );
              })}
            </div>
          </section>
        )}

        {/* Filter, Search & View Controls */}
        <section className="space-y-3 rounded-2xl border border-slate-800/80 bg-slate-900/60 p-3.5">
          <div className="flex flex-wrap items-center gap-2.5">
            {/* Search */}
            <div className="relative min-w-[200px] flex-1">
              <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
              <input
                ref={searchInputRef}
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search games by title, genre, developer..."
                className="w-full rounded-xl border border-slate-700/80 bg-slate-950/70 py-2 pl-9 pr-3 text-sm text-white placeholder-slate-500 focus:border-indigo-500 focus:outline-none"
              />
            </div>

            {/* Controller & TV-friendly Genre picker */}
            <FilterSelect
              value={genre}
              options={genreOptions}
              ariaLabel="Filter by Genre"
              onChange={setGenre}
            />

            {/* Controller & TV-friendly Sort picker */}
            <FilterSelect
              value={sort}
              options={sortOptions}
              ariaLabel="Sort Games"
              onChange={(val) => setSort(val as 'title' | 'recent' | 'year')}
            />

            {/* Box Art / Cartridge Art toggle (visible in Grid view) */}
            {galleryView === 'grid' && (
              <div className="flex rounded-xl border border-slate-700/80 bg-slate-950/70 p-0.5">
                <button
                  type="button"
                  onClick={() => setArtType('box')}
                  className={`inline-flex items-center gap-1 rounded-lg px-2.5 py-1 text-xs font-semibold transition ${
                    artType === 'box' ? 'bg-slate-800 text-white' : 'text-slate-400 hover:text-white'
                  }`}
                >
                  <Package className="h-3.5 w-3.5" /> Box
                </button>
                <button
                  type="button"
                  onClick={() => setArtType('cart')}
                  className={`inline-flex items-center gap-1 rounded-lg px-2.5 py-1 text-xs font-semibold transition ${
                    artType === 'cart'
                      ? 'bg-slate-800 text-white'
                      : 'text-slate-400 hover:text-white'
                  }`}
                >
                  <Disc className="h-3.5 w-3.5" /> Cart
                </button>
              </div>
            )}

            {/* Grid / List View Toggle */}
            <div className="flex rounded-xl border border-slate-700/80 bg-slate-950/70 p-0.5">
              <button
                type="button"
                onClick={() => setGalleryView('grid')}
                className={`rounded-lg p-1.5 transition ${
                  galleryView === 'grid'
                    ? 'bg-indigo-600 text-white'
                    : 'text-slate-400 hover:text-white'
                }`}
                aria-label="Art Grid View"
                title="Art Grid View"
              >
                <LayoutGrid className="h-4 w-4" />
              </button>
              <button
                type="button"
                onClick={() => setGalleryView('list')}
                className={`rounded-lg p-1.5 transition ${
                  galleryView === 'list'
                    ? 'bg-indigo-600 text-white'
                    : 'text-slate-400 hover:text-white'
                }`}
                aria-label="List View"
                title="List View"
              >
                <List className="h-4 w-4" />
              </button>
            </div>
          </div>

          {/* Quick filter toggles */}
          <div data-nav-group="quick-filters" data-nav-group-axis="x" className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => setOnlyFavorites((v) => !v)}
              className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-xs font-semibold transition ${
                onlyFavorites
                  ? 'border-rose-500/60 bg-rose-950/40 text-rose-200'
                  : 'border-slate-800 bg-slate-950/50 text-slate-400 hover:text-slate-200'
              }`}
            >
              <Heart className="h-3 w-3" fill={onlyFavorites ? 'currentColor' : 'none'} /> Favorites
            </button>

            <button
              type="button"
              onClick={() => setOnlyRecent((v) => !v)}
              className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-xs font-semibold transition ${
                onlyRecent
                  ? 'border-indigo-500/60 bg-indigo-950/40 text-indigo-200'
                  : 'border-slate-800 bg-slate-950/50 text-slate-400 hover:text-slate-200'
              }`}
            >
              <Clock className="h-3 w-3" /> Recently Played
            </button>

            <button
              type="button"
              onClick={() => setOnlyModded((v) => !v)}
              className={`inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-xs font-semibold transition ${
                onlyModded
                  ? 'border-fuchsia-500/60 bg-fuchsia-950/40 text-fuchsia-200'
                  : 'border-slate-800 bg-slate-950/50 text-slate-400 hover:text-slate-200'
              }`}
            >
              <Layers className="h-3 w-3" /> Has Mods
            </button>

            <span className="ml-auto text-xs text-slate-500">
              {games.length} {games.length === 1 ? 'game' : 'games'}
            </span>
          </div>
        </section>

        {/* Game Gallery */}
        {isLoading ? (
          <div className="grid grid-cols-2 gap-4 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5">
            {Array.from({ length: 10 }).map((_, i) => (
              <div
                key={i}
                className="aspect-[4/5] animate-pulse rounded-2xl border border-slate-800 bg-slate-900/60"
              />
            ))}
          </div>
        ) : games.length === 0 ? (
          <div className="rounded-3xl border border-dashed border-slate-800 bg-slate-900/40 px-6 py-16 text-center">
            <Gamepad2 className="mx-auto h-10 w-10 text-slate-600" />
            <h3 className="mt-3 text-base font-bold text-slate-200">No games match your filters</h3>
            <p className="mx-auto mt-1.5 max-w-md text-xs leading-relaxed text-slate-400">
              Mount your <code className="text-slate-300">.gb</code>,{' '}
              <code className="text-slate-300">.gbc</code>,{' '}
              <code className="text-slate-300">.gba</code>, or{' '}
              <code className="text-slate-300">.zip</code> ROMs into{' '}
              <code className="text-slate-300">/roms</code> and trigger a rescan from Manage
              Profiles &amp; Library.
            </p>
            {isAdmin && (
              <button
                type="button"
                onClick={() => setShowAdmin(true)}
                className="mt-5 inline-flex items-center gap-2 rounded-xl bg-indigo-600 px-4 py-2 text-xs font-semibold text-white hover:bg-indigo-500"
              >
                <Settings2 className="h-4 w-4" /> Open ROM Scanner
              </button>
            )}
          </div>
        ) : galleryView === 'grid' ? (
          <div
            data-nav-primary="true"
            className="grid grid-cols-2 gap-4 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5"
          >
            {games.map((game, idx) => {
              const sys = getSystemById(game.systemId);
              return (
                <button
                  key={game.id}
                  type="button"
                  data-nav-card="true"
                  data-nav-autofocus={continuePlaying.length === 0 && idx === 0 ? 'true' : undefined}
                  onClick={() => setSelectedGameId(game.id)}
                  className="group flex flex-col overflow-hidden rounded-2xl border border-slate-800/90 bg-slate-900/75 text-left transition duration-200 hover:-translate-y-1 hover:border-slate-600 hover:shadow-xl"
                >
                  <div className="relative aspect-[4/4.6] w-full overflow-hidden bg-slate-950">
                    <GameArtImage
                      gameId={game.id}
                      title={game.title}
                      systemId={game.systemId}
                      genre={game.genre}
                      hasBoxArt={game.hasBoxArt}
                      hasCartArt={game.hasCartArt}
                      artType={artType}
                      className="h-full w-full transition duration-300 group-hover:scale-[1.03]"
                    />
                    <div className="absolute left-2 top-2 flex items-center gap-1">
                      {sys && (
                        <span className={`rounded-md border px-1.5 py-0.5 text-[10px] font-extrabold backdrop-blur-xs ${sys.badgeClass}`}>
                          {sys.shortName}
                        </span>
                      )}
                      {game.modCount > 0 && (
                        <span className="rounded-md bg-fuchsia-600/90 px-1.5 py-0.5 text-[10px] font-bold text-white shadow">
                          +{game.modCount} Mod{game.modCount > 1 ? 's' : ''}
                        </span>
                      )}
                    </div>
                    {game.isFavorite && (
                      <div className="absolute right-2 top-2 rounded-full bg-slate-950/75 p-1 text-rose-400">
                        <Heart className="h-3.5 w-3.5 fill-current" />
                      </div>
                    )}
                  </div>

                  <div className="flex flex-1 flex-col justify-between p-3">
                    <p className="line-clamp-2 text-sm font-bold leading-snug text-slate-100 group-hover:text-white">
                      {game.title}
                    </p>
                    <div className="mt-2 flex items-center justify-between text-[11px] text-slate-400">
                      <span className="truncate">{game.genre}</span>
                      {game.releaseYear && <span className="shrink-0">{game.releaseYear}</span>}
                    </div>
                  </div>
                </button>
              );
            })}
          </div>
        ) : (
          /* List View */
          <div
            data-nav-primary="true"
            className="overflow-hidden rounded-2xl border border-slate-800 bg-slate-900/70"
          >
            <div className="divide-y divide-slate-800/80">
              {games.map((game, idx) => {
                const sys = getSystemById(game.systemId);
                return (
                  <button
                    key={game.id}
                    type="button"
                    data-nav-autofocus={continuePlaying.length === 0 && idx === 0 ? 'true' : undefined}
                    onClick={() => setSelectedGameId(game.id)}
                    className="flex w-full items-center gap-3.5 px-4 py-3 text-left transition hover:bg-slate-800/60"
                  >
                    <div className="h-11 w-11 shrink-0 overflow-hidden rounded-lg border border-slate-800 bg-slate-950">
                      <GameArtImage
                        gameId={game.id}
                        title={game.title}
                        systemId={game.systemId}
                        genre={game.genre}
                        hasBoxArt={game.hasBoxArt}
                        hasCartArt={game.hasCartArt}
                        artType={artType}
                        className="h-full w-full"
                      />
                    </div>

                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-2">
                        <p className="truncate text-sm font-bold text-white">{game.title}</p>
                        {game.isFavorite && (
                          <Heart className="h-3.5 w-3.5 shrink-0 fill-rose-400 text-rose-400" />
                        )}
                      </div>
                      <p className="text-xs text-slate-400">
                        {game.genre}
                        {game.releaseYear ? ` · ${game.releaseYear}` : ''}
                        {game.developer ? ` · ${game.developer}` : ''}
                      </p>
                    </div>

                    <div className="hidden items-center gap-2 sm:flex">
                      {sys && (
                        <span className={`rounded-md border px-2 py-0.5 text-[11px] font-bold ${sys.badgeClass}`}>
                          {sys.shortName}
                        </span>
                      )}
                      {game.modCount > 0 && (
                        <span className="rounded-md border border-fuchsia-700/40 bg-fuchsia-950/70 px-2 py-0.5 text-[11px] font-semibold text-fuchsia-200">
                          {game.modCount} Mod{game.modCount > 1 ? 's' : ''}
                        </span>
                      )}
                    </div>

                    <div className="w-28 shrink-0 text-right text-xs text-slate-400">
                      {game.lastPlayedAt ? formatRelativeTime(game.lastPlayedAt) : 'Not played'}
                    </div>
                  </button>
                );
              })}
            </div>
          </div>
        )}
      </main>

      {/* Footer */}
      <footer className="pv-tv-safe mx-auto flex w-full max-w-7xl items-center justify-between px-4 py-4 text-xs text-slate-500 sm:px-6">
        <span>{authData.user.email}</span>
        {authData.authMode === 'dev' && (
          <span className="inline-flex items-center gap-1.5 rounded-full border border-amber-500/40 bg-amber-950/40 px-2.5 py-0.5 font-semibold text-amber-300">
            <Terminal className="h-3 w-3" /> Local Dev Mode
          </span>
        )}
      </footer>

      {selectedGameId && (
        <GameDetailDrawer
          gameId={selectedGameId}
          profile={profile}
          isAdmin={isAdmin}
          onClose={() => setSelectedGameId(null)}
        />
      )}

      {showAdmin && (
        <AdminModal
          profiles={authData.profiles}
          canManageGlobal={isAdmin}
          onClose={() => setShowAdmin(false)}
        />
      )}

      {!hasOpenModal && <NavHintBar hints={LIBRARY_HINTS} />}
    </div>
  );
}
