import assert from 'node:assert/strict';
import { test } from 'node:test';
import { applyDemoAction, parseDemoProjects } from '../lib/demo/projects';
import { editors } from '../lib/editors';
import type { Project, ProjectAction } from '../lib/projects';
import { attachDemoSource, canReadDemoAsset, publishDemoDelivery, validateDemoBytes, validateDemoFile, type DemoAsset, type DemoRole } from '../lib/demo/media-rules';
import { addReviewNote, resolveReviewNote } from '../lib/demo/media-rules';
import { previewDimensions } from '../lib/demo/preview';

const create = () => applyDemoAction([], { action: 'create', editorId: editors[0].id, title: 'Café launch', brief: 'A 30 second launch reel.' });
const act = (project: Project, action: ProjectAction, note?: string, version = project.version, role: DemoRole = 'client') =>
  applyDemoAction([project], { id: project.id, action, note, version }, role);
const asset = (kind: DemoAsset['kind'], version = 1): DemoAsset => ({ id: `asset-${kind}-${version}`, name: `${kind}.mp4`,
  size: 2000, type: 'video/mp4', sha256: (kind === 'preview' ? 'a' : kind === 'final' ? 'b' : 'c').repeat(64), kind, sample: false });
const funded = () => {
  let project = attachDemoSource(create(), 'client', asset('source'));
  project = act(project, 'accept', undefined, 0, 'editor');
  return act(project, 'fund');
};
const submit = (project: Project) => publishDemoDelivery(project, 'editor', asset('preview', project.version + 1), asset('final', project.version + 1), true);

test('timestamped corrections persist across revisions and only the editor can address them', () => {
  let project = submit(funded());
  assert.throws(() => addReviewNote(project, 'editor', 1, 3, 'Earlier cut'));
  assert.throws(() => addReviewNote(project, 'client', 1, NaN, 'Earlier cut'));
  project = addReviewNote(project, 'client', 1, 3.25, 'Bring the title in earlier');
  const id = project.demoMedia!.notes![0].id;
  assert.throws(() => resolveReviewNote(project, 'client', id));
  project = act(project, 'revise', '[00:03] Bring the title in earlier');
  project = resolveReviewNote(project, 'editor', id);
  project = submit(project);
  assert.equal(project.demoMedia!.notes![0].version, 1);
  assert.equal(project.demoMedia!.notes![0].resolved, true);
  assert.throws(() => addReviewNote(project, 'client', 1, 3, 'Old version'));
  assert.deepEqual(parseDemoProjects(JSON.stringify([project])), [project]);
  assert.deepEqual(parseDemoProjects(JSON.stringify([{ ...project, demoMedia: { ...project.demoMedia, notes: [{ seconds: -1 }] } }])), []);
});

test('preview dimensions downsample landscape and portrait without upscaling', () => {
  assert.deepEqual(previewDimensions(1920, 1080), { width: 640, height: 360 });
  assert.deepEqual(previewDimensions(1080, 1920), { width: 360, height: 640 });
  assert.deepEqual(previewDimensions(320, 240), { width: 320, height: 240 });
});

test('fund, review, revise and release enforce version and stage rules', () => {
  let project = funded();
  assert.ok(project.id.startsWith('demo-'));
  assert.throws(() => act(project, 'approve'));
  project = submit(project);
  assert.throws(() => act(project, 'approve', undefined, 0));
  project = act(project, 'revise', 'Tighten the opening');
  assert.throws(() => act(project, 'approve'));
  project = submit(project);
  assert.equal(project.version, 2);
  project = act(project, 'approve');
  assert.equal(project.stage, 'released');
  assert.throws(() => act(project, 'approve'));
});

test('a disputed and refunded project cannot release', () => {
  let project = funded();
  assert.throws(() => act(project, 'dispute'));
  project = act(project, 'dispute', 'Deadline missed');
  project = act(project, 'refund');
  assert.equal(project.stage, 'refunded');
  assert.throws(() => act(project, 'approve'));
});

