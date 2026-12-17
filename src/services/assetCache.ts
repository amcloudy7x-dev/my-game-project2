import * as THREE from 'three';
import { GLTFLoader, type GLTF } from 'three/addons/loaders/GLTFLoader.js';
import { clone as cloneSkeleton } from 'three/addons/utils/SkeletonUtils.js';

THREE.Cache.enabled = false;

export interface CachedGltfEntry {
  url: string;
  gltf: GLTF;
  bytesLoaded: number;
  bytesTotal: number;
  loadedAt: number;
  usedTextureKeys: Set<string>;
  owners: Set<string>;
}

interface SharedTextureEntry {
  key: string;
  url: string;
  texture: THREE.Texture;
  refCount: number;
}

export interface CacheStats {
  cachedModels: number;
  retainedModels: number;
  orphanedModels: number;
  sharedTextureCount: number;
  totalTextureRefs: number;
  lruEvictionPaused: boolean;
  sharedTextures: Array<{ key: string; url: string; refCount: number }>;
}

export const MAX_CACHED_MODELS = 12;

const gltfLruCache = new Map<string, CachedGltfEntry>();
const orphanedEntries = new Set<CachedGltfEntry>();
const sharedTextureRegistry = new Map<string, SharedTextureEntry>();
const inFlightLoads = new Map<string, Promise<CachedGltfEntry>>();
const cacheHoldOwners = new Set<string>();
const releasedOwnerTokens = new Set<string>();

function normalizeTexturePath(url: string): string {
  if (url.toLowerCase().startsWith('/assets/nature/')) {
    return `/assets/Nature/${url.slice('/assets/nature/'.length)}`;
  }
  return url;
}

function resolveAssetUri(baseUrl: string, relativeUri: string): string {
  if (relativeUri.startsWith('data:') || relativeUri.startsWith('blob:')) {
    return relativeUri;
  }
  try {
    const origin =
      typeof window !== 'undefined' &&
      window.location?.origin &&
      window.location.origin !== 'null'
        ? window.location.origin
        : 'http://local.invalid';
    const resolved = new URL(relativeUri, new URL(baseUrl, origin));
    return normalizeTexturePath(resolved.pathname);
  } catch {
    const slash = baseUrl.lastIndexOf('/');
    const dir = slash >= 0 ? baseUrl.slice(0, slash + 1) : '/';
    return normalizeTexturePath(`${dir}${relativeUri}`);
  }
}

function getTextureDimensions(tex: THREE.Texture): { width: number; height: number } {
  const img = tex.image as
    | {
        naturalWidth?: number;
        naturalHeight?: number;
        width?: number;
        height?: number;
      }
    | null
    | undefined;
  if (!img) return { width: 0, height: 0 };
  const width =
    typeof img.naturalWidth === 'number' ? img.naturalWidth : (img.width ?? 0);
  const height =
    typeof img.naturalHeight === 'number' ? img.naturalHeight : (img.height ?? 0);
  return { width, height };
}

function resolveTextureSourceUrl(
  gltf: GLTF,
  modelUrl: string,
  tex: THREE.Texture,
  slotName: string,
): string {
  const parser = gltf.parser as
    | {
        associations?: Map<
          object,
          { textures?: number; materials?: number; meshes?: number }
        >;
        json?: {
          textures?: Array<{ source?: number; name?: string }>;
          images?: Array<{ uri?: string; bufferView?: number; name?: string }>;
        };
      }
    | undefined;

  const assoc = parser?.associations?.get(tex);
  if (assoc && typeof assoc.textures === 'number') {
    const texDef = parser?.json?.textures?.[assoc.textures];
    const sourceIdx = texDef?.source;
    if (typeof sourceIdx === 'number') {
      const imageDef = parser?.json?.images?.[sourceIdx];
      if (imageDef?.uri) {
        return resolveAssetUri(modelUrl, imageDef.uri);
      }
      if (typeof imageDef?.bufferView === 'number') {
        return `${normalizeTexturePath(modelUrl)}#bufferView:${imageDef.bufferView}`;
      }
    }
  }

  const img = tex.image as { currentSrc?: string; src?: string } | undefined;
  const imgSrc = img?.currentSrc || img?.src;
  if (imgSrc && typeof imgSrc === 'string' && !imgSrc.startsWith('blob:')) {
    return resolveAssetUri(modelUrl, imgSrc);
  }

  if (tex.name) {
    return resolveAssetUri(modelUrl, tex.name);
  }

  return `${normalizeTexturePath(modelUrl)}#slot:${slotName}`;
}

function buildSharedTextureKey(resolvedUrl: string, tex: THREE.Texture): string {
  return [
    resolvedUrl,
    `cs=${tex.colorSpace}`,
    `ws=${tex.wrapS}`,
    `wt=${tex.wrapT}`,
    `mag=${tex.magFilter}`,
    `min=${tex.minFilter}`,
    `flipY=${tex.flipY ? 1 : 0}`,
    `gm=${tex.generateMipmaps ? 1 : 0}`,
    `ch=${tex.channel}`,
    `off=${tex.offset.x},${tex.offset.y}`,
    `rep=${tex.repeat.x},${tex.repeat.y}`,
    `rot=${tex.rotation}`,
    `ctr=${tex.center.x},${tex.center.y}`,
  ].join('|');
}

