import { useMemo, useState } from 'react';
import { AlertTriangle, Search, X } from 'lucide-react';
import { AssetCard } from './AssetCard';
import type {
  AssetCategory,
  AssetRegistryEntry,
  AssetRegistrySummary,
} from '../types/assetReport';

export type CategoryFilter = 'all' | AssetCategory | 'broken';

interface AssetGalleryProps {
  registry: AssetRegistrySummary;
  selectedAssetId: string;
  columns?: 2 | 3 | 4;
  onSelectAsset: (asset: AssetRegistryEntry) => void;
}

export function AssetGallery({
  registry,
  selectedAssetId,
  columns = 2,
  onSelectAsset,
}: AssetGalleryProps) {
  const [search, setSearch] = useState('');
  const [category, setCategory] = useState<CategoryFilter>('all');

  const filterTabs: Array<{
    id: CategoryFilter;
    label: string;
    count: number;
  }> = useMemo(
    () => [
      { id: 'all', label: 'All', count: registry.totalModels },
      { id: 'trees', label: 'Trees', count: registry.categoryCounts.trees },
      { id: 'bushes', label: 'Bushes', count: registry.categoryCounts.bushes },
      {
        id: 'flowers',
        label: 'Flowers',
        count: registry.categoryCounts.flowers,
      },
      { id: 'grass', label: 'Grass', count: registry.categoryCounts.grass },
      {
        id: 'other-vegetation',
        label: 'Other Veg',
        count: registry.categoryCounts['other-vegetation'],
      },
      { id: 'rocks', label: 'Rocks & Paths', count: registry.categoryCounts.rocks },
      ...(registry.brokenModels > 0
        ? [
            {
              id: 'broken' as const,
              label: 'Broken',
              count: registry.brokenModels,
            },
          ]
        : []),
    ],
    [registry],
  );

  const filteredAssets = useMemo(() => {
    const query = search.trim().toLowerCase();
    return registry.entries.filter((entry) => {
      if (category === 'broken') {
        if (!entry.hasBrokenDependencies) return false;
      } else if (category !== 'all' && entry.category !== category) {
        return false;
      }
      if (!query) return true;
      return (
        entry.name.toLowerCase().includes(query) ||
        entry.displayName.toLowerCase().includes(query) ||
        entry.materialNames.some((m) => m.toLowerCase().includes(query))
      );
    });
  }, [registry.entries, category, search]);

  const gridColsClass =
    columns === 4
      ? 'grid-cols-2 sm:grid-cols-3 md:grid-cols-4 xl:grid-cols-5'
      : columns === 3
        ? 'grid-cols-2 lg:grid-cols-3'
        : 'grid-cols-2';

  return (
    <div className="flex h-full flex-col bg-slate-950 text-slate-100">
      {/* Search & Category Filters */}
      <div className="shrink-0 space-y-2.5 border-b border-slate-800 p-3">
        <div className="relative">
          <Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-slate-400" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder={`Search ${registry.totalModels} models by name or material...`}
            className="w-full rounded-lg border border-slate-800 bg-slate-900 py-1.5 pl-8 pr-8 text-xs text-slate-100 placeholder:text-slate-500 focus:border-emerald-500 focus:outline-none"
          />
          {search && (
            <button
              type="button"
              onClick={() => setSearch('')}
              className="absolute right-2 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-200"
              aria-label="Clear search"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          )}
        </div>

        <div className="flex flex-wrap gap-1.5">
          {filterTabs.map((tab) => {
            const active = category === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => setCategory(tab.id)}
                className={`flex items-center gap-1 rounded-md px-2 py-1 text-[11px] font-medium transition-colors ${
                  active
                    ? tab.id === 'broken'
                      ? 'bg-rose-600 text-white'
                      : 'bg-emerald-600 text-white'
                    : 'bg-slate-900 text-slate-300 hover:bg-slate-800 hover:text-white'
                }`}
              >
                {tab.id === 'broken' && (
                  <AlertTriangle className="h-3 w-3" />
                )}
                <span>{tab.label}</span>
                <span
                  className={`font-mono text-[10px] ${
                    active ? 'text-white/85' : 'text-slate-500'
                  }`}
                >
                  {tab.count}
                </span>
              </button>
            );
          })}
        </div>
      </div>

      {/* Scrollable Grid */}
      <div className="min-h-0 flex-1 overflow-y-auto p-3">
        {filteredAssets.length === 0 ? (
          <div className="flex h-40 flex-col items-center justify-center rounded-xl border border-dashed border-slate-800 text-center text-xs text-slate-500">
            <p>No models match the current filter.</p>
          </div>
        ) : (
          <div className={`grid gap-2.5 ${gridColsClass}`}>
            {filteredAssets.map((asset) => (
              <AssetCard
                key={asset.id}
                asset={asset}
                selected={asset.id === selectedAssetId}
                onSelect={onSelectAsset}
              />
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
