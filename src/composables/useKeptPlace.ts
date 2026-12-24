/**
 * Keeps what is on screen where it is while a page that reads itself again
 * grows or shrinks above it: an incident that opens at the top of the page
 * must not push the line someone is reading out from under them.
 *
 * Browsers do this for some changes and Safari for none, so the page turns the
 * browser's own way off ([overflow-anchor:none]) and marks what can be held on
 * to with `data-place`. The focused element is held first, else the first
 * marked one that starts on screen. At the top of the page nothing is held, so
 * what is new there is seen.
 */
import { nextTick, watch, type Ref } from "vue";

export function useKeptPlace(root: Readonly<Ref<HTMLElement | null>>, data: Readonly<Ref<unknown>>): void {
  watch(
    data,
    (_next, before) => {
      const scroller = root.value?.closest<HTMLElement>("main");
      if (!before || !scroller?.scrollTop) return;
      const { top, bottom } = scroller.getBoundingClientRect();
      const onScreen = (element: Element): boolean => {
        const at = element.getBoundingClientRect().top;
        return at >= top && at < bottom;
      };
      const focused = document.activeElement;
      const held = focused && root.value!.contains(focused) && onScreen(focused) ? focused : [...root.value!.querySelectorAll("[data-place]")].find(onScreen);
      if (!held) return;
      const was = held.getBoundingClientRect().top;
      void nextTick(() => {
        if (held.isConnected) scroller.scrollTop += held.getBoundingClientRect().top - was;
      });
    },
    { flush: "pre" },
  );
}
