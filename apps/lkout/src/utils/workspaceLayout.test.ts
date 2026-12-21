import test from 'node:test';
import assert from 'node:assert/strict';
import { createWorkspaceTab } from './workspaceTabs';
import {
  applyStoredLayout,
  chooseSecondary,
  closeSecondary,
  closeTab,
  createLayout,
  getFocusedTab,
  getLosingVisibleTabIds,
  getPrimaryTab,
  getSecondaryTab,
  layoutStorageKey,
  moveTabBeside,
  nextSnap,
  openBeside,
  openHere,
  paneOfTab,
  parseStoredLayout,
  placeTab,
  pruneTabs,
  ratioBounds,
  rebindUnboundTabs,
  resolveDropZone,
  serializeLayout,
  setCollapsed,
  setFocus,
  snapRatio,
  swapPanes,
  toggleSplit,
} from './workspaceLayout';

const P1 = 'proj-1';
const P2 = 'proj-2';
const base = () => createLayout(createWorkspaceTab('requests', P1));

test('openBeside from single pane opens a second pane and focuses it', () => {
  const { layout, tab } = openBeside(base(), 'communication', P1);
  assert.equal(layout.splitOpen, true);
  assert.equal(layout.secondaryId, tab.id);
  assert.equal(layout.focus, 'secondary');
  assert.equal(getPrimaryTab(layout).section, 'requests');
  assert.equal(getSecondaryTab(layout)?.section, 'communication');
});

test('openBeside from the secondary pane lands in the primary pane (the other half)', () => {
  let l = openBeside(base(), 'communication', P1).layout;
  l = openBeside(l, 'selection', P1, 'secondary').layout;
  assert.equal(getPrimaryTab(l).section, 'selection');
  assert.equal(getSecondaryTab(l)?.section, 'communication');
  assert.equal(l.focus, 'primary');
});

test('openBeside of an already visible tab only moves focus', () => {
  let l = openBeside(base(), 'communication', P1).layout;
  const before = { p: l.primaryId, s: l.secondaryId };
  l = openBeside(l, 'requests', P1, 'secondary').layout;
  assert.deepEqual({ p: l.primaryId, s: l.secondaryId }, before);
  assert.equal(l.focus, 'primary');
});

test('same program of different projects can sit in both panes', () => {
  const l = openBeside(base(), 'requests', P2).layout;
  assert.equal(getPrimaryTab(l).projectId, P1);
  assert.equal(getSecondaryTab(l)?.projectId, P2);
  assert.notEqual(l.primaryId, l.secondaryId);
});

test('same program of the same project never occupies both panes', () => {
  const l = openBeside(base(), 'requests', P1).layout;
  assert.equal(l.splitOpen, false);
  assert.equal(l.tabs.length, 1);
});

test('openHere replaces the focused pane only', () => {
  let l = openBeside(base(), 'communication', P1).layout; // focus secondary
  l = openHere(l, 'selection', P1).layout;
  assert.equal(getPrimaryTab(l).section, 'requests');
  assert.equal(getSecondaryTab(l)?.section, 'selection');
  l = setFocus(l, 'primary');
  l = openHere(l, 'equipment', P1).layout;
  assert.equal(getPrimaryTab(l).section, 'equipment');
  assert.equal(getSecondaryTab(l)?.section, 'selection');
});

test('swapPanes exchanges tabs, follows focus and mirrors the ratio', () => {
  let l = openBeside(base(), 'communication', P1).layout;
  l = { ...l, ratio: 60 };
  const s = swapPanes(l);
  assert.equal(getPrimaryTab(s).section, 'communication');
  assert.equal(getSecondaryTab(s)?.section, 'requests');
  assert.equal(s.ratio, 40);
  assert.equal(getFocusedTab(s).section, 'communication');
});

test('closeSecondary keeps the tab and toggleSplit brings the same neighbour back', () => {
  let l = openBeside(base(), 'communication', P1).layout;
  l = closeSecondary(l);
  assert.equal(l.splitOpen, false);
  assert.equal(l.tabs.length, 2);
  l = toggleSplit(l);
  assert.equal(l.splitOpen, true);
  assert.equal(getSecondaryTab(l)?.section, 'communication');
});

test('toggleSplit on a fresh layout opens an empty chooser pane; chooseSecondary fills it', () => {
  let l = toggleSplit(base());
  assert.equal(l.splitOpen, true);
  assert.equal(l.secondaryId, null);
  assert.equal(getSecondaryTab(l), null);
  l = chooseSecondary(l, 'selection', P1);
  assert.equal(getSecondaryTab(l)?.section, 'selection');
});

