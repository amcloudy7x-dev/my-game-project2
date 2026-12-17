export type LoadStatus = 'idle' | 'loading' | 'loaded' | 'error';

export type CameraPreset = 'hero' | 'front' | 'top' | 'detail';

export type AssetCategory =
  | 'trees'
  | 'bushes'
  | 'flowers'
  | 'grass'
  | 'other-vegetation'
  | 'rocks';

export interface RegistryDependency {
  uri: string;
  resolvedUrl: string;
  kind: 'buffer' | 'texture';
  exists: boolean;
  sizeBytes: number;
}

export interface AssetRegistryEntry {
  id: string;
  name: string;
  displayName: string;
  fileName: string;
  format: 'gltf' | 'glb';
  url: string;
  relativePath: string;
  category: AssetCategory;
  fileSizeBytes: number;
  totalSizeBytes: number;
  meshCount: number;
  materialCount: number;
  textureCount: number;
  animationCount: number;
  animationNames: string[];
  materialNames: string[];
  textureNames: string[];
  estimatedBounds: {
    width: number;
    height: number;
    depth: number;
  } | null;
  dependencies: RegistryDependency[];
  missingDependencies: string[];
  hasBrokenDependencies: boolean;
  parseError?: string;
}

export interface AssetRegistrySummary {
  scannedRoot: string;
  generatedAt: string;
  totalModels: number;
  brokenModels: number;
  categoryCounts: Record<AssetCategory, number>;
  entries: AssetRegistryEntry[];
}

export interface DependencyCheck {
  uri: string;
  resolvedUrl: string;
  kind: 'gltf' | 'glb' | 'buffer' | 'texture';
  status: 'pending' | 'loaded' | 'error';
  detail?: string;
}

export interface MaterialInspection {
  name: string;
  type: string;
  transparent: boolean;
  alphaTest: number;
  doubleSided: boolean;
  vertexColors: boolean;
  roughness: number | null;
  metalness: number | null;
  hasBaseColorMap: boolean;
  hasNormalMap: boolean;
}

export interface TextureInspection {
  name: string;
  uri: string;
  width: number;
  height: number;
  colorSpace: string;
  valid: boolean;
}

export interface AnimationClipInfo {
  name: string;
  duration: number;
  tracks: number;
}

export interface AssetVerificationReport {
  status: LoadStatus;
  requestedPath: string;
  resolvedPath: string;
  progressPercent: number;
  loadedItems: number;
  totalItems: number;
  bytesLoaded: number;
  bytesTotal: number;
  loadTimeMs: number | null;
  fromCache: boolean;
  generator: string | null;
  gltfVersion: string | null;
  meshCount: number;
  vertexCount: number;
  triangleCount: number;
  boundingBox: {
    width: number;
    height: number;
    depth: number;
  } | null;
  dependencies: DependencyCheck[];
  materials: MaterialInspection[];
  textures: TextureInspection[];
  animations: AnimationClipInfo[];
  warnings: string[];
  errors: string[];
}
