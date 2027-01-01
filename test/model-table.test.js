// Tiers map to Claude's aliases by default; target_models names another harness's models; no entry, no field, one warning.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { CONFIG, build, check, compile, readConfig } from '../src/project.js';
import { project, read } from './helpers.js';

const SOURCES = {
  'skills/a.skill.yaml': 'name: a\ndescription: A.\ntier: cheap\nbody: a\n',
  'skills/b.skill.yaml': 'name: b\ndescription: B.\ntier: strong\nbody: b\n',
  'skills/c.skill.yaml': 'name: c\ndescription: C.\ntier: cheap\nbody: c\n',
  'skills/d.skill.yaml': 'name: d\ndescription: D.\nbody: d\n',
};
const warnings = (c) => c.problems.map((p) => `${p.level}: ${p.message}`);

test('the default tiers are Claude’s aliases, in its copies', (t) => {
  const dir = project(t, SOURCES);
  build(dir);
  assert.match(read(dir, '.claude/skills/a/SKILL.md'), /\nmodel: haiku\n/u);
  assert.match(read(dir, '.claude/skills/b/SKILL.md'), /\nmodel: opus\n/u);
  assert.deepEqual(warnings(compile(dir)), [], 'claude has a model for every tier: nothing to say');
});

test('target_models gives the agents target a model where a tier has one, in the neutral skill', (t) => {
  const dir = project(t, { ...SOURCES, [CONFIG]: 'targets: [agents]\ntarget_models:\n  codex:\n    cheap: gpt-5-mini\n    strong: gpt-5\n' });
  assert.deepEqual(readConfig(dir).target_models, { agents: { cheap: 'gpt-5-mini', strong: 'gpt-5' } }, 'codex is agents');
  const c = compile(dir);
  assert.deepEqual(warnings(c), []);
  assert.match(c.outputs.get('.agents/skills/a/SKILL.md'), /\nmodel: gpt-5-mini\n/u);
  assert.match(c.outputs.get('.agents/skills/b/SKILL.md'), /\nmodel: gpt-5\n/u);
  assert.doesNotMatch(c.outputs.get('.agents/skills/d/SKILL.md'), /model:/u, 'no tier, no model');
});

test('a tier with no entry gives no model field and one warning for the target', (t) => {
  const dir = project(t, { ...SOURCES, [CONFIG]: 'targets: [agents, codex]\ntarget_models:\n  agents:\n    cheap: gpt-5-mini\n' });
  const c = compile(dir);
  assert.deepEqual(warnings(c), ['warning: target agents: no model for tier strong, so its skills carry no model field; set target_models.agents in templatify.yaml']);
  assert.doesNotMatch(c.outputs.get('.agents/skills/b/SKILL.md'), /model:/u);
  const none = compile(project(t, { ...SOURCES, [CONFIG]: 'targets: [agents]\n' }));
  assert.equal(warnings(none).length, 1);
  assert.match(warnings(none)[0], /no model for tier cheap, strong,/u);
  assert.equal(check(dir).ok, false, 'outputs missing, as any project before its build');
  build(dir);
  assert.equal(check(dir).ok, true, 'a warning does not fail check');
});

test('with claude as the target, the neutral skills take a model only from target_models, and such a skill is a copy for Claude', (t) => {
  const dir = project(t, { ...SOURCES, [CONFIG]: 'target_models:\n  agents:\n    cheap: gpt-5-mini\n' });
  const c = compile(dir);
  assert.deepEqual(warnings(c), [], 'agents is not named, so nothing is warned');
  assert.match(c.outputs.get('.agents/skills/a/SKILL.md'), /\nmodel: gpt-5-mini\n/u);
  assert.match(c.outputs.get('.claude/skills/a/SKILL.md'), /\nmodel: haiku\n/u, 'Claude’s own model, in its own copy');
});

test('target_models is checked: known targets, tiers and text', (t) => {
  const bad = (content) => assert.throws(() => readConfig(project(t, { [CONFIG]: content })), { message: /target_models must map a target to a map of tiers \(cheap, mid, strong\) to model names/u });
  bad('target_models: [x]\n');
  bad('target_models:\n  cursor:\n    cheap: m\n');
  bad('target_models:\n  agents: [x]\n');
  bad('target_models:\n  agents:\n    huge: m\n');
  bad('target_models:\n  agents:\n    cheap: 1\n');
});
