# Proposal

## Why

The built-in catalog is 34 entries copied by hand from draw.io, so any service nobody copied falls back to a generic shape. In testing, the chat drew ElastiCache as a generic database, and SQS had no entry at all. `vendor` also allows only `aws`, `azure`, `gcp` and `generic`, so a project can't add Snowflake or Datadog as their own vendor, and a logo has to be turned into a draw.io style by hand.

draw.io already ships thousands of cloud icons in its sidebar libraries. archsmith should use them all, let people add any logo from an image file, and let Claude search everything instead of picking from a short list.

## What Changes

- **Vendor icon packs.** A script harvests every icon from draw.io's sidebar libraries at a pinned draw.io release into one pack per vendor: AWS, Azure, GCP, Kubernetes, Alibaba Cloud, Cloudflare and Salesforce (about 2,200 icons). Pack entries can be used in specs directly (`service: aws-sqs`). Ids are short and stable, taken from draw.io's icon names.
- **Layers.** Packs load first, the hand-written built-in catalog next, then the user's catalog files. A built-in entry refines a pack icon with the same id, for example to give `aws-sqs` the role `messaging`. The built-in catalog gains a handful of such entries for common services.
- **Open vendors and search words.** `vendor` becomes any kebab-case name. Entries may carry search `tags`; pack entries get draw.io's own search words.
- **Icons from image files.** A catalog entry can give `icon:` (an SVG, PNG or JPEG file next to the catalog file, or an https URL) instead of `style`. archsmith embeds the image in the `.drawio`, so the diagram opens anywhere.
- **Search.** `archsmith catalog search <words>` ranks entries from every layer. `catalog list` shows the built-in and user entries, and `--all` adds the packs.
- **Chat.** Claude gets a `find_service` tool that searches every layer. When nothing fits, Claude uses a generic shape, says so, and suggests a catalog entry the user can add.
- **Coverage test.** A test lists services that must exist for each major cloud, so removing or renaming one fails the build.

Out of scope: IBM Cloud (its sidebar builds shapes in a way the harvester can't capture), downloading packs at run time, editing catalog files from the studio, and the shared library of frequently used entries (planned separately).

## Capabilities

### New Capabilities
None.

### Modified Capabilities
- `service-catalog`: entries may give an icon file instead of a style, vendors are open, packs form a new bottom layer, and entries can be searched.
- `cli`: `catalog list` gains `--all`, and a new `catalog search` command.
- `spec-chat`: Claude searches every icon and suggests a catalog entry when nothing fits.

## Impact

- The npm package grows by about 1.2 MB of pack data, loaded once on first use.
- Specs that use an entry id now also present in a pack keep their current look: built-in and user entries win.
- `scripts/harvest-drawio.mjs` downloads draw.io sidebar files from GitHub when run. It is a maintainer step, not part of the build.
