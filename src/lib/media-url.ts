export function toMediaVariant(url: string, variant: "preview" | "thumb"): string {
  if (!url.startsWith("/api/local-media?")) return url;
  if (url.includes("&variant=") || url.includes("?variant=")) return url;
  return `${url}&variant=${variant}`;
}
