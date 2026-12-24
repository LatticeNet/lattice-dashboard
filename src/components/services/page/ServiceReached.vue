<script setup lang="ts">
/**
 * How the service is reached: the lead of its page. Every way that Lattice
 * knows of is drawn the same (PathLine), with the service standing in one place
 * under all of them. What cannot be seen is said under them, always.
 */
import { computed, ref, toRef } from "vue";
import { useI18n } from "vue-i18n";
import { ChevronDown } from "lucide-vue-next";

import type { FleetService, ServiceReachedBy } from "@/lib/api";
import { formatCount } from "@/lib/format";
import { cn } from "@/lib/utils";

import { DOUBTS, PATHS_SHOWN, columnsOf, drawnPaths, isAnyProxied, isKnown, notVisible, ownDoubts, sectionView } from "../servicePageModel";
import { summarizePorts } from "../serviceRosterModel";
import NotVisible from "./NotVisible.vue";
import PathLine from "./PathLine.vue";
import SectionNote from "./SectionNote.vue";
import ServerCode from "./ServerCode.vue";
import { FOLD_BUTTON } from "./foldButton";

const props = defineProps<{ reached?: ServiceReachedBy; service: FleetService; now: number }>();

const { t } = useI18n();
const now = toRef(props, "now");

const all = computed(() => drawnPaths(props.reached, props.service));
const view = computed(() => sectionView(props.reached, all.value.length > 0));
const open = ref(false);
const folds = computed(() => all.value.length > PATHS_SHOWN);
const shown = computed(() => (folds.value && !open.value ? all.value.slice(0, PATHS_SHOWN) : all.value));
const columns = computed(() => columnsOf(shown.value));

/** Whether a name can lead here that is not listed. A server that reads no names leaves the section out, and then nothing is said. */
const names = computed(() => {
  const section = props.reached?.names;
  const found = section && sectionView(section);
  return found && found.state !== "ok" ? found : undefined;
});

/** What the service opens itself beyond the machine, which needs no path to be reachable. */
const direct = computed(() => {
  const beyond = summarizePorts(props.service.ports, Infinity).all.filter((group) => group.reach !== "local");
  const ports = beyond.flatMap((group) => group.ports.map((port) => ({ port, reach: group.reach })));
  if (!ports.length) return "";
  const names = ports.slice(0, 3).map(({ port, reach }) => t("fleet.services.signing.portAt", { port, reach: t(`fleet.services.ports.reach.${reach}`) }));
  const list = names.join(t("fleet.services.listJoin"));
  const more = ports.length - names.length;
  return more ? t("servicePage.reached.directMore", { ports: list, n: formatCount(more) }) : t("servicePage.reached.direct", { ports: list });
});
</script>

<template>
  <section aria-labelledby="service-reached" class="space-y-3" data-lead data-place data-section="reached">
    <h2 id="service-reached" class="text-base font-semibold text-foreground">{{ t("servicePage.reached.title") }}</h2>
    <SectionNote :view="view" :none="t('servicePage.reached.none')" :sentences="{ not_visible: t('servicePage.reached.notSeen') }" :now="now" />
    <template v-if="view.state === 'ok'">
      <!-- Each path is a clean visual row of connected stage cards. -->
      <ul class="space-y-3.5" data-testid="service-paths">
        <li v-for="path in shown" :key="path.key" data-place>
          <PathLine :steps="path.steps" :columns="columns" :label="path.title ? t('servicePage.reached.pathOf', { name: path.title }) : t('servicePage.reached.pathHidden')" :now="now" />
          <p v-for="doubt in ownDoubts(path)" :key="doubt" class="mt-1.5 text-xs leading-5 text-warning-text" data-testid="service-doubt">
            <template v-if="isKnown(DOUBTS, doubt)">{{ t(`servicePage.doubt.${doubt}`) }}</template>
            <ServerCode v-else kind="doubt" :code="doubt" />
          </p>
        </li>
      </ul>
      <button v-if="folds" type="button" :class="FOLD_BUTTON" :aria-expanded="open" data-testid="service-paths-all" @click="open = !open">
        {{ open ? t("servicePage.reached.showFewer", { n: PATHS_SHOWN }) : t("servicePage.reached.showAll", { n: formatCount(all.length) }) }}
        <ChevronDown :class="cn('size-3.5 transition-transform', open && 'rotate-180')" aria-hidden="true" />
      </button>
      <p v-if="isAnyProxied(shown)" class="max-w-prose rounded-md border border-border/70 bg-muted/30 px-2.5 py-1.5 text-xs leading-5 text-muted-foreground" data-testid="service-doubt">{{ t("servicePage.doubt.proxied") }}</p>
    </template>
    <div v-if="names || direct || view.state !== 'refused'" class="space-y-1 rounded-md border border-border/60 bg-muted/20 px-3 py-2 text-xs leading-5 text-muted-foreground">
      <div v-if="names" data-testid="service-names-gap">
        <SectionNote class="!text-xs" :view="names" :none="t('servicePage.names.none')" :lead="t('servicePage.names.lead')" :now="now" />
        <p>{{ t("servicePage.names.provesNothing") }}</p>
      </div>
      <p v-if="direct" class="[overflow-wrap:anywhere]" data-testid="service-direct">{{ direct }}</p>
      <NotVisible v-if="view.state !== 'refused'" :codes="notVisible('reached', reached)" />
    </div>
  </section>
</template>
