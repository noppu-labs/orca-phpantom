import { mock } from 'node:test';

import { assert, test } from 'orca/testing';

import { StatusReporter, type StatusSnapshot } from '../../../src/services/status-reporter.ts';
import type { StatusBarUpdate } from '../../../src/services/status.ts';

test('the first update goes out at once, the next when the second ends', () => {
  mock.timers.enable({ apis: ['setTimeout'] });
  try {
    const sent: StatusBarUpdate[] = [];
    let snapshot: StatusSnapshot = {
      downloading: false,
      error: null,
      resolved: null,
      servers: [{ phase: 'starting' }],
    };
    const reporter = new StatusReporter({
      log: () => undefined,
      send: (update) => {
        sent.push(update);
      },
      snapshot: () => snapshot,
    });
    reporter.update();
    assert.equal(sent.length, 1);
    assert.equal(sent[0].icon, 'refresh');
    snapshot = { ...snapshot, servers: [{ phase: 'ready' }] };
    reporter.update();
    snapshot = {
      ...snapshot,
      resolved: { source: 'path', version: '1.1.0' },
      servers: [{ phase: 'ready' }],
    };
    reporter.update();
    assert.equal(sent.length, 1);
    mock.timers.tick(1000);
    assert.equal(sent.length, 2);
    assert.equal(sent[1].icon, 'check');
    assert.match(sent[1].tooltip, /1\.1\.0/u);
  } finally {
    mock.timers.reset();
  }
});

test('after dispose nothing is sent, waiting updates included', () => {
  mock.timers.enable({ apis: ['setTimeout'] });
  try {
    const sent: StatusBarUpdate[] = [];
    let snapshot: StatusSnapshot = {
      downloading: false,
      error: null,
      resolved: null,
      servers: [{ phase: 'starting' }],
    };
    const reporter = new StatusReporter({
      log: () => undefined,
      send: (update) => {
        sent.push(update);
      },
      snapshot: () => snapshot,
    });
    reporter.update();
    assert.equal(sent.length, 1);
    snapshot = { ...snapshot, servers: [{ phase: 'ready' }] };
    reporter.update();
    reporter.dispose();
    mock.timers.tick(1000);
    reporter.update();
    assert.equal(sent.length, 1);
  } finally {
    mock.timers.reset();
  }
});

test('a send that throws is logged', () => {
  const logs: string[] = [];
  const reporter = new StatusReporter({
    log: (message) => {
      logs.push(message);
    },
    send: () => {
      throw new Error('refused');
    },
    snapshot: () => ({
      downloading: false,
      error: null,
      resolved: null,
      servers: [{ phase: 'starting' }],
    }),
  });
  reporter.update();
  assert.equal(logs.length, 1);
  assert.match(logs[0], /refused/u);
});
