import { waitsForPerson, type ResidentView } from './office-model';

/** It waits for the person (응답 필요), or its latest result is unread (새 결과). */
export type OfficeNews = 'calling' | 'result';

/**
 * What a colleague has for the person, by the office's own model (`waitsForPerson`): how a list
 * outside the office (the built-in terminal's sessions, #572) marks it, never by a rule of its
 * own. The to-do groups and the pet's numbers count the office alone, so such a list can say more
 * than they do.
 */
export const colleagueNews = (v: ResidentView | undefined): OfficeNews | null =>
  !v || !waitsForPerson(v) ? null : v.needsPerson || v.group === 'attention' ? 'calling' : 'result';
