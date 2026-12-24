<script setup lang="ts">
/**
 * One way from outside to the service, drawn as connected stage cards:
 *
 *   ┌──────────────────┐     ┌──────────────────┐     ┌──────────────────┐     ┌──────────────────┐
 *   │ 🌐 DNS    A rec  │ ──► │ 🖥 Host          │ ──► │ ⇄ Reverse proxy  │ ──► │ 📦 Target service│
 *   │ bark.roobli.org  │     │ [cd]-pulse-nano  │     │ nginx  [:443]    │     │ Bark   [:7001]   │
 *   └──────────────────┘     │ From Cloudflare  │     │ From a config..  │     │ From a config..  │
 *                            └──────────────────┘     └──────────────────┘     └──────────────────┘
 *
 * The connector arrow is solid only where somebody saw or stated the step.
 * Where nobody did, it becomes dashed and the reason stands inside the card it
 * would lead into. Nothing here is a verdict, so no step has a colour or a tick
 * for being right: a source is where it was learned from, not a proof.
 */
import { computed, toRef, type Component } from "vue";
import { useI18n } from "vue-i18n";
import { RouterLink, type RouteLocationRaw } from "vue-router";
import {
  ArrowLeftRight,
  Box,
  CircleAlert,
  CircleHelp,
  CornerDownRight,
  ExternalLink,
  Globe,
  Lock,
  Server,
  Waypoints,
} from "lucide-vue-next";

import { formatCount } from "@/lib/format";
import { gapAfter } from "@/lib/textGap";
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
  /** Inside the expanded row of the Names table, where the parent row already shows simple Access states. */
  hideSimpleAccess?: boolean;
}>();

const { t } = useI18n();
const words = useServicePageWords(toRef(props, "now"));

const places = computed(() => placeSteps(props.steps, props.columns));

function target(step: PathStep): RouteLocationRaw | undefined {
  if (!step.id || step.self) return undefined;
  if (step.kind === "machine") return words.machineTarget(step.id);
  return step.kind === "service" ? words.serviceTarget(step.id) : undefined;
}

function isDestination(step: PathStep, index: number): boolean {
  return step.self || (index === props.steps.length - 1 && step.kind === "service");
}

function roleKey(step: PathStep, index: number): string {
  if (step.kind === "service") return isDestination(step, index) ? "service" : "proxy";
  if (step.kind === "end") return step.end === "nowhere" ? "nowhere" : "end";
  if (isKnown(["name", "tunnel", "machine", "forward", "outside", "hidden"] as const, step.kind)) return step.kind;
  return "end";
}

function roleLabel(step: PathStep, index: number): string {
  return t(`servicePage.reached.role.${roleKey(step, index)}`);
}

function roleIcon(step: PathStep, index: number): Component {
  switch (roleKey(step, index)) {
    case "name":
      return Globe;
    case "tunnel":
      return Waypoints;
    case "machine":
      return Server;
    case "proxy":
      return ArrowLeftRight;
    case "service":
      return Box;
    case "forward":
      return CornerDownRight;
    case "outside":
      return ExternalLink;
    case "hidden":
      return Lock;
    case "nowhere":
      return CircleAlert;
    default:
      return CircleHelp;
  }
}

