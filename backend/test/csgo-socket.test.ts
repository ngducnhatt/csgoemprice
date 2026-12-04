import { test } from 'node:test';
import assert from 'node:assert/strict';
import { CsgoSocketSession, encodeEvent, parseEvent } from '../src/csgo-socket';

const identity = { uid: 42, model: { id: 42 }, authorizationToken: 'tok', signature: 'sig' };

function harness() {
  const sent: string[] = [];
  const events: { event: string; data: unknown }[] = [];
  let authenticated = 0;
  const session = new CsgoSocketSession({
    identity,
    send: (f) => sent.push(f),
    onEvent: (event, data) => events.push({ event, data }),
    onAuthenticated: () => (authenticated += 1),
  });
  return { session, sent, events, authenticated: () => authenticated };
}

test('parseEvent đọc đúng tên sự kiện và payload', () => {
  const ev = parseEvent('42/trade,["new_item",[{"id":1}]]');
  assert.deepEqual(ev, { event: 'new_item', data: [{ id: 1 }] });
});

test('parseEvent bỏ qua frame khác namespace hoặc JSON hỏng', () => {
  assert.equal(parseEvent('42/other,["x",1]'), null);
  assert.equal(parseEvent('42/trade,["new_item",'), null);
  assert.equal(parseEvent('42/trade,{"not":"array"}'), null);
});

test('encodeEvent tạo đúng frame Socket.IO', () => {
  assert.equal(encodeEvent('filters', { price_max: 9999999 }), '42/trade,["filters",{"price_max":9999999}]');
});

test('handshake: open -> namespace connect -> init chưa xác thực -> identify -> init xác thực -> filters', () => {
  const { session, sent, authenticated } = harness();
  session.handleFrame('0{"sid":"abc","pingInterval":45000,"pingTimeout":20000}');
  assert.deepEqual(sent, ['40/trade,']);

  session.handleFrame('40/trade,{"sid":"xyz"}');
  assert.equal(session.isNamespaceReady, true);

  session.handleFrame('42/trade,["init",{"authenticated":false}]');
  assert.equal(sent.at(-1)?.startsWith('42/trade,["identify",'), true);
  const identify = JSON.parse(sent.at(-1)!.slice('42/trade,'.length));
  assert.equal(identify[1].uid, 42);
  assert.equal(identify[1].authorizationToken, 'tok');
  assert.equal(identify[1].signature, 'sig');

  session.handleFrame('42/trade,["init",{"authenticated":true}]');
  assert.equal(sent.at(-1), '42/trade,["filters",{"price_max":9999999}]');
  assert.equal(session.isAuthenticated, true);
  assert.equal(authenticated(), 1);
});

test('init xác thực lặp lại không gửi filters hai lần', () => {
  const { session, sent, authenticated } = harness();
  session.handleFrame('42/trade,["init",{"authenticated":true}]');
  session.handleFrame('42/trade,["init",{"authenticated":true}]');
  assert.equal(sent.filter((f) => f.includes('"filters"')).length, 1);
  assert.equal(authenticated(), 1);
});

test('ping của server nhận pong', () => {
  const { session, sent } = harness();
  session.handleFrame('2');
  assert.deepEqual(sent, ['3']);
});

test('sự kiện dữ liệu được chuyển cho onEvent', () => {
  const { session, events } = harness();
  session.handleFrame('42/trade,["deleted_item",[370124984]]');
  session.handleFrame('42/trade,["new_item",[{"id":5,"market_value":2293}]]');
  assert.deepEqual(events, [
    { event: 'deleted_item', data: [370124984] },
    { event: 'new_item', data: [{ id: 5, market_value: 2293 }] },
  ]);
});

test('frame rác không làm hỏng session', () => {
  const { session, sent, events } = harness();
  session.handleFrame('');
  session.handleFrame('not a frame');
  session.handleFrame('42/trade,broken');
  assert.deepEqual(sent, []);
  assert.deepEqual(events, []);
});
