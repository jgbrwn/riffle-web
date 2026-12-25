// Compresses every file of a build at the highest setting, beside it as
// <file>.br and <file>.gz, where that saves anything. The Worker picks one.
//   node scripts/compress.mjs <directory>
import { createHash } from "node:crypto";
import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { availableParallelism } from "node:os";
import { join } from "node:path";
import { promisify } from "node:util";
import zlib from "node:zlib";

const brotli = promisify(zlib.brotliCompress), gzip = promisify(zlib.gzip);
const c = zlib.constants;
// Results by content: most files are the same from one version to the next.
const cache = join(process.argv[2], "../compressed");
mkdirSync(cache, { recursive: true });
const files = readdirSync(process.argv[2], { recursive: true, withFileTypes: true })
  .filter((f) => f.isFile() && !/\.(br|gz)$/.test(f.name)).map((f) => join(f.parentPath, f.name));
const total = { raw: 0, br: 0, gz: 0 };

async function one(file) {
  const data = readFileSync(file);
  const kept = join(cache, createHash("sha256").update(data).digest("hex"));
  if (!existsSync(kept + ".gz")) {
    writeFileSync(kept + ".br", await brotli(data, { params: {
    [c.BROTLI_PARAM_QUALITY]: 11, [c.BROTLI_PARAM_LGWIN]: 24, [c.BROTLI_PARAM_SIZE_HINT]: data.length,
    [c.BROTLI_PARAM_MODE]: /\.(m?js|css|html|json)$/.test(file) ? c.BROTLI_MODE_TEXT : c.BROTLI_MODE_GENERIC } }));
    writeFileSync(kept + ".gz", await gzip(data, { level: 9 }));
  }
  const br = readFileSync(kept + ".br"), gz = readFileSync(kept + ".gz");
  const worth = br.length < data.length * 0.97;
  if (worth) {
    copyFileSync(kept + ".br", file + ".br");
    copyFileSync(kept + ".gz", file + ".gz");
  }
  total.raw += data.length;
  total.br += worth ? br.length : data.length;
  total.gz += worth ? gz.length : data.length;
}

const todo = [...files];
await Promise.all(Array.from({ length: Math.min(4, availableParallelism()) }, async () => { while (todo.length) await one(todo.pop()); }));
const mb = (n) => (n / 1e6).toFixed(1) + " MB";
console.log(`${files.length} files: ${mb(total.raw)}, brotli ${mb(total.br)}, gzip ${mb(total.gz)}`);