function nameOf(step: PathStep): string {
  if (step.kind === "hidden") return t("servicePage.reached.hidden");
  if (step.end === "outside" && step.gap === "address_unknown") return t("servicePage.end.address");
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

/** Shown as a top-right header pill when it is a short tag (record type, VPN line count, port forward). */
function headerBadge(step: PathStep): string {
  if (step.kind === "tunnel") return "";
  return detailOf(step);
}

/**
 * Unproxied DNS records always have `access.state === "no_effect"`, which only
 * repeats that the record is not proxied. Inside an expanded Names row, simple
 * Access states without extra policy/host/path details are also already shown
 * in the row's Cloudflare Access column above.
 */
function showsAccess(step: PathStep): boolean {
  const access = step.access;
  if (!access || access.state === "no_effect") return false;
  if (props.hideSimpleAccess && access.state === "none") return false;
  return true;
}

function hasVisibleDetail(step: PathStep): boolean {
  return Boolean(
    !isKnown(HOP_KINDS, step.kind) ||
      step.wildcard ||
      showsAccess(step) ||
      step.gap !== undefined ||
      step.was,
  );
}

const reasonOf = (step: PathStep): string | undefined => words.reason(step.gap, step.ofRecord, step.arrival);

/** Text in the mono face: what a machine or a server reads, not a title. */
const isMono = (step: PathStep): boolean => step.kind === "name" || step.kind === "forward" || step.kind === "outside";
</script>

<template>
  <ol
    class="path"
    :data-long="columns > STATIONS_ACROSS || undefined"
    :aria-label="label"
    :style="{ '--columns': columns }"
    data-testid="service-path"
  >
    <li
      v-for="(step, index) in steps"
      :key="step.key"
      class="step"
      :style="{ '--at': places[index]!.at, '--span': places[index]!.span }"
      :data-span-many="places[index]!.span > 1 || undefined"
      :data-kind="step.kind"
      :data-self="step.self || undefined"
      :data-destination="isDestination(step, index) || undefined"
      :data-gap="step.gap !== undefined || undefined"
      :data-end="step.end"
      data-testid="service-step"
    >
      <span class="mark" aria-hidden="true" />
      <!-- The connector into the next station: broken when nobody saw it. -->
      <span v-if="index < steps.length - 1" class="wire" :data-gap="steps[index + 1]!.gap !== undefined || undefined" aria-hidden="true" />
      <div class="content">
        <div class="step-head" aria-hidden="true">
          <span class="role-badge" :data-role="roleLabel(step, index)">
            <component :is="roleIcon(step, index)" class="size-3.5 shrink-0" />
          </span>
          <span
            v-if="headerBadge(step)"
            class="kind-pill"
            :data-proxied="step.proxied || undefined"
            :data-badge="headerBadge(step)"
          />
        </div>
        <div class="name">
          <!-- Its own name is the title of the page, so two lines of it are enough under every path. -->
          <component
            :is="target(step) ? RouterLink : 'span'"
            v-bind="target(step) ? { to: target(step) } : {}"
            :class="cn(
              'step-title [overflow-wrap:anywhere]',
              isMono(step) && 'font-mono text-[13px]',
              isDestination(step, index) ? 'line-clamp-2 font-semibold text-foreground' : step.kind === 'hidden' || step.kind === 'end' ? 'font-medium text-muted-foreground' : 'font-medium text-foreground',
              step.end === 'nowhere' && 'font-semibold text-warning-text',
              target(step) && 'inline-flex items-center rounded-sm underline decoration-border underline-offset-4 outline-none hover:decoration-foreground focus-visible:ring-2 focus-visible:ring-ring pointer-coarse:min-h-11',
            )"
          >{{ nameOf(step) }}</component>
          <span v-if="step.at" class="port-pill font-mono tabular [overflow-wrap:anywhere]">{{ step.at }}</span>
          <span v-if="step.self" class="self-pill"><span class="sr-only select-none">(</span>{{ t("servicePage.reached.thisService") }}<span class="sr-only select-none">)</span></span>
        </div>
        <div v-if="step.source || hasVisibleDetail(step)" class="step-foot">
          <SourceLabel v-if="step.source" class="source" :source="step.source" :now="now" />
          <div v-if="detailOf(step) || step.wildcard || step.access || step.gap !== undefined || !isKnown(HOP_KINDS, step.kind)" :class="cn('detail', !hasVisibleDetail(step) && 'sr-only select-none')">
            <p v-if="!isKnown(HOP_KINDS, step.kind)"><ServerCode kind="kind" :code="step.kind" /></p>
            <p v-if="detailOf(step)" class="sr-only select-none">{{ detailOf(step) }}</p>
            <p v-if="step.wildcard">{{ t("servicePage.reached.wildcard") }}{{ gapAfter(t("servicePage.reached.wildcard")) }}<span class="font-mono text-foreground">{{ step.wildcard }}</span></p>
            <AccessNote v-if="step.access" :class="!showsAccess(step) && 'sr-only select-none'" :access="step.access" :name="step.label" :now="now" />
            <p v-if="step.end && !isKnown(PATH_ENDS, step.end)"><ServerCode kind="end" :code="step.end" /></p>
            <p v-if="step.gap !== undefined" class="gap-note text-foreground" data-testid="service-gap">
              <template v-if="step.gap && !reasonOf(step)">
                <template v-if="!step.end">{{ t("servicePage.reached.gap") }}{{ t("servicePage.stop") }}{{ gapAfter(t("servicePage.stop")) }}</template>
                <ServerCode kind="reason" :code="step.gap" />
              </template>
              <span v-else-if="step.end" class="inline-block first-letter:uppercase">{{ reasonOf(step) ?? t("servicePage.section.noReason") }}</span>
              <template v-else>{{ step.gap ? t("servicePage.reached.gapReason", { reason: reasonOf(step) }) : t("servicePage.section.notKnownBare") }}</template>
            </p>
            <p v-if="step.was" data-testid="service-was">{{ words.was(step.was, step.end) }}</p>
          </div>
        </div>
        <!-- Keep hidden detail nodes mounted for screen readers & tests even when step-foot is visually omitted -->
        <div
          v-else-if="detailOf(step) || step.access"
          class="detail sr-only select-none"
        >
          <p v-if="detailOf(step)">{{ detailOf(step) }}</p>
          <AccessNote v-if="step.access" :access="step.access" :name="step.label" :now="now" />
        </div>
      </div>
    </li>
  </ol>
