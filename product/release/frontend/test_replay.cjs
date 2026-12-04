'use strict';
const assert = require('node:assert/strict');
const {test} = require('node:test');
const {parse} = require('../../app/node_modules/node-html-parser');
require('./ol_replay.js');
const recover = globalThis.__OL_REPLAY__.recover;
const document = {createElement: tag => parse(`<${tag}></${tag}>`).firstChild};
globalThis.document = document;

// Stand-in only for the existing markdown renderer: the recovery code is loaded unchanged.
function render(message, seq, host) {
  const node = parse('<div class="msg assistant"><div class="msg__body"></div><div class="msg__acts"><button>copy</button><button>feedback</button></div></div>').firstChild;
  const body = node.querySelector('.msg__body');
  for (const text of [message.reasoning, message.content, ...(message.attachments || [])]) {
    if (!text) continue;
    const p = document.createElement('p'); p.textContent = text; body.appendChild(p);
  }
  host.appendChild(node);
  return node;
}
const user = content => ({role: 'user', content});
const final = content => ({role: 'assistant', content});
const call = (id, name, content = '') => ({role: 'assistant', content, tool_calls: [{id, type: 'function', function: {name, arguments: '{"path":"<img src=x>"}'}}]});
const result = (id, content) => ({role: 'tool', tool_call_id: id, content});
async function replay(messages, from = 0, to = messages.length, existing = null) {
  const before = JSON.stringify(messages);
  const map = await recover({session: {}, from, to, page: messages.slice(from, to), existing, total: messages.length, load: async (a, b) => messages.slice(a, b), render});
  assert.equal(JSON.stringify(messages), before, 'transcript must remain untouched');
  return map;
}
const nodes = map => [...map.values()].filter(v => v.node).map(v => v.node);

