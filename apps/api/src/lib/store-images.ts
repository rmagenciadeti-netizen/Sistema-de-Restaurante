// The pictures a restaurant keeps for its virtual store: the logo and up to five banners for the carousel at the top (the first banner is the cover, which keeps its old kind).
// They live in StoreImage, whose `kind` is free text, so adding a banner needs no migration.
export const BANNER_KINDS = ['COVER', 'BANNER2', 'BANNER3', 'BANNER4', 'BANNER5'] as const;
export const STORE_IMAGE_KINDS = ['LOGO', ...BANNER_KINDS] as const;
export type StoreImageKind = (typeof STORE_IMAGE_KINDS)[number];

export const isStoreImageKind = (value: string): value is StoreImageKind => (STORE_IMAGE_KINDS as readonly string[]).includes(value);

// The banners that exist, in carousel order, each with the time of its last change (what the browser uses to refresh its copy).
export function bannersOf(images: { kind: string; updatedAt: Date }[]): { kind: (typeof BANNER_KINDS)[number]; version: number }[] {
  return BANNER_KINDS.flatMap(kind => {
    const image = images.find(item => item.kind === kind);
    return image ? [{ kind, version: image.updatedAt.getTime() }] : [];
  });
}
