import { useEffect, useRef, useState } from 'react';
import { AlertTriangle, Box, Film, Loader2 } from 'lucide-react';
import { thumbnailService } from '../services/thumbnailService';
import type { AssetCategory, AssetRegistryEntry } from '../types/assetReport';

interface AssetCardProps {
  asset: AssetRegistryEntry;
  selected: boolean;
  onSelect: (asset: AssetRegistryEntry) => void;
}

const CATEGORY_LABELS: Record<AssetCategory, string> = {
  trees: 'Tree',
  bushes: 'Bush',
  flowers: 'Flower',
  grass: 'Grass',
  'other-vegetation': 'Vegetation',
  rocks: 'Rock / Path',
};

export function AssetCard({ asset, selected, onSelect }: AssetCardProps) {
  const cardRef = useRef<HTMLButtonElement | null>(null);
  const [thumbUrl, setThumbUrl] = useState<string | null>(
    () => thumbnailService.getCached(asset.url) ?? null,
  );
  const [thumbError, setThumbError] = useState(false);
  const [visible, setVisible] = useState(false);

  useEffect(() => {
    const el = cardRef.current;
    if (!el || thumbUrl) return;

    const observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (entry.isIntersecting) {
            setVisible(true);
            observer.disconnect();
            break;
          }
        }
      },
      { rootMargin: '140px' },
    );
    observer.observe(el);

    return () => observer.disconnect();
  }, [thumbUrl]);

  useEffect(() => {
    if (!visible || thumbUrl || asset.hasBrokenDependencies) return;
    let active = true;

    thumbnailService
      .requestThumbnail(asset.url)
      .then((dataUrl) => {
        if (active) setThumbUrl(dataUrl);
      })
      .catch(() => {
        if (active) setThumbError(true);
      });

    return () => {
      active = false;
    };
  }, [visible, thumbUrl, asset.url, asset.hasBrokenDependencies]);

  return (
    <button
      ref={cardRef}
      type="button"
      onClick={() => onSelect(asset)}
      className={`group flex flex-col overflow-hidden rounded-xl border text-left transition-all ${
        selected
          ? 'border-emerald-500 bg-slate-800/90 ring-1 ring-emerald-500/60'
          : 'border-slate-800 bg-slate-900/80 hover:border-slate-700 hover:bg-slate-800/70'
      }`}
    >
      {/* 3D Preview Area */}
      <div className="relative aspect-[4/3] w-full overflow-hidden bg-slate-800/90">
        {thumbUrl ? (
          <img
            src={thumbUrl}
            alt={asset.name}
            className="h-full w-full object-cover transition-transform duration-200 group-hover:scale-105"
            loading="lazy"
          />
        ) : asset.hasBrokenDependencies || thumbError ? (
          <div className="flex h-full w-full flex-col items-center justify-center gap-1.5 bg-rose-950/30 p-2 text-rose-300">
            <AlertTriangle className="h-5 w-5" />
            <span className="text-[10px] font-medium">Missing Asset</span>
          </div>
        ) : (
          <div className="flex h-full w-full flex-col items-center justify-center gap-1.5 text-slate-500">
            {visible ? (
              <Loader2 className="h-4 w-4 animate-spin text-emerald-400/80" />
            ) : (
              <Box className="h-4 w-4" />
            )}
            <span className="text-[10px]">
              {visible ? 'Rendering preview...' : 'Queued'}
            </span>
          </div>
        )}

        {/* Corner Badges */}
        <div className="absolute left-2 top-2 flex items-center gap-1">
          <span className="rounded bg-slate-950/85 px-1.5 py-0.5 text-[10px] font-medium text-slate-200">
            {CATEGORY_LABELS[asset.category]}
          </span>
        </div>

        <div className="absolute right-2 top-2 flex items-center gap-1">
          {asset.animationCount > 0 && (
            <span
              className="flex items-center gap-0.5 rounded bg-indigo-950/90 px-1.5 py-0.5 text-[10px] font-medium text-indigo-300"
              title={`${asset.animationCount} embedded animation(s)`}
            >
              <Film className="h-2.5 w-2.5" />
              {asset.animationCount}
            </span>
          )}
          {asset.hasBrokenDependencies && (
            <span className="rounded bg-rose-950/95 px-1.5 py-0.5 text-[10px] font-medium text-rose-300">
              Broken
            </span>
          )}
        </div>
      </div>

      {/* Card Label Footer */}
      <div className="flex flex-col gap-0.5 px-2.5 py-2">
        <span
          className={`truncate text-xs font-semibold ${
            selected ? 'text-emerald-300' : 'text-slate-100'
          }`}
          title={asset.name}
        >
          {asset.name}
        </span>
        <div className="flex items-center justify-between text-[10px] text-slate-400">
          <span className="uppercase">{asset.format}</span>
          <span className="font-mono">
            {(asset.totalSizeBytes / 1024).toFixed(0)} KB
          </span>
        </div>
      </div>
    </button>
  );
}
