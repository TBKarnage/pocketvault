import { useState } from 'react';
import { getSystemById } from '@shared/systems.config';

interface ProceduralArtProps {
  title: string;
  systemId: string;
  genre?: string;
  mode: 'box' | 'cart';
  className?: string;
}

export function ProceduralArt({ title, systemId, genre, mode, className = '' }: ProceduralArtProps) {
  const sys = getSystemById(systemId);
  const accent = sys?.accentColor ?? '#6366f1';
  const secondary = sys?.secondaryColor ?? '#8b5cf6';
  const shortName = sys?.shortName ?? systemId.toUpperCase();

  // Deterministic subtle hue/pattern shift from title
  let hash = 0;
  for (let i = 0; i < title.length; i++) {
    hash = (hash * 31 + title.charCodeAt(i)) | 0;
  }
  const angle = Math.abs(hash % 45) + 125;

  if (mode === 'cart') {
    const isGba = systemId === 'gba';
    return (
      <div
        className={`relative flex items-center justify-center overflow-hidden bg-slate-900/80 ${className}`}
      >
        <svg
          viewBox={isGba ? '0 0 220 150' : '0 0 180 200'}
          className="h-full w-full p-2 drop-shadow-md"
          role="img"
          aria-label={title}
        >
          <defs>
            <linearGradient id={`cart-body-${systemId}-${Math.abs(hash)}`} x1="0%" y1="0%" x2="100%" y2="100%">
              <stop offset="0%" stopColor="#334155" />
              <stop offset="100%" stopColor="#1e293b" />
            </linearGradient>
            <linearGradient id={`cart-lbl-${systemId}-${Math.abs(hash)}`} x1="0%" y1="0%" x2="100%" y2="100%">
              <stop offset="0%" stopColor={accent} />
              <stop offset="100%" stopColor={secondary} />
            </linearGradient>
          </defs>

          {isGba ? (
            <>
              {/* GBA wide cartridge silhouette */}
              <rect x="10" y="16" width="200" height="122" rx="12" fill={`url(#cart-body-${systemId}-${Math.abs(hash)})`} stroke="#475569" strokeWidth="2" />
              <rect x="4" y="22" width="12" height="22" rx="3" fill="#475569" />
              <rect x="204" y="22" width="12" height="22" rx="3" fill="#475569" />
              <rect x="64" y="24" width="92" height="10" rx="5" fill="#0f172a" opacity="0.55" />
              {/* Recessed sticker label */}
              <rect x="24" y="42" width="172" height="82" rx="6" fill={`url(#cart-lbl-${systemId}-${Math.abs(hash)})`} />
              <rect x="24" y="42" width="172" height="20" rx="4" fill="#0f172a" opacity="0.32" />
              <text x="34" y="56" fill="#f8fafc" fontSize="9" fontWeight="800" letterSpacing="1.2">
                {shortName} CARTRIDGE
              </text>
              {genre && (
                <text x="186" y="56" textAnchor="end" fill="#e2e8f0" fontSize="8" fontWeight="600" opacity="0.9">
                  {genre.toUpperCase()}
                </text>
              )}
              <foreignObject x="32" y="66" width="156" height="52">
                <div className="flex h-full items-center justify-center text-center text-[11px] font-bold leading-tight text-white drop-shadow">
                  <span className="line-clamp-3">{title}</span>
                </div>
              </foreignObject>
            </>
          ) : (
            <>
              {/* GB / GBC tall cartridge silhouette */}
              <path
                d="M16 14 H146 L164 32 V186 A8 8 0 0 1 156 194 H24 A8 8 0 0 1 16 186 Z"
                fill={`url(#cart-body-${systemId}-${Math.abs(hash)})`}
                stroke="#475569"
                strokeWidth="2"
              />
              {/* Top horizontal grip lines */}
              <line x1="26" y1="24" x2="138" y2="24" stroke="#475569" strokeWidth="2.5" strokeLinecap="round" />
              <line x1="26" y1="32" x2="152" y2="32" stroke="#475569" strokeWidth="2.5" strokeLinecap="round" />
              <rect x="38" y="40" width="104" height="14" rx="7" fill="#0f172a" opacity="0.45" />
              {/* Recessed label */}
              <rect x="28" y="64" width="124" height="112" rx="6" fill={`url(#cart-lbl-${systemId}-${Math.abs(hash)})`} />
              <rect x="28" y="64" width="124" height="20" rx="4" fill="#0f172a" opacity="0.34" />
              <text x="36" y="77" fill="#f8fafc" fontSize="9" fontWeight="800" letterSpacing="1.2">
                {shortName}
              </text>
              {genre && (
                <text x="144" y="77" textAnchor="end" fill="#e2e8f0" fontSize="7.5" fontWeight="600">
                  {genre.toUpperCase()}
                </text>
              )}
              <foreignObject x="34" y="88" width="112" height="80">
                <div className="flex h-full items-center justify-center text-center text-[11px] font-bold leading-snug text-white drop-shadow">
                  <span className="line-clamp-4">{title}</span>
                </div>
              </foreignObject>
            </>
          )}
        </svg>
      </div>
    );
  }

  // Box Art fallback
  return (
    <div
      className={`relative flex flex-col justify-between overflow-hidden p-3.5 text-left ${className}`}
      style={{
        background: `linear-gradient(${angle}deg, ${accent}dd 0%, #0f172a 78%, ${secondary}99 100%)`,
      }}
    >
      {/* Left console spine stripe */}
      <div
        className="pointer-events-none absolute inset-y-0 left-0 w-2.5 opacity-90"
        style={{ backgroundColor: accent }}
      />
      {/* Subtle geometric accent circle */}
      <div
        className="pointer-events-none absolute -right-8 -top-8 h-28 w-28 rounded-full opacity-20 blur-md"
        style={{ backgroundColor: secondary }}
      />

      <div className="relative z-10 flex items-center justify-between pl-2">
        <span className="rounded bg-slate-950/60 px-1.5 py-0.5 text-[10px] font-extrabold tracking-wider text-slate-100">
          {shortName}
        </span>
        {genre && (
          <span className="rounded bg-white/15 px-1.5 py-0.5 text-[10px] font-medium text-white/90">
            {genre}
          </span>
        )}
      </div>

      <div className="relative z-10 my-auto pl-2 pr-1">
        <p className="line-clamp-4 text-sm font-bold leading-snug tracking-tight text-white drop-shadow">
          {title}
        </p>
      </div>

      <div className="relative z-10 flex items-center justify-between pl-2 text-[10px] font-semibold uppercase tracking-widest text-white/55">
        <span>PocketVault</span>
        <span>ROM</span>
      </div>
    </div>
  );
}

interface GameArtImageProps {
  gameId: string;
  title: string;
  systemId: string;
  genre?: string;
  hasBoxArt: boolean;
  hasCartArt: boolean;
  artType: 'box' | 'cart';
  className?: string;
  cacheKey?: string | number;
}

export function GameArtImage({
  gameId,
  title,
  systemId,
  genre,
  hasBoxArt,
  hasCartArt,
  artType,
  className = '',
  cacheKey,
}: GameArtImageProps) {
  const [failed, setFailed] = useState(false);
  const available = artType === 'box' ? hasBoxArt : hasCartArt;

  if (!available || failed) {
    return (
      <ProceduralArt
        title={title}
        systemId={systemId}
        genre={genre}
        mode={artType}
        className={className}
      />
    );
  }

  const src = `/api/games/${gameId}/art/${artType}${cacheKey ? `?v=${cacheKey}` : ''}`;

  return (
    <img
      src={src}
      alt={title}
      loading="lazy"
      onError={() => setFailed(true)}
      className={`object-cover ${className}`}
    />
  );
}
