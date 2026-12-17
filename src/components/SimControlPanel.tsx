import { ChevronDown, ChevronUp, Pause, Play, Sparkles } from 'lucide-react';
import { useState } from 'react';
import type { SimState } from '../types/domain.ts';

interface SimControlPanelProps {
  simState: SimState;
  busy: boolean;
  onChangeSpeed: (multiplier: 1 | 5 | 10 | 20) => void;
  onTogglePause: () => void;
  onChangeAutoCancel: (seconds: number) => void;
  onSpawn: (count: number) => void;
}

const SPEEDS: Array<1 | 5 | 10 | 20> = [1, 5, 10, 20];
const TIMEOUT_PRESETS = [
  { seconds: 20, label: '20s' },
  { seconds: 60, label: '1m' },
  { seconds: 120, label: '2m' },
  { seconds: 300, label: '5m' },
];

export function SimControlPanel({
  simState,
  busy,
  onChangeSpeed,
  onTogglePause,
  onChangeAutoCancel,
  onSpawn,
}: SimControlPanelProps) {
  const [open, setOpen] = useState(true);
  const isDemoMode =
    simState.speedMultiplier !== 1 || simState.autoCancelSeconds !== 300 || simState.paused;

  const timeoutLabel =
    simState.autoCancelSeconds >= 60 && simState.autoCancelSeconds % 60 === 0
      ? `${simState.autoCancelSeconds / 60}m`
      : `${simState.autoCancelSeconds}s`;

  return (
    <section className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900">
      <div className="px-4 py-2.5 flex items-center justify-between gap-4">
        <div className="flex items-center gap-3">
          <span className="text-xs font-semibold text-slate-900 dark:text-slate-100">
            Simulation Controls
          </span>
          {isDemoMode && (
            <span className="text-xs font-semibold text-amber-700 dark:text-amber-400">
              Demo Mode Active
            </span>
          )}
          <span className="hidden sm:inline text-xs text-slate-500 dark:text-slate-400 tabular-nums">
            {simState.speedMultiplier}x speed · {timeoutLabel} timeout ·{' '}
            {simState.paused ? 'Paused' : 'Running'}
          </span>
        </div>

        <button
          type="button"
          onClick={() => setOpen((v) => !v)}
          className="min-h-[36px] px-2.5 inline-flex items-center gap-1 text-xs font-medium text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-slate-100 cursor-pointer"
        >
          {open ? 'Hide' : 'Show'}
          {open ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
        </button>
      </div>

      {open && (
        <div className="px-4 pb-3 pt-2 border-t border-slate-100 dark:border-slate-800 flex flex-wrap items-center gap-4">
          {/* Speed segmented control */}
          <div className="flex items-center gap-2">
            <span className="text-xs text-slate-500 dark:text-slate-400">Speed</span>
            <div className="inline-flex rounded-lg bg-slate-100 dark:bg-slate-800 p-1">
              {SPEEDS.map((spd) => (
                <button
                  key={spd}
                  type="button"
                  disabled={busy}
                  onClick={() => onChangeSpeed(spd)}
                  className={`px-2.5 py-1 min-h-[32px] text-xs font-mono font-medium rounded-md transition-colors cursor-pointer ${
                    simState.speedMultiplier === spd
                      ? 'bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 shadow-xs'
                      : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
                  }`}
                >
                  {spd}x
                </button>
              ))}
            </div>
          </div>

          {/* Auto-Cancel timeout */}
          <div className="flex items-center gap-2">
            <span className="text-xs text-slate-500 dark:text-slate-400">Auto-cancel</span>
            <div className="inline-flex rounded-lg bg-slate-100 dark:bg-slate-800 p-1">
              {TIMEOUT_PRESETS.map((preset) => (
                <button
                  key={preset.seconds}
                  type="button"
                  disabled={busy}
                  onClick={() => onChangeAutoCancel(preset.seconds)}
                  className={`px-2.5 py-1 min-h-[32px] text-xs font-mono font-medium rounded-md transition-colors cursor-pointer ${
                    simState.autoCancelSeconds === preset.seconds
                      ? 'bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 shadow-xs'
                      : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
                  }`}
                >
                  {preset.label}
                </button>
              ))}
            </div>
          </div>

          {/* Spawn buttons */}
          <div className="flex items-center gap-2">
            <button
              type="button"
              disabled={busy}
              onClick={() => onSpawn(1)}
              className="min-h-[36px] px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 text-xs font-medium text-slate-700 dark:text-slate-200 transition-colors cursor-pointer"
            >
              Spawn 1
            </button>
            <button
              type="button"
              disabled={busy}
              onClick={() => onSpawn(10)}
              className="min-h-[36px] px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 inline-flex items-center gap-1.5 text-xs font-medium text-slate-700 dark:text-slate-200 transition-colors cursor-pointer"
            >
              <Sparkles className="w-3.5 h-3.5 text-emerald-600" />
              Spawn 10
            </button>
          </div>

          {/* Pause / Resume */}
          <button
            type="button"
            disabled={busy}
            onClick={onTogglePause}
            className={`min-h-[36px] px-3 py-1.5 rounded-lg inline-flex items-center gap-1.5 text-xs font-semibold transition-colors cursor-pointer ml-auto ${
              simState.paused
                ? 'bg-emerald-600 hover:bg-emerald-700 text-white'
                : 'border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800'
            }`}
          >
            {simState.paused ? (
              <>
                <Play className="w-3.5 h-3.5" /> Resume Sim
              </>
            ) : (
              <>
                <Pause className="w-3.5 h-3.5" /> Pause Sim
              </>
            )}
          </button>
        </div>
      )}
    </section>
  );
}
