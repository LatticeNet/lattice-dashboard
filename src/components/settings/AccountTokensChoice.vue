<script setup lang="ts">
/**
 * What an account change leaves open: the account's API tokens hold their own
 * scopes and outlive a new password or lowered rights. This lists them and
 * offers to revoke them in the same step, which is chosen until the operator
 * says otherwise. Nothing is shown for an account without tokens. The parent
 * mounts it only for a server that revokes them together with the change, and
 * sends `revoke` with its request.
 *
 * Until the list has answered, the offer stands without it: a form sent in
 * that moment must not leave the tokens open without a word.
 */
import { computed, onMounted, ref, watch } from "vue";

import { api, type TokenView } from "@/lib/api";
import { useAuthStore } from "@/stores/auth";
import { formatDateTime, formatRelativeTime } from "@/lib/format";
import { tokenEnd, tokensOf } from "@/views/settings/tokenModel";
import { Checkbox } from "@/components/ui/checkbox";

const props = defineProps<{
  actorId: string | undefined;
  /** The account's name; left out for the operator's own. */
  name?: string;
  /** The change lowers rights rather than changing a password. */
  rights?: boolean;
}>();
const revoke = defineModel<boolean>("revoke", { default: false });

const auth = useAuthStore();
const tokens = ref<TokenView[] | null>(null);
const state = ref<"reading" | "read" | "denied" | "failed">("reading");
const chosen = ref(true);

const mine = computed(() => tokensOf(tokens.value ?? [], props.actorId));
const shown = computed(() => state.value !== "read" || mine.value.length > 0);
watch([chosen, shown], () => (revoke.value = shown.value && chosen.value), { immediate: true });

function endText(token: TokenView): string {
  const end = tokenEnd(token);
  return end.kind === "soon" || end.kind === "date" ? formatDateTime(end.at) : "";
}

onMounted(async () => {
  if (!auth.can("token:admin")) {
    state.value = "denied";
    return;
  }
  try {
    tokens.value = await api.tokens.list();
    state.value = "read";
  } catch {
    state.value = "failed";
  }
});
</script>

<template>
  <section v-if="shown" class="space-y-3 rounded-md border border-border bg-muted/20 p-3 text-sm" data-testid="account-tokens">
    <div class="space-y-1">
      <p class="font-medium">{{ name ? $t("orders.tokens.account.titleOther", { name }) : $t("orders.tokens.account.titleSelf") }}</p>
      <p v-if="rights" class="text-xs text-muted-foreground">{{ $t("orders.tokens.account.titleRights") }}</p>
      <p v-if="state === 'denied'" class="text-xs text-muted-foreground">{{ $t("orders.tokens.account.unread") }}</p>
      <p v-else-if="state === 'failed'" class="text-xs text-muted-foreground">{{ $t("orders.tokens.account.failed") }}</p>
    </div>
    <ul v-if="mine.length" class="max-h-48 divide-y divide-border overflow-y-auto rounded-md border border-border bg-card">
      <li v-for="token in mine" :key="token.id" class="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-0.5 px-3 py-2">
        <span class="min-w-0 break-words font-medium">{{ token.name || token.id }}</span>
        <span class="text-xs text-muted-foreground tabular">
          {{ $t("orders.tokens.list.lastUsed") }}: {{ token.last_used_at ? formatRelativeTime(token.last_used_at) : $t("orders.tokens.list.never") }}<template v-if="endText(token)"> · {{ $t("orders.tokens.list.ends") }}: {{ endText(token) }}</template>
        </span>
      </li>
    </ul>
    <label class="flex cursor-pointer items-start gap-2">
      <Checkbox v-model="chosen" class="mt-0.5" data-testid="account-tokens-revoke" />
      <span class="min-w-0">
        {{ mine.length ? $t("orders.tokens.account.revoke", { n: mine.length }, mine.length) : $t("orders.tokens.account.revokeUnread") }}
        <span class="block text-xs text-muted-foreground">{{ $t("orders.tokens.account.impact") }}</span>
      </span>
    </label>
  </section>
</template>
