import { useCallback, useEffect, useState } from 'react';
import { Delete, Lock, X } from 'lucide-react';
import { api, type ProfileDto } from '../api/client';
import { ProfileAvatar } from './ProfileAvatar';
import { useNavAction, useNavBackHandler } from '../input/SpatialNavProvider';

interface PinModalProps {
  profile: ProfileDto;
  onSuccess: () => void;
  onClose: () => void;
}

export function PinModal({ profile, onSuccess, onClose }: PinModalProps) {
  const [digits, setDigits] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [verifying, setVerifying] = useState(false);

  const handleDigit = useCallback(
    async (d: string) => {
      if (verifying || digits.length >= 4) return;
      const next = digits + d;
      setDigits(next);
      setError(null);

      if (next.length === 4) {
        setVerifying(true);
        try {
          await api.verifyProfilePin(profile.id, next);
          onSuccess();
        } catch {
          setError('Incorrect 4-digit PIN');
          setDigits('');
        } finally {
          setVerifying(false);
        }
      }
    },
    [digits, onSuccess, profile.id, verifying],
  );

  const handleBackspace = useCallback(() => {
    if (verifying) return;
    setDigits((prev) => prev.slice(0, -1));
    setError(null);
  }, [verifying]);

  useNavBackHandler(onClose, true);
  useNavAction('X', handleBackspace, true);

  // Support hardware keyboard / TV remote number pad digits
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (/^[0-9]$/.test(e.key)) {
        e.preventDefault();
        void handleDigit(e.key);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [handleDigit]);

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-950/80 p-4 backdrop-blur-sm"
      onClick={onClose}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-label={`Enter PIN for ${profile.displayName}`}
        data-nav-scope="modal"
        onClick={(e) => e.stopPropagation()}
        className="relative w-full max-w-xs rounded-2xl border border-slate-700/70 bg-slate-900 p-6 shadow-2xl"
      >
        <button
          type="button"
          onClick={onClose}
          className="absolute right-3.5 top-3.5 rounded-lg p-1.5 text-slate-400 hover:bg-slate-800 hover:text-white"
          aria-label="Close PIN modal"
        >
          <X className="h-4 w-4" />
        </button>

        <div className="flex flex-col items-center text-center">
          <ProfileAvatar
            avatarKey={profile.avatarKey}
            accentColor={profile.accentColor}
            size="md"
          />
          <h2 className="mt-3 text-lg font-bold text-white">{profile.displayName}</h2>
          <p className="mt-0.5 flex items-center gap-1.5 text-xs text-slate-400">
            <Lock className="h-3 w-3" /> Enter 4-digit profile PIN
          </p>

          <div className="mt-5 flex items-center gap-3">
            {[0, 1, 2, 3].map((i) => (
              <div
                key={i}
                className={`h-3.5 w-3.5 rounded-full border-2 transition-all ${
                  i < digits.length
                    ? 'scale-110 border-indigo-400 bg-indigo-400'
                    : 'border-slate-600 bg-transparent'
                }`}
              />
            ))}
          </div>

          {error && <p className="mt-3 text-xs font-medium text-rose-400">{error}</p>}

          <div className="mt-6 grid w-full grid-cols-3 gap-2.5">
            {['1', '2', '3', '4', '5', '6', '7', '8', '9'].map((d) => (
              <button
                key={d}
                type="button"
                data-nav-autofocus={d === '1' ? 'true' : undefined}
                disabled={verifying}
                onClick={() => void handleDigit(d)}
                className="flex h-12 items-center justify-center rounded-xl border border-slate-700/70 bg-slate-800/80 text-lg font-semibold text-white transition active:scale-95 hover:bg-slate-700"
              >
                {d}
              </button>
            ))}
            <div />
            <button
              type="button"
              disabled={verifying}
              onClick={() => void handleDigit('0')}
              className="flex h-12 items-center justify-center rounded-xl border border-slate-700/70 bg-slate-800/80 text-lg font-semibold text-white transition active:scale-95 hover:bg-slate-700"
            >
              0
            </button>
            <button
              type="button"
              disabled={verifying}
              onClick={handleBackspace}
              className="flex h-12 items-center justify-center rounded-xl border border-slate-700/70 bg-slate-800/40 text-slate-300 transition active:scale-95 hover:bg-slate-700 hover:text-white"
              aria-label="Backspace"
            >
              <Delete className="h-5 w-5" />
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
