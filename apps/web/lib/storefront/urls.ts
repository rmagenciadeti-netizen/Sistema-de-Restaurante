import type { StoreImageKind } from './models';

export const productImageUrl = (slug: string, productId: string, version: number | null | undefined) => (version ? `/api-proxy/public/store/${encodeURIComponent(slug)}/products/${productId}/image?v=${version}` : null);
export const storeImageUrl = (slug: string, kind: StoreImageKind, version: number | null | undefined) => (version ? `/api-proxy/public/store/${encodeURIComponent(slug)}/image/${kind}?v=${version}` : null);
