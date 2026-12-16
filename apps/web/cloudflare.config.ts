import { bindings, defineConfig, defineWorker } from "cf/config";

export default defineConfig({
  worker: defineWorker({
    name: "famsaving",
    entrypoint: "vinext/server/fetch-handler",
    compatibilityDate: "2026-12-16",
    compatibilityFlags: ["nodejs_compat"],
    workersDev: true,
    placement: {
      region: "aws:eu-west-1",
    },
    observability: {
      enabled: true,
      logs: { enabled: true, headSamplingRate: 1 },
      traces: { enabled: true, headSamplingRate: 0.1 },
    },
    assets: {
      htmlHandling: "none",
      notFoundHandling: "none",
      runWorkerFirst: ["/*", "!/_next/static/*", "!/*/_next/static/*"],
    },
    env: {
      ASSETS: bindings.assets(),
      HYPERDRIVE: bindings.hyperdrive({ id: "acc7c58cee94436b88a826d1fbfb9289" }),
      RECEIPTS_BUCKET: bindings.r2({ name: "famsaving-receipts" }),
      SUPABASE_URL: bindings.text("https://iplauuylleqnoyivicnq.supabase.co"),
      DATABASE_URL: bindings.secret(),
      RECEIPT_SIGNING_SECRET: bindings.secret(),
    },
  }),
});
