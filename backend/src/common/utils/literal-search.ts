export function literalSearch(query: string | undefined) {
  const text = query?.trim();
  return text
    ? new RegExp(text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "i")
    : undefined;
}
