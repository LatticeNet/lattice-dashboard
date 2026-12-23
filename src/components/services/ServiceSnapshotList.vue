<script setup lang="ts">
/**
 * Every value a signature covers, nothing folded and nothing left out: a field
 * without a value says "none", and each port stands with the exact address it
 * is bound to. A value that a signature takes over from the last one, because
 * the service does not run, says so, and so does a port that only one report
 * had, which is not signed. `known` is for a service without a current
 * report: only some of its values are sent then, so the rest is not called
 * "none".
 */
import { computed } from "vue";
import { useI18n } from "vue-i18n";

import type { ServiceProposal } from "@/lib/api";

import { VALUE_FIELDS, listenLines } from "./serviceBalanceModel";
import { useSigningWords } from "./useSigningWords";

const props = defineProps<{
  snapshot: ServiceProposal;
  /** Names the list. */
  title: string;
  /** Show only the fields that have a value, and no ports. */
  known?: boolean;
}>();

const { t } = useI18n();
const words = useSigningWords();

const lines = computed(() => (props.snapshot.listen ? listenLines(props.snapshot.listen) : undefined));
const fields = computed(() => VALUE_FIELDS.filter((field) => !props.known || props.snapshot[field]).map((field) => ({ field, text: words.value(field, props.snapshot[field] ?? "") })));
const seenOnce = computed(() => listenLines(props.snapshot.seen_once ?? []));
const isCarried = (field: string): boolean => !!props.snapshot.carried_over?.includes(field);
const MONO: ReadonlySet<string> = new Set(["image", "exe"]);
</script>

<template>
  <dl class="grid gap-x-4 gap-y-1.5 text-sm sm:grid-cols-[8rem_minmax(0,1fr)]" :aria-label="title" data-testid="service-values">
    <template v-if="!known">
      <dt class="text-muted-foreground first-letter:uppercase">{{ words.field("listen") }}</dt>
      <dd class="min-w-0">
        <span v-if="!lines" class="text-warning-text">{{ t("fleet.services.signing.dialog.portsCut") }}</span>
        <div
          v-else-if="lines.length"
          class="max-h-48 overflow-y-auto overscroll-contain rounded-sm outline-none focus-visible:ring-2 focus-visible:ring-ring"
          tabindex="0"
          role="group"
          :aria-label="words.field('listen')"
        >
          <p v-for="line in lines" :key="line.address" class="tabular [overflow-wrap:anywhere]">{{ words.listener(line) }}</p>
        </div>
        <span v-else>{{ t("fleet.services.signing.dialog.portsNone") }}</span>
        <p v-if="isCarried('listen')" class="text-xs text-muted-foreground" data-carried="listen">{{ t("fleet.services.signing.values.carried") }}</p>
        <div v-if="seenOnce.length" class="mt-1 max-h-32 overflow-y-auto overscroll-contain rounded-sm outline-none focus-visible:ring-2 focus-visible:ring-ring text-muted-foreground" tabindex="0" role="group" :aria-label="t('fleet.services.signing.values.seenOnceList')" data-seen-once>
          <p v-for="line in seenOnce" :key="line.address" class="tabular [overflow-wrap:anywhere]">{{ t("fleet.services.signing.values.seenOnce", { at: words.listener(line) }) }}</p>
        </div>
      </dd>
    </template>
    <template v-for="entry in fields" :key="entry.field">
      <dt class="text-muted-foreground first-letter:uppercase">{{ words.field(entry.field) }}</dt>
      <dd :class="['min-w-0 [overflow-wrap:anywhere]', MONO.has(entry.field) && 'font-mono text-xs leading-5']">
        {{ entry.text }}
        <p v-if="isCarried(entry.field)" class="font-sans text-xs text-muted-foreground" :data-carried="entry.field">{{ t("fleet.services.signing.values.carried") }}</p>
      </dd>
    </template>
  </dl>
</template>