test('source is locked for the editor until funding, and ownership is enforced', () => {
  let project = create();
  assert.equal(project.stage, 'offered');
  assert.throws(() => attachDemoSource(project, 'editor', asset('source')));
  project = attachDemoSource(project, 'client', asset('source'));
  assert.equal(canReadDemoAsset(project, 'client', asset('source')), true);
  assert.equal(canReadDemoAsset(project, 'editor', asset('source')), false);
  assert.throws(() => act(project, 'accept'));
  project = act(project, 'accept', undefined, 0, 'editor');
  assert.throws(() => act(project, 'fund', undefined, 0, 'editor'));
  project = act(project, 'fund');
  assert.equal(canReadDemoAsset(project, 'editor', asset('source')), true);
  assert.throws(() => attachDemoSource(project, 'client', asset('source', 2)));
});

test('both distinct exports and watermark confirmation are required for review', () => {
  const project = funded();
  assert.throws(() => act(project, 'submit'));
  assert.throws(() => publishDemoDelivery(project, 'client', asset('preview'), asset('final'), true));
  assert.throws(() => publishDemoDelivery(project, 'editor', asset('preview'), asset('source'), true));
  assert.throws(() => publishDemoDelivery(project, 'editor', asset('preview'), asset('final'), false));
  assert.throws(() => publishDemoDelivery(project, 'editor', asset('preview'), { ...asset('final'), sha256: asset('preview').sha256 }, true));
  assert.throws(() => publishDemoDelivery(create(), 'editor', asset('preview'), asset('final'), true));
});

test('client gets review copies, editor keeps own exports, only the latest approved final unlocks', () => {
  let project = submit(funded());
  assert.equal(canReadDemoAsset(project, 'client', asset('preview')), true);
  assert.equal(canReadDemoAsset(project, 'client', asset('final')), false);
  assert.equal(canReadDemoAsset(project, 'editor', asset('final')), true);
  assert.throws(() => act(project, 'approve', undefined, 1, 'editor'));
  project = act(project, 'revise', 'Tighten intro');
  project = submit(project);
  project = act(project, 'approve');
  assert.equal(canReadDemoAsset(project, 'client', asset('final', 1)), false);
  assert.equal(canReadDemoAsset(project, 'client', asset('final', 2)), true);
  assert.equal(canReadDemoAsset(project, 'client', asset('preview', 1)), true);
  assert.equal(project.demoMedia?.submissions.length, 2);
  assert.deepEqual(parseDemoProjects(JSON.stringify([project])), [project]);
});

test('dispute and refund keep the client final locked and stop editor source access', () => {
  let project = submit(funded());
  project = act(project, 'dispute', 'Wrong delivery');
  assert.equal(canReadDemoAsset(project, 'editor', asset('source')), false);
  assert.equal(canReadDemoAsset(project, 'client', asset('final')), false);
  project = act(project, 'refund');
  assert.equal(canReadDemoAsset(project, 'client', asset('final')), false);
  assert.throws(() => submit(project));
});

test('file limits and header checks reject empty, disguised or unsupported files', () => {
  assert.throws(() => validateDemoFile({ name: 'a.mp4', size: 0 }, 'source'));
  assert.throws(() => validateDemoFile({ name: 'a.mp4', size: 101 * 1024 ** 2 }, 'final'));
  assert.throws(() => validateDemoFile({ name: 'a.zip', size: 100 }, 'preview'));
  assert.doesNotThrow(() => validateDemoFile({ name: 'a.zip', size: 100 }, 'source'));
  assert.throws(() => validateDemoBytes(new TextEncoder().encode('not a video'), 'fake.mp4'));
  assert.doesNotThrow(() => validateDemoBytes(new Uint8Array([0, 0, 0, 24, 102, 116, 121, 112]), 'real.mp4'));
  assert.doesNotThrow(() => validateDemoBytes(new Uint8Array([80, 75, 3, 4]), 'real.zip'));
});

test('local persistence rejects damaged data and non-demo project IDs', () => {
  const project = create();
  assert.deepEqual(parseDemoProjects('broken'), []);
  assert.deepEqual(parseDemoProjects(JSON.stringify([{ ...project, id: 'real-project' }])) , []);
  assert.deepEqual(parseDemoProjects(JSON.stringify([{ ...project, events: [null] }])) , []);
  assert.deepEqual(parseDemoProjects(JSON.stringify([project])), [project]);
});
