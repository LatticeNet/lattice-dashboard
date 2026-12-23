<script setup lang="ts">
/**
 * Before orders go out again: how many tasks waited while they were stopped,
 * and what becomes of them. Cancelling is chosen, because orders were stopped
 * for a reason and one of those tasks may be it. When the number is not known
 * the choice stays, since tasks may be there.
 */
import { useId } from "vue";

defineProps<{
  /** Null when nobody can say. */
  waiting: number | null;
  /** Machines whose own switch stays on: their tasks do not run either way. */
  held?: readonly string[];
  /** The choice is on its way to the server. */
  disabled?: boolean;
}>();
const keep = defineModel<boolean>("keep", { required: true });
const id = useId();
const choices = [
  { value: "cancel", keep: false },
  { value: "keep", keep: true },
] as const;
</script>

<template>
  <fieldset :disabled="disabled" class="space-y-3 text-sm disabled:opacity-60" data-testid="waiting-tasks">
    <legend class="mb-3 font-medium">{{ waiting === null ? $t("orders.stop.waiting.unknown") : $t("orders.stop.waiting.some", { n: waiting }, waiting) }}</legend>
    <div class="grid gap-2">
      <label
        v-for="choice in choices"
        :key="choice.value"
        class="flex cursor-pointer has-[:disabled]:cursor-default items-start gap-3 rounded-md border border-border px-3 py-2 has-[:checked]:border-primary has-[:checked]:bg-primary/5 has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-ring pointer-coarse:min-h-11"
      >
        <input
          type="radio"
          :name="`${id}-tasks`"
          :value="choice.value"
          :checked="keep === choice.keep"
          class="mt-0.5 size-4 shrink-0 accent-primary focus-visible:outline-none"
          :data-testid="`waiting-${choice.value}`"
          @change="keep = choice.keep"
        />
        <span class="min-w-0">
          <span class="block font-medium">{{ $t(`orders.stop.waiting.${choice.value}`) }}</span>
          <span class="block text-xs text-muted-foreground">{{ $t(`orders.stop.waiting.${choice.value}Hint`) }}</span>
        </span>
      </label>
    </div>
    <p v-if="keep && held?.length" class="break-words text-xs text-warning-text" role="status">{{ $t("orders.stop.waiting.stillWaiting", { names: held.join($t("orders.withheld.join")) }, held.length) }}</p>
  </fieldset>
</template>
