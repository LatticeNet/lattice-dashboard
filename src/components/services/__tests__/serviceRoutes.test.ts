import assert from "node:assert/strict";
import { test } from "node:test";
import { createMemoryHistory, createRouter } from "vue-router";

import { ApiError } from "@/lib/api/client";

import { isRouteMissing, serviceIdOf, servicePath } from "../serviceRoutes.ts";

const blank = { render: () => null };
const router = createRouter({
  history: createMemoryHistory(),
  routes: [
    { path: "/services", name: "list", component: blank },
    { path: "/services/:node/:supervisor/:name+", name: "service-detail", component: blank },
    { path: "/platform/cloud", redirect: (to) => ({ path: "/services", query: to.query, hash: to.hash }) },
  ],
});

test("the address of a page and the id it names are the same thing, whatever the name holds", () => {
  const ids = [
    "service:node_a1/systemd/nginx.service",
    "service:node_a1/systemd/worker@2.service",
    "service:node_a1/systemd-user/1000/sync.service",
    "service:node_a1/compose/shop/web",
    "service:node_a1/process/0/python3",
    "service:node_a1/container/a b?c#d%e:f",
    `service:node_a1/systemd/${"n".repeat(120)}.service`,
  ];
  for (const id of ids) {
    const to = router.resolve(servicePath(id)!);
    assert.equal(to.name, "service-detail", id);
    assert.equal(serviceIdOf(to.params), id);
  }
  assert.equal(servicePath("service:node_a1/systemd/worker@2.service"), "/services/node_a1/systemd/worker@2.service");
});

test("what is no service has no page", () => {
  for (const id of ["", "cert:n1/lineage/certbot/shop.example", "service:n1", "service:n1/systemd", "service:n1/systemd/", "service:n1//x"]) assert.equal(servicePath(id), undefined, id);
});

test("the old address of the list keeps its filters and the row a link names", async () => {
  await router.push("/platform/cloud?services.row=service:n1/systemd/nginx.service&services.q=nginx");
  assert.equal(router.currentRoute.value.path, "/services");
  assert.deepEqual({ ...router.currentRoute.value.query }, { "services.row": "service:n1/systemd/nginx.service", "services.q": "nginx" });
});

test("a server that does not know the address is told from one that does not have the service", () => {
  // The client takes the status for the code when the answer has no error body.
  assert.equal(isRouteMissing(new ApiError(404, "404", "404 page not found")), true);
  assert.equal(isRouteMissing(new ApiError(404, "not_found", "service not found")), false);
  assert.equal(isRouteMissing(new ApiError(502, "502", "bad gateway")), false);
  assert.equal(isRouteMissing(new Error("offline")), false);
  assert.equal(isRouteMissing(undefined), false);
});
