import type {AssetType, PublicAssetPrice} from '../types/market.ts';

const OFFLINE_CACHE_KEY = 'nerkhnama_last_approved_snapshot_v1';

export interface OfflineCachedSnapshot {
  assets: Record<AssetType, PublicAssetPrice | null>;
  lastSuccessfulFetch: string | null;
  savedAtClientIso: string;
}

export function saveOfflineSnapshot(
  assets: Record<AssetType, PublicAssetPrice | null>,
  lastSuccessfulFetch: string | null
): void {
  try {
    const hasAny = Boolean(assets.gold_18k || assets.gold_mesghal || assets.xau);
    if (!hasAny) return;
    const payload: OfflineCachedSnapshot = {
      assets,
      lastSuccessfulFetch,
      savedAtClientIso: new Date().toISOString(),
    };
    localStorage.setItem(OFFLINE_CACHE_KEY, JSON.stringify(payload));
  } catch {
    // Ignore storage quota errors
  }
}

export function loadOfflineSnapshot(): OfflineCachedSnapshot | null {
  try {
    const raw = localStorage.getItem(OFFLINE_CACHE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as OfflineCachedSnapshot;
    if (!parsed || !parsed.assets) return null;
    return parsed;
  } catch {
    return null;
  }
}
