/**
 * Plain-language text for server trouble that isn't the person's fault: a full disk, a busy database.
 * Returns null for anything else.
 */
export function serverTroubleMessage(err: unknown): { status: number; message: string } | null {
  const code = String((err as { code?: unknown } | null)?.code ?? "");
  if (code === "ENOSPC" || code.startsWith("SQLITE_FULL")) {
    return { status: 507, message: "The server's disk is full, so that couldn't be saved. Please tell the DM. Deleting old uploads or backups frees up room." };
  }
  if (code.startsWith("SQLITE_BUSY") || code.startsWith("SQLITE_LOCKED")) {
    return { status: 503, message: "The site is busy for a moment. Please try again." };
  }
  if (code.startsWith("SQLITE_READONLY") || code.startsWith("SQLITE_IOERR") || code.startsWith("SQLITE_CORRUPT")) {
    return { status: 503, message: "The site is having trouble saving right now. Please tell the DM." };
  }
  return null;
}
