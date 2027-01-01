import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { CONFIG, ConfigError, HEADER, build, check, compile, readConfig, show, targetDirs } from '../src/project.js';
import { BASIC, RULE, RULE_BODY, exists, project, read, write } from './helpers.js';

test('targetDirs: claude, codex, a plugin folder', () => {
  assert.deepEqual(targetDirs('claude'), { skills: '.claude/skills', agents: '.claude/agents' });
  assert.deepEqual(targetDirs('codex'), { skills: '.agents/skills', agents: null });
  assert.deepEqual(targetDirs('plugin:agents'), { skills: 'agents/skills', agents: 'agents/agents' });
  assert.equal(targetDirs('cursor'), null);
});

test('readConfig: defaults, settings, and what is wrong with them', (t) => {
  assert.deepEqual(readConfig(project(t)), { sources: ['.'], targets: ['claude'], tools: [], models: { cheap: 'haiku', mid: 'sonnet', strong: 'opus' }, symlinks: true, target_models: {} });
  assert.deepEqual(readConfig(project(t, { [CONFIG]: '' })).targets, ['claude']);
  assert.deepEqual(readConfig(project(t, { [CONFIG]: 'sources: [src]\ntargets: [codex, "plugin:p"]\n' })), { sources: ['src'], targets: ['codex', 'plugin:p'], tools: [], models: { cheap: 'haiku', mid: 'sonnet', strong: 'opus' }, symlinks: true, target_models: {} });
  const bad = (content, message) => assert.throws(() => readConfig(project(t, { [CONFIG]: content })), (e) => e instanceof ConfigError && message.test(e.message));
  bad('a: [', /^templatify.yaml: /);
  bad('output: [x]\n', /unknown setting "output"/);
  bad('targets: claude\n', /targets must be a list of text/);
  bad('tools: [1]\n', /tools must be a list of text/);
  bad('targets: [cursor]\n', /unknown target "cursor"/);
});

test('compile: every target, the frontmatter, the header', (t) => {
  const dir = project(t, { ...BASIC, [CONFIG]: 'targets: [claude, codex, "plugin:dist"]\n' });
  const { outputs, links, problems } = compile(dir);
  assert.deepEqual(problems, []);
  assert.deepEqual([...outputs.keys()].sort(), [
    '.agents/skills/review/SKILL.md',
    '.claude/agents/checker.md',
    'dist/agents/checker.md',
    'dist/skills/review/SKILL.md',
  ]);
  assert.deepEqual([...links], [['.claude/skills/review', '../../.agents/skills/review']]);
  assert.equal(
    outputs.get('.claude/agents/checker.md'),
    `---\nname: checker\ndescription: Checks diffs.\nmodel: haiku\ntools:\n  - Read\n  - Grep\n---\n\n${HEADER} agents/checker.agent.yaml: edit the source, then run templatify build. -->\n\nRead the diff.\n`,
  );
  // A long description stays on one line.
  const long = 'x '.repeat(100).trim();
  const one = compile(project(t, { 'skills/s.skill.yaml': `name: s\ndescription: ${long}\nbody: b\n` }));
  assert.match(one.outputs.get('.agents/skills/s/SKILL.md'), new RegExp(`^---\\nname: s\\ndescription: ${long}\\n---`));
});

test('compile: outputs are not sources', (t) => {
  const dir = project(t, { ...BASIC, 'dist/skills/review/x.skill.yaml': 'not even yaml: [', [CONFIG]: 'targets: ["plugin:dist"]\n' });
  assert.deepEqual(compile(dir).problems, []);
});

test('build: writes, then leaves alone what is current, rewrites what changed', (t) => {
  const dir = project(t, BASIC);
  assert.deepEqual(build(dir), { op: 'build', ok: true, problems: [], written: ['.agents/skills/review/SKILL.md', '.claude/agents/checker.md', '.claude/skills/review'], removed: [], unchanged: 0 });
  assert.match(read(dir, '.claude/skills/review/SKILL.md'), /Every finding needs a source/);
  assert.deepEqual(build(dir).unchanged, 3);
  write(dir, { 'partials/cite.partial.yaml': read(dir, 'partials/cite.partial.yaml').replace('Every', 'Each') });
  assert.deepEqual(build(dir).written, ['.agents/skills/review/SKILL.md']);
  assert.match(read(dir, '.claude/skills/review/SKILL.md'), /Each finding/, 'through the link');
});

