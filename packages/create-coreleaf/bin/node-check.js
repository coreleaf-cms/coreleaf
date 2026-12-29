// Plain JavaScript, with no syntax newer than Node 14's: it runs before
// anything written for the Node that CoreLeaf needs, to say which one that is.

/**
 * Why this Node cannot run CoreLeaf, or null when it can.
 * `range` is the package's `engines.node`: majors from a minimum each,
 * written `^A.B.C || ^D.E.F`.
 *
 * @param {string} version
 * @param {string} range
 * @returns {string | null}
 */
export function nodeProblem(version, range) {
  const minimums = range.split("||").map((part) => {
    const match = /^\^(\d+)\.(\d+)\.(\d+)$/.exec(part.trim());
    if (match === null)
      throw new Error(`engines.node must read "^A.B.C || ^D.E.F", not "${range}"`);
    return [Number(match[1]), Number(match[2]), Number(match[3])];
  });
  const parts = version.split(".").map(Number);
  const fits = minimums.some((minimum) => {
    if ((parts[0] || 0) !== minimum[0]) return false;
    for (let i = 1; i < 3; i++) {
      const part = parts[i] || 0;
      if (part !== minimum[i]) return part > minimum[i];
    }
    return true;
  });
  if (fits) return null;
  return (
    `CoreLeaf needs Node ${range}, and this is Node ${version}. ` +
    "Install Node 24 or 26 (https://nodejs.org) and run the command again. Nothing was written."
  );
}
