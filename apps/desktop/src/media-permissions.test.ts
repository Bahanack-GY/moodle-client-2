import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { captureChoices, isPermissionAllowed, originOf } from './media-permissions.ts';

const APP = 'http://127.0.0.1:5174';

describe('media permissions (calls)', () => {
  it('allows microphone, camera and screen capture for the app itself', () => {
    assert.equal(isPermissionAllowed('media', `${APP}/messages/dm:1:2`, APP), true);
    assert.equal(isPermissionAllowed('display-capture', `${APP}/`, APP), true);
  });

  it('refuses other origins, even on another port of the same host', () => {
    assert.equal(isPermissionAllowed('media', 'https://evil.example/', APP), false);
    assert.equal(isPermissionAllowed('media', 'http://127.0.0.1:5175/', APP), false);
    assert.equal(isPermissionAllowed('media', 'file:///C:/x.html', APP), false);
    assert.equal(isPermissionAllowed('media', undefined, APP), false);
    assert.equal(isPermissionAllowed('media', 'not a url', APP), false);
  });

  it('refuses permissions the app does not use', () => {
    for (const p of ['geolocation', 'midi', 'hid', 'usb', 'serial', 'openExternal', 'notifications']) {
      assert.equal(isPermissionAllowed(p, `${APP}/`, APP), false, p);
    }
  });

  it('originOf normalises URLs', () => {
    assert.equal(originOf('http://127.0.0.1:5174/a?b#c'), APP);
    assert.equal(originOf('data:text/plain,hi'), null);
  });

  it('screen picker: screens first, never the app window, capped', () => {
    const sources = [
      { id: 'window:1', name: 'Moodle Client' },
      { id: 'window:2', name: 'Rapport TP1.docx - Word' },
      { id: 'screen:0', name: 'Screen 1' },
      { id: 'window:3', name: '' },
      ...Array.from({ length: 10 }, (_, i) => ({ id: `window:${10 + i}`, name: `Fenêtre ${i}` })),
    ];
    const choices = captureChoices(sources, 'Moodle Client');
    assert.equal(choices[0]!.label, 'Écran entier');
    assert.equal(choices[1]!.label, 'Rapport TP1.docx - Word');
    assert.ok(!choices.some((c) => c.source.name === 'Moodle Client'));
    assert.equal(choices.length, 6);
    const two = captureChoices([{ id: 'screen:0', name: 'a' }, { id: 'screen:1', name: 'b' }], 'X');
    assert.deepEqual(two.map((c) => c.label), ['Écran 1', 'Écran 2']);
  });
});
