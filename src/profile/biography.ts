import { t } from "../i18n";
import LZString from "lz-string";
import { isDataError } from "../shared/errors";

/** BC OnlineProfile uses U+256C + LZ-String UTF16; old profiles are plain text. */
export function decodeBiography(value: unknown): string {
  if (typeof value !== "string" || !value) return t("m242");
  if (!value.startsWith("\u256c")) return value.slice(0, 10000);
  if (value.length > 20000) return t("m243");
  try {
    const decoded = LZString.decompressFromUTF16(value.slice(1));
    return decoded === null ? t("m244") : decoded.slice(0, 10000) || t("m242");
  } catch (error) {
    // Oversized or corrupt payloads are expected; anything else is a bug that must not hide as "bad data".
    if (isDataError(error)) console.warn("[BCLite] BIO decompression failed", error);
    else console.error("[BCLite] BIO decoding failed unexpectedly", error);
    return t("m244");
  }
}
