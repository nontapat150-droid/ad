import { PilotError } from './domain';

export const LINE_GROUP_ID = /^C[a-f0-9]{32}$/iu;

export type LineGroup = { id: string; name: string };
export type LineGroups = { activeId: string | null; groups: LineGroup[] };
export type LineGroupSettings = LineGroups & { available: boolean };

export function emptyLineGroups(): LineGroups {
  return { activeId: null, groups: [] };
}

export function addLineGroup(state: LineGroups, group: LineGroup): LineGroups {
  const recent = state.groups.filter(item => item.id !== group.id);
  const active = recent.find(item => item.id === state.activeId);
  const groups = [group, ...recent.filter(item => item !== active)].slice(0, active ? 29 : 30);
  if (active) groups.push(active);
  return { ...state, groups };
}

export function selectLineGroup(state: LineGroups, id: string): LineGroups {
  if (!state.groups.some(item => item.id === id)) throw new PilotError('ยังไม่พบกลุ่มนี้ ให้แอดมินแท็กบอทในกลุ่มก่อน', 404);
  return { ...state, activeId: id };
}
