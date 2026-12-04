// Whether the first word on something asked of the server is in: the answer, the news that it could not be had, or
// a wait running out.
//
// A list that is drawn in one piece waits for this. Home's projects sit above its channels and are asked for
// separately; drawn as soon as the channels arrived, the list moved down under a finger when the projects (or
// "No projects") landed above them a moment later. The wait has an end, so a question that is never answered
// holds nothing up for long: the list is then drawn without that part, as it used to be.
export function createFirstAnswers(waitMs: number, changed: () => void) {
  const answered = new Set<string>();
  const waiting = new Map<string, ReturnType<typeof setTimeout>>();
  const settle = (who: string) => {
    const timer = waiting.get(who);
    if (timer !== undefined) { clearTimeout(timer); waiting.delete(who); }
    if (answered.has(who)) return;
    answered.add(who);
    changed();
  };
  return {
    /** The question has left for the server. Asking again, while waiting or after the answer, changes nothing. */
    asked(who: string) { if (!answered.has(who) && !waiting.has(who)) waiting.set(who, setTimeout(() => settle(who), waitMs)); },
    /** The answer, or a failure, is in. */
    settle,
    has: (who: string) => answered.has(who),
  };
}