function deduplicateAndRegisterGltfTextures(
  gltf: GLTF,
  modelUrl: string,
): Set<string> {
  const usedKeys = new Set<string>();
  const duplicateTexturesToDispose = new Set<THREE.Texture>();
  const discovered: Array<{
    record: Record<string, unknown>;
    slotName: string;
    tex: THREE.Texture;
  }> = [];

  gltf.scene.traverse((obj) => {
    if (!(obj instanceof THREE.Mesh)) return;
    const mats = Array.isArray(obj.material) ? obj.material : [obj.material];

    for (const mat of mats) {
      if (!mat) continue;
      const record = mat as unknown as Record<string, unknown>;

      for (const [slotName, val] of Object.entries(record)) {
        if (!(val instanceof THREE.Texture)) continue;

        const { width, height } = getTextureDimensions(val);
        if (width <= 0 || height <= 0) {
          throw new Error(
            `Texture "${val.name || slotName}" in ${modelUrl} failed to decode or has invalid dimensions (${width}x${height}).`,
          );
        }

        discovered.push({ record, slotName, tex: val });
      }
    }
  });

  for (const { record, slotName, tex } of discovered) {
    const resolvedUrl = resolveTextureSourceUrl(
      gltf,
      modelUrl,
      tex,
      slotName,
    );
    const key = buildSharedTextureKey(resolvedUrl, tex);
    const existing = sharedTextureRegistry.get(key);

    if (existing) {
      if (existing.texture !== tex) {
        record[slotName] = existing.texture;
        duplicateTexturesToDispose.add(tex);
      }
      usedKeys.add(key);
    } else {
      sharedTextureRegistry.set(key, {
        key,
        url: resolvedUrl,
        texture: tex,
        refCount: 0,
      });
      usedKeys.add(key);
    }
  }

  for (const key of usedKeys) {
    const shared = sharedTextureRegistry.get(key);
    if (shared) {
      shared.refCount += 1;
    }
  }

  for (const dup of duplicateTexturesToDispose) {
    dup.dispose();
  }

  return usedKeys;
}

function disposeGltfEntry(entry: CachedGltfEntry): void {
  const disposedGeometries = new Set<THREE.BufferGeometry>();
  const disposedMaterials = new Set<THREE.Material>();

  entry.gltf.scene.traverse((obj) => {
    if (obj instanceof THREE.Mesh) {
      if (obj.geometry && !disposedGeometries.has(obj.geometry)) {
        disposedGeometries.add(obj.geometry);
        obj.geometry.dispose();
      }
      const mats = Array.isArray(obj.material)
        ? obj.material
        : [obj.material];
      for (const mat of mats) {
        if (!mat || disposedMaterials.has(mat)) continue;
        disposedMaterials.add(mat);
        mat.dispose();
      }
    }
  });

  for (const key of entry.usedTextureKeys) {
    const shared = sharedTextureRegistry.get(key);
    if (!shared) continue;
    shared.refCount = Math.max(0, shared.refCount - 1);
    if (shared.refCount === 0) {
      shared.texture.dispose();
      sharedTextureRegistry.delete(key);
    }
  }
  entry.usedTextureKeys.clear();
}

function pruneLruCache(): void {
  if (cacheHoldOwners.size > 0) return;

  while (gltfLruCache.size > MAX_CACHED_MODELS) {
    let evictKey: string | null = null;
    for (const [key, candidate] of gltfLruCache.entries()) {
      if (candidate.owners.size === 0) {
        evictKey = key;
        break;
      }
    }
    if (!evictKey) break;

    const evicted = gltfLruCache.get(evictKey);
    gltfLruCache.delete(evictKey);
    if (evicted) {
      disposeGltfEntry(evicted);
    }
  }
}

function touchCache(url: string, entry: CachedGltfEntry): void {
  gltfLruCache.delete(url);
  gltfLruCache.set(url, entry);
  pruneLruCache();
}

export function beginCacheHold(ownerId: string): void {
  releasedOwnerTokens.delete(ownerId);
  cacheHoldOwners.add(ownerId);
}

export function releaseCacheOwner(ownerId: string): void {
  if (inFlightLoads.size > 0) {
    releasedOwnerTokens.add(ownerId);
  }
  cacheHoldOwners.delete(ownerId);

  for (const entry of gltfLruCache.values()) {
    entry.owners.delete(ownerId);
  }

  for (const orphan of Array.from(orphanedEntries)) {
    orphan.owners.delete(ownerId);
    if (orphan.owners.size === 0) {
      orphanedEntries.delete(orphan);
      disposeGltfEntry(orphan);
    }
  }

  pruneLruCache();
}

