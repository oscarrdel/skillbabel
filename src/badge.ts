export const BADGE_LABEL = "🌍 babel score";

/** shields.io color for a Babel Score; grey when it could not be computed. */
export function badgeColor(score: number | null): string {
  if (score === null) return "lightgrey";
  if (score >= 90) return "brightgreen";
  if (score >= 80) return "green";
  if (score >= 65) return "yellowgreen";
  if (score >= 50) return "yellow";
  if (score >= 30) return "orange";
  return "red";
}

/** shields.io static badges use "-" as a separator, so literal dashes and underscores double. */
function escapeSegment(text: string): string {
  return encodeURIComponent(text.replaceAll("-", "--").replaceAll("_", "__"));
}

export function badgeUrl(score: number | null): string {
  const message = score === null ? "n/a" : String(score);
  return `https://img.shields.io/badge/${escapeSegment(BADGE_LABEL)}-${escapeSegment(message)}-${badgeColor(score)}`;
}

/** Markdown for the badge, optionally wrapped in a link. */
export function badgeMarkdown(score: number | null, link?: string): string {
  const image = `![babel score ${score ?? "n/a"}](${badgeUrl(score)})`;
  return link ? `[${image}](${link})` : image;
}
