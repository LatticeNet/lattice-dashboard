<script setup lang="ts">
/**
 * How whole the list of names is: when Cloudflare was read, and one sentence
 * for each part that was refused, failed, cut or is old. All well, it is one
 * quiet line. Without a token, with one that is refused and before the first
 * read it says what to do, or that there is nothing to do.
 *
 * What Cloudflare wrote stands as text beside the console's own sentence.
 */
import { computed, onScopeDispose, ref, watch } from "vue";
import { useI18n } from "vue-i18n";
import { ChevronDown, LoaderCircle, RefreshCw, TriangleAlert } from "lucide-vue-next";

import type { NamesReport } from "@/lib/api";
import { formatAge, formatClock, formatCount } from "@/lib/format";
import { gapAfter, joinTexts } from "@/lib/textGap";
import { cn } from "@/lib/utils";

import { Button } from "@/components/ui/button";

import { FOLD_BUTTON } from "../page/foldButton";
import ServerCode from "../page/ServerCode.vue";
import { isKnown } from "../servicePageModel";
import { IMPORT_PARTS, IMPORT_STATES, OFF_CODES, PART_PROBLEMS, REFUSED_CODES, allOld, importNotes, isImportStopped, zoneCount, type ImportNote } from "./namesModel";
import type { NamesSource } from "./useNamesReport";

const props = defineProps<{ report: NamesReport; source: NamesSource }>();

const { t, locale } = useI18n();

const state = computed(() => props.report.import);
/** Every age is counted to the server's time of the answer. */
const now = computed(() => Date.parse(props.report.as_of) || Date.now());
const age = (at: string | undefined): string => (Number.isNaN(Date.parse(at ?? "")) ? "" : formatAge(now.value - Date.parse(at!), locale.value));

const headline = computed((): string => {
  const { status, code, read_at } = state.value;
  const read = age(read_at);
  switch (status) {
    case "off":
      return isKnown(OFF_CODES, code) ? t(`names.import.off.${code}`) : t("names.import.off.other");
    case "refused":
      return isKnown(REFUSED_CODES, code) ? t(`names.import.refused.${code}`) : t("names.import.refused.other");
    case "never":
      return t("names.import.never");
    case "failed":
      return read ? t("names.import.failed", { age: read }) : t("names.import.failedEmpty");
    default: {
      const zones = zoneCount(state.value);
      const line = read ? t("names.import.read", { age: read }) : t("names.import.readBare");
      return zones === undefined ? line : joinTexts(line, t(zones.atLeast ? "names.import.zonesAtLeast" : "names.import.zones", { n: formatCount(zones.n) }, zones.n));
    }
  }
});
/** A code that has no sentence, printed after the one that stands in for it. */
const codeOf = computed((): string | undefined => {
  const { status, code } = state.value;
  if (status === "off") return isKnown(OFF_CODES, code) ? undefined : code;
  return status === "refused" && !isKnown(REFUSED_CODES, code) ? code : undefined;
});
/** With the token refused, what was read before stays and gets older. */
const kept = computed(() => (state.value.status === "refused" && age(state.value.read_at) ? t("names.import.kept", { age: age(state.value.read_at) }) : ""));

const old = computed(() => allOld(state.value));
const notes = computed(() => (old.value ? [] : importNotes(state.value)));
const NOTES_SHOWN = 6;
const open = ref(false);
const folds = computed(() => notes.value.length > NOTES_SHOWN + 1);
const shown = computed(() => (folds.value && !open.value ? notes.value.slice(0, NOTES_SHOWN) : notes.value));
const cut = computed(() => props.report.cut === true);
/** Off and before the first read there is no list that a name could be missing from. Any other state but "ok" is told, one without a sentence too. */
const loud = computed(() => {
  const { status } = state.value;
  const quiet = status === "ok" || ((status === "off" || status === "never") && !props.report.names.length);
  return !quiet || cut.value || notes.value.length > 0 || !!old.value;
});

const LISTED = 3;
function listOf(items: readonly string[]): string {
  const more = items.length - LISTED;
  const list = items.slice(0, LISTED).join(t("names.import.join"));
  return more > 0 ? t("names.import.listMore", { list, n: formatCount(more) }) : list;
}
function subject(note: ImportNote): string {
  if (!isKnown(IMPORT_PARTS, note.part)) return t("names.import.part.other");
  const of = note.part === "zones" ? "" : note.tunnels.length ? listOf(note.tunnels) : listOf(note.zones);
  return of ? t(`names.import.part.${note.part}`, { of }) : t(`names.import.part.${note.part}Bare`);
}
function sentence(note: ImportNote): string {
  const read = age(note.readAt);
  const values = { part: subject(note), age: read };
  switch (note.problem) {
    case "denied":
      return isKnown(IMPORT_PARTS, note.part) ? t("names.import.problem.denied", { ...values, permission: t(`names.import.permission.${note.part}`) }) : t("names.import.problem.deniedBare", values);
    case "failed":
      return t(read ? "names.import.problem.failed" : "names.import.problem.failedEmpty", values);
    case "cut":
      return note.old && read ? t("names.import.problem.cutOld", values) : t("names.import.problem.cut", values);
    case "never":
    case "old":
      return t(`names.import.problem.${note.problem}`, values);
    default:
      return t("names.import.problem.other", values);
  }
}

/* -------------------------------- read now -------------------------------- */

const answer = ref("");
/** For a screen reader only: on screen the line above has a new age. */
const ended = ref("");
/** The button is off until the server takes the question again. */
const held = ref(false);
let release: ReturnType<typeof setTimeout> | undefined;
onScopeDispose(() => clearTimeout(release));

