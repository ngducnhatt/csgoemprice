// test/csgo-socket.test.ts
import { test } from "node:test";
import assert from "node:assert/strict";

// src/csgo-socket.ts
var SOCKET_NAMESPACE = "/trade";
function encodeEvent(event, data) {
  return `42${SOCKET_NAMESPACE},${JSON.stringify([event, data])}`;
}
function parseEvent(frame) {
  const prefix = `42${SOCKET_NAMESPACE},`;
  if (!frame.startsWith(prefix)) return null;
  let parsed;
  try {
    parsed = JSON.parse(frame.slice(prefix.length));
  } catch {
    return null;
  }
  if (!Array.isArray(parsed) || typeof parsed[0] !== "string") return null;
  return { event: parsed[0], data: parsed[1] };
}
var CsgoSocketSession = class {
  constructor(opts) {
    this.opts = opts;
  }
  opts;
  namespaceReady = false;
  authenticated = false;
  get isAuthenticated() {
    return this.authenticated;
  }
  handleFrame(frame) {
    if (frame === "2") {
      this.opts.send("3");
      return;
    }
    if (frame.startsWith("0{")) {
      this.opts.send(`40${SOCKET_NAMESPACE},`);
      return;
    }
    if (frame.startsWith(`40${SOCKET_NAMESPACE},{`)) {
      this.namespaceReady = true;
      return;
    }
    const ev = parseEvent(frame);
    if (!ev) return;
    if (ev.event === "init") {
      this.onInit(ev.data);
      return;
    }
    this.opts.onEvent(ev.event, ev.data);
  }
  onInit(data) {
    const ok = Boolean(data?.authenticated);
    if (!ok) {
      this.opts.send(encodeEvent("identify", this.opts.identity));
      return;
    }
    if (this.authenticated) return;
    this.authenticated = true;
    this.opts.send(encodeEvent("filters", { price_max: 9999999 }));
    this.opts.onAuthenticated?.();
  }
  get isNamespaceReady() {
    return this.namespaceReady;
  }
};

// test/csgo-socket.test.ts
var identity = { uid: 42, model: { id: 42 }, authorizationToken: "tok", signature: "sig" };
function harness() {
  const sent = [];
  const events = [];
  let authenticated = 0;
  const session = new CsgoSocketSession({
    identity,
    send: (f) => sent.push(f),
    onEvent: (event, data) => events.push({ event, data }),
    onAuthenticated: () => authenticated += 1
  });
  return { session, sent, events, authenticated: () => authenticated };
}
test("parseEvent \u0111\u1ECDc \u0111\xFAng t\xEAn s\u1EF1 ki\u1EC7n v\xE0 payload", () => {
  const ev = parseEvent('42/trade,["new_item",[{"id":1}]]');
  assert.deepEqual(ev, { event: "new_item", data: [{ id: 1 }] });
});
test("parseEvent b\u1ECF qua frame kh\xE1c namespace ho\u1EB7c JSON h\u1ECFng", () => {
  assert.equal(parseEvent('42/other,["x",1]'), null);
  assert.equal(parseEvent('42/trade,["new_item",'), null);
  assert.equal(parseEvent('42/trade,{"not":"array"}'), null);
});
test("encodeEvent t\u1EA1o \u0111\xFAng frame Socket.IO", () => {
  assert.equal(encodeEvent("filters", { price_max: 9999999 }), '42/trade,["filters",{"price_max":9999999}]');
});
test("handshake: open -> namespace connect -> init ch\u01B0a x\xE1c th\u1EF1c -> identify -> init x\xE1c th\u1EF1c -> filters", () => {
  const { session, sent, authenticated } = harness();
  session.handleFrame('0{"sid":"abc","pingInterval":45000,"pingTimeout":20000}');
  assert.deepEqual(sent, ["40/trade,"]);
  session.handleFrame('40/trade,{"sid":"xyz"}');
  assert.equal(session.isNamespaceReady, true);
  session.handleFrame('42/trade,["init",{"authenticated":false}]');
  assert.equal(sent.at(-1)?.startsWith('42/trade,["identify",'), true);
  const identify = JSON.parse(sent.at(-1).slice("42/trade,".length));
  assert.equal(identify[1].uid, 42);
  assert.equal(identify[1].authorizationToken, "tok");
  assert.equal(identify[1].signature, "sig");
  session.handleFrame('42/trade,["init",{"authenticated":true}]');
  assert.equal(sent.at(-1), '42/trade,["filters",{"price_max":9999999}]');
  assert.equal(session.isAuthenticated, true);
  assert.equal(authenticated(), 1);
});
test("init x\xE1c th\u1EF1c l\u1EB7p l\u1EA1i kh\xF4ng g\u1EEDi filters hai l\u1EA7n", () => {
  const { session, sent, authenticated } = harness();
  session.handleFrame('42/trade,["init",{"authenticated":true}]');
  session.handleFrame('42/trade,["init",{"authenticated":true}]');
  assert.equal(sent.filter((f) => f.includes('"filters"')).length, 1);
  assert.equal(authenticated(), 1);
});
test("ping c\u1EE7a server nh\u1EADn pong", () => {
  const { session, sent } = harness();
  session.handleFrame("2");
  assert.deepEqual(sent, ["3"]);
});
test("s\u1EF1 ki\u1EC7n d\u1EEF li\u1EC7u \u0111\u01B0\u1EE3c chuy\u1EC3n cho onEvent", () => {
  const { session, events } = harness();
  session.handleFrame('42/trade,["deleted_item",[370124984]]');
  session.handleFrame('42/trade,["new_item",[{"id":5,"market_value":2293}]]');
  assert.deepEqual(events, [
    { event: "deleted_item", data: [370124984] },
    { event: "new_item", data: [{ id: 5, market_value: 2293 }] }
  ]);
});
test("frame r\xE1c kh\xF4ng l\xE0m h\u1ECFng session", () => {
  const { session, sent, events } = harness();
  session.handleFrame("");
  session.handleFrame("not a frame");
  session.handleFrame("42/trade,broken");
  assert.deepEqual(sent, []);
  assert.deepEqual(events, []);
});
