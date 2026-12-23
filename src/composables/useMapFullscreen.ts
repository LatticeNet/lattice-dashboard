/**
 * Full screen for the map page. The document goes full screen and the shell
 * hides (layout/viewportPane says why it is not the map element), so the node
 * sheet and the toasts still show over the map. Escape leaves it, which is
 * the browser's own rule; `active` follows the browser rather than the button.
 *
 * `supported` is false where the browser has no full screen for pages (Safari
 * on an iPhone), and the button is then not offered.
 */
import { onBeforeUnmount, onMounted, ref, type Ref } from "vue";

import { setViewportPaneBare } from "@/layout/viewportPane";

export function useMapFullscreen(): { supported: boolean; active: Ref<boolean>; toggle: () => Promise<void> } {
  const supported = typeof document !== "undefined" && document.fullscreenEnabled === true;
  const active = ref(false);

  function sync(): void {
    active.value = document.fullscreenElement === document.documentElement;
    setViewportPaneBare(active.value);
  }

  async function toggle(): Promise<void> {
    if (document.fullscreenElement) await document.exitFullscreen();
    else await document.documentElement.requestFullscreen({ navigationUI: "hide" });
  }

  onMounted(() => document.addEventListener("fullscreenchange", sync));
  onBeforeUnmount(() => {
    document.removeEventListener("fullscreenchange", sync);
    setViewportPaneBare(false);
    // The next page has its own shell around it; leaving the map leaves full screen.
    if (active.value && document.fullscreenElement) void document.exitFullscreen();
  });

  return { supported, active, toggle };
}
