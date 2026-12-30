// Pictures of the virtual store: the logo, and up to five banners for the carousel at the top (the first banner is the cover), plus the ready-made models the restaurant can pick from.
export type StoreImageKind = 'LOGO' | 'CUSTOM_LOGO' | 'COVER' | 'BANNER2' | 'BANNER3' | 'BANNER4' | 'BANNER5';
export type BannerKind = Exclude<StoreImageKind, 'LOGO'>;
export const BANNER_SLOTS: BannerKind[] = ['COVER', 'BANNER2', 'BANNER3', 'BANNER4', 'BANNER5'];

export const slotName = (kind: BannerKind) => (kind === 'COVER' ? 'Capa' : `Banner ${BANNER_SLOTS.indexOf(kind) + 1}`);
// The slot a new banner goes to: the first one still empty; null when the five are in use.
export const firstFreeSlot = (used: Partial<Record<string, unknown>>): BannerKind | null => BANNER_SLOTS.find(kind => !used[kind]) ?? null;

export const MODEL_GROUPS = ['Pastelaria', 'Lanches e salgados', 'Pizzaria', 'Refeições', 'Café e doces', 'Bebidas', 'Ambiente'] as const;
export type ModelGroup = (typeof MODEL_GROUPS)[number];
export type BannerModel = { id: string; name: string; group: ModelGroup };

// Files in public/store-models: <id>.jpg (1200×420 banner, under 300 KB as the API requires) and <id>-thumb.jpg (preview). AI-made for this project: no people, brands or text.
export const BANNER_MODELS: BannerModel[] = [
  { id: 'pastel-variados', name: 'Pastéis variados com molhos', group: 'Pastelaria' },
  { id: 'pastel-queijo', name: 'Pastel de queijo derretendo', group: 'Pastelaria' },
  { id: 'pastel-carne', name: 'Pastel de carne', group: 'Pastelaria' },
  { id: 'pastel-caldo', name: 'Pastel com caldo de cana', group: 'Pastelaria' },
  { id: 'pastel-fritando', name: 'Pastel saindo da fritura', group: 'Pastelaria' },
  { id: 'pastel-doce', name: 'Pastel doce de banana com chocolate', group: 'Pastelaria' },
  { id: 'pastel-viagem', name: 'Pastéis para levar', group: 'Pastelaria' },
  { id: 'hamburguer', name: 'Hambúrguer com batata', group: 'Lanches e salgados' },
  { id: 'salgados', name: 'Coxinhas, pão de queijo e esfihas', group: 'Lanches e salgados' },
  { id: 'porcoes', name: 'Porção de batata frita', group: 'Lanches e salgados' },
  { id: 'pizza', name: 'Pizza', group: 'Pizzaria' },
  { id: 'marmita', name: 'Prato feito', group: 'Refeições' },
  { id: 'churrasco', name: 'Churrasco', group: 'Refeições' },
  { id: 'massas', name: 'Massas', group: 'Refeições' },
  { id: 'japones', name: 'Comida japonesa', group: 'Refeições' },
  { id: 'cafe', name: 'Café, croissant e bolo', group: 'Café e doces' },
  { id: 'sobremesas', name: 'Sobremesa com sorvete', group: 'Café e doces' },
  { id: 'acai', name: 'Açaí na tigela', group: 'Café e doces' },
  { id: 'bebidas', name: 'Refrigerantes e sucos', group: 'Bebidas' },
  { id: 'ambiente', name: 'Elegante, sem comida', group: 'Ambiente' },
];

export const modelImage = (id: string) => `/store-models/${id}.jpg`;
export const modelThumb = (id: string) => `/store-models/${id}-thumb.jpg`;
// What the top of the store shows while the restaurant has no banner and no product photo yet: elegant, neutral, no food or drink.
export const DEFAULT_HERO = modelImage('ambiente');

export const modelsOf = (group: ModelGroup | 'all') => (group === 'all' ? BANNER_MODELS : BANNER_MODELS.filter(model => model.group === group));

// The pictures of the carousel, in order: the restaurant's banners; else a photo of one of its products; else the neutral default.
export function heroPictures(banners: string[], productPhoto: string | null): string[] {
  if (banners.length > 0) return banners;
  return [productPhoto ?? DEFAULT_HERO];
}
