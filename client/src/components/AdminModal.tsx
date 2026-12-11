import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import {
  Download,
  HardDrive,
  Image as ImageIcon,
  Lock,
  Plus,
  RefreshCw,
  ScrollText,
  Shield,
  Trash2,
  Users,
  X,
} from 'lucide-react';
import { api, type ArtworkSyncStatusDto, type ProfileDto, type ProfileRole } from '../api/client';
import { useAppStore } from '../store/useAppStore';
import { ACCENT_COLORS, AVATAR_OPTIONS, ProfileAvatar } from './ProfileAvatar';
import { formatRelativeTime } from './SavesDrawer';
import { useNavAction, useNavBackHandler } from '../input/SpatialNavProvider';

interface AdminModalProps {
  profiles: ProfileDto[];
  canManageGlobal: boolean;
  onClose: () => void;
}

const ADMIN_TABS = ['profiles', 'library', 'audit'] as const;

export function AdminModal({ profiles, canManageGlobal, onClose }: AdminModalProps) {
  const queryClient = useQueryClient();
  const addToast = useAppStore((s) => s.addToast);
  const [tab, setTab] = useState<'profiles' | 'library' | 'audit'>('profiles');

  // Profile editor state
  const [editingId, setEditingId] = useState<string | 'new' | null>(null);
  const [displayName, setDisplayName] = useState('');
  const [avatarKey, setAvatarKey] = useState<string>('gba');
  const [accentColor, setAccentColor] = useState<string>(ACCENT_COLORS[0]);
  const [profileRole, setProfileRole] = useState<ProfileRole>('regular');
  const [allowCheatsWhenLocked, setAllowCheatsWhenLocked] = useState(true);
  const [storageMode, setStorageMode] = useState<'server' | 'local' | 'hybrid'>('server');
  const [pin, setPin] = useState('');
  const [clearPin, setClearPin] = useState(false);
  const [saving, setSaving] = useState(false);
  const [scanning, setScanning] = useState(false);
  const [syncingArt, setSyncingArt] = useState(false);
  const [lastArtResult, setLastArtResult] = useState<ArtworkSyncStatusDto | null>(null);

  useNavBackHandler(() => {
    if (editingId) {
      setEditingId(null);
      return;
    }
    onClose();
  }, true);

  useNavAction(
    'LB',
    () => {
      if (!canManageGlobal) return;
      const idx = ADMIN_TABS.indexOf(tab);
      setTab(ADMIN_TABS[(idx - 1 + ADMIN_TABS.length) % ADMIN_TABS.length]);
    },
    canManageGlobal && !editingId,
  );
  useNavAction(
    'RB',
    () => {
      if (!canManageGlobal) return;
      const idx = ADMIN_TABS.indexOf(tab);
      setTab(ADMIN_TABS[(idx + 1) % ADMIN_TABS.length]);
    },
    canManageGlobal && !editingId,
  );

  const { data: stats, refetch: refetchStats } = useQuery({
    queryKey: ['adminStats'],
    queryFn: api.getAdminStats,
    enabled: canManageGlobal && tab === 'library',
  });

  const { data: auditData } = useQuery({
    queryKey: ['adminAudit'],
    queryFn: api.getAdminAudit,
    enabled: canManageGlobal && tab === 'audit',
  });

  const openNewProfile = () => {
    setEditingId('new');
    setDisplayName('');
    setAvatarKey('star');
    setAccentColor(ACCENT_COLORS[2]);
    setProfileRole('regular');
    setAllowCheatsWhenLocked(true);
    setStorageMode('server');
    setPin('');
    setClearPin(false);
  };

  const openEditProfile = (p: ProfileDto) => {
    setEditingId(p.id);
    setDisplayName(p.displayName);
    setAvatarKey(p.avatarKey);
    setAccentColor(p.accentColor);
    setProfileRole(p.profileRole ?? (p.isKidLocked ? 'kids' : 'regular'));
    setAllowCheatsWhenLocked(p.allowCheatsWhenLocked);
    setStorageMode(p.storageMode);
    setPin('');
    setClearPin(false);
  };

  const handleSaveProfile = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!displayName.trim()) return;
    if (pin && !/^\d{4}$/.test(pin)) {
      addToast({ type: 'error', title: 'PIN must be exactly 4 digits' });
      return;
    }

    const effectiveRole: ProfileRole =
      profileRole === 'admin' && !canManageGlobal ? 'regular' : profileRole;

    setSaving(true);
    try {
      if (editingId === 'new') {
        await api.createProfile({
          displayName: displayName.trim(),
          avatarKey,
          accentColor,
          profileRole: effectiveRole,
          isKidLocked: effectiveRole === 'kids',
          allowCheatsWhenLocked,
          storageMode,
          pin: pin || null,
        });
        addToast({ type: 'success', title: 'Profile created', detail: displayName.trim() });
      } else if (editingId) {
        await api.updateProfile(editingId, {
          displayName: displayName.trim(),
          avatarKey,
          accentColor,
          profileRole: effectiveRole,
          isKidLocked: effectiveRole === 'kids',
          allowCheatsWhenLocked,
          storageMode,
          pin: pin || undefined,
          clearPin,
        });
        addToast({ type: 'success', title: 'Profile updated', detail: displayName.trim() });
      }
      setEditingId(null);
      await queryClient.invalidateQueries({ queryKey: ['authMe'] });
    } catch (err) {
      addToast({
        type: 'error',
        title: 'Could not save profile',
        detail: err instanceof Error ? err.message : undefined,
      });
    } finally {
      setSaving(false);
    }
  };

  const handleDeleteProfile = async (p: ProfileDto) => {
    if (!window.confirm(`Delete profile "${p.displayName}" and its server save metadata?`)) {
      return;
    }
    try {
      await api.deleteProfile(p.id);
      await queryClient.invalidateQueries({ queryKey: ['authMe'] });
      addToast({ type: 'info', title: 'Profile deleted', detail: p.displayName });
    } catch (err) {
      addToast({
        type: 'error',
        title: 'Delete failed',
        detail: err instanceof Error ? err.message : undefined,
      });
    }
  };

  const handleTriggerScan = async () => {
    setScanning(true);
    try {
      const res = await api.triggerScan(true);
      await refetchStats();
      await queryClient.invalidateQueries({ queryKey: ['games'] });
      await queryClient.invalidateQueries({ queryKey: ['systems'] });
      addToast({
        type: 'success',
        title: 'ROM Library Scan Complete',
        detail: `${res.status.filesFound} files · +${res.status.gamesAdded} added · ${res.status.gamesUpdated} updated`,
      });
    } catch (err) {
      addToast({
        type: 'error',
        title: 'Scan failed',
        detail: err instanceof Error ? err.message : undefined,
      });
    } finally {
      setScanning(false);
    }
  };

  const handleSyncArtwork = async () => {
    setSyncingArt(true);
    try {
      const res = await api.triggerArtworkSync(true, true);
      setLastArtResult(res.status);
      await refetchStats();
      await queryClient.invalidateQueries({ queryKey: ['games'] });
      await queryClient.invalidateQueries({ queryKey: ['gameDetail'] });
      addToast({
        type: res.status.artworkFound > 0 ? 'success' : 'info',
        title: 'Artwork Sync Complete',
        detail: `Checked ${res.status.totalChecked} games · +${res.status.artworkFound} found · ${res.status.stillMissing} still missing`,
      });
    } catch (err) {
      addToast({
        type: 'error',
        title: 'Artwork sync failed',
        detail: err instanceof Error ? err.message : undefined,
      });
    } finally {
      setSyncingArt(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/80 p-4 backdrop-blur-sm"
      onClick={onClose}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label={canManageGlobal ? 'Manage Profiles & Library' : 'Manage Your Profiles'}
        data-nav-scope="modal"
        className="flex max-h-[90dvh] w-full max-w-2xl flex-col rounded-2xl border border-slate-700/80 bg-slate-900 shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="flex items-center justify-between border-b border-slate-800 px-5 py-4">
          <div className="flex items-center gap-2.5">
            {canManageGlobal ? (
              <Shield className="h-5 w-5 text-indigo-400" />
            ) : (
              <Users className="h-5 w-5 text-indigo-400" />
            )}
            <h2 className="text-base font-bold text-white">
              {canManageGlobal ? 'Manage Profiles & Library' : 'Manage Your Profiles'}
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-800 hover:text-white"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        {/* Tabs */}
        {canManageGlobal && (
          <div className="flex gap-1 border-b border-slate-800 px-5 pt-2">
            {[
              { id: 'profiles', label: 'My Profiles', Icon: Users },
              { id: 'library', label: 'ROM Scanner & Storage', Icon: HardDrive },
              { id: 'audit', label: 'Audit Log', Icon: ScrollText },
            ].map((t) => (
              <button
                key={t.id}
                type="button"
                onClick={() => setTab(t.id as 'profiles' | 'library' | 'audit')}
                className={`inline-flex items-center gap-1.5 border-b-2 px-3 py-2 text-xs font-semibold transition ${
                  tab === t.id
                    ? 'border-indigo-500 text-white'
                    : 'border-transparent text-slate-400 hover:text-slate-200'
                }`}
              >
                <t.Icon className="h-3.5 w-3.5" /> {t.label}
              </button>
            ))}
          </div>
        )}

        <div className="flex-1 overflow-y-auto p-5">
          {tab === 'profiles' && (
            <div className="space-y-4">
              {editingId ? (
                <form
                  onSubmit={handleSaveProfile}
                  className="space-y-4 rounded-2xl border border-slate-700 bg-slate-950/60 p-4"
                >
                  <div className="flex items-center gap-4">
                    <ProfileAvatar
                      avatarKey={avatarKey}
                      accentColor={accentColor}
                      size="md"
                    />
                    <input
                      type="text"
                      required
                      maxLength={32}
                      value={displayName}
                      onChange={(e) => setDisplayName(e.target.value)}
                      placeholder="Profile Name (e.g. Tyler, Leo, Dad)"
                      className="flex-1 rounded-xl border border-slate-700 bg-slate-900 px-3.5 py-2 text-sm text-white focus:border-indigo-500 focus:outline-none"
                    />
                  </div>

                  {/* Avatar picker */}
                  <div>
                    <p className="mb-1.5 text-xs font-semibold text-slate-400">Icon</p>
                    <div className="flex flex-wrap gap-2">
                      {AVATAR_OPTIONS.map((opt) => (
                        <button
                          key={opt.key}
                          type="button"
                          onClick={() => setAvatarKey(opt.key)}
                          className={`rounded-xl border p-2 transition ${
                            avatarKey === opt.key
                              ? 'border-indigo-400 bg-indigo-950/50 text-white'
                              : 'border-slate-800 bg-slate-900 text-slate-400 hover:text-white'
                          }`}
                        >
                          <opt.Icon className="h-4 w-4" />
                        </button>
                      ))}
                    </div>
                  </div>

                  {/* Color ring picker */}
                  <div>
                    <p className="mb-1.5 text-xs font-semibold text-slate-400">Ring Color</p>
                    <div className="flex flex-wrap gap-2">
                      {ACCENT_COLORS.map((hex) => (
                        <button
                          key={hex}
                          type="button"
                          onClick={() => setAccentColor(hex)}
                          className={`h-7 w-7 rounded-full border-2 transition ${
                            accentColor === hex ? 'scale-110 border-white' : 'border-transparent'
                          }`}
                          style={{ backgroundColor: hex }}
                          aria-label={`Color ${hex}`}
                        />
                      ))}
                    </div>
                  </div>

                  {/* Storage mode */}
                  <div>
                    <p className="mb-1.5 text-xs font-semibold text-slate-400">Save Storage Mode</p>
                    <div className="grid grid-cols-3 gap-2">
                      {(
                        [
                          { id: 'server', label: 'Server Sync' },
                          { id: 'hybrid', label: 'Hybrid (Server + Local)' },
                          { id: 'local', label: 'Local Browser Only' },
                        ] as const
                      ).map((m) => (
                        <button
                          key={m.id}
                          type="button"
                          onClick={() => setStorageMode(m.id)}
                          className={`rounded-xl border px-2.5 py-2 text-xs font-semibold ${
                            storageMode === m.id
                              ? 'border-indigo-500 bg-indigo-950/40 text-white'
                              : 'border-slate-800 bg-slate-900 text-slate-400'
                          }`}
                        >
                          {m.label}
                        </button>
                      ))}
                    </div>
                  </div>

                  {/* Account / Profile Permission Tier (Admin > Regular > Kids) & Optional PIN */}
                  <div className="space-y-3 rounded-xl border border-slate-800 bg-slate-900/60 p-3">
                    <div>
                      <p className="mb-1.5 text-xs font-semibold text-slate-300">
                        Account Permission Level
                      </p>
                      <div className={`grid gap-2 ${canManageGlobal ? 'grid-cols-3' : 'grid-cols-2'}`}>
                        {(
                          [
                            ...(canManageGlobal
                              ? [
                                  {
                                    id: 'admin' as const,
                                    label: 'Admin',
                                    desc: 'Full library, scanner & metadata',
                                  },
                                ]
                              : []),
                            {
                              id: 'regular' as const,
                              label: 'Regular',
                              desc: 'Play, saves, mods, cheats & layouts',
                            },
                            {
                              id: 'kids' as const,
                              label: 'Kids',
                              desc: 'Kid-Lock: play & save safely',
                            },
                          ] as const
                        ).map((tier) => (
                          <button
                            key={tier.id}
                            type="button"
                            onClick={() => setProfileRole(tier.id)}
                            className={`rounded-xl border px-2.5 py-2 text-left transition ${
                              profileRole === tier.id
                                ? tier.id === 'admin'
                                  ? 'border-indigo-500 bg-indigo-950/50 text-white'
                                  : tier.id === 'kids'
                                    ? 'border-teal-500 bg-teal-950/40 text-white'
                                    : 'border-slate-400 bg-slate-800 text-white'
                                : 'border-slate-800 bg-slate-950/60 text-slate-400 hover:border-slate-700'
                            }`}
                          >
                            <p className="text-xs font-bold">{tier.label}</p>
                            <p className="mt-0.5 text-[10px] leading-tight text-slate-400">
                              {tier.desc}
                            </p>
                          </button>
                        ))}
                      </div>
                    </div>

                    {profileRole === 'kids' && (
                      <label className="flex items-center justify-between border-t border-slate-800 pt-2.5 text-xs text-slate-300">
                        <span>Allow Cheats menu on this Kids profile</span>
                        <input
                          type="checkbox"
                          checked={allowCheatsWhenLocked}
                          onChange={(e) => setAllowCheatsWhenLocked(e.target.checked)}
                          className="h-4 w-4 rounded border-slate-600 bg-slate-800 text-indigo-500"
                        />
                      </label>
                    )}

                    <div className="flex flex-wrap items-center gap-2 border-t border-slate-800 pt-2.5">
                      <Lock className="h-3.5 w-3.5 text-slate-400" />
                      <input
                        type="password"
                        inputMode="numeric"
                        maxLength={4}
                        value={pin}
                        onChange={(e) => setPin(e.target.value.replace(/\D/g, '').slice(0, 4))}
                        placeholder="Optional 4-digit PIN"
                        className="w-44 rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-1 text-xs text-white"
                      />
                      {editingId !== 'new' && (
                        <label className="flex items-center gap-1.5 text-xs text-slate-400">
                          <input
                            type="checkbox"
                            checked={clearPin}
                            onChange={(e) => setClearPin(e.target.checked)}
                          />
                          Remove existing PIN
                        </label>
                      )}
                    </div>
                  </div>

                  <div className="flex justify-end gap-2">
                    <button
                      type="button"
                      onClick={() => setEditingId(null)}
                      className="rounded-lg px-3.5 py-1.5 text-xs text-slate-400 hover:text-white"
                    >
                      Cancel
                    </button>
                    <button
                      type="submit"
                      disabled={saving}
                      className="rounded-lg bg-indigo-600 px-4 py-1.5 text-xs font-semibold text-white hover:bg-indigo-500 disabled:opacity-50"
                    >
                      {saving ? 'Saving...' : 'Save Profile'}
                    </button>
                  </div>
                </form>
              ) : (
                <>
                  <div className="flex items-center justify-between gap-3">
                    <p className="text-xs text-slate-400">
                      Each profile under your account has isolated saves, favorites, cheats, and
                      per-device layouts.
                    </p>
                    <button
                      type="button"
                      onClick={openNewProfile}
                      className="inline-flex shrink-0 items-center gap-1.5 rounded-xl bg-indigo-600 px-3.5 py-2 text-xs font-semibold text-white hover:bg-indigo-500"
                    >
                      <Plus className="h-3.5 w-3.5" /> Add Profile
                    </button>
                  </div>

                  <div className="space-y-2.5">
                    {profiles.map((p) => (
                      <div
                        key={p.id}
                        className="flex items-center justify-between gap-3 rounded-xl border border-slate-800 bg-slate-950/50 p-3"
                      >
                        <div className="flex items-center gap-3">
                          <ProfileAvatar
                            avatarKey={p.avatarKey}
                            accentColor={p.accentColor}
                            size="sm"
                          />
                          <div>
                            <div className="flex flex-wrap items-center gap-1.5">
                              <span className="text-sm font-bold text-white">{p.displayName}</span>
                              {p.profileRole === 'admin' && canManageGlobal ? (
                                <span className="rounded bg-indigo-900/70 px-1.5 py-0.5 text-[10px] font-semibold text-indigo-200">
                                  Admin
                                </span>
                              ) : p.profileRole === 'kids' || p.isKidLocked ? (
                                <span className="rounded bg-teal-900/60 px-1.5 py-0.5 text-[10px] font-semibold text-teal-200">
                                  Kids
                                </span>
                              ) : (
                                <span className="rounded bg-slate-800 px-1.5 py-0.5 text-[10px] font-semibold text-slate-300">
                                  Regular
                                </span>
                              )}
                              {p.hasPin && (
                                <span className="rounded bg-amber-900/50 px-1.5 py-0.5 text-[10px] font-semibold text-amber-200">
                                  PIN
                                </span>
                              )}
                            </div>
                            <p className="text-[11px] text-slate-400">
                              Storage: {p.storageMode}
                            </p>
                          </div>
                        </div>

                        <div className="flex items-center gap-1.5">
                          <a
                            href={`/api/profiles/${p.id}/saves/export`}
                            className="inline-flex items-center gap-1 rounded-lg border border-slate-700 bg-slate-800 px-2.5 py-1.5 text-xs font-medium text-slate-200 hover:bg-slate-700"
                            title="Export all saves as ZIP"
                          >
                            <Download className="h-3.5 w-3.5" /> Backup
                          </a>
                          <button
                            type="button"
                            onClick={() => openEditProfile(p)}
                            className="rounded-lg border border-slate-700 bg-slate-800 px-2.5 py-1.5 text-xs font-medium text-slate-200 hover:bg-slate-700"
                          >
                            Edit
                          </button>
                          {profiles.length > 1 && (
                            <button
                              type="button"
                              onClick={() => void handleDeleteProfile(p)}
                              className="rounded-lg p-1.5 text-slate-500 hover:bg-rose-950/60 hover:text-rose-400"
                              aria-label={`Delete ${p.displayName}`}
                            >
                              <Trash2 className="h-4 w-4" />
                            </button>
                          )}
                        </div>
                      </div>
                    ))}
                  </div>
                </>
              )}
            </div>
          )}

          {tab === 'library' && (
            <div className="space-y-4">
              <div className="flex items-center justify-between gap-3 rounded-2xl border border-slate-800 bg-slate-950/60 p-4">
                <div>
                  <h3 className="text-sm font-bold text-white">Read-Only ROM Scanner</h3>
                  <p className="mt-0.5 text-xs text-slate-400">
                    Scans <code className="text-slate-300">{stats?.romsDir || '/roms'}</code>{' '}
                    recursively for .gb, .gbc, .gba, and .zip ROMs without modifying source files.
                  </p>
                </div>
                <button
                  type="button"
                  disabled={scanning}
                  onClick={() => void handleTriggerScan()}
                  className="inline-flex shrink-0 items-center gap-2 rounded-xl bg-indigo-600 px-4 py-2 text-xs font-bold text-white hover:bg-indigo-500 disabled:opacity-50"
                >
                  <RefreshCw className={`h-3.5 w-3.5 ${scanning ? 'animate-spin' : ''}`} />
                  {scanning ? 'Scanning...' : 'Rescan ROMs Now'}
                </button>
              </div>

              <div className="space-y-3 rounded-2xl border border-slate-800 bg-slate-950/60 p-4">
                <div className="flex items-center justify-between gap-3">
                  <div>
                    <h3 className="text-sm font-bold text-white">Artwork & Cover Sync</h3>
                    <p className="mt-0.5 text-xs text-slate-400">
                      Refreshes the Libretro Thumbnails index and fetches missing box &amp; title art
                      {typeof stats?.counts.missingArtwork === 'number'
                        ? stats.counts.missingArtwork === 0
                          ? ' · All games have artwork!'
                          : ` · ${stats.counts.missingArtwork} game${stats.counts.missingArtwork === 1 ? '' : 's'} missing artwork`
                        : '.'}
                    </p>
                  </div>
                  <button
                    type="button"
                    disabled={syncingArt}
                    onClick={() => void handleSyncArtwork()}
                    className="inline-flex shrink-0 items-center gap-2 rounded-xl border border-indigo-500/50 bg-indigo-950/60 px-4 py-2 text-xs font-bold text-indigo-100 hover:bg-indigo-600 hover:text-white disabled:opacity-50"
                  >
                    <ImageIcon className={`h-3.5 w-3.5 ${syncingArt ? 'animate-pulse' : ''}`} />
                    {syncingArt ? 'Syncing Art...' : 'Sync Missing Artwork'}
                  </button>
                </div>

                {lastArtResult && lastArtResult.stillMissing > 0 && (
                  <div className="rounded-xl border border-slate-800 bg-slate-900/70 p-3 text-xs text-slate-300">
                    <p className="font-semibold text-amber-300">
                      {lastArtResult.stillMissing} game{lastArtResult.stillMissing === 1 ? '' : 's'} had no
                      Libretro match:
                    </p>
                    <p className="mt-1 line-clamp-3 text-[11px] text-slate-400">
                      {lastArtResult.missingTitles.join(', ')}
                    </p>
                    <p className="mt-1.5 text-[11px] text-slate-500">
                      Tip: You can upload custom cover art for any game from its detail drawer (Edit
                      Metadata).
                    </p>
                  </div>
                )}
              </div>

              {stats && (
                <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
                  {[
                    { label: 'Indexed Games', val: stats.counts.games },
                    { label: 'Missing Artwork', val: stats.counts.missingArtwork },
                    { label: 'Family Profiles', val: stats.counts.profiles },
                    { label: 'Cloud Saves', val: stats.counts.saves },
                    {
                      label: 'Save Storage',
                      val: `${(stats.counts.saveBytes / 1024).toFixed(1)} KB`,
                    },
                    { label: 'Attached Mods', val: stats.counts.mods },
                    { label: 'Cheat Codes', val: stats.counts.cheats },
                  ].map((item) => (
                    <div
                      key={item.label}
                      className="rounded-xl border border-slate-800 bg-slate-950/50 p-3.5"
                    >
                      <p className="text-[11px] font-medium text-slate-400">{item.label}</p>
                      <p className="mt-1 text-xl font-bold text-white">{item.val}</p>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}

          {tab === 'audit' && (
            <div className="space-y-2">
              {!auditData?.logs.length ? (
                <p className="py-8 text-center text-xs text-slate-500">No audit events yet.</p>
              ) : (
                auditData.logs.map((log) => (
                  <div
                    key={log.id}
                    className="flex items-start justify-between gap-3 rounded-xl border border-slate-800 bg-slate-950/50 px-3.5 py-2.5 text-xs"
                  >
                    <div>
                      <span className="rounded bg-slate-800 px-1.5 py-0.5 font-mono text-[10px] font-bold text-indigo-300">
                        {log.action}
                      </span>
                      <span className="ml-2 text-slate-200">{log.details || log.targetType}</span>
                      <p className="mt-0.5 text-[11px] text-slate-500">{log.actorEmail}</p>
                    </div>
                    <span className="shrink-0 text-[11px] text-slate-500">
                      {formatRelativeTime(log.createdAt)}
                    </span>
                  </div>
                ))
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
