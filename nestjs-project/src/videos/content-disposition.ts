const FALLBACK_NAME = 'video';

/** Characters that `encodeURIComponent` leaves alone but RFC 5987 does not allow. */
const encodeExtraCharacters = (value: string) =>
  value.replace(
    /['()*]/g,
    (char) => `%${char.charCodeAt(0).toString(16).toUpperCase()}`,
  );

/**
 * `Content-Disposition` that downloads under the original name. The name comes
 * from the client: the quoted form keeps only harmless ASCII, and `filename*`
 * carries the real one, percent-encoded.
 */
export function attachmentDisposition(fileName: string): string {
  const name =
    fileName
      // Control characters, path separators and lone surrogates.
      .replace(/[\p{Cc}\p{Surrogate}/\\]/gu, '_')
      .trim() || FALLBACK_NAME;
  const ascii = name.replace(/[^\x20-\x7e]|["%]/g, '_');
  const encoded = encodeExtraCharacters(encodeURIComponent(name));
  return `attachment; filename="${ascii}"; filename*=UTF-8''${encoded}`;
}
