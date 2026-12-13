import { editors } from '../editors';
import { applyDemoAction } from './projects';
import { attachDemoSource, publishDemoDelivery } from './media-rules';
import { depositDemoFile, sampleDemoFile } from './media-storage';

/** Seed real local blobs, so the very first review can play immediately. */
export async function createShowcase() {
  const source = await depositDemoFile(await sampleDemoFile('source'), 'source', true);
  const preview = await depositDemoFile(await sampleDemoFile('preview'), 'preview', true);
  const final = await depositDemoFile(await sampleDemoFile('final'), 'final', true);
  let project = applyDemoAction([], { action: 'create', editorId: editors[0].id, title: 'The launch cut / review playground', brief: 'A short studio launch film. Watch the watermarked cut, tag a moment for correction, then switch to the editor workspace to address it.' });
  project = attachDemoSource(project, 'client', source);
  project = applyDemoAction([project], { action: 'accept', id: project.id }, 'editor');
  project = applyDemoAction([project], { action: 'fund', id: project.id });
  return publishDemoDelivery(project, 'editor', preview, final, true);
}
