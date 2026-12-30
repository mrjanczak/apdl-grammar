// Run with: npm install && npm test
const fs = require('fs'), path = require('path'), assert = require('assert');
const { test } = require('node:test');
const vsctm = require('vscode-textmate'), onig = require('vscode-oniguruma');

const file = path.join(__dirname, '../grammars/apdl.tmLanguage.json');
const wasm = fs.readFileSync(require.resolve('vscode-oniguruma/release/onig.wasm'));
const grammar = onig.loadWASM(wasm.buffer.slice(wasm.byteOffset, wasm.byteOffset + wasm.length)).then(() =>
  new vsctm.Registry({
    onigLib: Promise.resolve({
      createOnigScanner: p => new onig.OnigScanner(p),
      createOnigString: s => new onig.OnigString(s),
    }),
    loadGrammar: async () => vsctm.parseRawGrammar(fs.readFileSync(file, 'utf8'), file),
  }).loadGrammar('source.apdl'));

// Tokens as [text, innermost scope without ".apdl"], leaving out plain text.
async function tokens(source) {
  let stack = vsctm.INITIAL;
  const out = [];
  for (const line of source.split('\n')) {
    const r = (await grammar).tokenizeLine(line, stack);
    stack = r.ruleStack;
    for (const t of r.tokens) {
      const text = line.slice(t.startIndex, t.endIndex).trim();
      const scope = t.scopes[t.scopes.length - 1].replace(/\.apdl$/, '');
      if (text && !scope.startsWith('source')) out.push([text, scope]);
    }
  }
  return out;
}
const has = async (src, text, scope) => {
  const t = await tokens(src);
  assert.ok(t.some(x => x[0] === text && x[1] === scope), `${text} is not ${scope}: ${JSON.stringify(t)}`);
};

test('commands, any case and shortened', async () => {
  for (const c of ['NSEL', 'nsel', 'FINI', 'FINISH', 'K']) await has(`${c},1`, c, 'support.function.command');
  for (const c of ['/PREP7', '/solu', '/SOL']) await has(c, c, 'entity.name.function.slash');
  for (const c of ['*IF', '*enddo']) await has(c, c, 'keyword.control');
  await has('*GET,a,NODE,0,COUNT', '*GET', 'keyword.other.star');
});
test('names ANSYS would not accept are not commands', async () => {
  for (const c of ['FIN', '/POST', 'NSELX'])
    assert.ok(!(await tokens(c)).some(t => /command|slash/.test(t[1])), c);
});
test('assignments win over commands of the same name', async () => {
  await has('L = 10', 'L', 'variable.other.assignment');
  await has('A(1,2)=5', 'A', 'variable.other.assignment');
});
test('$ starts a new statement', async () => {
  await has('FINISH $/CLEAR', '/CLEAR', 'entity.name.function.slash');
  await has('cmsel,all $allsel', 'allsel', 'support.function.command');
});
test('command names used as arguments are not commands', async () => {
  await has('ESIZE,K', 'K', 'variable.other');
});
test('comments', async () => {
  await has('NSEL,ALL ! pick', '! pick'.slice(1).trim(), 'comment.line.exclamation');
  await has("/COM, it's text", "/COM, it's text", 'comment.line.command');
});
test('strings and titles end with their line', async () => {
  await has("x='abc\nNSEL,ALL", 'NSEL', 'support.function.command');
  await has("/TITLE, don't\nNSEL,ALL", 'NSEL', 'support.function.command');
  await has("/CWD,'%dir%'", '%dir%', 'variable.other.substitution');
});
test('*MSG text covers the next line and its continuations', async () => {
  const t = await tokens('*MSG,UI\nSOLVE it &\nthen SAVE\nNSEL,ALL');
  assert.ok(!t.some(x => x[0] === 'SOLVE' || x[0] === 'SAVE'));
  assert.ok(t.some(x => x[0] === 'NSEL' && x[1] === 'support.function.command'));
});
test('format lines, elements, functions, numbers and operators', async () => {
  await has('*VWRITE,a\n(F8.2,E12.4)', '(F8.2,E12.4)', 'string.unquoted.format');
  await has('ET,1,SHELL181', 'SHELL181', 'support.type.element');
  await has('x=NX(1)', 'NX', 'support.function.builtin');
  await has('MP,EX,1,2.1e11', '2.1e11', 'constant.numeric');
  await has('*IF,a,EQ,1,THEN', 'EQ', 'keyword.operator.word');
  await has('*GO,:end\n:end', ':end', 'entity.name.label');
});
