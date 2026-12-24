/**
 * What stands between two texts that are put together on one line: a space,
 * and nothing after full-width punctuation, which brings its own room.
 */
const FULL_WIDTH_END = /[。．，、：；！？）」』】》”’…]$/;

export const gapAfter = (text: string): "" | " " => (!text || FULL_WIDTH_END.test(text) ? "" : " ");

/** Sentences on one line, the empty ones left out. */
export const joinTexts = (...texts: readonly string[]): string => texts.filter(Boolean).reduce((line, text) => line + gapAfter(line) + text, "");
