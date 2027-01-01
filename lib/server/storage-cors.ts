import { GetBucketCorsCommand, PutBucketCorsCommand, type CORSRule } from '@aws-sdk/client-s3';
import { type StorageLocation } from '../config/storage';
import { storageClient } from './storage';

export function mediaCorsRule(origin: string): CORSRule {
  const url = new URL(origin);
  if (url.username || url.password || url.pathname !== '/' || url.search || url.hash ||
      (url.protocol !== 'https:' && !(url.protocol === 'http:' && ['localhost','127.0.0.1'].includes(url.hostname)))) throw new Error('Use the exact app origin.');
  return { ID: 'kriv-media', AllowedOrigins: [url.origin], AllowedMethods: ['GET','HEAD','PUT'],
    AllowedHeaders: ['Content-Type','Content-Length','Range'], ExposeHeaders: ['ETag','Content-Length','Content-Range','Accept-Ranges'], MaxAgeSeconds: 3600 };
}

export function mergeMediaCors(existing: CORSRule[], rule: CORSRule) {
  const previous = existing.find(item => item.ID === rule.ID);
  const combine = (a: string[] = [], b: string[] = []) => [...new Set([...a, ...b])];
  const next = previous ? { ...previous, ...rule, AllowedOrigins: combine(previous.AllowedOrigins, rule.AllowedOrigins),
    AllowedMethods: combine(previous.AllowedMethods, rule.AllowedMethods), AllowedHeaders: combine(previous.AllowedHeaders, rule.AllowedHeaders),
    ExposeHeaders: combine(previous.ExposeHeaders, rule.ExposeHeaders) } : rule;
  const merged = [...existing.filter(item => item.ID !== rule.ID), next];
  if (merged.length > 100) throw new Error('The bucket already has the maximum number of CORS rules. Merge the app origin manually.');
  return merged;
}

export async function applyMediaCors(location: StorageLocation, origin: string) {
  const client = storageClient(location);
  let rules: CORSRule[] = [];
  try { rules = (await client.send(new GetBucketCorsCommand({ Bucket: location.bucket }))).CORSRules ?? []; }
  catch (error) {
    const name = (error as { name?: string }).name;
    if (name !== 'NoSuchCORSConfiguration' && name !== 'NoSuchCorsConfiguration') throw error;
  }
  await client.send(new PutBucketCorsCommand({ Bucket: location.bucket, CORSConfiguration: { CORSRules: mergeMediaCors(rules, mediaCorsRule(origin)) } }));
}
