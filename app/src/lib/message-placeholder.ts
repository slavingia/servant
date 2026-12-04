// What a conversation's message box says before anything is typed.
//
// A group's title is everyone in it, up to eight names. As a placeholder that ran to three lines on a phone, so the
// box stood three lines tall with nothing typed in it. The header already says who is there.
export function messagePlaceholder(title: string, others: number): string {
  return others > 1 ? "Message the group" : `Message ${title}`;
}
