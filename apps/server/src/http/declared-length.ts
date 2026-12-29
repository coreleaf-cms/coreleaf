/** The `Content-Length` of a request, when it gives a valid one; `null` otherwise. */
export function declaredLength(header: string | undefined): number | null {
  if (header === undefined || !/^\d{1,15}$/.test(header)) return null;
  return Number(header);
}
