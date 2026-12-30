// Open sidebar groups are remembered per user. A stored empty list means "all groups closed" and must stay closed;
// `null` means the user never chose, so the first render opens only the active route's group (without saving it).
export const sidebarGroupsKey = (userId?: string) => `rm_sidebar_open_groups:${userId || 'anon'}`;

export function parseOpenGroups(raw: string | null): string[] | null {
  if (!raw) return null;
  try {
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.filter((item): item is string => typeof item === 'string') : null;
  } catch { return null; }
}

export function isGroupExpanded(args: { title: string; activeGroup?: string; openGroups: string[] | null; searchActive: boolean }): boolean {
  if (args.searchActive) return true;
  if (args.openGroups === null) return args.title === args.activeGroup;
  return args.openGroups.includes(args.title);
}

export function toggleOpenGroup(current: string[] | null, title: string, activeGroup?: string): string[] {
  const base = current ?? (activeGroup ? [activeGroup] : []);
  return base.includes(title) ? base.filter(item => item !== title) : [...base, title];
}

export function groupHasActiveRoute(items: { href: string }[], pathname: string, pathOf: (href: string) => string): boolean {
  return items.some(item => pathOf(item.href) === pathname);
}
