import {
  Box,
  CheckCircle2,
  Film,
  Image as ImageIcon,
  Info,
  Layers,
  Pause,
  Play,
  X,
  XCircle,
} from 'lucide-react';
import type {
  AssetRegistryEntry,
  AssetVerificationReport,
} from '../types/assetReport';

interface InspectorPanelProps {
  asset: AssetRegistryEntry;
  report: AssetVerificationReport;
  animPlaying: boolean;
  activeAnimIndex: number;
  onToggleAnimPlay: () => void;
  onSelectAnimIndex: (index: number) => void;
  onClose: () => void;
}

export function InspectorPanel({
  asset,
  report,
  animPlaying,
  activeAnimIndex,
  onToggleAnimPlay,
  onSelectAnimIndex,
  onClose,
}: InspectorPanelProps) {
  const isBushCommon = asset.name === 'Bush_Common';

  return (
    <aside className="flex h-full w-full flex-col border-l border-slate-800 bg-slate-950 text-slate-100">
      {/* Header */}
      <div className="flex items-start justify-between gap-2 border-b border-slate-800 px-3.5 py-3">
        <div className="min-w-0">
          <div className="flex items-center gap-2">
            <h2 className="truncate text-sm font-semibold text-slate-100">
              {asset.name}
            </h2>
            <span className="shrink-0 rounded bg-slate-800 px-1.5 py-0.5 text-[10px] font-medium uppercase text-slate-300">
              {asset.format}
            </span>
          </div>
          <p
            className="mt-0.5 truncate font-mono text-[11px] text-slate-400"
            title={asset.relativePath}
          >
            {asset.relativePath}
          </p>
        </div>
        <button
          type="button"
          onClick={onClose}
          className="rounded-md p-1 text-slate-400 hover:bg-slate-800 hover:text-white"
          title="Close Inspector"
        >
          <X className="h-4 w-4" />
        </button>
      </div>

      {/* Scrollable Diagnostics Body */}
      <div className="min-h-0 flex-1 space-y-3 overflow-y-auto p-3.5 text-xs">
        {/* Status Summary */}
        <div className="flex items-center justify-between rounded-lg border border-slate-800 bg-slate-900/70 px-3 py-2">
          <div className="flex items-center gap-2">
            {report.errors.length > 0 ? (
              <XCircle className="h-4 w-4 text-rose-400" />
            ) : (
              <CheckCircle2 className="h-4 w-4 text-emerald-400" />
            )}
            <span className="font-medium text-slate-200">
              {report.status === 'loading'
                ? `Loading (${report.progressPercent}%)`
                : report.errors.length > 0
                  ? `${report.errors.length} Error(s)`
                  : 'All Assets Verified'}
            </span>
          </div>
          <span className="font-mono text-[11px] text-slate-400">
            {report.loadTimeMs !== null
              ? `${report.loadTimeMs} ms${report.fromCache ? ' (cached)' : ''}`
              : '—'}
          </span>
        </div>

        {/* Errors */}
        {report.errors.length > 0 && (
          <div className="space-y-1.5 rounded-lg border border-rose-500/40 bg-rose-950/50 p-2.5 text-[11px] text-rose-200">
            {report.errors.map((err, i) => (
              <div key={i} className="flex items-start gap-1.5">
                <XCircle className="mt-0.5 h-3.5 w-3.5 shrink-0 text-rose-400" />
                <span>{err}</span>
              </div>
            ))}
          </div>
        )}

        {/* Bush_Common Color Investigation Note */}
        {isBushCommon && (
          <div className="rounded-lg border border-amber-500/35 bg-amber-950/35 p-2.5 text-[11px] leading-relaxed text-amber-100">
            <div className="mb-1 flex items-center gap-1.5 font-semibold text-amber-300">
              <Info className="h-3.5 w-3.5" />
              Foliage Color Investigation
            </div>
            <p className="text-amber-100/90">
              <span className="font-mono">Bush_Common.gltf</span> assigns
              material <span className="font-mono">Leaves_TwistedTree</span>{' '}
              which binds{' '}
              <span className="font-mono">Leaves_TwistedTree_C.png</span> (an
              autumn crimson-red leaf cluster texture shared with{' '}
              <span className="font-mono">TwistedTree</span>). Vertex colors (
              <span className="font-mono">COLOR_0</span>) are neutral{' '}
              <span className="font-mono">[1,1,1,1]</span> and color space is{' '}
              <span className="font-mono">srgb</span> with{' '}
              <span className="font-mono">MASK</span> alpha (0.2). Original
              colors are preserved without recoloring.
            </p>
          </div>
        )}

        {/* Dependencies */}
        <section className="rounded-lg border border-slate-800 bg-slate-900/60 p-3">
          <h3 className="mb-2 flex items-center gap-1.5 text-xs font-semibold text-slate-200">
            <Layers className="h-3.5 w-3.5 text-emerald-400" />
            Dependencies ({report.dependencies.length})
          </h3>
          <ul className="space-y-1.5 text-[11px]">
            {report.dependencies.map((dep) => (
              <li
                key={dep.resolvedUrl}
                className="flex items-center justify-between gap-2"
              >
                <span className="truncate font-mono text-slate-300">
                  {dep.uri}
                </span>
                <span
                  className={`shrink-0 rounded px-1.5 py-0.5 text-[10px] font-medium ${
                    dep.status === 'loaded'
                      ? 'bg-emerald-950 text-emerald-300'
                      : dep.status === 'error'
                        ? 'bg-rose-950 text-rose-300'
                        : 'bg-slate-800 text-slate-400'
                  }`}
                >
                  {dep.status === 'loaded'
                    ? dep.detail || 'OK'
                    : dep.status === 'error'
                      ? dep.detail || 'MISSING'
                      : '...'}
                </span>
              </li>
            ))}
          </ul>
        </section>

        {/* Materials & Textures */}
        <section className="rounded-lg border border-slate-800 bg-slate-900/60 p-3">
          <h3 className="mb-2 flex items-center gap-1.5 text-xs font-semibold text-slate-200">
            <ImageIcon className="h-3.5 w-3.5 text-sky-400" />
            PBR Materials & Textures
          </h3>
          <div className="space-y-2.5 text-[11px]">
            {report.materials.map((mat, idx) => (
              <div
                key={`${mat.name}-${idx}`}
                className="rounded border border-slate-800/80 bg-slate-950/60 p-2"
              >
                <div className="flex items-center justify-between">
                  <span className="font-semibold text-slate-200">
                    {mat.name}
                  </span>
                  <span className="font-mono text-[10px] text-slate-400">
                    {mat.type}
                  </span>
                </div>
                <div className="mt-1 grid grid-cols-2 gap-1 text-[10px] text-slate-400">
                  <span>alphaTest: {mat.alphaTest.toFixed(2)}</span>
                  <span>doubleSided: {mat.doubleSided ? 'yes' : 'no'}</span>
                  <span>vertexColors: {mat.vertexColors ? 'yes' : 'no'}</span>
                  <span>
                    rough/metal:{' '}
                    {mat.roughness !== null ? mat.roughness.toFixed(2) : '—'} /{' '}
                    {mat.metalness !== null ? mat.metalness.toFixed(2) : '—'}
                  </span>
                </div>
              </div>
            ))}

            {report.textures.map((tex, idx) => (
              <div
                key={`${tex.name}-${idx}`}
                className="flex items-center justify-between gap-2 border-t border-slate-800 pt-2 text-[10px]"
              >
                <span className="truncate font-mono text-slate-300">
                  {tex.uri.split('/').pop() || tex.name}
                </span>
                <span
                  className={
                    tex.valid ? 'shrink-0 text-emerald-300' : 'text-rose-400'
                  }
                >
                  {tex.valid
                    ? `${tex.width}×${tex.height} • ${tex.colorSpace}`
                    : 'Decode Error'}
                </span>
              </div>
            ))}
          </div>
        </section>

        {/* Geometry & Bounds */}
        <section className="rounded-lg border border-slate-800 bg-slate-900/60 p-3">
          <h3 className="mb-2 flex items-center gap-1.5 text-xs font-semibold text-slate-200">
            <Box className="h-3.5 w-3.5 text-amber-400" />
            Geometry & Bounds
          </h3>
          <div className="grid grid-cols-2 gap-y-1.5 text-[11px]">
            <span className="text-slate-400">Meshes</span>
            <span className="text-right font-mono text-slate-200">
              {report.meshCount}
            </span>
            <span className="text-slate-400">Vertices</span>
            <span className="text-right font-mono text-slate-200">
              {report.vertexCount.toLocaleString()}
            </span>
            <span className="text-slate-400">Triangles</span>
            <span className="text-right font-mono text-slate-200">
              {report.triangleCount.toLocaleString()}
            </span>
            <span className="text-slate-400">Dimensions</span>
            <span className="text-right font-mono text-slate-200">
              {report.boundingBox
                ? `${report.boundingBox.width} × ${report.boundingBox.height} × ${report.boundingBox.depth} m`
                : '—'}
            </span>
            {report.gltfVersion && (
              <>
                <span className="text-slate-400">glTF Spec</span>
                <span className="text-right font-mono text-slate-200">
                  v{report.gltfVersion}
                </span>
              </>
            )}
          </div>
        </section>

        {/* Embedded Animations */}
        <section className="rounded-lg border border-slate-800 bg-slate-900/60 p-3">
          <div className="mb-2 flex items-center justify-between">
            <h3 className="flex items-center gap-1.5 text-xs font-semibold text-slate-200">
              <Film className="h-3.5 w-3.5 text-indigo-400" />
              Embedded Animations ({report.animations.length})
            </h3>
            {report.animations.length > 0 && (
              <button
                type="button"
                onClick={onToggleAnimPlay}
                className="flex items-center gap-1 rounded bg-indigo-600 px-2 py-0.5 text-[10px] font-medium text-white hover:bg-indigo-500"
              >
                {animPlaying ? (
                  <>
                    <Pause className="h-3 w-3" /> Pause
                  </>
                ) : (
                  <>
                    <Play className="h-3 w-3" /> Play
                  </>
                )}
              </button>
            )}
          </div>

          {report.animations.length === 0 ? (
            <p className="text-[11px] text-slate-500">
              Static prop (no embedded animation clips).
            </p>
          ) : (
            <ul className="space-y-1">
              {report.animations.map((clip, i) => (
                <li key={`${clip.name}-${i}`}>
                  <button
                    type="button"
                    onClick={() => onSelectAnimIndex(i)}
                    className={`flex w-full items-center justify-between rounded px-2 py-1 text-[11px] ${
                      activeAnimIndex === i
                        ? 'bg-indigo-950/80 text-indigo-200'
                        : 'text-slate-300 hover:bg-slate-800'
                    }`}
                  >
                    <span className="truncate font-medium">{clip.name}</span>
                    <span className="font-mono text-[10px] text-slate-400">
                      {clip.duration}s ({clip.tracks} tracks)
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </section>
      </div>
    </aside>
  );
}