test('closing the primary tab promotes the secondary and leaves one pane', () => {
  let l = openBeside(base(), 'communication', P1).layout;
  l = closeTab(l, l.primaryId);
  assert.equal(l.splitOpen, false);
  assert.equal(getPrimaryTab(l).section, 'communication');
  assert.equal(l.tabs.length, 1);
});

test('closing the secondary tab closes the second pane and forgets the neighbour', () => {
  let l = openBeside(base(), 'communication', P1).layout;
  l = closeTab(l, l.secondaryId!);
  assert.equal(l.splitOpen, false);
  assert.equal(l.secondaryId, null);
  assert.equal(getPrimaryTab(l).section, 'requests');
});

test('the last tab cannot be closed', () => {
  const l = base();
  assert.equal(closeTab(l, l.primaryId), l);
});

test('closing a background tab leaves panes untouched', () => {
  let l = openBeside(base(), 'communication', P1).layout;
  l = openHere(l, 'selection', P1).layout; // replaces secondary; communication stays open
  const extra = l.tabs.find((t) => t.section === 'communication')!;
  const closed = closeTab(l, extra.id);
  assert.equal(closed.primaryId, l.primaryId);
  assert.equal(closed.secondaryId, l.secondaryId);
  assert.equal(closed.tabs.length, l.tabs.length - 1);
});

test('placeTab moving the primary tab right swaps with the neighbour', () => {
  let l = openBeside(base(), 'communication', P1).layout;
  l = placeTab(l, l.primaryId, 'secondary');
  assert.equal(getPrimaryTab(l).section, 'communication');
  assert.equal(getSecondaryTab(l)?.section, 'requests');
});

test('placeTab moving the only tab right is a no-op (nothing to leave on the left)', () => {
  const l = base();
  const r = placeTab(l, l.primaryId, 'secondary');
  assert.equal(r.splitOpen, false);
});

test('moveTabBeside puts a background tab opposite the source pane', () => {
  const start = base();
  const { layout: withTabs, tab } = openHere(start, 'selection', P1);
  const back = placeTab(withTabs, start.primaryId, 'primary'); // requests visible again
  const moved = moveTabBeside(back, tab.id);
  assert.equal(getSecondaryTab(moved)?.section, 'selection');
  assert.equal(moved.focus, 'secondary');
});

test('collapse folds the second pane and moves focus to the primary', () => {
  let l = openBeside(base(), 'communication', P1).layout;
  l = setCollapsed(l, true);
  assert.equal(l.collapsed, true);
  assert.equal(l.focus, 'primary');
  l = setFocus(l, 'secondary');
  assert.equal(l.collapsed, false);
});

test('pruneTabs drops tabs of removed projects / forbidden sections', () => {
  let l = openBeside(base(), 'invites', P1).layout;
  const fallback = createWorkspaceTab('summary', null);
  l = pruneTabs(l, (t) => t.section !== 'invites', fallback);
  assert.equal(l.splitOpen, false);
  assert.equal(l.tabs.length, 1);
  const all = pruneTabs(base(), () => false, fallback);
  assert.equal(getPrimaryTab(all).section, 'summary');
});

test('snapRatio snaps near 50/60/70 marks and keeps free values elsewhere', () => {
  assert.deepEqual(snapRatio(51.4), { ratio: 50, snapped: 50 });
  assert.deepEqual(snapRatio(58.7), { ratio: 60, snapped: 60 });
  assert.deepEqual(snapRatio(68), { ratio: 70, snapped: 70 });
  assert.deepEqual(snapRatio(55), { ratio: 55, snapped: null });
  assert.equal(snapRatio(12).ratio, 30);
  assert.equal(snapRatio(99).ratio, 70);
});

test('ratioBounds respects minimum pane width in pixels', () => {
  assert.deepEqual(ratioBounds(2000), { min: 30, max: 70 });
  assert.equal(ratioBounds(1200).min, 30);
  assert.deepEqual(ratioBounds(900), { min: 40, max: 60 });
  assert.deepEqual(ratioBounds(600), { min: 50, max: 50 });
});

test('nextSnap cycles through the marks', () => {
  assert.equal(nextSnap(30), 40);
  assert.equal(nextSnap(50), 60);
  assert.equal(nextSnap(70), 30);
  assert.equal(nextSnap(55), 60);
});

