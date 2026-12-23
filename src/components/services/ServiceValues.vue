<script setup lang="ts">
/**
 * The values a signature covers, as a list (`now` alone) or as the difference
 * between two sets in two columns (`before` and `now`). Each field is its own
 * row with its name above it, so two long image names still fit side by side
 * on a phone. A list of a thousand ports stays inside its own scroller.
 */
import { computed } from "vue";
import { useI18n } from "vue-i18n";

import type { ServiceSnapshot } from "@/lib/api";

import { VALUE_FIELDS, differencesOf, portColumns } from "./serviceBalanceModel";
import { summarizePorts, type PortGroup } from "./serviceRosterModel";
import { useSigningWords } from "./useSigningWords";

const props = defineProps<{
  now: ServiceSnapshot;
  before?: ServiceSnapshot;
  beforeLabel?: string;
  nowLabel?: string;
  /** Names the list or the table for a screen reader. */
  label: string;
  /** The ports are not known here (a service that is gone), which is not "none". */
  withoutPorts?: boolean;
}>();

const { t } = useI18n();
const words = useSigningWords();

const differences = computed(() => (props.before ? differencesOf(props.before, props.now) : []));
const fields = computed(() => differences.value.filter((difference) => difference.field !== "listen"));
const ports = computed(() => {
  const listen = differences.value.find((difference) => difference.field === "listen");
  if (!listen) return undefined;
  const from = listen.declared as string[] | null;
  const to = listen.observed as string[] | null;
  // One side was cut: there is nothing to compare, so each side is shown as it is.
  if (from && to) return { cut: false as const, ...portColumns(from, to) };
  const side = (list: string[] | null) => ({ own: list ? summarizePorts(list, Infinity).all : null });
  return { cut: true as const, from: side(from), to: side(to), same: 0 };
});

const listed = computed(() => VALUE_FIELDS.filter((field) => props.now[field]).map((field) => ({ field, text: words.value(field, props.now[field]!) })));
const listedPorts = computed(() => (props.now.listen ? summarizePorts(props.now.listen, Infinity) : undefined));

/** The heading of one side, with the words "nothing else" where only the other side has ports of its own. */
function emptySide(): string {
  return ports.value?.same ? t("fleet.services.signing.dialog.noOwn") : t("fleet.services.signing.dialog.portsNone");
}
const lines = (groups: PortGroup[], unread: string[] = []): string[] => [...groups.map(words.portGroup), ...unread];
const MONO: ReadonlySet<string> = new Set(["image", "exe"]);
const SCROLL = "max-h-48 overflow-y-auto overscroll-contain rounded-sm outline-none focus-visible:ring-2 focus-visible:ring-ring";
</script>

<template>
  <table v-if="before" class="w-full table-fixed border-collapse text-left text-sm" :aria-label="label" data-testid="service-difference">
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
          <p v-if="side.own === null" class="text-muted-foreground">{{ t("fleet.services.signing.dialog.portsCut") }}</p>
          <div v-else-if="side.own.length || ('unread' in side && side.unread.length)" :class="SCROLL" tabindex="0" role="group" :aria-label="`${index === 0 ? beforeLabel : nowLabel}: ${words.field('listen')}`">
            <p v-for="line in lines(side.own, 'unread' in side ? side.unread : [])" :key="line" :class="['break-words tabular', index === 1 && 'font-medium text-foreground']">{{ line }}</p>
          </div>
          <p v-else class="text-muted-foreground">{{ emptySide() }}</p>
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
        <td :class="['break-words pb-2 pe-3 pt-0.5 [overflow-wrap:anywhere]', MONO.has(difference.field) && 'font-mono text-xs']">{{ words.value(difference.field, String(difference.declared ?? "")) }}</td>
        <td :class="['break-words pb-2 pt-0.5 font-medium text-foreground [overflow-wrap:anywhere]', MONO.has(difference.field) && 'font-mono text-xs']">{{ words.value(difference.field, String(difference.observed ?? "")) }}</td>
      </tr>
    </tbody>
  </table>

  <dl v-else class="grid gap-x-4 gap-y-1.5 text-sm sm:grid-cols-[8rem_minmax(0,1fr)]" :aria-label="label" data-testid="service-values">
    <template v-if="!withoutPorts">
      <dt class="text-muted-foreground first-letter:uppercase">{{ words.field("listen") }}</dt>
      <dd class="min-w-0">
        <span v-if="!listedPorts">{{ t("fleet.services.signing.dialog.portsCut") }}</span>
        <div v-else-if="listedPorts.all.length || listedPorts.unread.length" :class="SCROLL" tabindex="0" role="group" :aria-label="words.field('listen')">
          <p v-for="line in lines(listedPorts.all, listedPorts.unread)" :key="line" class="break-words tabular">{{ line }}</p>
        </div>
        <span v-else>{{ t("fleet.services.signing.dialog.portsNone") }}</span>
      </dd>
    </template>
    <template v-for="entry in listed" :key="entry.field">
      <dt class="text-muted-foreground first-letter:uppercase">{{ words.field(entry.field) }}</dt>
      <dd :class="['min-w-0 [overflow-wrap:anywhere]', MONO.has(entry.field) && 'font-mono text-xs leading-5']">{{ entry.text }}</dd>
    </template>
  </dl>
</template>