const turn = [user('question'), call('a', 'read_file', 'first explanation'), result('a', '<script>raw result A</script>'), call('b', 'bash', 'second explanation'), result('b', 'result B'), final('final answer')];
test('two calls and final recover one bubble, real text/results, and one actionbar', async () => {
  const map = await replay(turn);
  assert.equal(nodes(map).length, 1);
  const node = map.get(5).node;
  assert.equal(node.querySelectorAll('.msg__acts').length, 1);
  assert.equal(node.querySelectorAll('details').length, 2);
  assert.deepEqual(node.querySelectorAll('summary').map(n => n.textContent), ['read_file', 'bash']);
  for (const text of ['first explanation', 'second explanation', 'final answer', '<script>raw result A</script>', 'result B', '<img src=x>']) assert.ok(node.textContent.includes(text), text);
  assert.equal(node.querySelectorAll('script,img').length, 0);
  assert.ok(node.textContent.indexOf('first explanation') < node.textContent.indexOf('raw result A'));
  assert.ok(node.textContent.indexOf('raw result A') < node.textContent.indexOf('second explanation'));
  assert.ok(node.textContent.indexOf('second explanation') < node.textContent.indexOf('final answer'));
  assert.equal(map.has(0), false);
  assert.equal(map.get(1).skip, true);
});
test('quiet injected user and system notes do not split a response; real users do', async () => {
  const messages = [user('question'), call('a', 'read_file', 'before note'), {role: 'user', content: 'hidden harness', _ideMeta: {kind: 'harness_note', notice: {quiet: true}}}, {role: 'system', content: 'hidden system'}, result('a', 'found'), final('first final'), user('next question'), final('second final')];
  const map = await replay(messages);
  assert.equal(nodes(map).length, 2);
  assert.ok(map.get(5).node.textContent.includes('before note'));
  assert.ok(!nodes(map).some(n => n.textContent.includes('hidden')));
  assert.equal(map.has(6), false);
});
test('a finished assistant separates responses even without a new user', async () => {
  const map = await replay([user('question'), final('one'), final('two')]);
  assert.equal(nodes(map).length, 2);
});
test('pages anchor at final assistant: no duplicate bubble across slices', async () => {
  const first = await replay(turn, 0, 3);
  assert.equal(nodes(first).length, 0);
  assert.equal(first.get(1).skip, true);
  const last = await replay(turn, 3, 6);
  assert.equal(nodes(last).length, 1);
  assert.ok(last.get(5).node.textContent.includes('first explanation'));
});
test('existing snapshot entries survive and never join recovered content', async () => {
  const saved = {node: render(final('saved snapshot'), 2, document.createElement('div')), first: 1, last: 2};
  const skip = {skip: true};
  const existing = new Map([[1, skip], [2, saved]]);
  const map = await replay([user('question'), call('a', 'read_file', 'snapshot-owned'), final('snapshot-owned final'), call('b', 'bash', 'new text'), result('b', 'new result'), final('new final')], 0, 6, existing);
  assert.equal(map.get(1), skip);
  assert.equal(map.get(2), saved);
  assert.equal(existing.size, 2);
  assert.equal(nodes(map).length, 2);
  assert.ok(!map.get(5).node.textContent.includes('snapshot-owned'));
});
test('interrupted response retains trailing tool result and pure reasoning', async () => {
  const interrupted = [user('question'), {...call('a', 'read_file'), reasoning: 'reason only'}, result('a', 'last result after interruption')];
  const map = await replay(interrupted, 0, 2);
  assert.equal(nodes(map).length, 1);
  assert.ok(map.get(1).node.textContent.includes('last result after interruption'));
  assert.ok(map.get(1).node.textContent.includes('reason only'));
  const tail = await replay(interrupted, 2, 3);
  assert.equal(nodes(tail).length, 0);
  assert.equal(tail.get(2).skip, true);
  const reasoning = await replay([user('question'), {...final(''), reasoning: 'pure reasoning'}]);
  assert.ok(reasoning.get(1).node.textContent.includes('pure reasoning'));
});
test('multiple calls associate reversed results by tool_call_id, without invented status', async () => {
  const parallel = {...call('a', 'read_file'), tool_calls: [...call('a', 'read_file').tool_calls, ...call('b', 'bash').tool_calls]};
  const map = await replay([user('question'), parallel, result('b', 'bash failed'), result('a', 'read result'), final('answer')]);
  const cards = map.get(4).node.querySelectorAll('details');
  assert.ok(cards[0].textContent.includes('read result'));
  assert.ok(!cards[0].textContent.includes('bash failed'));
  assert.ok(cards[1].textContent.includes('bash failed'));
  assert.ok(!map.get(4).node.textContent.includes('成功'));
});
test('imports, attachments and held interactions retain their own message boundary', async () => {
  const held = {...call('b', 'write_file', 'approval'), _ideMeta: {heldSteps: [{id: 'hold'}]}};
  const imported = {...final('imported'), attachments: ['attachment'], _ideMeta: {imported: {blocks: []}}};
  const map = await replay([user('question'), call('a', 'read_file', 'before approval'), held, imported]);
  assert.equal(nodes(map).length, 3);
  assert.equal(map.get(2).first, 2);
  assert.ok(map.get(3).node.textContent.includes('attachment'));
});
test('85-event interrupted conversation and multi-window turn retain every result', async () => {
  for (const count of [42, 150]) {
    const messages = [user('question')];
    for (let i = 0; i < count; i++) messages.push(call(`c${i}`, 'read_file', `step ${i}`), result(`c${i}`, `result ${i}`));
    const map = await replay(messages, messages.length - 2, messages.length);
    const node = nodes(map)[0];
    assert.equal(nodes(map).length, 1);
    assert.equal(node.querySelectorAll('details').length, count);
    assert.equal(node.querySelectorAll('.msg__acts').length, 1);
    assert.ok(node.textContent.includes('step 0'));
    assert.ok(node.textContent.includes(`result ${count - 1}`));
  }
});
// 可见通知有自己的 transcript 位置；合并跨过它会把前面的说明挪到通知后面。
test('visible user notice stays between responses, including split pages', async () => {
  const notice = {...user('visible notice'), _ideMeta: {notice: {quiet: false}}};
  const messages = [user('question'), call('a', 'read_file', 'before notice'), result('a', 'before result'), notice, final('after notice')];
  const map = await replay(messages);
  assert.equal(nodes(map).length, 2);
  assert.equal(map.has(3), false, 'native renderer retains the notice position');
  assert.ok(map.get(1).node.textContent.includes('before notice'));
  assert.ok(!map.get(4).node.textContent.includes('before notice'));
  const early = await replay(messages, 0, 3);
  const late = await replay(messages, 3, 5);
  assert.equal(nodes(early).length, 1);
  assert.equal(nodes(late).length, 1);
  assert.equal(late.has(3), false);
  assert.ok(!late.get(4).node.textContent.includes('before notice'));
});
test('a held message keeps its own trailing tool result', async () => {
  const held = {...call('a', 'read_file', 'held'), _ideMeta: {heldSteps: [{id: 'hold'}]}};
  const map = await replay([user('question'), held, result('a', 'completed result'), final('later')]);
  assert.ok(map.get(1).node.textContent.includes('completed result'));
  assert.ok(!map.get(3).node.textContent.includes('completed result'));
});
test('empty or short pagination pages terminate cleanly without seq drift', async () => {
  const map = await recover({
    session: {}, from: 10, to: 11, page: [final('only')], existing: null, total: 20,
    load: async () => [],
    render,
  });
  assert.equal(nodes(map).length, 1);
  assert.ok(map.get(10).node.textContent.includes('only'));
});
test('leading tool entry is included in [first, last] range', async () => {
  const map = await replay([result('orphan', 'stray output'), final('answer')]);
  assert.equal(nodes(map).length, 1);
  assert.equal(map.get(1).first, 0);
  assert.equal(map.get(1).last, 1);
});
