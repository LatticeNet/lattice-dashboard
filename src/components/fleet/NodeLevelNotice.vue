<script setup lang="ts">
/**
 * On a machine's page: what it says about itself in a sentence, and, when it
 * began to report less than anybody accepted, the list with one action to
 * accept it. The action names the list on screen, so it never covers an item
 * that appeared after the operator looked; the server then answers 409 and the
 * page reads the machine again.
 */
import { computed, ref } from "vue";
import { useI18n } from "vue-i18n";
import { Check, EyeOff, OctagonPause, RefreshCw } from "lucide-vue-next";

import { ApiError, api, type Node } from "@/lib/api";
import { acceptanceList, isKnownItem, levelMark, orderedItems, unaccepted } from "@/lib/nodeLevel";
import { toast } from "@/lib/toast";
import { Button } from "@/components/ui/button";

const props = defineProps<{ node: Node; canAdmin: boolean }>();
/** The machine as the server holds it now has to be read again. */
const emit = defineEmits<{ changed: [] }>();

const { t } = useI18n();
const accepting = ref(false);
const readAgain = ref(false);

const mark = computed(() => levelMark(props.node));
const less = computed(() => unaccepted(props.node));
const itemWords = (items: readonly string[]) => items.map((item) => (isKnownItem(item) ? t(`orders.withheld.items.${item}`) : item));
const all = computed(() => itemWords(orderedItems(props.node.agent_withheld ?? [])));
const news = computed(() => itemWords(less.value ?? []));

async function accept(): Promise<void> {
  if (accepting.value) return;
  accepting.value = true;
  readAgain.value = false;
  try {
    await api.nodes.acceptLevel(props.node.id, acceptanceList(props.node));
    toast.success(t("orders.level.accepted", { name: props.node.name || props.node.id }));
  } catch (error) {
    if (error instanceof ApiError && error.isVersionConflict) readAgain.value = true;
    else toast.error(error instanceof Error ? error.message : t("orders.level.acceptFailed"));
  } finally {
    accepting.value = false;
    emit("changed");
  }
}
</script>

<template>
  <div v-if="node.agent_frozen || mark || less" class="space-y-3" data-testid="node-level">
    <p v-if="node.agent_frozen" class="flex items-start gap-2 text-sm font-medium text-warning-text" data-testid="node-frozen">
      <OctagonPause class="mt-0.5 size-4 shrink-0" aria-hidden="true" />
      <span>{{ $t("orders.level.frozen.sentence") }}</span>
    </p>
    <div v-if="mark" class="flex items-start gap-2 text-sm text-muted-foreground">
      <EyeOff class="mt-0.5 size-4 shrink-0" aria-hidden="true" />
      <div class="min-w-0">
        <p>{{ $t(`orders.level.${mark}.sentence`) }}</p>
        <details v-if="all.length && !less" class="mt-0.5 text-xs">
          <summary class="cursor-pointer underline decoration-dotted underline-offset-2 pointer-coarse:min-h-11 pointer-coarse:content-center">{{ $t("orders.level.showList", { n: all.length }) }}</summary>
          <p class="mt-1 max-w-prose">{{ all.join($t("orders.withheld.join")) }}</p>
        </details>
      </div>
    </div>
    <section v-if="less" class="space-y-2 rounded-md border border-warning/40 bg-warning/5 p-3 text-sm" aria-live="polite" data-testid="node-reports-less">
      <h3 class="font-medium">{{ $t("orders.level.lessTitle") }}</h3>
      <p v-if="readAgain" class="text-warning-text">{{ $t("orders.level.readAgain") }}</p>
      <p class="max-w-prose text-muted-foreground">{{ $t("orders.level.lessBody") }}</p>
      <ul class="flex flex-wrap gap-1.5">
        <li v-for="item in news" :key="item" class="rounded-sm border border-border bg-background px-1.5 py-0.5 text-xs">{{ item }}</li>
      </ul>
      <div class="flex flex-wrap items-center gap-3">
        <Button type="button" variant="outline" size="sm" :disabled="accepting || !canAdmin" data-testid="accept-level" @click="accept">
          <RefreshCw v-if="accepting" class="size-4 animate-spin" aria-hidden="true" />
          <Check v-else class="size-4" aria-hidden="true" />
          {{ $t("orders.level.accept") }}
        </Button>
        <span v-if="!canAdmin" class="text-xs text-muted-foreground">{{ $t("orders.stop.needsAdmin") }}</span>
      </div>
    </section>
  </div>
</template>
