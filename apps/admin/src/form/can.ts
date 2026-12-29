/**
 * Whether a user has a capability for a collection: the unscoped name
 * (`content:edit`) or the one scoped to it (`content:edit:posts`). The server
 * still checks every request; this only decides what the screen offers.
 */
export function can(
  capabilities: readonly string[],
  capability: string,
  collection: string,
): boolean {
  return capabilities.includes(capability) || capabilities.includes(`${capability}:${collection}`);
}
