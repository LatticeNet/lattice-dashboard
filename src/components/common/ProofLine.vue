<script setup lang="ts">
/**
 * The proof line (design 23, section 3.1; design 22's signature element):
 * what the page last read, when, and what it held.
 *
 *   observed 12s ago · 34 nodes · 2 offline
 *
 * Six states, from proofModel. A failed read never prints a count: without a
 * read there is no number, only the reason and a retry. A failed refresh
 * keeps the last good segments, muted, behind "last good 3m ago". A page that
 * does not poll prints no age, because nobody promised the next read.
 *
 * The dot between two facts belongs to the second and lies in the gap before
 * it; the line clips its left edge, so a fact that starts a new row on a
 * phone has no dot before it and leaves none behind at the end of the last.
 *
 * Bind it with useProof: `<ProofLine v-bind="proof" :segments="..." />`.
 */
import { computed } from "vue";
import { useI18n } from "vue-i18n";
import { RouterLink, type RouteLocationRaw } from "vue-router";
import { useNow } from "@vueuse/core";
import { RefreshCw } from "lucide-vue-next";

import { formatAge } from "@/lib/format";
import { cn } from "@/lib/utils";
import type { ProofState } from "./proofModel";

export interface ProofSegment {
  key: string;
  text: string;
  /**
   * `default` is the line's own colour; `strong` marks the fact the line is
   * about (Terminal's transport and shell); `muted` is a side note, which
   * the page shows by placing it after the facts, not by greying it further
   * (a lighter grey fell to 2.9:1 in light mode); `warning` and
   * `destructive` carry a state.
   */
  tone?: "default" | "strong" | "muted" | "warning" | "destructive";
  /** A segment with somewhere to go (the audited sessions, the offline nodes). */
  to?: RouteLocationRaw;
}

const props = withDefaults(
  defineProps<{
    state: ProofState;
    observedAt?: number | null;
    segments?: ProofSegment[];
    /** The page's poll interval; carried for completeness, the state already reflects it. */
    pollMs?: number;
    /** Why the last read failed, for `stale` and `failed`. */
    error?: string | null;
    /** The page itself says why the last read brought nothing, so `stale` gives only the age. */
    reasonSaid?: boolean;
    class?: string;
  }>(),
  { observedAt: null, segments: () => [], pollMs: 0, error: null, class: undefined },
);

const emit = defineEmits<{ retry: [] }>();

const { t, locale } = useI18n();
const now = useNow({ interval: 1000 });

const age = computed(() =>
  props.observedAt == null ? "" : formatAge(now.value.getTime() - props.observedAt, locale.value),
);

const TONE: Record<NonNullable<ProofSegment["tone"]>, string> = {
  default: "",
  strong: "text-foreground",
  muted: "text-muted-foreground",
  warning: "text-warning-text",
  destructive: "text-destructive",
};

/**
 * Stale segments are the last good read: shown, but never in a state colour.
 * The "last good" lead in amber already says they are old, so they keep the
 * line's readable grey.
 */
function segmentClass(segment: ProofSegment): string {
  if (props.state === "stale") return "text-muted-foreground";
  return TONE[segment.tone ?? "default"];
}

/** The dot before a fact, in the 24 px gap to its left. */
const DOT = "relative before:absolute before:-left-4 before:text-muted-foreground/50 before:content-['·'/'']";

const showSegments = computed(() => props.state !== "loading" && props.state !== "failed");
const lead = computed(() => {
  switch (props.state) {
    case "observed":
    case "refreshing":
      return age.value ? t("common.proof.observed", { age: age.value }) : "";
    case "stale":
      return age.value ? t("common.proof.lastGood", { age: age.value }) : "";
    default:
      return "";
  }
});
</script>

<template>
  <p
    :class="cn('-ms-0.5 flex min-w-0 flex-wrap items-center gap-x-6 gap-y-1 overflow-x-clip ps-0.5 font-mono text-xs leading-5 tabular text-muted-foreground', props.class)"
    :data-state="state"
    data-testid="proof-line"
  >
    <template v-if="state === 'loading'">
      <span>{{ $t('common.proof.reading') }}</span>
    </template>

    <template v-else-if="state === 'failed'">
      <span class="min-w-0 break-words text-destructive">
        {{ error ? $t('common.proof.notRead', { reason: error }) : $t('common.proof.notReadBare') }}
      </span>
      <button
        type="button"
        class="inline-flex h-6 items-center rounded-sm border border-border px-2 font-sans text-xs text-foreground outline-none transition-colors hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring pointer-coarse:h-11 pointer-coarse:px-3"
        @click="emit('retry')"
      >
        {{ $t('common.actions.retry') }}
      </button>
    </template>

    <template v-else>
      <span v-if="lead || state === 'refreshing'" :class="cn('inline-flex items-center gap-2', state === 'stale' && 'text-warning-text')">
        {{ lead }}
        <RefreshCw v-if="state === 'refreshing'" class="size-3 animate-spin text-muted-foreground/70" aria-hidden="true" />
      </span>
      <span v-if="state === 'stale' && !reasonSaid" :class="cn('min-w-0 text-warning-text', lead && DOT)">
        <span class="break-words">{{ error ? $t('common.proof.refreshFailed', { reason: error }) : $t('common.proof.noAnswer') }}</span>
      </span>
      <template v-for="(segment, index) in showSegments ? segments : []" :key="segment.key">
        <span :class="(index > 0 || lead || state === 'stale') && DOT">
          <RouterLink
            v-if="segment.to"
            :to="segment.to"
            :class="cn('rounded-sm underline decoration-dotted underline-offset-2 outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring pointer-coarse:inline-flex pointer-coarse:min-h-11 pointer-coarse:items-center', segmentClass(segment))"
          >
            {{ segment.text }}
          </RouterLink>
          <span v-else :class="segmentClass(segment)">{{ segment.text }}</span>
        </span>
      </template>
    </template>
  </p>
</template>
