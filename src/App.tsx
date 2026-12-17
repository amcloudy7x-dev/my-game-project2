import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { App as CapacitorApp } from '@capacitor/app';
import { Capacitor, type PluginListenerHandle } from '@capacitor/core';
import {
  AlertTriangle,
  CheckCircle2,
  Compass,
  Grid3X3,
  LayoutGrid,
  Maximize2,
  PanelLeft,
  PanelRight,
  Pause,
  Play,
  RefreshCw,
  RotateCw,
} from 'lucide-react';
import { assetRegistry } from 'virtual:asset-registry';
import { AssetGallery } from './components/AssetGallery';
import { InspectorPanel } from './components/InspectorPanel';
import { ModelViewport } from './components/ModelViewport';
import { WorldView } from './components/world/WorldView';
import type {
  AssetRegistryEntry,
  AssetVerificationReport,
  CameraPreset,
} from './types/assetReport';

type AppMode = 'library' | 'world';
type ViewMode = 'split' | 'gallery' | 'stage';

const PRESETS: Array<{ id: CameraPreset; label: string }> = [
  { id: 'hero', label: '3/4 Hero' },
  { id: 'front', label: 'Front' },
  { id: 'top', label: 'Top' },
  { id: 'detail', label: 'Detail' },
];

function createEmptyReport(asset: AssetRegistryEntry): AssetVerificationReport {
  return {
    status: 'idle',
    requestedPath: asset.relativePath,
    resolvedPath: asset.relativePath,
    progressPercent: 0,
    loadedItems: 0,
    totalItems: Math.max(1 + asset.dependencies.length, 1),
    bytesLoaded: 0,
    bytesTotal: asset.totalSizeBytes,
    loadTimeMs: null,
    fromCache: false,
    generator: null,
    gltfVersion: null,
    meshCount: asset.meshCount,
    vertexCount: 0,
    triangleCount: 0,
    boundingBox: asset.estimatedBounds,
    dependencies: [],
    materials: [],
    textures: [],
    animations: [],
    warnings: [],
    errors: [],
  };
}

