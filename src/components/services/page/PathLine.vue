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
 * under that. The width is measured in rem, so larger text turns it as a
 * narrower window does.
 */
import { computed, toRef } from "vue";
import { useI18n } from "vue-i18n";
import { RouterLink, type RouteLocationRaw } from "vue-router";

import { formatCount } from "@/lib/format";
import { cn } from "@/lib/utils";

import { ACCESS_STATES, HOP_KINDS, PATH_ENDS, isKnown, placeSteps, type PathStep } from "../servicePageModel";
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
  return step.label;
}

/** What else is known of the step itself: the record of a name, how many VPN lines, who forwards. */
function detailOf(step: PathStep): string {
  if (step.lines) return t("servicePage.reached.lines", { n: formatCount(step.lines) }, step.lines);
  if (step.kind === "forward") return t("servicePage.reached.forward");
  if (step.record) return t(step.proxied ? "servicePage.reached.proxied" : "servicePage.reached.record", { type: step.record });
  return step.proxied ? t("servicePage.reached.proxiedBare") : "";
}

function accessOf(step: PathStep): string {
  const access = step.access;
  if (!access || !isKnown(ACCESS_STATES, access.state)) return "";
  if (access.state === "ok" && access.app) return t("servicePage.access.okApp", { app: access.app });
  const reason = access.state === "not_known" ? words.reason(access.reason) : undefined;
  return reason ? t("servicePage.access.notKnownReason", { reason }) : t(`servicePage.access.${access.state}`);
}

/** Text in the mono face: what a machine or a server reads, not a title. */
const isMono = (step: PathStep): boolean => step.kind === "name" || step.kind === "forward";
</script>

<template>
  <ol class="path" :aria-label="label" :style="{ '--columns': columns }" data-testid="service-path">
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
        <div v-if="detailOf(step) || step.access || step.gap !== undefined || !isKnown(HOP_KINDS, step.kind)" class="detail">
          <p v-if="!isKnown(HOP_KINDS, step.kind)"><ServerCode kind="kind" :code="step.kind" /></p>
          <p v-if="detailOf(step)">{{ detailOf(step) }}</p>
          <p v-if="accessOf(step)">
            {{ accessOf(step) }}<template v-if="step.access!.reason && !words.reason(step.access!.reason)">. <ServerCode kind="reason" :code="step.access!.reason" /></template>
          </p>
          <p v-else-if="step.access"><ServerCode kind="access" :code="step.access.state" /></p>
          <p v-if="step.end && !isKnown(PATH_ENDS, step.end)"><ServerCode kind="end" :code="step.end" /></p>
          <p v-if="step.gap !== undefined" class="text-foreground" data-testid="service-gap">
            <template v-if="step.gap && !words.reason(step.gap)">
              <template v-if="!step.end">{{ t("servicePage.reached.gap") }}. </template>
              <ServerCode kind="reason" :code="step.gap" />
            </template>
            <span v-else-if="step.end" class="inline-block first-letter:uppercase">{{ words.reason(step.gap) ?? t("servicePage.section.notKnownBare") }}</span>
            <template v-else>{{ step.gap ? t("servicePage.reached.gapReason", { reason: words.reason(step.gap) }) : t("servicePage.section.notKnownBare") }}</template>
          </p>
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
  .path {
    display: grid;
    grid-template-columns: repeat(var(--columns), minmax(0, 1fr));
  }

  .step {
    grid-row: 1;
    grid-column: var(--at) / span var(--span);
    padding-block: 1rem 0;
    padding-inline: 0 1.25rem;
  }

  .step:last-child {
    padding-inline-end: 0;
  }

  .mark {
    inset-block-start: 0;
  }

  .wire {
    inset-block: calc(var(--dot) / 2 - 1px) auto;
    inset-inline: var(--dot) 0;
    inline-size: auto;
    block-size: 2px;
  }

  .wire:not([data-gap])::after {
    inset-block: -3px auto;
    inset-inline: auto 0;
    border: 4px solid transparent;
    border-inline-start-color: var(--wire);
    border-inline-end-width: 0;
  }

  .wire[data-gap] {
    background:
      linear-gradient(var(--wire), var(--wire)) left / 25% 100% no-repeat,
      linear-gradient(var(--wire), var(--wire)) right / 25% 100% no-repeat;
  }

  .content {
    flex-direction: column;
    flex-wrap: nowrap;
    align-items: flex-start;
    justify-content: flex-start;
  }

  .name {
    flex: none;
    max-width: 100%;
    font-size: 1rem;
    line-height: 1.5rem;
  }

  .detail {
    flex-basis: auto;
    /* A station whose line runs over several columns still reads as one. */
    max-width: 24rem;
  }
}
</style>
