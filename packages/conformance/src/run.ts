import { Harness } from "./harness.ts";
import { describe, FILES, person, tests } from "./kit.ts";

export interface Report {
  passed: number;
  failed: { name: string; covers: string[]; error: string }[];
  skipped: { name: string; why: string }[];
}

const TIME_LIMIT = 60_000;

export async function run(command: string[], options: { only?: string[]; stopAtFirst?: boolean; log?: (line: string) => void } = {}): Promise<Report> {
  const log = options.log ?? (() => {});
  const report: Report = { passed: 0, failed: [], skipped: [] };
  const h = new Harness(command);
  try {
    let features: string[];
    try {
      await h.start();
      const p = await person(h);
      const { artifact } = await p.call("artifacts/install", { description: describe(), files: FILES });
      features = (await (await p.open(artifact)).call("runtime/info", {})).features;
    } catch (error) {
      report.failed.push({ name: "setting up: sign in, install, open and ask who is there", covers: [], error: String(error) });
      log(`FAIL  setting up\n      ${error}`);
      return report;
    }

    for (const test of tests) {
      if (options.only && !test.covers.some((id) => options.only!.includes(id))) continue;
      if ((test.onlyWith && !features.includes(test.onlyWith)) || (test.onlyWithout && features.includes(test.onlyWithout))) {
        const why = test.onlyWith ? `the runtime does not offer ${test.onlyWith}` : `the runtime offers ${test.onlyWithout}`;
        report.skipped.push({ name: test.name, why });
        log(`skip  ${test.name} (${why})`);
        continue;
      }
      let timer: NodeJS.Timeout | undefined;
      try {
        const late = new Promise<never>((_, reject) => (timer = setTimeout(() => reject(new Error("took too long")), TIME_LIMIT)));
        await Promise.race([test.run(h), late]);
        report.passed++;
        log(`pass  ${test.name}`);
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        report.failed.push({ name: test.name, covers: test.covers, error: message });
        log(`FAIL  ${test.name} [${test.covers.join(", ")}]\n      ${message.replaceAll("\n", "\n      ")}`);
        if (options.stopAtFirst) break;
      } finally {
        clearTimeout(timer);
      }
    }
  } finally {
    h.close();
  }
  return report;
}
