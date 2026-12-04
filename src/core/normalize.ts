const COMPANY_SUFFIXES = new Set([
  "inc",
  "llc",
  "ltd",
  "corp",
  "co",
  "company",
  "incorporated",
  "limited",
]);

export function nameKey(input: string): string {
  const words = input
    .toLowerCase()
    .replace(/&/g, " and ")
    .replace(/[^a-z0-9]+/g, " ")
    .trim()
    .split(/\s+/)
    .filter(Boolean);
  while (words.length > 1 && COMPANY_SUFFIXES.has(words[words.length - 1])) {
    words.pop();
  }
  return words.join(" ");
}

export function titleKey(input: string): string {
  return nameKey(input);
}

export function locationKey(input: string): string {
  return nameKey(input);
}
