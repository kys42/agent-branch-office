import { claudeLiveReplies } from './claude.js';
import type { LiveReplyAdapter } from './types.js';

/** Every agent that tells what it writes while it writes. */
export const LIVE_REPLY_ADAPTERS: readonly LiveReplyAdapter[] = [claudeLiveReplies];