export function App() {
  const defaultAsset = useMemo(
    () =>
      assetRegistry.entries.find((e) => e.name === 'Bush_Common') ??
      assetRegistry.entries[0],
    [],
  );

  const [appMode, setAppMode] = useState<AppMode>(() =>
    typeof window !== 'undefined' &&
    new URLSearchParams(window.location.search).get('autostart') === '1'
      ? 'world'
      : 'library',
  );
  const [selectedAsset, setSelectedAsset] =
    useState<AssetRegistryEntry>(defaultAsset);
  const [report, setReport] = useState<AssetVerificationReport>(() =>
    createEmptyReport(defaultAsset),
  );
  const [viewMode, setViewMode] = useState<ViewMode>('split');
  const [inspectorOpen, setInspectorOpen] = useState(true);
  const [showGrid, setShowGrid] = useState(true);
  const [autoRotate, setAutoRotate] = useState(false);
  const [animPlaying, setAnimPlaying] = useState(true);
  const [activeAnimIndex, setActiveAnimIndex] = useState(0);
  const [cameraPreset, setCameraPreset] = useState<CameraPreset>('hero');
  const [presetTrigger, setPresetTrigger] = useState(0);
  const [reloadTrigger, setReloadTrigger] = useState(0);
  const [exitPromptVisible, setExitPromptVisible] = useState(false);
  const lastBackPressRef = useRef<number>(0);

  useEffect(() => {
    if (!Capacitor.isNativePlatform()) return;
    let disposed = false;
    let handle: PluginListenerHandle | null = null;
    let toastTimer = 0;

    void CapacitorApp.addListener('backButton', () => {
      if (disposed) return;
      if (appMode === 'world') {
        setAppMode('library');
        return;
      }
      const now = Date.now();
      if (now - lastBackPressRef.current < 2200) {
        void CapacitorApp.exitApp();
      } else {
        lastBackPressRef.current = now;
        setExitPromptVisible(true);
        window.clearTimeout(toastTimer);
        toastTimer = window.setTimeout(() => setExitPromptVisible(false), 2200);
      }
    }).then((listener) => {
      if (disposed) {
        void listener.remove();
      } else {
        handle = listener;
      }
    });

    return () => {
      disposed = true;
      window.clearTimeout(toastTimer);
      if (handle) {
        void handle.remove();
      }
    };
  }, [appMode]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (
        appMode !== 'library' ||
        e.target instanceof HTMLInputElement ||
        e.target instanceof HTMLTextAreaElement
      ) {
        return;
      }
      if (e.key === 'i' || e.key === 'I') {
        setInspectorOpen((prev) => !prev);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [appMode]);

  const handleSelectAsset = useCallback((asset: AssetRegistryEntry) => {
    setSelectedAsset(asset);
    setActiveAnimIndex(0);
    setCameraPreset('hero');
    setReloadTrigger(0);
    setReport(createEmptyReport(asset));
    setViewMode((prev) => (prev === 'gallery' ? 'split' : prev));
  }, []);

  const handleSelectPreset = useCallback((preset: CameraPreset) => {
    setCameraPreset(preset);
    setPresetTrigger((prev) => prev + 1);
  }, []);

  const handleReload = useCallback(() => {
    setReloadTrigger((prev) => prev + 1);
  }, []);

  if (appMode === 'world') {
    return <WorldView onExitWorld={() => setAppMode('library')} />;
  }

  const showGalleryPane = viewMode === 'split' || viewMode === 'gallery';
  const showViewportPane = viewMode === 'split' || viewMode === 'stage';

  return (
    <div className="flex h-screen w-screen flex-col overflow-hidden bg-slate-950 text-slate-100">
      {/* Slim Top Header Bar (outside 3D viewport) */}
      <header className="flex h-12 shrink-0 items-center justify-between gap-3 border-b border-slate-800 bg-slate-950 px-4">
        <div className="flex min-w-0 items-center gap-3">
          <h1 className="truncate text-sm font-semibold tracking-tight text-slate-100">
            Stylized Nature MegaKit — 3D Asset Library
          </h1>
          <span
            className={`hidden items-center gap-1.5 rounded-md px-2 py-0.5 text-[11px] font-medium sm:inline-flex ${
              assetRegistry.brokenModels > 0
                ? 'bg-rose-950 text-rose-300'
                : 'bg-emerald-950 text-emerald-300'
            }`}
          >
            {assetRegistry.brokenModels > 0 ? (
              <>
                <AlertTriangle className="h-3 w-3" />
                {assetRegistry.totalModels} Models •{' '}
                {assetRegistry.brokenModels} Broken
              </>
            ) : (
              <>
                <CheckCircle2 className="h-3 w-3" />
                {assetRegistry.totalModels} Models • 0 Missing Deps
              </>
            )}
          </span>
        </div>

        {/* Layout, Drawer & Enter World Button */}
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={() => setAppMode('world')}
            className="flex items-center gap-1.5 rounded-lg bg-emerald-600 px-3 py-1.5 text-xs font-bold tracking-wide text-white shadow-sm transition-colors hover:bg-emerald-500"
          >
            <Compass className="h-3.5 w-3.5" />
            ENTER WORLD
          </button>

          <div className="flex rounded-lg border border-slate-800 bg-slate-900 p-0.5">
            <button
              type="button"
              onClick={() => setViewMode('split')}
              className={`flex items-center gap-1 rounded-md px-2 py-1 text-xs font-medium transition-colors ${
                viewMode === 'split'
                  ? 'bg-slate-800 text-white'
                  : 'text-slate-400 hover:text-slate-200'
              }`}
              title="Split Gallery + 3D Preview"
            >
              <PanelLeft className="h-3.5 w-3.5" />
              <span className="hidden md:inline">Split</span>
            </button>
            <button
              type="button"
              onClick={() => setViewMode('gallery')}
              className={`flex items-center gap-1 rounded-md px-2 py-1 text-xs font-medium transition-colors ${
                viewMode === 'gallery'
                  ? 'bg-slate-800 text-white'
                  : 'text-slate-400 hover:text-slate-200'
              }`}
              title="Full Asset Gallery Grid"
            >
              <LayoutGrid className="h-3.5 w-3.5" />
              <span className="hidden md:inline">Gallery</span>
            </button>
            <button
              type="button"
              onClick={() => setViewMode('stage')}
              className={`flex items-center gap-1 rounded-md px-2 py-1 text-xs font-medium transition-colors ${
                viewMode === 'stage'
                  ? 'bg-slate-800 text-white'
                  : 'text-slate-400 hover:text-slate-200'
              }`}
              title="Maximize 3D Preview"
            >
              <Maximize2 className="h-3.5 w-3.5" />
              <span className="hidden md:inline">3D View</span>
            </button>
          </div>

          {showViewportPane && (
            <button
              type="button"
              onClick={() => setInspectorOpen((prev) => !prev)}
              className={`flex items-center gap-1.5 rounded-lg border px-2.5 py-1 text-xs font-medium transition-colors ${
                inspectorOpen
                  ? 'border-emerald-600/60 bg-emerald-950/60 text-emerald-300'
                  : 'border-slate-800 bg-slate-900 text-slate-300 hover:bg-slate-800'
              }`}
              title="Toggle Inspector Panel (I)"
            >
              <PanelRight className="h-3.5 w-3.5" />
              <span className="hidden sm:inline">Inspector</span>
            </button>
          )}
        </div>
      </header>

      {/* Main Split Workspace (no floating text boxes covering the 3D view) */}
      <div className="flex min-h-0 flex-1 overflow-hidden">
        {/* Left Gallery Pane */}
        {showGalleryPane && (
          <div
            className={
              viewMode === 'gallery'
                ? 'h-full w-full'
                : 'h-full w-72 shrink-0 border-r border-slate-800 md:w-80 lg:w-96'
            }
          >
            <AssetGallery
              registry={assetRegistry}
              selectedAssetId={selectedAsset.id}
              columns={viewMode === 'gallery' ? 4 : 2}
              onSelectAsset={handleSelectAsset}
            />
          </div>
        )}

        {/* Center Unobstructed 3D Preview Stage + Bottom Control Bar */}
        {showViewportPane && (
          <div className="flex min-w-0 flex-1 flex-col overflow-hidden">
            <div className="min-h-0 flex-1">
              <ModelViewport
                asset={selectedAsset}
                showGrid={showGrid}
                autoRotate={autoRotate}
                animPlaying={animPlaying}
                activeAnimIndex={activeAnimIndex}
                cameraPreset={cameraPreset}
                presetTrigger={presetTrigger}
                reloadTrigger={reloadTrigger}
                loadingProgressPercent={
                  report.status === 'loading' ? report.progressPercent : null
                }
                onReportChange={setReport}
              />
            </div>

            {/* Bottom Control Strip (below canvas, never covering the 3D model) */}
            <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-t border-slate-800 bg-slate-950 px-3 py-2">
              <div className="flex items-center gap-2 text-xs">
                <span className="font-semibold text-slate-100">
                  {selectedAsset.name}
                </span>
                <span className="hidden text-slate-500 sm:inline">•</span>
                <span className="hidden text-[11px] text-slate-400 sm:inline">
                  {report.status === 'loading'
                    ? `Loading ${report.progressPercent}%`
                    : `${report.triangleCount.toLocaleString()} tris`}
                </span>
              </div>

              <div className="flex flex-wrap items-center gap-1.5">
                {PRESETS.map((preset) => (
                  <button
                    key={preset.id}
                    type="button"
                    onClick={() => handleSelectPreset(preset.id)}
                    className={`rounded-md px-2 py-1 text-[11px] font-medium transition-colors ${
                      cameraPreset === preset.id
                        ? 'bg-emerald-600 text-white'
                        : 'bg-slate-900 text-slate-300 hover:bg-slate-800 hover:text-white'
                    }`}
                  >
                    {preset.label}
                  </button>
                ))}

                <div className="mx-1 h-4 w-px bg-slate-800" />

                <button
                  type="button"
                  onClick={() => setShowGrid((prev) => !prev)}
                  className={`flex items-center gap-1 rounded-md px-2 py-1 text-[11px] font-medium transition-colors ${
                    showGrid
                      ? 'bg-slate-800 text-emerald-300'
                      : 'bg-slate-900 text-slate-400 hover:bg-slate-800 hover:text-slate-200'
                  }`}
                >
                  <Grid3X3 className="h-3 w-3" />
                  Grid
                </button>

                <button
                  type="button"
                  onClick={() => setAutoRotate((prev) => !prev)}
                  className={`flex items-center gap-1 rounded-md px-2 py-1 text-[11px] font-medium transition-colors ${
                    autoRotate
                      ? 'bg-slate-800 text-emerald-300'
                      : 'bg-slate-900 text-slate-400 hover:bg-slate-800 hover:text-slate-200'
                  }`}
                >
                  <RotateCw className="h-3 w-3" />
                  Orbit
                </button>

                {report.animations.length > 0 && (
                  <button
                    type="button"
                    onClick={() => setAnimPlaying((prev) => !prev)}
                    className={`flex items-center gap-1 rounded-md px-2 py-1 text-[11px] font-medium transition-colors ${
                      animPlaying
                        ? 'bg-indigo-600 text-white'
                        : 'bg-slate-900 text-slate-300 hover:bg-slate-800'
                    }`}
                  >
                    {animPlaying ? (
                      <>
                        <Pause className="h-3 w-3" /> Pause Anim
                      </>
                    ) : (
                      <>
                        <Play className="h-3 w-3" /> Play Anim
                      </>
                    )}
                  </button>
                )}

                <button
                  type="button"
                  onClick={handleReload}
                  className="flex items-center gap-1 rounded-md bg-slate-900 px-2 py-1 text-[11px] font-medium text-slate-300 hover:bg-slate-800 hover:text-white"
                  title="Force reload without cache"
                >
                  <RefreshCw className="h-3 w-3" />
                  Re-verify
                </button>
              </div>
            </div>
          </div>
        )}

        {/* Right Collapsible Inspector Drawer */}
        {showViewportPane && inspectorOpen && (
          <div className="h-full w-72 shrink-0 lg:w-80">
            <InspectorPanel
              asset={selectedAsset}
              report={report}
              animPlaying={animPlaying}
              activeAnimIndex={activeAnimIndex}
              onToggleAnimPlay={() => setAnimPlaying((prev) => !prev)}
              onSelectAnimIndex={setActiveAnimIndex}
              onClose={() => setInspectorOpen(false)}
            />
          </div>
        )}
      </div>

      {exitPromptVisible && (
        <div className="pointer-events-none fixed bottom-5 left-1/2 z-50 -translate-x-1/2 rounded-lg border border-slate-700 bg-slate-900/95 px-4 py-2 text-xs font-medium text-slate-200 shadow-xl">
          Press Back again to exit
        </div>
      )}
    </div>
  );
}

export default App;