</template>

<style scoped>
.path {
  --wire: color-mix(in oklab, var(--foreground) 42%, var(--border));
  display: flex;
  flex-direction: column;
  gap: 0;
  margin: 0;
  padding: 0;
  list-style: none;
}

.step {
  position: relative;
  display: flex;
  flex-direction: column;
  min-width: 0;
}

.mark {
  display: none;
}

.content {
  order: 1;
  display: flex;
  flex-direction: column;
  gap: 0.375rem;
  min-width: 0;
  padding: 0.625rem 0.75rem;
  border: 1px solid color-mix(in oklab, var(--border) 88%, var(--foreground) 12%);
  border-radius: 0.5rem;
  background: color-mix(in oklab, var(--card) 92%, var(--muted) 8%);
  font-size: 0.875rem;
  line-height: 1.25rem;
}

.step[data-destination] .content {
  border-color: color-mix(in oklab, var(--foreground) 32%, var(--border));
  background: color-mix(in oklab, var(--muted) 50%, var(--card));
  box-shadow: inset 3px 0 0 0 var(--foreground);
}

.step[data-gap] .content,
.step[data-kind="hidden"] .content,
.step[data-kind="end"] .content {
  border-style: dashed;
  background: color-mix(in oklab, var(--muted) 25%, var(--card));
}

.step[data-end="nowhere"] .content {
  border-color: color-mix(in oklab, var(--warning-text) 45%, var(--border));
  background: color-mix(in oklab, var(--warning-text) 6%, var(--card));
}

.step-head {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  justify-content: space-between;
  gap: 0.375rem;
  min-height: 1.125rem;
}

.role-badge {
  display: inline-flex;
  align-items: center;
  gap: 0.3125rem;
  color: var(--muted-foreground);
  font-size: 0.6875rem;
  font-weight: 600;
  line-height: 1rem;
  letter-spacing: 0.03em;
  text-transform: uppercase;
}

.step[data-destination] .role-badge {
  color: var(--foreground);
}

.step[data-end="nowhere"] .role-badge {
  color: var(--warning-text);
}

.role-badge::after {
  content: attr(data-role);
}

