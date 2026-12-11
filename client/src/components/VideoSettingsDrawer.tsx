import {
  FastForward,
  Maximize2,
  Minimize2,
  Monitor,
  Rewind,
  SlidersHorizontal,
  Tv,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import {
  useAppStore,
  type ScalingMode,
  type TvModePreference,
  type VideoConfig,
  type VideoFilter,
} from '../store/useAppStore';
import { useNavBackHandler, useSpatialNav } from '../input/SpatialNavProvider';

interface VideoSettingsDrawerProps {
  systemId: string;
  config: VideoConfig;
  isFullscreen: boolean;
  onChangeVideo: (next: VideoConfig) => void;
  onToggleFullscreen: () => void;
  onClose: () => void;
}

export function VideoSettingsDrawer({
  systemId,
  config,
  isFullscreen,
  onChangeVideo,
  onToggleFullscreen,
  onClose,
}: VideoSettingsDrawerProps) {
  const tvModePreference = useAppStore((s) => s.tvModePreference);
  const setTvModePreference = useAppStore((s) => s.setTvModePreference);
  const { isTvMode } = useSpatialNav();

  useNavBackHandler(onClose, true);

  const scalingOptions: Array<{ id: ScalingMode; label: string; desc: string }> = [
    { id: 'fit', label: 'Fit (Aspect Ratio)', desc: 'Max size without stretching' },
    { id: 'integer', label: 'Integer Scale', desc: 'Razor-sharp exact pixel multiples' },
    { id: 'fill', label: 'Fill Screen', desc: 'Fills available viewport' },
  ];

  const filterOptions: Array<{ id: VideoFilter; label: string; desc: string }> = [
    { id: 'crisp', label: 'Crisp Pixel', desc: 'Nearest-neighbor sharp pixels' },
    { id: 'lcd', label: 'LCD Pixel Grid', desc: 'Authentic handheld subpixel matrix' },
    { id: 'gba-color', label: 'GBA Color Correction', desc: 'Natural non-oversaturated tones' },
    ...(systemId === 'gb'
      ? [{ id: 'dmg' as VideoFilter, label: 'Classic DMG Palette', desc: 'Original olive-green LCD tint' }]
      : []),
  ];

  const tvOptions: Array<{ id: TvModePreference; label: string }> = [
    { id: 'auto', label: 'Auto' },
    { id: 'on', label: 'On' },
    { id: 'off', label: 'Off' },
  ];

  return (
    <div
      className="fixed inset-0 z-[70] flex justify-end bg-slate-950/70 backdrop-blur-xs"
      onClick={onClose}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Display, Audio & TV"
        data-nav-scope="modal"
        onClick={(e) => e.stopPropagation()}
        className="flex h-full w-full max-w-md flex-col border-l border-slate-700/70 bg-slate-900 shadow-2xl"
      >
        <div className="flex items-center justify-between border-b border-slate-800 px-5 py-4">
          <div className="flex items-center gap-2.5">
            <SlidersHorizontal className="h-5 w-5 text-indigo-400" />
            <h2 className="text-base font-bold text-white">Display, Audio &amp; TV</h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-800 hover:text-white"
            aria-label="Close display settings"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <div className="flex-1 space-y-6 overflow-y-auto p-5">
          {/* Audio */}
          <section className="space-y-3">
            <h3 className="flex items-center gap-2 text-xs font-bold uppercase tracking-wider text-slate-400">
              {config.muted ? <VolumeX className="h-3.5 w-3.5" /> : <Volume2 className="h-3.5 w-3.5" />}
              Audio
            </h3>
            <div className="flex items-center gap-3 rounded-xl border border-slate-800 bg-slate-950/50 p-3">
              <button
                type="button"
                data-nav-autofocus="true"
                onClick={() => {
                  const nextMuted = !config.muted;
                  onChangeVideo({
                    ...config,
                    muted: nextMuted,
                    volume: !nextMuted && config.volume === 0 ? 0.5 : config.volume,
                  });
                }}
                className={`rounded-lg px-3 py-1.5 text-xs font-semibold transition ${
                  config.muted
                    ? 'bg-rose-600/80 text-white'
                    : 'bg-slate-800 text-slate-200 hover:bg-slate-700'
                }`}
              >
                {config.muted ? 'Muted' : 'Mute'}
              </button>
              <input
                type="range"
                min={0}
                max={100}
                step={5}
                aria-label="Volume"
                value={Math.round(config.volume * 100)}
                onChange={(e) =>
                  onChangeVideo({
                    ...config,
                    volume: Number(e.target.value) / 100,
                    muted: Number(e.target.value) === 0,
                  })
                }
                className="flex-1 accent-indigo-500"
              />
              <span className="w-10 text-right font-mono text-xs text-slate-300">
                {config.muted ? '0%' : `${Math.round(config.volume * 100)}%`}
              </span>
            </div>
          </section>

          {/* Screen & TV Mode */}
          <section className="space-y-2.5">
            <h3 className="flex items-center gap-2 text-xs font-bold uppercase tracking-wider text-slate-400">
              <Tv className="h-3.5 w-3.5" /> Screen &amp; TV Mode
            </h3>
            <div className="space-y-2.5 rounded-xl border border-slate-800 bg-slate-950/50 p-3.5">
              <div className="flex items-center justify-between gap-3">
                <div>
                  <p className="text-sm font-medium text-slate-200">Fullscreen Viewport</p>
                  <p className="text-[11px] text-slate-400">
                    Hide top bar &amp; maximize game area
                  </p>
                </div>
                <button
                  type="button"
                  onClick={onToggleFullscreen}
                  className={`inline-flex shrink-0 items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold transition ${
                    isFullscreen
                      ? 'bg-indigo-600 text-white hover:bg-indigo-500'
                      : 'bg-slate-800 text-slate-200 hover:bg-slate-700'
                  }`}
                >
                  {isFullscreen ? (
                    <>
                      <Minimize2 className="h-3.5 w-3.5" /> Exit
                    </>
                  ) : (
                    <>
                      <Maximize2 className="h-3.5 w-3.5" /> Enter
                    </>
                  )}
                </button>
              </div>

              <div className="flex items-center justify-between gap-3 border-t border-slate-800 pt-3">
                <div>
                  <p className="text-sm font-medium text-slate-200">Google TV / Big-Screen Mode</p>
                  <p className="text-[11px] text-slate-400">
                    {isTvMode ? 'Active · 10-foot UI, overscan safe, no touch overlay' : 'Auto-detects Google TV / Android TV boxes'}
                  </p>
                </div>
                <div className="flex shrink-0 gap-1 rounded-lg bg-slate-900 p-0.5 ring-1 ring-slate-800">
                  {tvOptions.map((opt) => (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() => setTvModePreference(opt.id)}
                      className={`rounded-md px-2.5 py-1 text-xs font-semibold transition ${
                        tvModePreference === opt.id
                          ? 'bg-indigo-600 text-white'
                          : 'text-slate-400 hover:text-white'
                      }`}
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>
              </div>
            </div>
          </section>

          {/* Scaling Mode */}
          <section className="space-y-2.5">
            <h3 className="flex items-center gap-2 text-xs font-bold uppercase tracking-wider text-slate-400">
              <Monitor className="h-3.5 w-3.5" /> Scaling Mode
            </h3>
            <div className="grid gap-2">
              {scalingOptions.map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => onChangeVideo({ ...config, scalingMode: opt.id })}
                  className={`flex items-center justify-between rounded-xl border px-3.5 py-2.5 text-left transition ${
                    config.scalingMode === opt.id
                      ? 'border-indigo-500 bg-indigo-950/35 text-white'
                      : 'border-slate-800 bg-slate-950/40 text-slate-300 hover:border-slate-700'
                  }`}
                >
                  <div>
                    <p className="text-sm font-semibold">{opt.label}</p>
                    <p className="text-xs text-slate-400">{opt.desc}</p>
                  </div>
                  <div
                    className={`h-4 w-4 rounded-full border-2 ${
                      config.scalingMode === opt.id
                        ? 'border-indigo-400 bg-indigo-400'
                        : 'border-slate-600'
                    }`}
                  />
                </button>
              ))}
            </div>
          </section>

          {/* Visual Filters / Shaders */}
          <section className="space-y-2.5">
            <h3 className="text-xs font-bold uppercase tracking-wider text-slate-400">
              Visual Filter / Shader
            </h3>
            <div className="grid gap-2">
              {filterOptions.map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => onChangeVideo({ ...config, filter: opt.id })}
                  className={`flex items-center justify-between rounded-xl border px-3.5 py-2.5 text-left transition ${
                    config.filter === opt.id
                      ? 'border-indigo-500 bg-indigo-950/35 text-white'
                      : 'border-slate-800 bg-slate-950/40 text-slate-300 hover:border-slate-700'
                  }`}
                >
                  <div>
                    <p className="text-sm font-semibold">{opt.label}</p>
                    <p className="text-xs text-slate-400">{opt.desc}</p>
                  </div>
                  <div
                    className={`h-4 w-4 rounded-full border-2 ${
                      config.filter === opt.id
                        ? 'border-indigo-400 bg-indigo-400'
                        : 'border-slate-600'
                    }`}
                  />
                </button>
              ))}
            </div>
          </section>

          {/* Fast-Forward & Rewind */}
          <section className="space-y-3">
            <h3 className="flex items-center gap-2 text-xs font-bold uppercase tracking-wider text-slate-400">
              <FastForward className="h-3.5 w-3.5" /> Fast-Forward &amp; Rewind
            </h3>
            <div className="space-y-3 rounded-xl border border-slate-800 bg-slate-950/50 p-3.5">
              <div className="flex items-center justify-between">
                <span className="text-sm text-slate-200">Fast-Forward Speed</span>
                <div className="flex gap-1.5">
                  {([2, 3, 4] as const).map((spd) => (
                    <button
                      key={spd}
                      type="button"
                      onClick={() => onChangeVideo({ ...config, fastForwardSpeed: spd })}
                      className={`rounded-lg px-2.5 py-1 text-xs font-bold ${
                        config.fastForwardSpeed === spd
                          ? 'bg-indigo-600 text-white'
                          : 'bg-slate-800 text-slate-300 hover:bg-slate-700'
                      }`}
                    >
                      {spd}×
                    </button>
                  ))}
                </div>
              </div>

              <div className="flex items-center justify-between">
                <span className="text-sm text-slate-200">Fast-Forward Trigger</span>
                <div className="flex gap-1.5">
                  {(['toggle', 'hold'] as const).map((m) => (
                    <button
                      key={m}
                      type="button"
                      onClick={() => onChangeVideo({ ...config, fastForwardMode: m })}
                      className={`rounded-lg px-2.5 py-1 text-xs font-semibold capitalize ${
                        config.fastForwardMode === m
                          ? 'bg-indigo-600 text-white'
                          : 'bg-slate-800 text-slate-300 hover:bg-slate-700'
                      }`}
                    >
                      {m}
                    </button>
                  ))}
                </div>
              </div>

              <div className="flex items-center justify-between border-t border-slate-800 pt-3">
                <div>
                  <p className="flex items-center gap-1.5 text-sm font-medium text-slate-200">
                    <Rewind className="h-3.5 w-3.5 text-indigo-400" /> Rewind Buffer (~13s)
                  </p>
                  <p className="text-[11px] text-slate-400">
                    Disable on older devices to reduce memory usage
                  </p>
                </div>
                <button
                  type="button"
                  role="switch"
                  aria-checked={config.rewindEnabled}
                  onClick={() =>
                    onChangeVideo({ ...config, rewindEnabled: !config.rewindEnabled })
                  }
                  className={`relative inline-flex h-6 w-11 shrink-0 cursor-pointer items-center rounded-full transition-colors ${
                    config.rewindEnabled ? 'bg-indigo-500' : 'bg-slate-700'
                  }`}
                >
                  <span
                    className={`inline-block h-4 w-4 transform rounded-full bg-white shadow transition-transform ${
                      config.rewindEnabled ? 'translate-x-6' : 'translate-x-1'
                    }`}
                  />
                </button>
              </div>
            </div>
          </section>
        </div>
      </div>
    </div>
  );
}
