/// <reference types="vite/client" />

declare module 'virtual:asset-registry' {
  export const assetRegistry: import('./types/assetReport').AssetRegistrySummary;
  export default assetRegistry;
}
