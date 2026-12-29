import type { ResidentView } from './office-model';

/** It waits for the person (응답 필요), or its latest result is unread (새 결과). */
export type OfficeNews = 'calling' | 'result';

/**
 * Whether a colleague still waits for the person: 응답 필요 or 새 결과, in the office or gone home
 * to the lounge. Not one the person hid (`veiled`: a question asked after that brings it back),
 * nor one archived. A helper's question counts for its colleague as well, as `needsPerson` does.
 */
export const waitsForPerson = (
  v: Pick<ResidentView, 'group' | 'needsPerson' | 'zone' | 'veiled'>,
) =>
  !v.veiled &&
  v.zone !== 'archive' &&
  (v.needsPerson || v.group === 'attention' || v.group === 'results');

/**
 * What a colleague has for the person, by the office's own model: how a list outside the office
 * (the built-in terminal's sessions, #572) marks it, never by a rule of its own. The to-do groups
 * and the pet's numbers count the office alone, so such a list can say more than they do.
 */
export const colleagueNews = (v: ResidentView | undefined): OfficeNews | null =>
  !v || !waitsForPerson(v) ? null : v.needsPerson || v.group === 'attention' ? 'calling' : 'result';