test('build: removes outputs whose source is gone, and nothing it did not write', (t) => {
  const dir = project(t, BASIC);
  build(dir);
  write(dir, { '.agents/skills/hand/SKILL.md': '# mine', '.claude/agents/notes.txt': 'x', '.claude/agents/mine.md': '# mine', '.agents/skills/review/extra.md': 'kept' });
  fs.rmSync(path.join(dir, 'agents/checker.agent.yaml'));
  write(dir, { 'skills/review.skill.yaml': 'name: review\ndescription: d\nbody: b\n' });
  fs.rmSync(path.join(dir, 'partials/cite.partial.yaml'));
  write(dir, { 'skills/gone.skill.yaml': 'name: gone\ndescription: d\nbody: b\n' });
  build(dir);
  fs.rmSync(path.join(dir, 'skills/gone.skill.yaml'));
  const r = build(dir);
  assert.deepEqual(r.removed, ['.agents/skills/gone/SKILL.md', '.claude/skills/gone']);
  assert.ok(!exists(dir, '.agents/skills/gone'), 'an emptied skill folder goes too');
  assert.ok(exists(dir, '.agents/skills/hand/SKILL.md') && exists(dir, '.claude/agents/mine.md'));
  assert.ok(!exists(dir, '.claude/agents/checker.md'));
  fs.rmSync(path.join(dir, 'skills/review.skill.yaml'));
  assert.deepEqual(build(dir).removed, ['.agents/skills/review/SKILL.md', '.claude/skills/review']);
  assert.ok(exists(dir, '.agents/skills/review/extra.md'), 'a skill folder with other files stays');
});

test('build: never overwrites a file it did not write, unless forced; writes nothing when a source is wrong', (t) => {
  const dir = project(t, { ...BASIC, '.agents/skills/review/SKILL.md': '# written by hand' });
  const r = build(dir);
  assert.equal(r.ok, false);
  assert.match(r.problems[0].message, /was not generated by templatify/);
  assert.equal(read(dir, '.agents/skills/review/SKILL.md'), '# written by hand');
  assert.deepEqual(build(dir, { force: true }).written, ['.agents/skills/review/SKILL.md', '.claude/agents/checker.md', '.claude/skills/review']);
  const broken = project(t, { 'skills/s.skill.yaml': 'name: s\nbody: b\n' });
  assert.deepEqual([build(broken).ok, exists(broken, '.claude')], [false, false]);
});

test('check: up to date, or what is missing, changed, foreign or stale', (t) => {
  const dir = project(t, BASIC);
  assert.deepEqual(check(dir).outdated.map((o) => [o.path, o.why]), [
    ['.agents/skills/review/SKILL.md', 'missing'],
    ['.claude/agents/checker.md', 'missing'],
    ['.claude/skills/review', 'missing'],
  ]);
  build(dir);
  assert.deepEqual(check(dir), { op: 'check', ok: true, problems: [], outdated: [] });
  write(dir, { 'skills/old.skill.yaml': 'name: old\ndescription: d\nbody: b\n' });
  build(dir);
  fs.rmSync(path.join(dir, 'skills/old.skill.yaml'));
  write(dir, { '.agents/skills/review/SKILL.md': `${read(dir, '.agents/skills/review/SKILL.md')}edited\n`, '.claude/agents/checker.md': '# replaced by hand' });
  const r = check(dir);
  assert.equal(r.ok, false);
  assert.deepEqual(r.outdated.map((o) => [o.path, o.why]), [
    ['.agents/skills/old/SKILL.md', 'its source is gone'],
    ['.agents/skills/review/SKILL.md', 'differs from its source (edited by hand, or the source changed)'],
    ['.claude/agents/checker.md', 'not generated by templatify'],
    ['.claude/skills/old', 'its source is gone'],
  ]);
  const broken = check(project(t, { 'skills/s.skill.yaml': 'name: s\nbody: b\n' }));
  assert.deepEqual([broken.ok, broken.problems.length, broken.outdated], [false, 1, []]);
});

test('show: one skill or agent, by name or kind:name', (t) => {
  const dir = project(t, { ...BASIC, 'agents/review.agent.yaml': 'name: review\ndescription: d\nbody: agent body\n' });
  const s = show(dir, 'review');
  assert.deepEqual([s.ok, s.kind, s.source], [true, 'skill', 'skills/review.skill.yaml']);
  assert.match(show(dir, 'agent:review').content, /agent body/);
  assert.equal(show(dir, 'checker').kind, 'agent');
  assert.equal(exists(dir, '.claude'), false, 'show writes nothing');
  const missing = show(dir, 'nope');
  assert.deepEqual([missing.ok, missing.problems.at(-1).message], [false, 'no skill, agent or rule named "nope"']);
  assert.equal(show(project(t, { 'skills/s.skill.yaml': 'name: s\nbody: b\n' }), 's').ok, false);
});

test('show: a rule, as its marker would put it, by name or rule:name', (t) => {
  const dir = project(t, { ...BASIC, 'rules/shared/leave-it-better.rule.yaml': RULE, 'rules/review.rule.yaml': 'name: review\nbody: |\n  Keep {{these}}.\n' });
  const r = show(dir, 'leave-it-better');
  assert.deepEqual(r, { op: 'show', ok: true, problems: [], kind: 'rule', name: 'leave-it-better', source: 'rules/shared/leave-it-better.rule.yaml', content: `${RULE_BODY}\n` });
  // A skill or agent of the same name comes first; rule: picks the rule.
  assert.equal(show(dir, 'review').kind, 'skill');
  assert.deepEqual([show(dir, 'rule:review').kind, show(dir, 'rule:review').content], ['rule', 'Keep {{these}}.\n']);
  assert.equal(show(dir, 'rule:checker').problems.at(-1).message, 'no skill, agent or rule named "checker"');
  assert.equal(compile(dir).outputs.size, 2, 'rules are not written out');
});
