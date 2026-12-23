import type { Reporter, SerializedError, TestCase, TestModule, Vitest } from "vite-plus/test/node";

const style = `
  :root { color-scheme: light dark; }
  body { font: 14px/1.4 system-ui, sans-serif; }
  table { border-collapse: collapse; }
  th, td { padding: 4px 12px; border: 1px solid #8884; text-align: left; }
  thead th { position: sticky; top: 0; background: Canvas; }
  tbody th { font-weight: normal; }
  .total > * { font-weight: bold; background: #8882; }
  a { color: inherit; text-decoration: none; }
  a:hover { text-decoration: underline; }
`;

const escapeHtml = (text: string) =>
  text.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll('"', "&quot;");

const formatTime = (ms: number) =>
  ms < 1000 ? `${Math.round(ms)}ms` : `${(ms / 1000).toFixed(2)}s`;

const sum = (items: number[]) => items.reduce((a, b) => a + b, 0);

/** Link to the Vitest HTML report, which has the details (errors, source code etc.). */
const link = (text: string, params: Record<string, string> = {}) =>
  `<a href="../index.html#/?${escapeHtml(new URLSearchParams(params).toString())}">${text}</a>`;

function testCell(test: TestCase): string {
  const { state } = test.result();
  let text = `✅ ${formatTime(test.diagnostic()?.duration ?? 0)}`;
  if (state === "failed") text = "❌ failed";
  else if (state === "pending") text = "❌ did not finish";
  else if (state === "skipped") {
    text = `➖ ${test.options.mode === "todo" ? "todo" : "skipped"}`;
    // NOTE: Vitest skips the tests of a suite whose hook failed, which would hide the problem
    for (let it = test.parent; it.type === "suite"; it = it.parent) {
      if (test.options.mode === "run" && it.errors().length > 0) {
        // NOTE: The error is shown on the page of the file, not of the skipped test
        return link("❌ setup failed", { file: test.module.id });
      }
    }
  }
  return link(text, { file: test.module.id, test: test.id });
}

function totalCell(modules: TestModule[]): string {
  const states = modules.map((it) => it.state());
  const icon = states.every((it) => it === "skipped")
    ? "➖"
    : states.every((it) => it === "passed" || it === "skipped")
      ? "✅"
      : "❌";
  const tests = modules.flatMap((it) => [...it.children.allTests()]);
  const testTime = sum(tests.map((it) => it.diagnostic()?.duration ?? 0));
  // NOTE: Duration of a module also has the hooks, which is where the stores are created
  const setupTime = sum(modules.map((it) => it.diagnostic().duration)) - testTime;
  const text = `${icon} ${formatTime(testTime)} + ${formatTime(Math.max(0, setupTime))} setup`;
  return link(text, modules.length === 1 ? { file: modules[0].id } : {});
}

/**
 * Writes a table of test results where every Vitest project (query engine) has its own column. It
 * goes next to the report of Vitest's `html` reporter, which has to be enabled too.
 */
export default class EngineTableReporter implements Reporter {
  private vitest!: Vitest;

  onInit(vitest: Vitest) {
    this.vitest = vitest;
  }

  async onTestRunEnd(
    testModules: ReadonlyArray<TestModule>,
    unhandledErrors: ReadonlyArray<SerializedError>,
  ) {
    const projects = this.vitest.projects.filter((project) =>
      testModules.some((it) => it.project === project),
    );
    const row = <T>(name: string, items: T[][], toCell: (items: T[]) => string, className = "") =>
      `<tr class="${className}"><th>${escapeHtml(name)}</th>${items
        .map((it) => `<td>${it.length === 0 ? "–" : toCell(it)}</td>`)
        .join("")}</tr>`;
    const byProject = (modules: readonly TestModule[]) =>
      projects.map((project) => modules.filter((it) => it.project === project));

    const rows = [row("All tests", byProject(testModules), totalCell, "total")];
    const files = [...Map.groupBy(testModules, (it) => it.relativeModuleId)];
    for (const [file, modules] of files.toSorted(([a], [b]) => a.localeCompare(b))) {
      rows.push(row(file, byProject(modules), totalCell, "total"));
      const tests = byProject(modules).map((it) =>
        it.flatMap((module) => [...module.children.allTests()]),
      );
      for (const name of new Set(tests.flat().map((it) => it.fullName))) {
        const sameTests = tests.map((it) => it.filter((test) => test.fullName === name));
        rows.push(row(name, sameTests, (it) => it.map(testCell).join("<br>")));
      }
    }

    const report = this.vitest.createReport("engines");
    await report.writeFile(
      "index.html",
      `<!doctype html>
<html lang="en">
<meta charset="utf-8">
<title>Integration tests by query engine</title>
<style>${style}</style>
<h1>Integration tests by query engine</h1>
${unhandledErrors.length > 0 ? `<p>${link(`❌ Unhandled errors: ${unhandledErrors.length}`)}</p>` : ""}
<table>
<thead><tr><th>Test</th>${projects.map((it) => `<th>${escapeHtml(it.name)}</th>`).join("")}</tr></thead>
<tbody>
${rows.join("\n")}
</tbody>
</table>
</html>
`,
    );
    this.vitest.logger.log(`Engine table written to ${report.root}/index.html`);
  }
}
