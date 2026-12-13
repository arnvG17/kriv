import type { NextRequest } from 'next/server';
import { configuration } from './config/environment';

// Demo mode has no API access. Server capabilities depend only on server configuration.
export const isLive = () => configuration().workspaceReady;

export function required(name: string): string {
  const value = process.env[name]?.trim();
  if (!value) throw new Error(`Missing configuration: ${name}`);
  return value;
}

export function applicationOrigin(): string {
  const origin = new URL(required('APP_ORIGIN'));
  if (origin.protocol !== 'https:' && !['127.0.0.1', 'localhost'].includes(origin.hostname)) {
    throw new Error('APP_ORIGIN must use HTTPS for a public deployment.');
  }
  return origin.origin;
}

export function sameOrigin(request: NextRequest) {
  if (!isLive()) return false;
  return request.headers.get('origin') === applicationOrigin();
}

export const privateHeaders = { 'Cache-Control': 'private, no-store' };

export class RequestError extends Error {
  constructor(message: string, readonly status = 400) { super(message); }
}
