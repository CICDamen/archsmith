/** The spec the studio starts with when the spec file doesn't exist yet. */
export const EXAMPLE_SPEC = `# A diagram spec. See docs/spec-format.md for every field.
title: My architecture
direction: left-to-right

groups:
  cloud: { service: aws-cloud, label: AWS }
  compute: { label: Compute, parent: cloud }

nodes:
  user: { service: user, label: User }
  api: { service: aws-api-gateway, group: cloud, label: API }
  app: { service: aws-lambda, group: compute, label: App }
  data: { service: aws-s3, group: cloud, label: Data }

flows:
  - { from: user, to: api, label: HTTPS }
  - { from: api, to: app }
  - { from: app, to: data, label: read }
`;
