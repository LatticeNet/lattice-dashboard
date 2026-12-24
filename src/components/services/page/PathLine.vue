<script setup lang="ts">
/**
 * One way from outside to the service, as a line with a station for each step.
 *
 *   [ ]-------  /  -------[ ]-------------->[ ]------------->[#]
 *   push.example.org      edge-02           nginx :443       Bark :7001
 *                         Not known: ...    From a config..  From a config..
 *
 * The line is drawn only where somebody saw or stated the step. Where nobody
 * did, it breaks, and the reason stands under the step it would lead into. A
 * path that stops before the service ends in an empty station that says where
 * and why. Nothing here is a verdict, so no step has a colour or a tick for
 * being right: a source is where it was learned from, not a proof.
 *
 * Next to each other from 60rem of the page's own width, below each other
 * under that and where there are too many (STATIONS_ACROSS). The width is measured in rem, so larger text turns it as a
 * narrower window does.
 */
import { computed, toRef } from "vue";
import { useI18n } from "vue-i18n";
import { RouterLink, type RouteLocationRaw } from "vue-router";

import { formatCount } from "@/lib/format";
import { cn } from "@/lib/utils";

import { HOP_KINDS, PATH_ENDS, STATIONS_ACROSS, isKnown, placeSteps, type PathStep } from "../servicePageModel";
import AccessNote from "./AccessNote.vue";
import ServerCode from "./ServerCode.vue";
import SourceLabel from "./SourceLabel.vue";
import { useServicePageWords } from "./useServicePageWords";

const props = defineProps<{
  steps: readonly PathStep[];
  /** How many columns all the paths of the section share. */
  columns: number;
  label: string;
  now: number;
}>();

const { t } = useI18n();
const words = useServicePageWords(toRef(props, "now"));

const places = computed(() => placeSteps(props.steps, props.columns));

function target(step: PathStep): RouteLocationRaw | undefined {
  if (!step.id || step.self) return undefined;
  if (step.kind === "machine") return words.machineTarget(step.id);
  return step.kind === "service" ? words.serviceTarget(step.id) : undefined;
}

function nameOf(step: PathStep): string {
  if (step.kind === "hidden") return t("servicePage.reached.hidden");
  if (step.kind === "end") return t(`servicePage.end.${isKnown(PATH_ENDS, step.end) ? step.end : "other"}`);
  if (step.kind === "tunnel" && !step.label) return t("servicePage.reached.hiddenTunnel");
  return step.label;
}

/** What else is known of the step itself: the record of a name, how many VPN lines, who forwards. */
function detailOf(step: PathStep): string {
  if (step.lines) return t("servicePage.reached.lines", { n: formatCount(step.lines) }, step.lines);
  if (step.kind === "forward") return t("servicePage.reached.forward");
  if (step.kind === "tunnel") return t("servicePage.reached.tunnel");
  if (step.record) return t(step.proxied ? "servicePage.reached.proxied" : "servicePage.reached.record", { type: step.record });
  return step.proxied ? t("servicePage.reached.proxiedBare") : "";
}

const reasonOf = (step: PathStep): string | undefined => words.reason(step.gap, step.ofRecord);
/** Which machine had the address, and until when Lattice saw it there. */
function wasOf(step: PathStep): string {
  if (!step.was) return "";
  const date = words.day(step.was.until);
  return date ? t("servicePage.reached.was", { machine: step.was.label, date }) : t("servicePage.reached.wasBare", { machine: step.was.label });
}

/** Text in the mono face: what a machine or a server reads, not a title. */
const isMono = (step: PathStep): boolean => step.kind === "name" || step.kind === "forward" || step.kind === "outside";
</script>

<template>
  <ol class="path" :data-long="columns > STATIONS_ACROSS || undefined" :aria-label="label" :style="{ '--columns': columns }" data-testid="service-path">
    <li
      v-for="(step, index) in steps"
      :key="step.key"
      class="step"
      :style="{ '--at': places[index]!.at, '--span': places[index]!.span }"
      :data-kind="step.kind"
      :data-self="step.self || undefined"
      :data-gap="step.gap !== undefined || undefined"
      :data-end="step.end"
      data-testid="service-step"
    >
      <span class="mark" aria-hidden="true" />
      <!-- The way into the next station belongs to it: broken when nobody saw it. -->
      <span v-if="index < steps.length - 1" class="wire" :data-gap="steps[index + 1]!.gap !== undefined || undefined" aria-hidden="true" />
      <div class="content">
        <div class="name">
          <!-- Its own name is the title of the page, so two lines of it are enough under every path. -->
          <component
            :is="target(step) ? RouterLink : 'span'"
            v-bind="target(step) ? { to: target(step) } : {}"
            :class="cn(
              '[overflow-wrap:anywhere]',
              isMono(step) && 'font-mono',
              step.self ? 'line-clamp-2 font-semibold' : step.kind === 'hidden' || step.kind === 'end' ? '' : 'font-medium',
              step.end === 'nowhere' && 'font-medium text-warning-text',
              target(step) && 'inline-flex items-center rounded-sm underline decoration-border underline-offset-4 outline-none hover:decoration-foreground focus-visible:ring-2 focus-visible:ring-ring pointer-coarse:min-h-11',
            )"
          >{{ nameOf(step) }}</component>
          <span v-if="step.at" class="font-mono tabular text-foreground [overflow-wrap:anywhere]">{{ step.at }}</span>
          <span v-if="step.self" class="sr-only">({{ t("servicePage.reached.thisService") }})</span>
        </div>
        <SourceLabel v-if="step.source" class="source" :source="step.source" :now="now" />
        <div v-if="detailOf(step) || step.wildcard || step.access || step.gap !== undefined || !isKnown(HOP_KINDS, step.kind)" class="detail">
          <p v-if="!isKnown(HOP_KINDS, step.kind)"><ServerCode kind="kind" :code="step.kind" /></p>
          <p v-if="detailOf(step)">{{ detailOf(step) }}</p>
          <p v-if="step.wildcard">{{ t("servicePage.reached.wildcard") }} <span class="font-mono text-foreground">{{ step.wildcard }}</span></p>
          <AccessNote v-if="step.access" :access="step.access" :name="step.label" :now="now" />
          <p v-if="step.end && !isKnown(PATH_ENDS, step.end)"><ServerCode kind="end" :code="step.end" /></p>
          <p v-if="step.gap !== undefined" class="text-foreground" data-testid="service-gap">
            <template v-if="step.gap && !reasonOf(step)">
              <template v-if="!step.end">{{ t("servicePage.reached.gap") }}. </template>
              <ServerCode kind="reason" :code="step.gap" />
            </template>
            <span v-else-if="step.end" class="inline-block first-letter:uppercase">{{ reasonOf(step) ?? t("servicePage.section.noReason") }}</span>
            <template v-else>{{ step.gap ? t("servicePage.reached.gapReason", { reason: reasonOf(step) }) : t("servicePage.section.notKnownBare") }}</template>
          </p>
          <p v-if="wasOf(step)" data-testid="service-was">{{ wasOf(step) }}</p>
        </div>
      </div>
    </li>
  </ol>
