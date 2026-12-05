import {
  Crown,
  Flame,
  Gamepad2,
  Ghost,
  Rocket,
  Shield,
  Sparkles,
  Star,
} from 'lucide-react';

export const AVATAR_OPTIONS = [
  { key: 'gba', label: 'Handheld', Icon: Gamepad2 },
  { key: 'star', label: 'Star', Icon: Star },
  { key: 'rocket', label: 'Rocket', Icon: Rocket },
  { key: 'crown', label: 'Crown', Icon: Crown },
  { key: 'flame', label: 'Flame', Icon: Flame },
  { key: 'ghost', label: 'Ghost', Icon: Ghost },
  { key: 'sparkles', label: 'Spark', Icon: Sparkles },
  { key: 'shield', label: 'Shield', Icon: Shield },
] as const;

export const ACCENT_COLORS = [
  '#6366f1', // GBA Indigo
  '#8b5cf6', // GBA Violet
  '#14b8a6', // GBC Teal
  '#d946ef', // GBC Magenta
  '#8b9b56', // DMG Olive
  '#f59e0b', // Amber
  '#ef4444', // Crimson
  '#38bdf8', // Sky
] as const;

interface ProfileAvatarProps {
  avatarKey: string;
  accentColor: string;
  size?: 'sm' | 'md' | 'lg';
  className?: string;
}

export function ProfileAvatar({
  avatarKey,
  accentColor,
  size = 'md',
  className = '',
}: ProfileAvatarProps) {
  const found = AVATAR_OPTIONS.find((a) => a.key === avatarKey) ?? AVATAR_OPTIONS[0];
  const Icon = found.Icon;

  const sizeClass =
    size === 'sm'
      ? 'h-8 w-8'
      : size === 'lg'
        ? 'h-20 w-20'
        : 'h-12 w-12';
  const iconSize = size === 'sm' ? 16 : size === 'lg' ? 36 : 22;

  return (
    <div
      className={`flex shrink-0 items-center justify-center rounded-2xl border-2 bg-slate-900/90 shadow-inner ${sizeClass} ${className}`}
      style={{
        borderColor: accentColor,
        boxShadow: `0 0 0 3px ${accentColor}22`,
      }}
    >
      <Icon size={iconSize} style={{ color: accentColor }} strokeWidth={2} />
    </div>
  );
}
