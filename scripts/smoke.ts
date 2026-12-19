// Debug: render fixtures and print what the collector and measured checks see.
// npm run smoke -- cafe signup
import { capture } from "../src/core/capture";
import { launchPlaywright } from "../src/node/playwright";
import { serveDir } from "../src/node/static";
import { verifyAll } from "../src/core/verify";

const srv = await serveDir("public");
const b = await launchPlaywright();
for (const f of process.argv.slice(2)) {
  const cap = await capture(b, `${srv.url}/fixtures/${f}.html`);
  const v = verifyAll(cap, null);
  console.log(`== ${f}: ${cap.elements.length} elements, ${cap.renderMs}ms`);
  for (const e of cap.elements) console.log(` #${e.id} ${e.kind} ${e.tag} name=${JSON.stringify(e.name.slice(0,30))} tab=${e.tabIndexOrder} bg=${e.bgKind ?? ""} gt=${e.gt ?? ""}`);
  console.log(" pixel:", JSON.stringify(cap.pixel));
  for (const x of v.findings) console.log(` F ${x.type} #${x.element} ${x.measured ?? ""} gt=${x.gt ?? "-"} [${x.sources}]`);
}
await b.close(); await srv.close();
