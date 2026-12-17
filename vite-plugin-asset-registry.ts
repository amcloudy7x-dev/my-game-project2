import fs from 'node:fs';
import path from 'node:path';
import type { Plugin, ViteDevServer } from 'vite';
import type {
  AssetCategory,
  AssetRegistryEntry,
  AssetRegistrySummary,
  RegistryDependency,
} from './src/types/assetReport';

const VIRTUAL_MODULE_ID = 'virtual:asset-registry';
const RESOLVED_VIRTUAL_ID = '\0' + VIRTUAL_MODULE_ID;

interface RawGltfJson {
  asset?: { version?: string; generator?: string };
  buffers?: Array<{ uri?: string; byteLength?: number }>;
  images?: Array<{ uri?: string; name?: string }>;
  materials?: Array<{ name?: string }>;
  meshes?: Array<{ name?: string }>;
  animations?: Array<{ name?: string }>;
  accessors?: Array<{ type?: string; min?: number[]; max?: number[] }>;
}

function classifyAssetCategory(fileName: string): AssetCategory {
  const lower = fileName.toLowerCase();
  if (lower.startsWith('bush')) return 'bushes';
  if (lower.startsWith('flower') || lower.startsWith('petal')) return 'flowers';
  if (lower.startsWith('grass')) return 'grass';
  if (
    lower.includes('tree') ||
    lower.startsWith('pine')
  ) {
    return 'trees';
  }
  if (
    lower.startsWith('rock') ||
    lower.startsWith('pebble')
  ) {
    return 'rocks';
  }
  return 'other-vegetation';
}

function formatDisplayName(baseName: string): string {
  return baseName.replace(/_/g, ' ');
}

function parseGlbJson(filePath: string): RawGltfJson {
  const buf = fs.readFileSync(filePath);
  if (buf.length < 20) {
    throw new Error('GLB file is truncated (< 20 bytes)');
  }
  const magic = buf.readUInt32LE(0);
  if (magic !== 0x46546c67) {
    throw new Error('Invalid GLB magic header');
  }
  const chunk0Length = buf.readUInt32LE(12);
  const chunk0Type = buf.readUInt32LE(16);
  if (chunk0Type !== 0x4e4f534a) {
    throw new Error('GLB first chunk is not JSON');
  }
  const jsonText = buf.subarray(20, 20 + chunk0Length).toString('utf8');
  return JSON.parse(jsonText) as RawGltfJson;
}

function findNatureRoot(publicDir: string): string {
  const assetsDir = path.join(publicDir, 'assets');
  if (!fs.existsSync(assetsDir)) return assetsDir;
  const entries = fs.readdirSync(assetsDir, { withFileTypes: true });
  const natureEntry = entries.find(
    (entry) => entry.isDirectory() && entry.name.toLowerCase() === 'nature',
  );
  return natureEntry ? path.join(assetsDir, natureEntry.name) : assetsDir;
}

function walkModelsRecursive(dir: string, out: string[] = []): string[] {
  if (!fs.existsSync(dir)) return out;
  const entries = fs.readdirSync(dir, { withFileTypes: true });
  for (const entry of entries) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      walkModelsRecursive(full, out);
    } else if (entry.isFile() && /\.(gltf|glb)$/i.test(entry.name)) {
      out.push(full);
    }
  }
  return out;
}

