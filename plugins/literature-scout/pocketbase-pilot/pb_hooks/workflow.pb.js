routerAdd(
  "GET",
  "/api/readcube/workflow/snapshot",
  (e) => {
    return require(__hooks + "/lib/workflow.js").handle(e, "snapshot");
  },
  $apis.requireAuth("discovery_workflows")
);
routerAdd(
  "POST",
  "/api/readcube/workflow/append",
  (e) => {
    return require(__hooks + "/lib/workflow.js").handle(e, "append");
  },
  $apis.requireAuth("discovery_workflows")
);
routerAdd(
  "PUT",
  "/api/readcube/workflow/profile",
  (e) => {
    return require(__hooks + "/lib/workflow.js").handle(e, "profile");
  },
  $apis.requireAuth("discovery_workflows")
);
