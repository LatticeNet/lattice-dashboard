/** A glide (lib/glide) on the page's own frames: at its end at once with reduced motion or in a hidden page, and stopped with its component. One under way when either begins is brought to its end. */
import { onBeforeUnmount, watch, type Ref } from "vue";
import { useEventListener } from "@vueuse/core";

import { createGlide, type Glide } from "@/lib/glide";

export function useGlide(reducedMotion: Ref<boolean>): Glide & { still: () => boolean } {
  const still = () => reducedMotion.value || document.hidden;
  const glide = createGlide({ now: () => performance.now(), request: (step) => requestAnimationFrame(step), cancel: (id) => cancelAnimationFrame(id), still });
  useEventListener(document, "visibilitychange", () => {
    if (document.hidden) glide.finish();
  });
  watch(reducedMotion, (reduced) => {
    if (reduced) glide.finish();
  });
  onBeforeUnmount(glide.stop);
  return { ...glide, still };
}