function buildAssetRegistry(rootDir: string): AssetRegistrySummary {
  const publicDir = path.join(rootDir, 'public');
  const scanDir = findNatureRoot(publicDir);
  const modelFiles = walkModelsRecursive(scanDir).sort((a, b) =>
    a.localeCompare(b),
  );

  const categoryCounts: Record<AssetCategory, number> = {
    trees: 0,
    bushes: 0,
    flowers: 0,
    grass: 0,
    'other-vegetation': 0,
    rocks: 0,
  };

  const entries: AssetRegistryEntry[] = [];
  let brokenModels = 0;

  for (const absPath of modelFiles) {
    const ext = path.extname(absPath).toLowerCase();
    const format: 'gltf' | 'glb' = ext === '.glb' ? 'glb' : 'gltf';
    const fileName = path.basename(absPath);
    const baseName = fileName.slice(0, -ext.length);
    const relFromPublic = path
      .relative(publicDir, absPath)
      .split(path.sep)
      .join('/');
    const url = `/${relFromPublic}`;
    const relativePath = `public/${relFromPublic}`;
    const modelDir = path.dirname(absPath);
    const fileSizeBytes = fs.statSync(absPath).size;
    const category = classifyAssetCategory(baseName);
    categoryCounts[category] += 1;

    let rawJson: RawGltfJson | null = null;
    let parseError: string | undefined;

    try {
      rawJson =
        format === 'glb'
          ? parseGlbJson(absPath)
          : (JSON.parse(fs.readFileSync(absPath, 'utf8')) as RawGltfJson);
    } catch (err) {
      parseError = err instanceof Error ? err.message : 'Failed to parse model';
    }

    const dependencies: RegistryDependency[] = [];
    const missingDependencies: string[] = [];
    let totalDepBytes = 0;

    const addDependency = (uri: string, kind: 'buffer' | 'texture') => {
      if (uri.startsWith('data:')) return;
      const decodedUri = decodeURIComponent(uri);
      const depAbs = path.resolve(modelDir, decodedUri);
      const depRel = path
        .relative(publicDir, depAbs)
        .split(path.sep)
        .join('/');
      const resolvedUrl = `/${depRel}`;
      const exists = fs.existsSync(depAbs) && fs.statSync(depAbs).isFile();
      const sizeBytes = exists ? fs.statSync(depAbs).size : 0;
      totalDepBytes += sizeBytes;
      if (!exists) {
        missingDependencies.push(uri);
      }
      if (!dependencies.some((d) => d.resolvedUrl === resolvedUrl)) {
        dependencies.push({
          uri,
          resolvedUrl,
          kind,
          exists,
          sizeBytes,
        });
      }
    };

    if (rawJson) {
      for (const buffer of rawJson.buffers ?? []) {
        if (buffer.uri) addDependency(buffer.uri, 'buffer');
      }
      for (const image of rawJson.images ?? []) {
        if (image.uri) addDependency(image.uri, 'texture');
      }
    }

    // Estimate bounds from VEC3 accessors with min/max
    let estimatedBounds: AssetRegistryEntry['estimatedBounds'] = null;
    const vec3Accessors = (rawJson?.accessors ?? []).filter(
      (a) =>
        a.type === 'VEC3' &&
        Array.isArray(a.min) &&
        Array.isArray(a.max) &&
        a.min.length === 3 &&
        a.max.length === 3,
    );
    if (vec3Accessors.length > 0) {
      let minX = Infinity,
        minY = Infinity,
        minZ = Infinity;
      let maxX = -Infinity,
        maxY = -Infinity,
        maxZ = -Infinity;
      for (const acc of vec3Accessors) {
        minX = Math.min(minX, acc.min![0]);
        minY = Math.min(minY, acc.min![1]);
        minZ = Math.min(minZ, acc.min![2]);
        maxX = Math.max(maxX, acc.max![0]);
        maxY = Math.max(maxY, acc.max![1]);
        maxZ = Math.max(maxZ, acc.max![2]);
      }
      if (Number.isFinite(minX) && Number.isFinite(maxX)) {
        estimatedBounds = {
          width: Number((maxX - minX).toFixed(2)),
          height: Number((maxY - minY).toFixed(2)),
          depth: Number((maxZ - minZ).toFixed(2)),
        };
      }
    }

    const hasBrokenDependencies =
      Boolean(parseError) || missingDependencies.length > 0;
    if (hasBrokenDependencies) {
      brokenModels += 1;
    }

    entries.push({
      id: relFromPublic.replace(/\.(gltf|glb)$/i, ''),
      name: baseName,
      displayName: formatDisplayName(baseName),
      fileName,
      format,
      url,
      relativePath,
      category,
      fileSizeBytes,
      totalSizeBytes: fileSizeBytes + totalDepBytes,
      meshCount: rawJson?.meshes?.length ?? 0,
      materialCount: rawJson?.materials?.length ?? 0,
      textureCount: rawJson?.images?.length ?? 0,
      animationCount: rawJson?.animations?.length ?? 0,
      animationNames: (rawJson?.animations ?? []).map(
        (a, idx) => a.name || `Clip ${idx + 1}`,
      ),
      materialNames: (rawJson?.materials ?? []).map(
        (m, idx) => m.name || `Material ${idx + 1}`,
      ),
      textureNames: (rawJson?.images ?? []).map(
        (i, idx) => i.uri || i.name || `Texture ${idx + 1}`,
      ),
      estimatedBounds,
      dependencies,
      missingDependencies,
      hasBrokenDependencies,
      parseError,
    });
  }

  return {
    scannedRoot: path
      .relative(rootDir, scanDir)
      .split(path.sep)
      .join('/'),
    generatedAt: new Date().toISOString(),
    totalModels: entries.length,
    brokenModels,
    categoryCounts,
    entries,
  };
}

export function assetRegistryPlugin(): Plugin {
  let rootDir = process.cwd();

  return {
    name: 'nature-asset-registry',
    configResolved(config) {
      rootDir = config.root;
    },
    resolveId(id) {
      if (id === VIRTUAL_MODULE_ID) {
        return RESOLVED_VIRTUAL_ID;
      }
      return null;
    },
    load(id) {
      if (id === RESOLVED_VIRTUAL_ID) {
        const registry = buildAssetRegistry(rootDir);
        return `export const assetRegistry = ${JSON.stringify(registry)};\nexport default assetRegistry;`;
      }
      return null;
    },
    configureServer(server: ViteDevServer) {
      // Case-insensitive /assets/nature -> /assets/Nature rewrite in dev
      server.middlewares.use((req, _res, next) => {
        if (req.url && req.url.startsWith('/assets/nature/')) {
          req.url = '/assets/Nature/' + req.url.slice('/assets/nature/'.length);
        }
        next();
      });

      const invalidate = () => {
        const mod = server.moduleGraph.getModuleById(RESOLVED_VIRTUAL_ID);
        if (mod) {
          server.moduleGraph.invalidateModule(mod);
          server.ws.send({ type: 'full-reload' });
        }
      };

      server.watcher.on('add', (file) => {
        if (file.includes(`${path.sep}public${path.sep}assets`)) invalidate();
      });
      server.watcher.on('unlink', (file) => {
        if (file.includes(`${path.sep}public${path.sep}assets`)) invalidate();
      });
    },
  };
}
