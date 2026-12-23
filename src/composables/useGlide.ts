/** A glide (lib/glide) on the page's own frames: at its end at once with reduced motion or in a hidden page, and stopped with its component. */
import { onBeforeUnmount, type Ref } from "vue";
import { useEventListener } from "@vueuse/core";

import { createGlide, type Glide } from "@/lib/glide";

export function useGlide(reducedMotion: Ref<boolean>): Glide & { still: () => boolean } {
  const still = () => reducedMotion.value || document.hidden;
  const glide = createGlide({ now: () => performance.now(), request: (step) => requestAnimationFrame(step), cancel: (id) => cancelAnimationFrame(id), still });
  useEventListener(document, "visibilitychange", () => {
    if (document.hidden) glide.finish();
  });
  onBeforeUnmount(glide.stop);
  return { ...glide, still };
}
