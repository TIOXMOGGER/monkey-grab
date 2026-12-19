import type { StoreId } from './types';

export const STORE_REQUIRED_ORIGINS: Record<StoreId, readonly string[]> = {
  epic: [
    'https://store-site-backend-static-ipv4.ak.epicgames.com/*',
    'https://egs-platform-service.store.epicgames.com/*',
    'https://store.epicgames.com/*',
    'https://www.epicgames.com/store/*',
  ],
  steam: ['https://store.steampowered.com/*'],
  gog: ['https://www.gog.com/*'],
  indiegala: ['https://freebies.indiegala.com/*', 'https://www.indiegala.com/*'],
  prime: ['https://gaming.amazon.com/*', 'https://luna.amazon.com/*'],
  alienware: ['https://*.alienwarearena.com/*'],
  amdgaming: ['https://*.amdgaming.com/*'],
};

export async function hasStoreHostPermission(store: StoreId): Promise<boolean> {
  if (!chrome.permissions?.contains) return true;
  try {
    return await chrome.permissions.contains({
      origins: [...STORE_REQUIRED_ORIGINS[store]],
    });
  } catch {
    return true;
  }
}

export async function getMissingStorePermissions(
  enabledStores: Readonly<Record<StoreId, boolean>>,
): Promise<{ missingStores: StoreId[]; missingOrigins: string[] }> {
  const missingStores: StoreId[] = [];
  const originSet = new Set<string>();

  for (const store of Object.keys(STORE_REQUIRED_ORIGINS) as StoreId[]) {
    if (!enabledStores[store]) continue;
    const ok = await hasStoreHostPermission(store);
    if (!ok) {
      missingStores.push(store);
      for (const origin of STORE_REQUIRED_ORIGINS[store]) {
        originSet.add(origin);
      }
    }
  }

  // Inclui também domínios extras do manifesto (ex.: luna.amazon.com.br) caso algum grupo falte
  if (missingStores.length > 0) {
    const manifestOrigins = chrome.runtime.getManifest().host_permissions ?? [];
    for (const origin of manifestOrigins) {
      originSet.add(origin);
    }
  }

  return {
    missingStores,
    missingOrigins: Array.from(originSet),
  };
}
