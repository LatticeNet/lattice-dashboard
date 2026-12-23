/**
 * Where the keyboard goes when a dialog closes that no trigger opened: the
 * second factor dialog opens on a server's answer, seconds after the click,
 * and by then the button that was pressed is often disabled, which drops the
 * focus to the page. So the last focused control is remembered, and when it
 * cannot take the focus back, something near it does.
 */

const FOCUSABLE = "button:not([disabled]), a[href], input:not([type=hidden]):not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex='-1'])";

/** The part of an element this reads. */
export interface FocusTarget {
  isConnected: boolean;
  matches: (selector: string) => boolean;
  closest: (selector: string) => FocusTarget | null;
  querySelector: (selector: string) => FocusTarget | null;
  focus: () => void;
}

const usable = (element: FocusTarget | null | undefined): element is FocusTarget => !!element?.isConnected && !element.matches("body, :disabled, [inert] *");

/**
 * The control itself, else the first usable one of the form or dialog it was
 * in, else the page. `around` is what held the control when the dialog opened:
 * the control may be gone by now.
 */
export function focusReturnTarget(opener: FocusTarget | null, around: readonly (FocusTarget | null)[], page: FocusTarget | null): FocusTarget | null {
  if (usable(opener)) return opener;
  for (const place of around) {
    const near = place?.isConnected ? place.querySelector(FOCUSABLE) : null;
    if (usable(near)) return near;
  }
  return page?.isConnected ? page : null;
}

/** What held a control, nearest first. */
export function placesAround(opener: FocusTarget | null): (FocusTarget | null)[] {
  return opener ? [opener.closest("form"), opener.closest("[role=dialog]"), opener.closest("section, main")] : [];
}
