// Every AGENTS.md must stay under LIMIT characters: each agent's session loads it whole. Run by the `AGENTS.md size`
// check (.github/workflows/agents-md-size.yml) on PRs that change one; `node scripts/check-agents-md.mjs [root]`.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const LIMIT = 60000;
// Folders that hold no AGENTS.md of ours: installs, builds and the lab's copies of other commits.
const SKIP = new Set(['node_modules', '.git', '.claude', 'out', 'dist', 'dist-cassette']);

// Characters as a reader counts them (code points), not UTF-16 units or bytes.
export const countChars = (text) => [...text].length;

export function findAgentsFiles(root) {
    const found = [];
    (function walk(dir) {
        for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
            if (e.isDirectory()) { if (!SKIP.has(e.name)) walk(path.join(dir, e.name)); }
            else if (e.name === 'AGENTS.md') found.push(path.join(dir, e.name));
        }
    })(root);
    return found.sort();
}

// One row per AGENTS.md under root, with its size and whether it is over the limit.
export function checkAgentsFiles(root, limit = LIMIT) {
    return findAgentsFiles(root).map((file) => {
        const chars = countChars(fs.readFileSync(file, 'utf8'));
        return { file: path.relative(root, file).split(path.sep).join('/'), chars, over: chars > limit };
    });
}

// Prints the rows (GitHub annotations for those over) and returns the exit code.
export function main(root = '.', limit = LIMIT, log = console.log) {
    const rows = checkAgentsFiles(root, limit);
    if (!rows.length) { log('::error::no AGENTS.md found'); return 1; }
    for (const r of rows) {
        log(`${r.file}: ${r.chars} characters`);
        if (r.over) log(`::error file=${r.file}::${r.chars} characters, over the ${limit} limit`);
    }
    return rows.some((r) => r.over) ? 1 : 0;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
    process.exitCode = main(process.argv[2] || '.');
}
