/**
 * Accepting what a machine leaves out. The request names every item, not only
 * the new ones, because the server compares it with all the machine withholds
 * by then; so every item it names is on screen. When the machine withholds
 * more by then (409), the list is read again past the client's short cache,
 * and nothing can be accepted, or is called current, until that read is back.
 */
import { computed, ref, shallowRef, watch } from "vue";

import { ApiError, api, unwrap, type Node } from "@/lib/api";
import { clearGetCache } from "@/lib/api/client";
import { acceptanceList, orderedItems } from "@/lib/nodeLevel";

/** "changed": the list on screen is new, nothing was accepted. "unread": it is out of date and could not be read. */
export type AcceptanceState = "" | "changed" | "unread";

export function useLevelAcceptance(node: () => Node) {
  const busy = ref(false);
  const state = ref<AcceptanceState>("");
  const latest = shallowRef<Node | null>(null);
  // Whatever the page reads after that is newer still.
  watch(node, () => {
    latest.value = null;
    if (state.value === "unread") state.value = "changed";
  });

  const current = computed(() => latest.value ?? node());
  const fresh = computed(() => orderedItems(current.value.agent_withheld_unaccepted ?? []));
  const sent = computed(() => acceptanceList(current.value));
  const before = computed(() => orderedItems(sent.value.filter((item) => !fresh.value.includes(item))));

  async function readCurrent(): Promise<"changed" | "unread"> {
    const id = node().id;
    clearGetCache();
    try {
      const now = unwrap(await api.nodes.list(), "nodes").find((entry) => entry.id === id);
      if (!now) throw new Error("the machine is not in the list");
      latest.value = now;
      state.value = "changed";
      return "changed";
    } catch {
      state.value = "unread";
      return "unread";
    }
  }

  async function during<T>(work: () => Promise<T>): Promise<T> {
    busy.value = true;
    try {
      return await work();
    } finally {
      busy.value = false;
    }
  }

  /** Sends the list on screen. Throws what is neither an acceptance nor a conflict. */
  async function accept(): Promise<"accepted" | "changed" | "unread" | "busy"> {
    if (busy.value) return "busy";
    if (state.value === "unread") return "unread";
    return during(async () => {
      state.value = "";
      try {
        await api.nodes.acceptLevel(current.value.id, sent.value);
        return "accepted";
      } catch (error) {
        if (error instanceof ApiError && error.isVersionConflict) return readCurrent();
        throw error;
      }
    });
  }

  const reread = (): Promise<"changed" | "unread"> => during(readCurrent);

  return { busy, state, current, fresh, before, accept, reread };
}
