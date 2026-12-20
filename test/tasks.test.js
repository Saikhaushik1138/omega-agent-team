import assert from 'node:assert/strict';
import { test } from 'node:test';
import { extractTasks, planTasks } from '../src/tasks.js';
import { createTeam } from '../src/team.js';

test('extractor handles CRLF, bullets, checkboxes and duplicate lines without turning prose into tasks', () => {
  const notes = [
    'The call went well.', '  - [ ] Book  train', 'TODO: book train', 'Task: Call Jo',
    '* [x] Sent', '[X] Also sent', ' + Print cards', 'TODO:', '', '[ ] Pay rent',
  ];
  assert.deepEqual(JSON.parse(extractTasks(notes.join('\r\n'))), [
    'Book train', 'Call Jo', 'Print cards', 'Pay rent',
  ]);
});

test('planner respects explicit priority, then keywords, then original order within each group', () => {
  const handoff = JSON.stringify(['Do later', 'Send today', '[normal] Urgent review', '[high] Call', 'Check mail']);
  assert.equal(planTasks(handoff), [
    '## High priority', '', '- [ ] Send today', '- [ ] Call', '',
    '## Normal priority', '', '- [ ] Urgent review', '- [ ] Check mail', '',
    '## Low priority', '', '- [ ] Do later',
  ].join('\n'));
});

test('empty notes and completed tasks produce no invented work', () => {
  assert.equal(planTasks(extractTasks('')), 'No open tasks.');
  assert.equal(planTasks(extractTasks('- [x] Complete\nNothing pending.')), 'No open tasks.');
});

test('a key alone never opts in to Gemini, and invalid model settings fail early', () => {
  assert.deepEqual(createTeam({ GEMINI_API_KEY: 'unused' }).providers.list(), ['local-extractor', 'local-planner']);
  assert.throws(() => createTeam({ EXTRACTOR_MODEL: 'other' }), /Choose local/u);
  assert.throws(() => createTeam({ PLANNER_MODEL: 'gemini:gemini-4-pro' }), /GEMINI_API_KEY/u);
});
