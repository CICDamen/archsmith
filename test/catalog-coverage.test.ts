import { describe, expect, test } from "vitest";
import { builtinCatalog, entrySchema } from "../src/catalog/index.js";
import { packEntries } from "../src/catalog/packs.js";
import { labelBelow } from "../src/layout/layout.js";

/** Services common enough that a diagram should never fall back to a generic shape for them. */
const MUST_HAVE: Record<string, string[]> = {
  aws: [
    "aws-s3", "aws-lambda", "aws-ec2", "aws-ecs", "aws-eks", "aws-fargate", "aws-rds", "aws-aurora", "aws-dynamodb",
    "aws-elasticache", "aws-sqs", "aws-sns", "aws-eventbridge", "aws-kinesis", "aws-managed-streaming-for-kafka",
    "aws-step-functions", "aws-api-gateway", "aws-cloudfront", "aws-route-53", "aws-cognito", "aws-secrets-manager",
    "aws-cloudwatch", "aws-redshift", "aws-glue", "aws-athena", "aws-sagemaker", "aws-bedrock",
  ],
  azure: [
    "azure-blob-storage", "azure-functions", "azure-aks", "azure-sql", "azure-openai", "azure-apim", "azure-ai-search",
    "azure-service-bus", "azure-event-hubs", "azure-cache-redis", "azure-cosmos-db", "azure-key-vaults",
    "azure-app-services", "azure-monitor", "azure-application-insights", "azure-front-doors", "azure-container-registries",
    "azure-data-factory", "azure-databricks",
  ],
  gcp: [
    "gcp-cloud-storage", "gcp-cloud-run", "gcp-vertex-ai", "gcp-gke", "gcp-compute-engine", "gcp-cloud-sql", "gcp-alloydb",
    "gcp-spanner", "gcp-bigquery", "gcp-pub-sub", "gcp-memorystore", "gcp-firestore", "gcp-cloud-functions",
    "gcp-dataflow", "gcp-cloud-cdn", "gcp-cloud-dns", "gcp-cloud-logging", "gcp-key-management-service", "gcp-looker",
  ],
  kubernetes: ["kubernetes-pod", "kubernetes-deploy", "kubernetes-svc", "kubernetes-ing", "kubernetes-ns"],
};

describe("coverage of common services", () => {
  test.each(Object.entries(MUST_HAVE))("%s", (_vendor, ids) => {
    const catalog = builtinCatalog();
    expect(ids.filter((id) => !catalog.has(id))).toEqual([]);
  });
});

describe("pack integrity", () => {
  const entries = packEntries();

  test("every pack entry is a valid catalog entry", () => {
    const bad = entries.filter((e) => !entrySchema.safeParse({ id: e.id, name: e.name, kind: e.kind, vendor: e.vendor, role: e.role, style: e.style, tags: e.tags }).success);
    expect(bad.map((e) => e.id)).toEqual([]);
  });

  test("pack ids are unique and start with the vendor", () => {
    const ids = entries.map((e) => e.id);
    expect(new Set(ids).size).toBe(ids.length);
    expect(entries.filter((e) => !e.id.startsWith(`${e.vendor}-`)).map((e) => e.id)).toEqual([]);
  });

  test("every node icon fits a 64 by 64 box and its style names an image or shape", () => {
    const nodes = entries.filter((e) => e.kind === "node");
    expect(nodes.filter((e) => Math.max(e.width, e.height) !== 64 || Math.min(e.width, e.height) <= 0).map((e) => e.id)).toEqual([]);
    expect(nodes.filter((e) => !/image=|shape=|resIcon=|prIcon=/.test(e.style)).map((e) => e.id)).toEqual([]);
    expect(nodes.filter((e) => !labelBelow(e.style)).map((e) => e.id)).toEqual([]);
  });
});
