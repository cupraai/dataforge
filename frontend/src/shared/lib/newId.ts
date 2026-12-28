/** `getRandomValues`, not `randomUUID`: the latter is absent over plain HTTP on a LAN address. */
export function newId(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(6));
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, "0")).join("");
}