</template>

<style scoped>
.path {
  --line: 1.5rem;
  --dot: 0.625rem;
  --wire: color-mix(in oklab, var(--foreground) 60%, var(--background));
}

@media (pointer: coarse) {
  .path {
    --line: 2.75rem;
  }
}

.step {
  position: relative;
  min-width: 0;
  padding-inline-start: 1.5rem;
  padding-block-end: 0.75rem;
}

.step:last-child {
  padding-block-end: 0;
}

.mark {
  position: absolute;
  inset-block-start: calc((var(--line) - var(--dot)) / 2);
  inset-inline-start: 0;
  box-sizing: border-box;
  inline-size: var(--dot);
  block-size: var(--dot);
  border: 2px solid var(--foreground);
  border-radius: 2px;
}

.step[data-self] .mark {
  background: var(--foreground);
}

.step[data-kind="hidden"] .mark,
.step[data-kind="end"] .mark {
  border-color: var(--muted-foreground);
  border-style: dashed;
}

/* From under this mark to the top of the next one. */
.wire {
  position: absolute;
  inset-block: calc((var(--line) + var(--dot)) / 2) calc((var(--dot) - var(--line)) / 2);
  inset-inline-start: calc(var(--dot) / 2 - 1px);
  inline-size: 2px;
  background: var(--wire);
}

/* The way in is told by its direction. A gap leads nowhere, so it has none. */
.wire:not([data-gap])::after {
  position: absolute;
  inset-block-end: 0;
  inset-inline-start: -3px;
  border: 4px solid transparent;
  border-block-start-color: var(--wire);
  border-block-end-width: 0;
  content: "";
}

.wire[data-gap] {
  background:
    linear-gradient(var(--wire), var(--wire)) top / 100% 25% no-repeat,
    linear-gradient(var(--wire), var(--wire)) bottom / 100% 25% no-repeat;
}

.content {
  display: flex;
  flex-wrap: wrap;
  justify-content: space-between;
  column-gap: 0.75rem;
  font-size: 0.875rem;
  line-height: 1.25rem;
}

.name {
  display: flex;
  flex: 1 1 8rem;
  flex-wrap: wrap;
  align-items: center;
  column-gap: 0.375rem;
  min-width: 0;
  min-height: var(--line);
}

.name > * {
  min-width: 0;
}

.detail {
  flex-basis: 100%;
  min-width: 0;
  color: var(--muted-foreground);
  font-size: 0.75rem;
  line-height: 1.125rem;
  overflow-wrap: anywhere;
}

@container service-page (min-width: 60rem) {
  .path:not([data-long]) {
    display: grid;
    grid-template-columns: repeat(var(--columns), minmax(0, 1fr));
  }

  .path:not([data-long]) .step {
    grid-row: 1;
    grid-column: var(--at) / span var(--span);
    padding-block: 1rem 0;
    padding-inline: 0 1.25rem;
  }

  .path:not([data-long]) .step:last-child {
    padding-inline-end: 0;
  }

  .path:not([data-long]) .mark {
    inset-block-start: 0;
  }

  .path:not([data-long]) .wire {
    inset-block: calc(var(--dot) / 2 - 1px) auto;
    inset-inline: var(--dot) 0;
    inline-size: auto;
    block-size: 2px;
  }

  .path:not([data-long]) .wire:not([data-gap])::after {
    inset-block: -3px auto;
    inset-inline: auto 0;
    border: 4px solid transparent;
    border-inline-start-color: var(--wire);
    border-inline-end-width: 0;
  }

  .path:not([data-long]) .wire[data-gap] {
    background:
      linear-gradient(var(--wire), var(--wire)) left / 25% 100% no-repeat,
      linear-gradient(var(--wire), var(--wire)) right / 25% 100% no-repeat;
  }

  .path:not([data-long]) .content {
    flex-direction: column;
    flex-wrap: nowrap;
    align-items: flex-start;
    justify-content: flex-start;
  }

  .path:not([data-long]) .name {
    flex: none;
    max-width: 100%;
    font-size: 1rem;
    line-height: 1.5rem;
  }

  .path:not([data-long]) .detail {
    flex-basis: auto;
    /* A station whose line runs over several columns still reads as one. */
    max-width: 24rem;
  }
}
</style>