export function getCacheStats(): CacheStats {
  let retainedModels = 0;
  for (const entry of gltfLruCache.values()) {
    if (entry.owners.size > 0) retainedModels += 1;
  }

  let totalTextureRefs = 0;
  const sharedTextures: Array<{ key: string; url: string; refCount: number }> =
    [];
  for (const tex of sharedTextureRegistry.values()) {
    totalTextureRefs += tex.refCount;
    sharedTextures.push({
      key: tex.key,
      url: tex.url,
      refCount: tex.refCount,
    });
  }

  return {
    cachedModels: gltfLruCache.size,
    retainedModels,
    orphanedModels: orphanedEntries.size,
    sharedTextureCount: sharedTextureRegistry.size,
    totalTextureRefs,
    lruEvictionPaused: cacheHoldOwners.size > 0,
    sharedTextures,
  };
}

export function getCachedGltf(url: string, ownerId?: string): CachedGltfEntry | undefined {
  const hit = gltfLruCache.get(url);
  if (hit) {
    if (ownerId && !releasedOwnerTokens.has(ownerId)) {
      hit.owners.add(ownerId);
    }
    touchCache(url, hit);
  }
  return hit;
}

export function cloneGltfScene(gltf: GLTF): THREE.Object3D {
  return cloneSkeleton(gltf.scene);
}

export interface LoadCallbacks {
  onStart?: (url: string, loaded: number, total: number) => void;
  onManagerProgress?: (url: string, loaded: number, total: number) => void;
  onManagerError?: (url: string) => void;
  onProgress?: (event: ProgressEvent<EventTarget>) => void;
}

export interface LoadGltfOptions {
  bypassCache?: boolean;
  ownerId?: string;
}

export function loadGltfWithCache(
  url: string,
  callbacks?: LoadCallbacks,
  bypassCacheOrOptions: boolean | LoadGltfOptions = false,
): Promise<{ entry: CachedGltfEntry; fromCache: boolean }> {
  const opts: LoadGltfOptions =
    typeof bypassCacheOrOptions === 'boolean'
      ? { bypassCache: bypassCacheOrOptions }
      : bypassCacheOrOptions;

  const bypassCache = Boolean(opts.bypassCache);
  const ownerId = opts.ownerId;

  if (ownerId) {
    releasedOwnerTokens.delete(ownerId);
  }

  if (!bypassCache) {
    const cached = getCachedGltf(url, ownerId);
    if (cached) {
      return Promise.resolve({ entry: cached, fromCache: true });
    }
  } else {
    const old = gltfLruCache.get(url);
    if (old) {
      gltfLruCache.delete(url);
      if (ownerId) old.owners.delete(ownerId);
      if (old.owners.size === 0) {
        disposeGltfEntry(old);
      } else {
        orphanedEntries.add(old);
      }
    }
  }

  const existingPromise = !bypassCache ? inFlightLoads.get(url) : undefined;
  if (existingPromise) {
    return existingPromise.then((entry) => {
      if (ownerId && !releasedOwnerTokens.has(ownerId)) {
        entry.owners.add(ownerId);
      }
      return { entry, fromCache: true };
    });
  }

  const manager = new THREE.LoadingManager();
  const managerErrors: string[] = [];

  if (callbacks?.onStart) {
    manager.onStart = callbacks.onStart;
  }
  if (callbacks?.onManagerProgress) {
    manager.onProgress = callbacks.onManagerProgress;
  }
  manager.onError = (failedUrl) => {
    managerErrors.push(failedUrl);
    callbacks?.onManagerError?.(failedUrl);
  };

  const loader = new GLTFLoader(manager);
  let bytesLoaded = 0;
  let bytesTotal = 0;

  const promise = new Promise<CachedGltfEntry>((resolve, reject) => {
    loader.load(
      url,
      (gltf) => {
        if (managerErrors.length > 0) {
          reject(
            new Error(
              `Dependency load failed for ${url}: ${managerErrors.join(', ')}`,
            ),
          );
          return;
        }

        try {
          const usedTextureKeys = deduplicateAndRegisterGltfTextures(gltf, url);
          const entry: CachedGltfEntry = {
            url,
            gltf,
            bytesLoaded,
            bytesTotal,
            loadedAt: Date.now(),
            usedTextureKeys,
            owners: new Set<string>(),
          };
          if (ownerId && !releasedOwnerTokens.has(ownerId)) {
            entry.owners.add(ownerId);
          }
          touchCache(url, entry);
          resolve(entry);
        } catch (err) {
          reject(err);
        }
      },
      (evt) => {
        bytesLoaded = evt.loaded;
        bytesTotal = evt.total;
        callbacks?.onProgress?.(evt);
      },
      (err) => {
        reject(err);
      },
    );
  }).finally(() => {
    inFlightLoads.delete(url);
    if (inFlightLoads.size === 0) {
      releasedOwnerTokens.clear();
    }
  });

  inFlightLoads.set(url, promise);
  return promise.then((entry) => ({ entry, fromCache: false }));
}
