import { useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  MapPin,
  RefreshCw,
  Shuffle,
  Sliders,
  Sun,
  X,
} from 'lucide-react';
import type {
  GraphicsQuality,
  WorldConfig,
  WorldLoadProgress,
} from '../../world/types';

interface WorldSettingsPanelProps {
  config: WorldConfig;
  progress: WorldLoadProgress;
  onApplyConfig: (next: WorldConfig) => void;
  onSunChange: (azimuth: number, elevation: number) => void;
  onClose: () => void;
}

interface SliderRowProps {
  label: string;
  value: number;
  min: number;
  max: number;
  step: number;
  unit?: string;
  onChange: (val: number) => void;
}

function SliderRow({
  label,
  value,
  min,
  max,
  step,
  unit = '',
  onChange,
}: SliderRowProps) {
  return (
    <label className="block space-y-1">
      <div className="flex items-center justify-between text-[11px]">
        <span className="text-slate-300">{label}</span>
        <span className="font-mono text-emerald-300">
          {Number.isInteger(step) ? value : value.toFixed(2)}
          {unit}
        </span>
      </div>
      <input
        type="range"
        min={min}
        max={max}
        step={step}
        value={value}
        onChange={(e) => onChange(Number(e.target.value))}
        className="h-1.5 w-full cursor-pointer accent-emerald-500"
      />
    </label>
  );
}

