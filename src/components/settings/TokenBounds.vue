<script setup lang="ts">
/**
 * How long a new token works and where it is accepted from, for a server that
 * bounds tokens. The lifetime is a choice of three; none is offered only for
 * scopes the server lets live without an end, and says which scope is in the
 * way otherwise.
 */
import { computed, useId } from "vue";

import { formatDateTime } from "@/lib/format";
import { cn } from "@/lib/utils";
import { MAX_NETWORKS, TOKEN_LIFETIME_DAYS, endlessBlockers, parseNetworks, type TokenLifetime } from "@/views/settings/tokenModel";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";

const props = defineProps<{ scopes: readonly string[]; submitAttempted: boolean }>();
const lifetime = defineModel<TokenLifetime>("lifetime", { required: true });
const networks = defineModel<string>("networks", { required: true });

const id = useId();
const blockers = computed(() => endlessBlockers(props.scopes));
const choices = computed<TokenLifetime[]>(() => [...TOKEN_LIFETIME_DAYS, "endless"]);
const endsAt = computed(() => (lifetime.value === "endless" ? "" : formatDateTime(Date.now() + lifetime.value * 86_400_000)));
const parsed = computed(() => parseNetworks(networks.value));
/** A half-typed address is not an error yet: the last entry waits for the field to be left or the form sent. */
const touched = defineModel<boolean>("touched", { default: false });
const showProblem = computed(() => (touched.value || props.submitAttempted) && (parsed.value.invalid.length > 0 || parsed.value.networks.length > MAX_NETWORKS));
</script>

<template>
  <fieldset class="grid gap-2">
    <legend class="mb-2 text-sm font-medium leading-none">{{ $t("orders.tokens.lifetime.label") }}</legend>
    <div class="grid grid-cols-2 gap-2 sm:grid-cols-4">
      <label
        v-for="choice in choices"
        :key="choice"
        :class="cn(
          'flex min-h-9 cursor-pointer items-center gap-2 rounded-md border border-border px-3 py-1.5 text-sm has-[:checked]:border-primary has-[:checked]:bg-primary/5 has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-ring',
          choice === 'endless' && blockers.length > 0 && lifetime !== 'endless' && 'cursor-not-allowed text-muted-foreground',
        )"
      >
        <input
          v-model="lifetime"
          type="radio"
          :name="`${id}-lifetime`"
          :value="choice"
          :disabled="choice === 'endless' && blockers.length > 0 && lifetime !== 'endless'"
          :aria-describedby="`${id}-lifetime-note`"
          class="size-4 shrink-0 accent-primary focus-visible:outline-none"
          :data-testid="`token-lifetime-${choice}`"
        />
        {{ choice === "endless" ? $t("orders.tokens.lifetime.endless") : $t("orders.tokens.lifetime.days", { n: choice }) }}
      </label>
    </div>
    <p :id="`${id}-lifetime-note`" :class="cn('text-xs', lifetime === 'endless' && blockers.length ? 'text-destructive' : 'text-muted-foreground')" aria-live="polite">
      <template v-if="lifetime === 'endless' && blockers.length">{{ $t("orders.tokens.lifetime.endlessBlocked", { scopes: blockers.join(", ") }) }}</template>
      <template v-else-if="lifetime === 'endless'">{{ $t("orders.tokens.lifetime.endlessHint") }}</template>
      <template v-else>
        {{ $t("orders.tokens.lifetime.endsAt", { when: endsAt }) }}
        <span v-if="blockers.length" class="block">{{ $t("orders.tokens.lifetime.endless") }}: {{ $t("orders.tokens.lifetime.endlessBlocked", { scopes: blockers.join(", ") }) }}</span>
      </template>
    </p>
  </fieldset>

  <div class="grid gap-2">
    <Label :for="`${id}-networks`">{{ $t("orders.tokens.networks.label") }}</Label>
    <Textarea
      :id="`${id}-networks`"
      v-model="networks"
      rows="2"
      class="font-mono text-sm"
      autocapitalize="off"
      autocomplete="off"
      spellcheck="false"
      placeholder="198.51.100.0/24"
      :aria-invalid="showProblem || undefined"
      :aria-describedby="`${id}-networks-note`"
      data-testid="token-networks"
      @blur="touched = true"
    />
    <p :id="`${id}-networks-note`" :class="cn('text-xs break-words', showProblem ? 'text-destructive' : 'text-muted-foreground')" :role="showProblem ? 'alert' : undefined">
      <template v-if="showProblem && parsed.invalid.length">{{ $t("orders.tokens.networks.invalid", { entries: parsed.invalid.join(", ") }) }}</template>
      <template v-else-if="showProblem">{{ $t("orders.tokens.networks.tooMany", { n: MAX_NETWORKS }) }}</template>
      <template v-else>{{ $t("orders.tokens.networks.hint") }}</template>
    </p>
  </div>
</template>
