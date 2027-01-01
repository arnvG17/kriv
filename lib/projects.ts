export type Stage = 'opening' | 'offered' | 'declined' | 'brief' | 'funded' | 'review' | 'revision' | 'releasing' | 'released' | 'disputed' | 'refunding' | 'refunded';
export type ProjectAction = 'accept' | 'decline' | 'fund' | 'submit' | 'revise' | 'approve' | 'dispute' | 'refund';

export type ProjectEvent = {
  action: ProjectAction | 'create' | 'publish' | 'refund_requested' | 'resolution' | 'source_upload';
  note?: string;
  at: string;
};

export type Project = {
  id: string;
  editorId: string | null;
  title: string;
  brief: string;
  amountPaise: number;
  stage: Stage;
  version: number;
  createdAt: string;
  publishedAt?: string;
  events: ProjectEvent[];
  relationship?: 'buyer' | 'editor';
  editorName?: string;
  settlement?: 'held' | 'releasing' | 'pending' | 'settled' | 'refunding' | 'refunded' | 'attention';
  holdUntil?: string;
  sourceUrl?: string;
  hasSource?: boolean;
  canUseMockSource?: boolean;
  sellerPaise?: number;
  paymentMode?: 'live' | 'simulated';
  fundedAt?: string;
  releasedAt?: string;
  approvedVersion?: number;
  buyerName?: string;
  sourceFiles?: ProjectFile[];
  submissions?: { version: number; previewName: string; finalName: string; finalSize: number; submittedAt?: string }[];
  offers?: JobOffer[];
  messages?: ProjectMessage[];
  notes?: ReviewNote[];
};

export type ProjectFile = { id: string; name: string; size: number; type: string; mock?: boolean };
export type ReviewNote = { id: string; version: number; seconds: number; text: string; resolved: boolean; author: string; at: string };
export type ProjectMessage = { id: string; author: string; authorId: string; body: string; at: string };
export type JobOffer = { editorId: string; editorName: string; direction: 'invite' | 'apply'; messages: ProjectMessage[] };
export type Job = { id: string; title: string; brief: string; amountPaise: number; buyerName: string; offer?: JobOffer };
export type ProjectAlert = { id: string; projectId: string; message: string; title: string; job: boolean };

export const stageLabels: Record<Stage, string> = {
  opening: 'Finding an editor', offered: 'Awaiting editor', declined: 'Declined', brief: 'Awaiting funding', funded: 'In progress', review: 'Ready for review', revision: 'Revision requested',
  releasing: 'Release in progress', released: 'Delivered', disputed: 'In dispute', refunding: 'Refund in progress', refunded: 'Refunded',
};

export const eventLabels: Record<ProjectEvent['action'], string> = {
  source_upload: 'Client deposited source footage',
  publish: 'Job opening published',
  create: 'Project brief created', accept: 'Editor accepted the brief', decline: 'Editor declined the brief',
  fund: 'Payment hold verified', submit: 'Cut submitted', revise: 'Revision requested', approve: 'Release approved',
  dispute: 'Dispute opened', refund: 'Refund confirmed', refund_requested: 'Refund requested by support', resolution: 'Support approved the submitted cut',
};

const transitions: Record<ProjectAction, { from: Stage[]; to: Stage }> = {
  accept: { from: ['offered'], to: 'brief' },
  decline: { from: ['offered'], to: 'declined' },
  fund: { from: ['brief'], to: 'funded' },
  submit: { from: ['funded', 'revision'], to: 'review' },
  revise: { from: ['review'], to: 'revision' },
  approve: { from: ['review'], to: 'released' },
  dispute: { from: ['funded', 'review', 'revision'], to: 'disputed' },
  refund: { from: ['disputed'], to: 'refunded' },
};

export function isProjectAction(value: unknown): value is ProjectAction {
  return typeof value === 'string' && Object.hasOwn(transitions, value);
}

export function nextStage(project: Pick<Project, 'stage' | 'version'>, action: ProjectAction, version: unknown): Stage | null {
  const transition = transitions[action];
  if (!transition.from.includes(project.stage)) return null;
  if ((action === 'approve' || action === 'revise') && version !== project.version) return null;
  return transition.to;
}
