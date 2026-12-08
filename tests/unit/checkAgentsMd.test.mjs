// The AGENTS.md size check (scripts/check-agents-md.mjs), on a made-up tree in a temp folder and on the repo itself.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { LIMIT, countChars, findAgentsFiles, checkAgentsFiles, main } from '../../scripts/check-agents-md.mjs';

function tree(files) {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'agents-md-'));
    for (const [rel, text] of Object.entries(files)) {
        fs.mkdirSync(path.dirname(path.join(root, rel)), { recursive: true });
        fs.writeFileSync(path.join(root, rel), text);
    }
    return root;
}
const run = (root, limit) => { const lines = []; return { code: main(root, limit, (l) => lines.push(l)), lines }; };

test('characters are code points, not bytes or UTF-16 units', () => {
    assert.equal(countChars('abc'), 3);
    assert.equal(countChars('é🚀'), 2);
});

test('finds every AGENTS.md, skipping installs, builds and the lab output', () => {
    const root = tree({
        'AGENTS.md': 'a', 'tools/lab/AGENTS.md': 'b', 'docs/README.md': 'c',
        'node_modules/x/AGENTS.md': 'd', 'tools/lab/out/src-main/AGENTS.md': 'e', 'dist/AGENTS.md': 'f',
    });
    const rel = findAgentsFiles(root).map((f) => path.relative(root, f).split(path.sep).join('/'));
    assert.deepEqual(rel, ['AGENTS.md', 'tools/lab/AGENTS.md']);
});

test('at the limit passes, one character past fails with an annotation', () => {
    const root = tree({ 'AGENTS.md': 'x'.repeat(100), 'sub/AGENTS.md': 'x'.repeat(101) });
    assert.deepEqual(checkAgentsFiles(root, 100).map((r) => [r.file, r.over]), [['AGENTS.md', false], ['sub/AGENTS.md', true]]);
    const { code, lines } = run(root, 100);
    assert.equal(code, 1);
    assert.ok(lines.includes('::error file=sub/AGENTS.md::101 characters, over the 100 limit'));
    assert.equal(run(tree({ 'AGENTS.md': 'x'.repeat(100) }), 100).code, 0);
});

test('a tree with no AGENTS.md fails, so a moved file is not a silent pass', () => {
    assert.equal(run(tree({ 'README.md': 'x' }), 100).code, 1);
});

test('the repo passes at the real limit, and a canary limit below its AGENTS.md fails', () => {
    const repo = path.resolve(import.meta.dirname, '../..');
    assert.equal(run(repo, LIMIT).code, 0);
    const biggest = Math.max(...checkAgentsFiles(repo).map((r) => r.chars));
    assert.equal(run(repo, biggest - 1).code, 1);
});
