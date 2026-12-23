/**
 * The name of the account behind an id, for a sentence that says who did
 * something. Accounts are readable with user:admin only, so they are read when
 * the session may and somebody else is meant; the id stands in otherwise.
 */
import { computed, shallowRef, watch, type ComputedRef } from "vue";

import { api, type UserView } from "@/lib/api";
import { useAuthStore } from "@/stores/auth";
import { nameOfPerson } from "./orderStopModel";

export function usePersonName(id: () => string | undefined): ComputedRef<string> {
  const auth = useAuthStore();
  const users = shallowRef<UserView[]>([]);
  watch(
    [id, () => auth.principal?.actor_id],
    async ([who, me]) => {
      if (!who || who === me || !auth.can("user:admin") || users.value.some((user) => user.id === who)) return;
      try {
        users.value = (await api.users.list()).users ?? [];
      } catch {
        // The id is shown; who it was is not worth an error on the switch.
      }
    },
    { immediate: true },
  );
  return computed(() => nameOfPerson(id() ?? "", users.value));
}
