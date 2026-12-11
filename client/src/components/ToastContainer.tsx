import { AlertTriangle, CheckCircle2, Info, X, XCircle } from 'lucide-react';
import { useAppStore } from '../store/useAppStore';

export function ToastContainer() {
  const toasts = useAppStore((s) => s.toasts);
  const dismissToast = useAppStore((s) => s.dismissToast);

  if (toasts.length === 0) return null;

  return (
    <div className="pointer-events-none fixed right-4 top-[4.25rem] z-[90] flex max-w-sm flex-col gap-2">
      {toasts.map((t) => {
        const Icon =
          t.type === 'success'
            ? CheckCircle2
            : t.type === 'error'
              ? XCircle
              : t.type === 'warning'
                ? AlertTriangle
                : Info;
        const ring =
          t.type === 'success'
            ? 'border-emerald-500/40 bg-slate-900/95 text-emerald-200'
            : t.type === 'error'
              ? 'border-rose-500/50 bg-slate-900/95 text-rose-200'
              : t.type === 'warning'
                ? 'border-amber-500/50 bg-slate-900/95 text-amber-200'
                : 'border-indigo-500/40 bg-slate-900/95 text-slate-100';

        return (
          <div
            key={t.id}
            className={`pointer-events-auto flex items-start gap-3 rounded-xl border px-3.5 py-3 shadow-xl backdrop-blur-md ${ring}`}
          >
            <Icon className="mt-0.5 h-4 w-4 shrink-0" />
            <div className="min-w-0 flex-1">
              <p className="text-sm font-semibold text-white">{t.title}</p>
              {t.detail && <p className="mt-0.5 text-xs leading-relaxed text-slate-300">{t.detail}</p>}
            </div>
            <button
              type="button"
              onClick={() => dismissToast(t.id)}
              className="rounded p-0.5 text-slate-400 hover:bg-white/10 hover:text-white"
              aria-label="Dismiss notification"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
        );
      })}
    </div>
  );
}
