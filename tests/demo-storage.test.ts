import 'fake-indexeddb/auto';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { test } from 'node:test';
import { depositDemoFile, readDemoFile } from '../lib/demo/media-storage';
import { attachDemoSource, publishDemoDelivery, canReadDemoAsset } from '../lib/demo/media-rules';
import { applyDemoAction, parseDemoProjects } from '../lib/demo/projects';
import { editors } from '../lib/editors';

test('actual sample MP4 bytes survive deposits, metadata reload, review and release', async () => {
  const finalBytes = await readFile(new URL('../public/demo-media/final.mp4', import.meta.url));
  const previewBytes = await readFile(new URL('../public/demo-media/preview.mp4', import.meta.url));
  const phases: string[] = [];
  const source = await depositDemoFile(new File([finalBytes], 'footage.mp4'), 'source', false, phase => phases.push(phase));
  assert.equal(source.sha256, createHash('sha256').update(finalBytes).digest('hex'));
  assert.equal(phases.at(-1), 'File deposited');
  let project = applyDemoAction([], { action: 'create', editorId: editors[0].id, title: 'File handoff', brief: 'Use these exact exports.' });
  project = attachDemoSource(project, 'client', source);
  project = applyDemoAction([project], { action: 'accept', id: project.id }, 'editor');
  project = applyDemoAction([project], { action: 'fund', id: project.id });
  assert.equal(canReadDemoAsset(project, 'editor', source), true);
  assert.deepEqual(Buffer.from(await (await readDemoFile(source)).arrayBuffer()), finalBytes);

  const preview = await depositDemoFile(new File([previewBytes], 'review.mp4'), 'preview');
  const final = await depositDemoFile(new File([finalBytes], 'delivery.mp4'), 'final');
  project = publishDemoDelivery(project, 'editor', preview, final, true);
  assert.equal(canReadDemoAsset(project, 'client', final), false);
  // Reload serialized project metadata; every IndexedDB read opens a new database connection.
  [project] = parseDemoProjects(JSON.stringify([project]));
  assert.deepEqual(Buffer.from(await (await readDemoFile(project.demoMedia!.submissions[0].preview)).arrayBuffer()), previewBytes);
  project = applyDemoAction([project], { action: 'approve', id: project.id, version: 1 });
  assert.equal(canReadDemoAsset(project, 'client', final), true);
  assert.deepEqual(Buffer.from(await (await readDemoFile(project.demoMedia!.submissions[0].final)).arrayBuffer()), finalBytes);
});

test('missing stored files fail explicitly instead of returning sample media', async () => {
  const bytes = await readFile(new URL('../public/demo-media/final.mp4', import.meta.url));
  const asset = await depositDemoFile(new File([bytes], 'final.mp4'), 'final');
  await assert.rejects(readDemoFile({ ...asset, id: 'asset-does-not-exist' }), /no longer stored/);
  await assert.rejects(readDemoFile({ ...asset, size: asset.size + 1 }), /no longer stored/);
});

test('an arbitrary text file renamed to MP4 cannot be deposited', async () => {
  await assert.rejects(depositDemoFile(new File(['this is not video'], 'fake.mp4'), 'preview'), /file contents do not match/);
});
