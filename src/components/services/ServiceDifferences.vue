<script setup lang="ts">
/**
 * Fields that differ, in two columns. Each field is its own row with its name
 * above it, so two long image names still fit side by side on a phone. Ports
 * are listed by the exact address they are bound to, and a list of a thousand
 * stays inside its own scroller.
 */
import { computed } from "vue";
import { useI18n } from "vue-i18n";

import type { ServiceDifference } from "@/lib/api";

import { listenLines, portColumns } from "./serviceBalanceModel";
import { useSigningWords } from "./useSigningWords";

const props = defineProps<{
  differences: readonly ServiceDifference[];
  /** What is compared, over the table. */
  title: string;
  beforeLabel: string;
  nowLabel: string;
}>();

const { t } = useI18n();
const words = useSigningWords();

const fields = computed(() => props.differences.filter((difference) => difference.field !== "listen"));
const ports = computed(() => {
  const listen = props.differences.find((difference) => difference.field === "listen");
  if (!listen) return undefined;
  const from = listen.declared as string[] | null;
  const to = listen.observed as string[] | null;
  if (from && to) return portColumns(from, to);
  // One side was cut: there is nothing to compare, so each side is shown as it is.
  return { from: from && listenLines(from), to: to && listenLines(to), same: 0 };
});
const MONO: ReadonlySet<string> = new Set(["image", "exe"]);
</script>

<template>
  <table class="w-full table-fixed border-collapse text-left text-sm" data-testid="service-difference">
    <caption class="pb-1 text-left text-sm font-medium text-foreground">{{ title }}</caption>
    <thead>
      <tr class="border-b border-border text-xs text-muted-foreground">
        <th scope="col" class="w-1/2 py-1.5 pe-3 font-medium">{{ beforeLabel }}</th>
        <th scope="col" class="w-1/2 py-1.5 font-medium">{{ nowLabel }}</th>
      </tr>
    </thead>
    <tbody v-if="ports" class="border-b border-border last:border-0" data-field="listen">
      <tr>
        <th colspan="2" scope="rowgroup" class="pt-2 text-xs font-normal text-muted-foreground"><span class="block first-letter:uppercase">{{ words.field("listen") }}</span></th>
      </tr>
      <tr class="align-top">
        <td v-for="(side, index) in [ports.from, ports.to]" :key="index" :class="['pb-2 pt-0.5', index === 0 && 'pe-3']">
          <p v-if="side === null" class="text-muted-foreground">{{ t("fleet.services.signing.dialog.portsCut") }}</p>
          <div
            v-else-if="side.length"
            class="max-h-48 overflow-y-auto overscroll-contain rounded-sm outline-none focus-visible:ring-2 focus-visible:ring-ring"
            tabindex="0"
            role="group"
            :aria-label="`${index === 0 ? beforeLabel : nowLabel}: ${words.field('listen')}`"
          >
            <p v-for="line in side" :key="line.address" :class="['tabular [overflow-wrap:anywhere]', index === 1 && 'font-medium text-foreground']">{{ words.listener(line) }}</p>
          </div>
          <p v-else class="text-muted-foreground">{{ ports.same ? t("fleet.services.signing.dialog.noOwn") : t("fleet.services.signing.dialog.portsNone") }}</p>
        </td>
      </tr>
      <tr v-if="ports.same">
        <td colspan="2" class="pb-2 text-xs text-muted-foreground">{{ t("fleet.services.signing.dialog.samePorts", { n: ports.same }, ports.same) }}</td>
      </tr>
    </tbody>
    <tbody v-for="difference in fields" :key="difference.field" class="border-b border-border last:border-0" :data-field="difference.field">
      <tr>
        <th colspan="2" scope="rowgroup" class="pt-2 text-xs font-normal text-muted-foreground"><span class="block first-letter:uppercase">{{ words.field(difference.field) }}</span></th>
      </tr>
      <tr class="align-top">
        <td :class="['pb-2 pe-3 pt-0.5 [overflow-wrap:anywhere]', MONO.has(difference.field) && 'font-mono text-xs']">{{ words.value(difference.field, String(difference.declared ?? "")) }}</td>
        <td :class="['pb-2 pt-0.5 font-medium text-foreground [overflow-wrap:anywhere]', MONO.has(difference.field) && 'font-mono text-xs']">{{ words.value(difference.field, String(difference.observed ?? "")) }}</td>
      </tr>
    </tbody>
  </table>
</template>
