export function brandAvatar(name: string, logoUrl?: string | null): string | null {
  const normalized = name.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
  if (/^hoa[\s-]+sua(?:\b|_)/.test(normalized.trim())) return "/brands/hoa-sua-avatar.png";
  return logoUrl || null;
}
