import { CANONICAL } from './canonical';
import { messagesFor, type Locale } from './i18n';

/**
 * Removes secrets. Collected records use the canonical placeholders (localized on read);
 * text written straight for a reader (notes, handoff) passes that reader's language.
 */
export function redact(value: unknown, limit = 6000, locale: Locale = CANONICAL): string {
  const t = messagesFor(locale).shared.redaction;
  return String(value ?? '')
    .replace(/\x1b\[[0-9;]*m/g, '')
    .replace(
      /-----BEGIN [\w ]*PRIVATE KEY-----[\s\S]*?-----END [\w ]*PRIVATE KEY-----/g,
      t.privateKey,
    )
    .replace(
      /\b(?:sk-[A-Za-z0-9_-]{16,}|gh[pousr]_[A-Za-z0-9_]{16,}|github_pat_[A-Za-z0-9_]{16,}|xox[baprs]-[A-Za-z0-9-]+)\b/g,
      t.token,
    )
    .replace(
      /((?:api[_-]?key|access[_-]?token|refresh[_-]?token|password|secret|authorization)\s*["']?\s*[:=]\s*["']?)(?:Bearer\s+)?[^\s"',;}&]+/gi,
      (_, prefix: string) => prefix + t.hidden,
    )
    .replace(/Bearer\s+[A-Za-z0-9._~+/-]+/gi, () => `Bearer ${t.hidden}`)
    .slice(0, limit);
}
