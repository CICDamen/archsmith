#!/usr/bin/env node
import { readFileSync } from "node:fs";
import { Command, Option } from "commander";
import { runCatalogList, runCatalogSearch, runRender, runStudio, type Io, type StudioOptions } from "./commands.js";

const pkg = JSON.parse(readFileSync(new URL("../../package.json", import.meta.url), "utf8")) as { version: string };

const io: Io = {
  out: (s) => process.stdout.write(s),
  err: (s) => process.stderr.write(s),
};

const collect = (value: string, previous: string[]) => [...previous, value];

const program = new Command()
  .name("archsmith")
  .description("Turn diagram specs into clean draw.io architecture diagrams.")
  .version(pkg.version, "-V, --version", "print the archsmith version")
  .helpOption("-h, --help", "show help")
  .showHelpAfterError();

program
  .command("render")
  .description("validate a diagram spec and write a .drawio file")
  .argument("<spec-file>", "the diagram spec (YAML), e.g. checkout.arch.yaml")
  .option("-o, --output <path>", "where to write the drawing; '-' writes to standard output (default: next to the spec, as <name>.drawio)")
  .option("--catalog <file>", "add a catalog file; repeat to add several, later files win", collect, [] as string[])
  .action(async (specFile: string, opts: { output?: string; catalog: string[] }) => {
    process.exitCode = await runRender(specFile, opts, io);
  });

program
  .command("studio")
  .description("edit diagram specs in the browser with a live draw.io preview")
  .argument("<spec-file|dir>", "the diagram spec (YAML) to edit, created on first save if it doesn't exist; or a directory of *.arch.yaml diagrams")
  .option("--catalog <file>", "add a catalog file; repeat to add several, later files win", collect, [] as string[])
  .option("-p, --port <number>", "port to serve the studio on", "4321")
  .option("--host <address>", "address to listen on", "127.0.0.1")
  .option("--allowed-host <name>", "also serve requests for this host name, e.g. behind a proxy; repeat to add several (env: ARCHSMITH_ALLOWED_HOSTS, comma-separated)", collect, [] as string[])
  .option("--no-open", "don't open the studio in a browser")
  .option("--feedback-dir <dir>", "where ratings and lessons are kept (default: .archsmith next to the spec, or in the directory)")
  .action(async (target: string, opts: StudioOptions & { port: string }) => {
    process.exitCode = await runStudio(target, opts, io);
  });

const catalog = program.command("catalog").description("browse the service catalog");
catalog
  .command("list")
  .description("list the built-in and your catalog entries, sorted by id")
  .option("--vendor <vendor>", "only this vendor, e.g. aws or snowflake")
  .option("--role <role>", "only this role, e.g. llm-endpoint")
  .addOption(new Option("--kind <kind>", "only nodes or only groups").choices(["node", "group"]))
  .option("--all", "include the vendor icon packs (thousands of draw.io icons)")
  .option("--json", "print a JSON array instead of a table")
  .option("--catalog <file>", "add a catalog file; repeat to add several, later files win", collect, [] as string[])
  .action((opts: { vendor?: string; role?: string; kind?: string; all?: boolean; json?: boolean; catalog: string[] }) => {
    process.exitCode = runCatalogList(opts, io);
  });
catalog
  .command("search")
  .description("find entries by words, including the vendor icon packs, best match first")
  .argument("<words...>", "what to look for, e.g. redis cache")
  .option("--vendor <vendor>", "only this vendor, e.g. aws")
  .addOption(new Option("--kind <kind>", "only nodes or only groups").choices(["node", "group"]))
  .option("--limit <n>", "most entries to print", "20")
  .option("--json", "print a JSON array instead of a table")
  .option("--catalog <file>", "add a catalog file; repeat to add several, later files win", collect, [] as string[])
  .action((words: string[], opts: { vendor?: string; kind?: string; limit: string; json?: boolean; catalog: string[] }) => {
    process.exitCode = runCatalogSearch(words, opts, io);
  });

program.parseAsync(process.argv).catch((e: unknown) => {
  process.stderr.write(`error: ${e instanceof Error ? e.message : String(e)}\n`);
  process.exitCode = 1;
});
