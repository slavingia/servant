import { test } from 'node:test';
import assert from 'node:assert/strict';
import { onboardingNote } from './onboarding-note.mjs';

const limitFor = () => 200000;

test('a member with the restricted agent is told their level, their limit and where data goes', () => {
  const note = onboardingNote({ user: { id: 'u1', name: 'Ann Lee', role: 'member', agentTier: 1, jobRole: 'designer' }, lane: 'member', limitFor, manager: { name: 'Bo Kim' }, serverName: 'Example team' });
  assert.match(note, /Ann Lee around Example team/);
  assert.match(note, /Designer/);
  assert.match(note, /access level is Tester: .*text only/);
  assert.match(note, /daily limit is 200,000 tokens/);
  assert.match(note, /kept on Example team/);
  assert.doesNotMatch(note, /asks Bo Kim first/, 'the restricted agent is never held for approval');
});

test('no agent: no limit line, and who can give one', () => {
  const note = onboardingNote({ user: { id: 'u2', name: 'Cy', role: 'member', agentTier: 0 }, lane: 'member', limitFor, manager: { name: 'Bo Kim' } });
  assert.match(note, /no agent yet.*Bo Kim/);
  assert.doesNotMatch(note, /daily limit/);
  assert.doesNotMatch(note, /Only the server can reach the agent/);
});

test('a full agent under approvals says who answers; an owner has no limit', () => {
  const member = onboardingNote({ user: { id: 'u3', name: 'Di', role: 'member', agentTier: 3 }, lane: 'owner', limitFor, manager: { name: 'Bo Kim' }, capabilities: 'ask', egress: 'ask' });
  assert.match(member, /asks Bo Kim first/);
  assert.match(member, /approved/);
  const owner = onboardingNote({ user: { id: 'o', name: 'Owner', role: 'owner' }, lane: 'owner', limitFor, capabilities: 'ask' });
  assert.match(owner, /no daily token limit/);
  assert.doesNotMatch(owner, /asks .* first/);
});