const waits = computed(() => {
  const until = Date.parse(state.value.wait_until ?? "");
  return until > now.value ? t("names.import.wait", { time: formatClock(new Date(until)) }) : "";
});
const busy = computed(() => props.source.busy.value);
const off = computed(() => busy.value || held.value || !!waits.value || props.source.asking.value);

async function readNow(): Promise<void> {
  if (off.value) return;
  answer.value = "";
  const result = await props.source.readNow();
  switch (result.kind) {
    case "started":
      return;
    case "noToken":
      answer.value = t("names.import.answer.noToken");
      return;
    case "refused":
      answer.value = t("names.import.answer.refused", { reason: result.message });
      return;
    case "unclear":
      answer.value = result.message ? t("names.import.answer.unclear", { reason: result.message }) : t("names.import.answer.unclearBare");
      return;
    case "tooEarly":
      answer.value = result.wait ? t("names.import.answer.tooEarly", { n: result.wait }, result.wait) : t("names.import.answer.tooEarlyBare");
      if (!result.wait) return;
      held.value = true;
      clearTimeout(release);
      release = setTimeout(() => {
        held.value = false;
        answer.value = "";
      }, result.wait * 1000);
  }
}
// What was answered before a read says nothing after it.
watch(busy, (now) => {
  answer.value = "";
  ended.value = now || isImportStopped(state.value) ? "" : t("names.import.ended");
});
const live = computed(() => (busy.value ? t("names.import.running") : waits.value || answer.value));
</script>

<template>
  <section aria-labelledby="names-import" class="space-y-1.5 text-sm" :data-status="state.status" data-testid="names-import">
    <h2 id="names-import" class="sr-only">{{ t("names.import.title") }}</h2>
    <div class="flex flex-wrap items-center gap-x-3 gap-y-1.5">
      <p :class="cn('flex min-w-0 max-w-prose items-start gap-1.5 [overflow-wrap:anywhere]', loud ? 'text-foreground' : 'text-muted-foreground')" data-testid="names-import-line">
        <TriangleAlert v-if="loud" class="mt-0.5 size-4 shrink-0 text-warning-text" aria-hidden="true" />
        <span class="min-w-0">{{ headline }}<template v-if="codeOf">{{ gapAfter(headline) }}<ServerCode kind="reason" :code="codeOf" /></template><template v-if="!isKnown(IMPORT_STATES, state.status)">{{ gapAfter(headline) }}<ServerCode kind="state" :code="state.status" /></template><template v-if="kept">{{ codeOf ? " " : gapAfter(headline) }}{{ kept }}</template></span>
      </p>
      <!-- Off with aria-disabled and not disabled: the focus stays on it while the read runs. -->
      <Button
        v-if="source.mayReadNow.value && !isImportStopped(state)"
        variant="outline"
        size="sm"
        type="button"
        class="aria-disabled:cursor-default aria-disabled:opacity-60 pointer-coarse:min-h-11"
        :aria-disabled="off || undefined"
        aria-describedby="names-import-live"
        data-testid="names-read-now"
        @click="readNow"
      >
        <LoaderCircle v-if="busy || source.asking.value" class="motion-safe:animate-spin" aria-hidden="true" />
        <RefreshCw v-else aria-hidden="true" />
        {{ t("names.import.readNow") }}
      </Button>
      <!-- Always there and only its text changes, or a screen reader misses the first one. -->
      <p id="names-import-live" :class="live ? 'min-w-0 text-muted-foreground [overflow-wrap:anywhere]' : 'sr-only'" role="status" data-testid="names-import-live">{{ live || ended }}</p>
    </div>
    <p v-if="cut" class="max-w-prose ps-[1.375rem]" data-testid="names-cut">{{ t("names.import.cut") }}</p>
    <p v-if="old" class="max-w-prose ps-[1.375rem]" data-testid="names-import-old">{{ t("names.import.allOld", { age: age(old) }) }}</p>
    <template v-if="notes.length">
      <ul class="max-w-prose list-disc space-y-1 ps-9 text-muted-foreground marker:text-warning-text" data-testid="names-import-notes">
        <li v-for="note in shown" :key="note.key" class="[overflow-wrap:anywhere]" :data-part="note.part" :data-problem="note.problem">
          <span class="text-foreground">{{ sentence(note) }}</span>
          <template v-if="!isKnown(IMPORT_PARTS, note.part)">{{ gapAfter(sentence(note)) }}<ServerCode kind="kind" :code="note.part" /></template>
          <template v-if="!isKnown(PART_PROBLEMS, note.problem)">{{ isKnown(IMPORT_PARTS, note.part) ? gapAfter(sentence(note)) : " " }}<ServerCode kind="state" :code="note.problem" /></template>
          <template v-if="note.code || note.message">{{ isKnown(IMPORT_PARTS, note.part) && isKnown(PART_PROBLEMS, note.problem) ? gapAfter(sentence(note)) : " " }}{{ t("names.import.error") }}{{ gapAfter(t("names.import.error")) }}<span class="font-mono text-xs">{{ [note.code, note.message].filter(Boolean).join(" ") }}</span></template>
        </li>
      </ul>
      <button v-if="folds" type="button" :class="cn(FOLD_BUTTON, 'ms-9')" :aria-expanded="open" @click="open = !open">
        {{ open ? t("names.import.fewer") : t("names.import.all", { n: formatCount(notes.length) }) }}
        <ChevronDown :class="cn('size-3.5 transition-transform', open && 'rotate-180')" aria-hidden="true" />
      </button>
    </template>
    <p v-if="loud" class="ps-[1.375rem] text-muted-foreground" data-testid="names-prove-nothing">{{ t("servicePage.names.provesNothing") }}</p>
  </section>
</template>
