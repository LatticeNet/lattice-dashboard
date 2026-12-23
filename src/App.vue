<script setup lang="ts">
// Root component. The authenticated shell (sidebar/header/Toaster) lives in
// layout/AppLayout.vue; the /login route renders outside the shell. Keeping the
// root minimal lets vue-router own the top-level surface.
//
// OrderStepUp is the second factor dialog in front of orders (lib/api/orders).
// It is here and not in a page, so it opens above the page an order came from.
import { RouterView } from "vue-router";

import OrderStepUp from "@/components/common/OrderStepUp.vue";
</script>

<template>
  <RouterView />
  <OrderStepUp />
</template>