test('resolveDropZone: closed split uses the right third, open split uses the divider', () => {
  const rect = { left: 0, top: 100, width: 1000, height: 600 };
  assert.equal(resolveDropZone(rect, 900, 300, { open: false, ratio: 50 }), 'secondary');
  assert.equal(resolveDropZone(rect, 500, 300, { open: false, ratio: 50 }), 'primary');
  assert.equal(resolveDropZone(rect, 550, 300, { open: true, ratio: 60 }), 'primary');
  assert.equal(resolveDropZone(rect, 650, 300, { open: true, ratio: 60 }), 'secondary');
  assert.equal(resolveDropZone(rect, 500, 20, { open: true, ratio: 60 }), null);
});

test('serialize / parse / apply round trip restores panes, ratio and flags', () => {
  let l = openBeside(base(), 'communication', P1).layout;
  l = { ...l, ratio: 60 };
  const stored = parseStoredLayout(serializeLayout(l));
  assert.ok(stored);
  const fresh = createLayout(createWorkspaceTab('summary', P1));
  const restored = applyStoredLayout(fresh, stored!);
  assert.equal(getPrimaryTab(restored).section, 'requests');
  assert.equal(getSecondaryTab(restored)?.section, 'communication');
  assert.equal(restored.ratio, 60);
  assert.equal(restored.splitOpen, true);
  assert.ok(restored.tabs.some((t) => t.section === 'summary'));
});

test('applyStoredLayout skips panes the user may no longer open', () => {
  const l = openBeside(base(), 'invites', P1).layout;
  const stored = parseStoredLayout(serializeLayout(l))!;
  const fresh = createLayout(createWorkspaceTab('summary', P1));
  const restored = applyStoredLayout(fresh, stored, (p) => p.section !== 'invites');
  assert.equal(getSecondaryTab(restored), null);
  assert.equal(restored.tabs.some((t) => t.section === 'invites'), false);
});

test('parseStoredLayout rejects garbage and clamps the ratio', () => {
  assert.equal(parseStoredLayout(null), null);
  assert.equal(parseStoredLayout('{'), null);
  assert.equal(parseStoredLayout(JSON.stringify({ v: 2 })), null);
  assert.equal(
    parseStoredLayout(JSON.stringify({ v: 1, primary: { section: 'nope', projectId: null } })),
    null,
  );
  const s = parseStoredLayout(
    JSON.stringify({ v: 1, primary: { section: 'summary', projectId: null }, ratio: 5 }),
  );
  assert.equal(s?.ratio, 30);
});

test('layoutStorageKey is per project; paneOfTab reports visible tabs', () => {
  assert.equal(layoutStorageKey('p1'), 'veza_workspace_layout_v1:p1');
  assert.equal(layoutStorageKey(null), 'veza_workspace_layout_v1:none');
  assert.equal(paneOfTab(base(), base().primaryId), 'primary');
});

test('rebindUnboundTabs binds none-tabs to the resolved project and keeps panes', () => {
  let l = createLayout(createWorkspaceTab('requests', null));
  l = openBeside(l, 'communication', null).layout;
  const r = rebindUnboundTabs(l, 'p9');
  assert.equal(getPrimaryTab(r).projectId, 'p9');
  assert.equal(getSecondaryTab(r)?.projectId, 'p9');
  assert.equal(r.splitOpen, true);
  assert.equal(rebindUnboundTabs(l, null), l);
});

test('getLosingVisibleTabIds reports only tabs hidden by layout transitions', () => {
  const split = openBeside(base(), 'communication', P1).layout;
  assert.deepEqual(getLosingVisibleTabIds(split, closeSecondary(split)), [split.secondaryId]);
  assert.deepEqual(getLosingVisibleTabIds(split, swapPanes(split)), []);
  const replaced = openHere(split, 'selection', P1).layout;
  assert.deepEqual(getLosingVisibleTabIds(split, replaced), [split.secondaryId]);
  const withBg = openHere(split, 'selection', P1).layout;
  assert.deepEqual(getLosingVisibleTabIds(withBg, closeTab(withBg, split.secondaryId!)), []);
});

test('applyStoredLayout ignores disallowed primary and clears collapsed on disallowed secondary', () => {
  const cur = base();
  const stored = {
    v: 1 as const,
    primary: { section: 'requests' as const, projectId: P1 },
    secondary: { section: 'communication' as const, projectId: P1 },
    splitOpen: true,
    collapsed: true,
    focus: 'primary' as const,
    ratio: 50,
  };
  assert.equal(applyStoredLayout(cur, stored, () => false), cur);
  const partial = applyStoredLayout(cur, stored, (p) => p.section !== 'communication');
  assert.equal(partial.collapsed, false);
  assert.equal(partial.secondaryId, null);
});
