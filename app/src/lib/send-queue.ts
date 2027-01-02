/**
 * A message that could not be sent goes back in the box. Whatever has been typed since stays: the words that
 * failed go under it, in the order they were sent, and are not added twice.
 */
export function backInBox(current: string, failed: string): string {
  if (!failed) return current;
  if (!current.trim()) return failed;
  return current.split("\n").includes(failed) || current === failed ? current : `${current}\n${failed}`;
}
