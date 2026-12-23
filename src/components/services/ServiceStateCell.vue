<script setup lang="ts">
/**
 * A service's state, and under it what differs from its signature or that
 * nobody can say. Broken is said first; a row that only differs leads with
 * that. In the state column a difference is one line that ends with how many
 * more there are; under the name on a phone it wraps, so it can be read whole.
 */
import { useI18n } from "vue-i18n";

import type { FleetService } from "@/lib/api";
import { cn } from "@/lib/utils";

import { offBalance } from "./serviceRosterModel";
import type { RowView } from "./useServiceRowView";

defineProps<{
  row: FleetService;
  view: RowView;
  /** For a screen reader, which hears the line without its row. */
  name: string;
  /** Under the name on a phone. */
  narrow?: boolean;
}>();
const emit = defineEmits<{ review: [] }>();

const { t } = useI18n();
</script>

<template>
  <div :class="cn('min-w-0', narrow && 'text-xs [&_p]:whitespace-normal')">
    <template v-if="!view.signing || view.broken">
      <p :class="view.state.ink">{{ view.state.primary }}</p>
      <p v-if="view.state.secondary" class="text-xs text-muted-foreground">{{ view.state.secondary }}</p>
    </template>
    <button
      v-if="view.signing"
      type="button"
      :class="cn(
        'rounded-sm text-left font-medium text-warning-text underline decoration-dotted underline-offset-2 outline-none hover:decoration-solid focus-visible:ring-2 focus-visible:ring-ring pointer-coarse:min-h-11',
        narrow ? 'block whitespace-normal [overflow-wrap:anywhere]' : 'flex max-w-80 items-center gap-1',
      )"
      :title="view.signing.whole"
      :aria-label="t(offBalance(row) === 'drifted' ? 'fleet.services.signing.line.open' : 'fleet.services.signing.line.openPlain', { line: view.signing.whole, name })"
      data-testid="service-signing-line"
      @click="emit('review')"
    >
      <span :class="cn(!narrow && 'min-w-0 truncate')">{{ view.signing.text }}</span>
      <template v-if="view.signing.more">{{ " " }}<span class="shrink-0 tabular">{{ t("fleet.services.signing.more", { n: view.signing.more }) }}</span></template>
    </button>
    <p v-if="view.signing && !view.broken" class="text-xs text-muted-foreground">{{ view.signing.detail ?? view.state.primary }}</p>
    <p v-if="view.notKnown" class="max-w-80 whitespace-normal text-xs text-muted-foreground" data-testid="service-not-known">{{ view.notKnown }}</p>
  </div>
</template>
