import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  Gamepad2,
  Lock,
  Settings2,
  Shield,
  ShieldAlert,
  ShieldCheck,
  Terminal,
  Tv,
} from 'lucide-react';
import type { AuthMeResponse, ProfileDto } from '../api/client';
import { useAppStore } from '../store/useAppStore';
import { ProfileAvatar } from '../components/ProfileAvatar';
import { PinModal } from '../components/PinModal';
import { AdminModal } from '../components/AdminModal';
import { NavHintBar, type NavHintItem } from '../components/NavHintBar';
import { useSpatialNav } from '../input/SpatialNavProvider';

interface LandingPageProps {
  authData?: AuthMeResponse;
  authErrorStatus?: number;
  isLoading: boolean;
}

const LANDING_HINTS: NavHintItem[] = [
  { gamepadKey: 'D-Pad', remoteKey: '▲▼◄►', label: 'Select Profile' },
  { gamepadKey: 'A', remoteKey: 'OK', label: 'Continue', tone: 'primary' },
];

export function LandingPage({ authData, authErrorStatus, isLoading }: LandingPageProps) {
  const navigate = useNavigate();
  const setActiveProfile = useAppStore((s) => s.setActiveProfile);
  const setTvModePreference = useAppStore((s) => s.setTvModePreference);
  const addToast = useAppStore((s) => s.addToast);
  const { isTvMode, connectedGamepadName } = useSpatialNav();

  const [pinTarget, setPinTarget] = useState<ProfileDto | null>(null);
  const [showAdmin, setShowAdmin] = useState(false);

  // Seamless first-login: skip "Who's Playing?" when user has only 1 non-PIN profile
  useEffect(() => {
    if (!isLoading && authData && authData.profiles.length === 1 && !authData.profiles[0].hasPin) {
      setActiveProfile(authData.profiles[0]);
      navigate('/library', { replace: true });
    }
  }, [authData, isLoading, navigate, setActiveProfile]);

  const selectProfile = (profile: ProfileDto) => {
    if (profile.hasPin) {
      setPinTarget(profile);
      return;
    }
    setActiveProfile(profile);
    navigate('/library');
  };

  const toggleTvMode = () => {
    const next = isTvMode ? 'off' : 'on';
    setTvModePreference(next);
    addToast({
      type: 'info',
      title: next === 'on' ? 'TV Mode Enabled' : 'TV Mode Disabled',
      detail:
        next === 'on'
          ? '10-foot layout, overscan margins, and remote/controller browsing active.'
          : 'Standard layout restored.',
    });
  };

  // Cloudflare Access 401 Gate screen
  if (authErrorStatus === 401) {
    return (
      <div className="flex min-h-[100dvh] flex-col items-center justify-center bg-[#0b1120] px-6 text-center">
        <div className="w-full max-w-md rounded-3xl border border-slate-800 bg-slate-900/90 p-8 shadow-2xl">
          <div className="mx-auto flex h-14 w-14 items-center justify-center rounded-2xl bg-indigo-500/15 text-indigo-400">
            <ShieldAlert className="h-7 w-7" />
          </div>
          <h1 className="mt-5 text-2xl font-bold tracking-tight text-white">
            Cloudflare Access Required
          </h1>
          <p className="mt-2.5 text-sm leading-relaxed text-slate-400">
            PocketVault is protected by Cloudflare Zero Trust. Please sign in through your
            organization&apos;s Access portal to unlock your library.
          </p>
          <button
            type="button"
            data-nav-autofocus="true"
            onClick={() => window.location.reload()}
            className="mt-6 w-full rounded-xl bg-indigo-600 px-5 py-3 text-sm font-semibold text-white transition hover:bg-indigo-500"
          >
            Retry Authentication
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="pv-nav-bottom-pad flex min-h-[100dvh] flex-col justify-between bg-[#0b1120]">
      {/* Top subtle bar */}
      <header className="pv-tv-safe mx-auto flex w-full max-w-5xl items-center justify-between gap-2 px-5 py-5 sm:px-8">
        <div className="flex items-center gap-3">
          <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-slate-900 ring-1 ring-slate-700/80 shadow-inner">
            <Gamepad2 className="h-5 w-5 text-indigo-400" />
          </div>
          <div>
            <span className="text-base font-extrabold tracking-tight text-white">PocketVault</span>
            <div className="flex items-center gap-1.5">
              <span className="h-1.5 w-3 rounded-full bg-[#8b9b56]" title="Game Boy" />
              <span className="h-1.5 w-3 rounded-full bg-[#14b8a6]" title="Game Boy Color" />
              <span className="h-1.5 w-3 rounded-full bg-[#6366f1]" title="Game Boy Advance" />
            </div>
          </div>
        </div>

        <div className="flex items-center gap-2">
          {connectedGamepadName && (
            <span className="hidden items-center gap-1.5 rounded-xl border border-emerald-500/35 bg-emerald-950/40 px-2.5 py-1.5 text-xs font-semibold text-emerald-300 md:inline-flex">
              <Gamepad2 className="h-3.5 w-3.5" /> Controller Ready
            </span>
          )}

          <button
            type="button"
            onClick={toggleTvMode}
            className={`inline-flex items-center gap-1.5 rounded-xl border px-3 py-2 text-xs font-semibold transition ${
              isTvMode
                ? 'border-indigo-500/70 bg-indigo-600/25 text-indigo-200'
                : 'border-slate-700/80 bg-slate-900 text-slate-300 hover:border-slate-600 hover:bg-slate-800 hover:text-white'
            }`}
            title="Toggle Google TV / Big-Screen Mode"
          >
            <Tv className="h-4 w-4 text-indigo-400" />
            <span className="hidden sm:inline">{isTvMode ? 'TV Mode On' : 'TV Mode'}</span>
          </button>

          {authData && (
            <>
              <span className="hidden text-xs text-slate-400 lg:inline">{authData.user.email}</span>
              <button
                type="button"
                onClick={() => setShowAdmin(true)}
                className="inline-flex items-center gap-2 rounded-xl border border-slate-700/80 bg-slate-900 px-3.5 py-2 text-xs font-semibold text-slate-100 transition hover:border-indigo-500/60 hover:bg-slate-800"
              >
                <Settings2 className="h-4 w-4 text-indigo-400" />
                <span className="hidden sm:inline">
                  {authData.user.role === 'admin' ? 'Manage Profiles & Library' : 'Manage Profiles'}
                </span>
              </button>
            </>
          )}
        </div>
      </header>

      {/* Main Profile Picker */}
      <main className="pv-tv-safe mx-auto flex w-full max-w-4xl flex-1 flex-col items-center justify-center px-5 py-10">
        <div className="text-center">
          <h1 className="text-3xl font-extrabold tracking-tight text-white sm:text-4xl">
            Who&apos;s Playing?
          </h1>
          <p className="mt-2 text-sm text-slate-400">
            Pick your profile to load your personal saves, favorites, and controller layouts.
          </p>
        </div>

        {isLoading ? (
          <div className="mt-12 grid w-full max-w-2xl grid-cols-2 gap-4 sm:grid-cols-3">
            {[1, 2, 3].map((n) => (
              <div
                key={n}
                className="h-44 animate-pulse rounded-2xl border border-slate-800 bg-slate-900/60"
              />
            ))}
          </div>
        ) : (
          <div
            data-nav-primary="true"
            data-nav-group="profiles"
            className="mt-10 flex w-full flex-wrap items-center justify-center gap-4 sm:gap-6"
          >
            {authData?.profiles.map((profile, idx) => (
              <button
                key={profile.id}
                type="button"
                data-nav-card="true"
                data-nav-autofocus={idx === 0 ? 'true' : undefined}
                onClick={() => selectProfile(profile)}
                className="group relative flex w-40 flex-col items-center rounded-2xl border border-slate-800 bg-slate-900/75 p-5 transition duration-200 hover:-translate-y-1 hover:border-slate-600 hover:bg-slate-800/80 focus:outline-none sm:w-44"
              >
                {/* Badges */}
                <div className="absolute right-2.5 top-2.5 flex items-center gap-1">
                  {profile.profileRole === 'admin' && authData.user.role === 'admin' && (
                    <span
                      title="Admin Profile"
                      className="inline-flex items-center gap-0.5 rounded-full bg-indigo-950/90 px-2 py-0.5 text-[10px] font-bold text-indigo-300 ring-1 ring-indigo-700/60"
                    >
                      <Shield className="h-2.5 w-2.5" /> Admin
                    </span>
                  )}
                  {profile.profileRole === 'kids' && (
                    <span
                      title="Kid-Lock Active"
                      className="inline-flex items-center gap-0.5 rounded-full bg-teal-950/90 px-2 py-0.5 text-[10px] font-bold text-teal-300 ring-1 ring-teal-700/60"
                    >
                      <ShieldCheck className="h-3 w-3" /> Kid
                    </span>
                  )}
                  {profile.hasPin && (
                    <span
                      title="PIN Protected"
                      className="inline-flex h-5 w-5 items-center justify-center rounded-full bg-slate-800 text-amber-300 ring-1 ring-slate-700"
                    >
                      <Lock className="h-2.5 w-2.5" />
                    </span>
                  )}
                </div>

                <ProfileAvatar
                  avatarKey={profile.avatarKey}
                  accentColor={profile.accentColor}
                  size="lg"
                  className="transition-transform duration-200 group-hover:scale-105"
                />

                <span className="mt-4 max-w-full truncate text-base font-bold text-slate-100 group-hover:text-white">
                  {profile.displayName}
                </span>
                <span className="mt-0.5 text-[11px] capitalize text-slate-500">
                  {profile.storageMode === 'server'
                    ? 'Cloud Saves'
                    : profile.storageMode === 'hybrid'
                      ? 'Hybrid Sync'
                      : 'Local Browser'}
                </span>
              </button>
            ))}
          </div>
        )}
      </main>

      {/* Footer with Local Dev Mode badge */}
      <footer className="pv-tv-safe mx-auto flex w-full max-w-5xl flex-wrap items-center justify-between gap-2 px-5 py-4 text-xs text-slate-500 sm:px-8">
        <span>PocketVault · GB / GBC / GBA</span>
        <div className="flex items-center gap-3">
          {authData?.authMode === 'dev' && (
            <span className="inline-flex items-center gap-1.5 rounded-full border border-amber-500/40 bg-amber-950/40 px-2.5 py-0.5 font-semibold text-amber-300">
              <Terminal className="h-3 w-3" /> Local Dev Mode
            </span>
          )}
          {authData?.authMode === 'cloudflare' && (
            <span className="inline-flex items-center gap-1.5 text-emerald-400/90">
              <ShieldCheck className="h-3.5 w-3.5" /> Cloudflare Access Verified
            </span>
          )}
        </div>
      </footer>

      {pinTarget && (
        <PinModal
          profile={pinTarget}
          onSuccess={() => {
            setActiveProfile(pinTarget);
            setPinTarget(null);
            navigate('/library');
          }}
          onClose={() => setPinTarget(null)}
        />
      )}

      {showAdmin && authData && (
        <AdminModal
          profiles={authData.profiles}
          canManageGlobal={authData.user.role === 'admin'}
          onClose={() => setShowAdmin(false)}
        />
      )}

      {!pinTarget && !showAdmin && <NavHintBar hints={LANDING_HINTS} />}
    </div>
  );
}