.kind-pill {
  display: inline-flex;
  align-items: center;
  gap: 0.25rem;
  padding: 0.0625rem 0.375rem;
  border: 1px solid color-mix(in oklab, var(--border) 80%, transparent);
  border-radius: 0.25rem;
  background: color-mix(in oklab, var(--muted) 75%, transparent);
  color: var(--muted-foreground);
  font-size: 0.6875rem;
  font-weight: 500;
  line-height: 1rem;
}

.kind-pill[data-proxied]::before {
  inline-size: 0.375rem;
  block-size: 0.375rem;
  border-radius: 9999px;
  background: var(--warning-text);
  content: "";
}

.kind-pill::after {
  content: attr(data-badge);
}

.name {
  display: flex;
  flex-wrap: wrap;
  align-items: baseline;
  gap: 0.375rem;
  min-width: 0;
}

.name > * {
  min-width: 0;
}

.port-pill {
  display: inline-flex;
  align-items: center;
  padding: 0.0625rem 0.375rem;
  border: 1px solid color-mix(in oklab, var(--border) 90%, var(--foreground) 10%);
  border-radius: 0.25rem;
  background: color-mix(in oklab, var(--muted) 80%, var(--background));
  color: var(--foreground);
  font-size: 0.75rem;
  font-weight: 500;
  line-height: 1.125rem;
}

.self-pill {
  display: inline-flex;
  align-items: center;
  padding: 0.0625rem 0.375rem;
  border-radius: 0.25rem;
  background: color-mix(in oklab, var(--foreground) 12%, var(--muted));
  color: var(--foreground);
  font-size: 0.6875rem;
  font-weight: 500;
  line-height: 1rem;
}

.step-foot {
  display: flex;
  flex-direction: column;
  gap: 0.25rem;
  margin-block-start: auto;
  padding-block-start: 0.375rem;
  border-block-start: 1px solid color-mix(in oklab, var(--border) 55%, transparent);
}

.source {
  align-self: flex-start;
}

.detail {
  display: flex;
  flex-direction: column;
  gap: 0.25rem;
  min-width: 0;
  color: var(--muted-foreground);
  font-size: 0.75rem;
  line-height: 1.125rem;
  overflow-wrap: anywhere;
}

.gap-note {
  color: var(--muted-foreground);
}

.step[data-end="nowhere"] .gap-note {
  color: var(--foreground);
}

/* Stacked vertical connector between cards on narrow viewports or long paths */
.wire {
  order: 2;
  position: relative;
  inline-size: 2px;
  block-size: 1.25rem;
  margin-inline-start: 1.25rem;
  background: var(--wire);
}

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
  background: repeating-linear-gradient(
    to bottom,
    var(--wire) 0 4px,
    transparent 4px 8px
  );
}

@container service-page (min-width: 60rem) {
  .path:not([data-long]) {
    display: grid;
    grid-template-columns: repeat(var(--columns), minmax(0, 1fr));
    max-inline-size: calc(var(--columns) * 18rem);
    align-items: start;
  }

  .path:not([data-long]) .step {
    grid-row: 1;
    grid-column: var(--at) / span var(--span);
    flex-direction: row;
    align-items: flex-start;
  }

  .path:not([data-long]) .content {
    flex: 1 1 0%;
  }

  .path:not([data-long]) .step[data-span-many] .content {
    flex: 0 1 16.5rem;
  }

  .path:not([data-long]) .wire {
    flex: 0 0 2rem;
    align-self: flex-start;
    inline-size: auto;
    block-size: 2px;
    margin-block-start: 2.125rem;
    margin-inline: 0.375rem;
  }

  .path:not([data-long]) .step[data-span-many] .wire {
    flex: 1 0 2rem;
  }

  .path:not([data-long]) .wire:not([data-gap])::after {
    inset-block: -3px auto;
    inset-inline: auto 0;
    border: 4px solid transparent;
    border-inline-start-color: var(--wire);
    border-inline-end-width: 0;
  }

  .path:not([data-long]) .wire[data-gap] {
    background: repeating-linear-gradient(
      to right,
      var(--wire) 0 5px,
      transparent 5px 9px
    );
  }
}
</style>
