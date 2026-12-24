/**
 * Opening the command palette from anywhere on a page, with text already in
 * it: "Search everywhere" at the end of a list's search menu. The palette
 * belongs to the layout, so a page only leaves its request here.
 */
import { computed, onScopeDispose, ref, shallowRef, watch } from "vue";

const request = shallowRef<{ text: string }>();
const palettes = ref(0);

/** Whether there is a palette to open. A view without the console's frame around it has none, and then offers nothing it cannot do. */
export const paletteIsHere = computed(() => palettes.value > 0);

export function openPalette(text: string): void {
  request.value = { text };
}

/** For the palette: `open` runs for each request. */
export function usePaletteRequests(open: (text: string) => void): void {
  palettes.value += 1;
  onScopeDispose(() => (palettes.value -= 1));
  watch(request, (asked) => asked && open(asked.text));
}