export function WorldSettingsPanel({
  config,
  progress,
  onApplyConfig,
  onSunChange,
  onClose,
}: WorldSettingsPanelProps) {
  const [draft, setDraft] = useState<WorldConfig>(config);

  const updateField = <K extends keyof WorldConfig>(
    key: K,
    val: WorldConfig[K],
  ) => {
    setDraft((prev) => ({ ...prev, [key]: val }));
  };

  return (
    <aside className="flex h-full w-full flex-col border-l border-slate-800 bg-slate-950 text-slate-100">
      <div className="flex items-center justify-between border-b border-slate-800 px-3.5 py-3">
        <div className="flex items-center gap-2">
          <Sliders className="h-4 w-4 text-emerald-400" />
          <h2 className="text-sm font-semibold">World Settings</h2>
        </div>
        <button
          type="button"
          onClick={onClose}
          className="rounded-md p-1 text-slate-400 hover:bg-slate-800 hover:text-white"
        >
          <X className="h-4 w-4" />
        </button>
      </div>

      <div className="min-h-0 flex-1 space-y-4 overflow-y-auto p-3.5 text-xs">
        {/* Fixed Island Blueprint Summary */}
        <section className="space-y-1.5 rounded-lg border border-slate-800 bg-slate-900/60 p-3">
          <div className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-slate-400">
            <MapPin className="h-3.5 w-3.5 text-emerald-400" />
            Handcrafted Island Spec
          </div>
          <div className="grid grid-cols-2 gap-1 text-[11px] text-slate-400">
            <span>World Extent:</span>
            <span className="text-right font-mono text-slate-200">4,000 × 4,000 m</span>
            <span>Peaks (Obsidian/Frost/East):</span>
            <span className="text-right font-mono text-slate-200">850 / 720 / 620 m</span>
            <span>Biomes / Waterways:</span>
            <span className="text-right font-mono text-slate-200">8 Biomes • 6 Rivers</span>
          </div>
        </section>

        {/* Graphics Quality Preset */}
        <section className="space-y-2 rounded-lg border border-slate-800 bg-slate-900/60 p-3">
          <h3 className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
            Graphics Quality (Android / Desktop)
          </h3>
          <div className="grid grid-cols-3 gap-1.5">
            {(['low', 'medium', 'high'] as GraphicsQuality[]).map((q) => (
              <button
                key={q}
                type="button"
                onClick={() => updateField('graphicsQuality', q)}
                className={`rounded-md py-1.5 text-[11px] font-semibold uppercase transition-colors ${
                  draft.graphicsQuality === q
                    ? 'bg-emerald-600 text-white'
                    : 'bg-slate-950 text-slate-300 hover:bg-slate-800'
                }`}
              >
                {q}
              </button>
            ))}
          </div>
        </section>

        {/* Live Sunlight Direction */}
        <section className="space-y-2.5 rounded-lg border border-slate-800 bg-slate-900/60 p-3">
          <div className="flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-slate-400">
            <Sun className="h-3.5 w-3.5 text-amber-400" />
            Sunlight Direction (Live)
          </div>
          <SliderRow
            label="Sun Azimuth"
            value={draft.sunAzimuth}
            min={0}
            max={360}
            step={1}
            unit="°"
            onChange={(val) => {
              updateField('sunAzimuth', val);
              onSunChange(val, draft.sunElevation);
            }}
          />
          <SliderRow
            label="Sun Elevation"
            value={draft.sunElevation}
            min={12}
            max={82}
            step={1}
            unit="°"
            onChange={(val) => {
              updateField('sunElevation', val);
              onSunChange(draft.sunAzimuth, val);
            }}
          />
        </section>

        {/* Ecosystem Scatter Density & Decorative Variation Seed */}
        <section className="space-y-3 rounded-lg border border-slate-800 bg-slate-900/60 p-3">
          <h3 className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">
            Ecosystem Density & Variation
          </h3>

          <div className="space-y-1">
            <span className="text-[11px] text-slate-300">
              Decorative Scatter Seed (Geography Fixed)
            </span>
            <div className="flex gap-1.5">
              <input
                type="number"
                value={draft.seed}
                onChange={(e) =>
                  updateField('seed', Math.max(1, Number(e.target.value) || 1))
                }
                className="w-full rounded-md border border-slate-800 bg-slate-950 px-2.5 py-1 font-mono text-xs text-slate-100 focus:border-emerald-500 focus:outline-none"
              />
              <button
                type="button"
                onClick={() =>
                  updateField('seed', Math.floor(1000 + Math.random() * 90000))
                }
                className="flex shrink-0 items-center gap-1 rounded-md bg-slate-800 px-2.5 py-1 text-[11px] text-slate-200 hover:bg-slate-700"
                title="Randomize Decorative Scatter Seed"
              >
                <Shuffle className="h-3.5 w-3.5" />
              </button>
            </div>
          </div>

          <SliderRow
            label="Tree Density"
            value={draft.treeDensity}
            min={0.2}
            max={1.8}
            step={0.1}
            unit="x"
            onChange={(v) => updateField('treeDensity', v)}
          />
          <SliderRow
            label="Grass Density"
            value={draft.grassDensity}
            min={0.2}
            max={1.8}
            step={0.1}
            unit="x"
            onChange={(v) => updateField('grassDensity', v)}
          />
          <SliderRow
            label="Flower Density"
            value={draft.flowerDensity}
            min={0.2}
            max={1.8}
            step={0.1}
            unit="x"
            onChange={(v) => updateField('flowerDensity', v)}
          />
          <SliderRow
            label="Rock Density"
            value={draft.rockDensity}
            min={0.2}
            max={1.8}
            step={0.1}
            unit="x"
            onChange={(v) => updateField('rockDensity', v)}
          />

          <button
            type="button"
            onClick={() => onApplyConfig(draft)}
            className="flex w-full items-center justify-center gap-1.5 rounded-lg bg-emerald-600 py-2 text-xs font-semibold text-white transition-colors hover:bg-emerald-500"
          >
            <RefreshCw className="h-3.5 w-3.5" />
            Apply Settings
          </button>
        </section>

        {/* Asset Streaming & Diagnostics */}
        <section className="space-y-2 rounded-lg border border-slate-800 bg-slate-900/60 p-3 text-[11px]">
          <div className="flex items-center justify-between font-semibold text-slate-200">
            <span>Asset Diagnostics</span>
            {progress.missingAssets.length === 0 &&
            progress.failedAssets.length === 0 &&
            !progress.contextLost &&
            !progress.fatalError ? (
              <span className="flex items-center gap-1 text-emerald-400">
                <CheckCircle2 className="h-3.5 w-3.5" /> Healthy
              </span>
            ) : (
              <span className="flex items-center gap-1 text-rose-400">
                <AlertTriangle className="h-3.5 w-3.5" /> Issues
              </span>
            )}
          </div>
          <div className="grid grid-cols-2 gap-1 text-slate-400">
            <span>Models Streamed:</span>
            <span className="text-right font-mono text-slate-200">
              {progress.loadedAssets} / {progress.totalAssets}
            </span>
            <span>Total Instances:</span>
            <span className="text-right font-mono text-slate-200">
              {progress.instanceCount.toLocaleString()}
            </span>
            <span>Controller Avatar:</span>
            <span className="text-right text-slate-300">Temp Capsule</span>
            {progress.currentAsset && (
              <>
                <span>Active Asset:</span>
                <span className="truncate text-right font-mono text-amber-300">
                  {progress.currentAsset}
                </span>
              </>
            )}
          </div>

          {(progress.contextLost || progress.fatalError) && (
            <div className="rounded border border-rose-500/40 bg-rose-950/40 p-2 text-rose-200">
              {progress.fatalError ?? 'WebGL context lost'}
            </div>
          )}
          {progress.missingAssets.length > 0 && (
            <div className="rounded border border-rose-500/40 bg-rose-950/40 p-2 text-rose-200">
              Missing: {progress.missingAssets.join(', ')}
            </div>
          )}
          {progress.failedAssets.length > 0 && (
            <div className="rounded border border-rose-500/40 bg-rose-950/40 p-2 text-rose-200">
              Failed: {progress.failedAssets.join(', ')}
            </div>
          )}
        </section>
      </div>
    </aside>
  );
}
