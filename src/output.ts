import fs from "node:fs";
import path from "node:path";
import { mapToYaml } from "./io/mapfile.js";
import { svgToPng } from "./render/png.js";
import { renderSvg } from "./render/svg.js";
import { toCsv } from "./report/csv.js";
import { gapsReport } from "./report/gaps.js";
import { writeShare } from "./share/share.js";
import { readRun, rebuildScript } from "./report/build.js";
import type { MarketMap, RunInfo } from "./types.js";

export interface WrittenFiles {
  dir: string;
  files: string[];
  warnings: string[];
}

/** Writes map.svg, map.png, companies.csv, map.yaml, gaps.md (and run.json when given). No web calls. */
export function writeOutputs(dir: string, map: MarketMap, opts: { run?: RunInfo; writeYaml?: boolean } = {}): WrittenFiles {
  fs.mkdirSync(dir, { recursive: true });
  const files: string[] = [];
  const warnings: string[] = [];
  const write = (name: string, data: string | Buffer) => {
    fs.writeFileSync(path.join(dir, name), data);
    files.push(name);
  };
  const svg = renderSvg(map);
  write("map.svg", svg);
  try {
    write("map.png", svgToPng(svg));
  } catch (err) {
    warnings.push(`PNG not written: ${(err as Error).message}`);
  }
  write("companies.csv", toCsv(map));
  if (opts.writeYaml !== false) write("map.yaml", mapToYaml(map));
  write("gaps.md", gapsReport(map));
  if (opts.run) write("run.json", JSON.stringify(opts.run, null, 2) + "\n");
  try {
    write("rebuild.mjs", rebuildScript(map, opts.run ?? readRun(dir)));
  } catch (err) {
    warnings.push(`rebuild.mjs not written: ${(err as Error).message}`);
  }
  const share = writeShare(dir, map);
  files.push(...share.files);
  warnings.push(...share.warnings);
  return { dir, files, warnings };
}
