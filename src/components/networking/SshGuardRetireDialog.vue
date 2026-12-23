<script setup lang="ts">
/**
 * Give up a confirmed SSH gate that was replaced or is not wanted any more
 * (design 35, slice S2). It only records the decision: the server sends
 * nothing to the node and stops reporting the gate as missing. The note is
 * required, because the next person to see a node without its gate has
 * nothing else to go by.
 */
import { computed, ref, useId, watch } from "vue";
import { useI18n } from "vue-i18n";

import { ApiError, api } from "@/lib/api";
import { toast } from "@/lib/toast";
import { retireNoteError } from "@/views/networking/sshGuardBoardModel";

import ConfirmDialog from "@/components/common/ConfirmDialog.vue";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";

const props = defineProps<{
  /** The node whose gate is given up; null keeps the dialog closed. */
  node: { id: string; name: string } | null;
}>();
const emit = defineEmits<{ close: []; retired: [] }>();

const { t } = useI18n();
const note = ref("");
const pending = ref(false);
const failure = ref("");
const noteId = useId();
const error = computed(() => retireNoteError(note.value));
/** The name stays while the dialog fades out. */
const name = ref("");

watch(
  () => props.node,
  (node) => {
    if (!node) return;
    name.value = node.name;
    note.value = "";
    failure.value = "";
  },
  { immediate: true },
);

/** A server from before the endpoint has no such path. One that has it answers 404 only for an unknown node. */
function unsupported(err: unknown): boolean {
  return err instanceof ApiError && err.status === 404 && err.serverMessage !== "node not found";
}

async function retire(): Promise<void> {
  const node = props.node;
  if (!node || error.value) return;
  pending.value = true;
  failure.value = "";
  try {
    await api.sshGuard.retire(node.id, note.value.trim());
    toast.success(t("networking.sshGuard.retire.done", { name: node.name }));
    emit("retired");
    emit("close");
  } catch (err) {
    failure.value = unsupported(err) ? t("networking.sshGuard.retire.unsupported") : err instanceof Error ? err.message : String(err);
  } finally {
    pending.value = false;
  }
}
</script>

<template>
  <ConfirmDialog
    :open="node !== null"
    variant="default"
    :title="t('networking.sshGuard.retire.title', { name })"
    :description="t('networking.sshGuard.retire.description')"
    :confirm-label="t('networking.sshGuard.retire.confirm')"
    :pending="pending"
    :confirm-disabled="error !== undefined"
    @update:open="(open) => !open && emit('close')"
    @confirm="retire"
  >
    <div class="grid gap-1.5">
      <Label :for="noteId">{{ t("networking.sshGuard.retire.note") }}</Label>
      <Textarea
        :id="noteId"
        v-model="note"
        required
        class="min-h-20"
        :placeholder="t('networking.sshGuard.retire.notePlaceholder')"
        :disabled="pending"
        :aria-invalid="error === 'long' || undefined"
        :aria-describedby="`${noteId}-hint`"
        data-testid="retire-note"
      />
      <p :id="`${noteId}-hint`" :class="['text-xs', error === 'long' ? 'text-destructive' : 'text-muted-foreground']">
        {{ error === "long" ? t("networking.sshGuard.retire.noteLong") : t("networking.sshGuard.retire.noteHint") }}
      </p>
      <p v-if="failure" class="break-words text-sm text-destructive" role="alert">{{ failure }}</p>
    </div>
  </ConfirmDialog>
</template>
