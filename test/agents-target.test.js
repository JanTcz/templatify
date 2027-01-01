// The target `agents`: .agents/skills, which Codex, Pi and other agents read; `codex` is its alias.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { CONFIG, build, check, compile, readConfig, targetDirs } from '../src/project.js';
import { exists, project, read } from './helpers.js';

const SOURCES = {
  'agents/finder.agent.yaml': 'name: finder\ndescription: Finds code.\ntier: cheap\ncapabilities: [read]\nbody: Find it.\n',
  'skills/tidy.skill.yaml': 'name: tidy\ndescription: Tidies a file.\ntier: mid\ncapabilities: [read, edit]\nbody: Tidy it.\n',
};

test('targetDirs: agents and its alias codex share .agents/skills and write no subagents', () => {
  assert.deepEqual(targetDirs('agents'), { skills: '.agents/skills', agents: null });
  assert.deepEqual(targetDirs('codex'), targetDirs('agents'));
});

test('a config naming agents is read, and builds what codex builds', (t) => {
  const viaAgents = project(t, { ...SOURCES, [CONFIG]: 'targets: [agents]\n' });
  const viaCodex = project(t, { ...SOURCES, [CONFIG]: 'targets: [codex]\n' });
  assert.deepEqual(readConfig(viaAgents).targets, ['agents']);
  const a = compile(viaAgents);
  const c = compile(viaCodex);
  assert.deepEqual(a.problems.map((p) => [p.level, p.message]), [['warning', 'target agents: no model for tier mid, so its skills carry no model field; set target_models.agents in templatify.yaml']], 'a tier with no model for this target, said once');
  assert.deepEqual([...a.outputs.keys()], ['.agents/skills/tidy/SKILL.md'], 'the skill only, no subagents');
  assert.deepEqual([...a.outputs], [...c.outputs], 'the same files with the same content');
  assert.equal(a.outputs.get('.agents/skills/tidy/SKILL.md').split('\n')[2], 'description: Tidies a file.', 'no model or tools in the Agent Skills frontmatter');
  assert.doesNotMatch(a.outputs.get('.agents/skills/tidy/SKILL.md'), /model:|allowed-tools:/u);
});

test('a compile may be given agents as its target', (t) => {
  const { outputs } = compile(project(t, SOURCES), { targets: ['agents'] });
  assert.deepEqual([...outputs.keys()], ['.agents/skills/tidy/SKILL.md']);
});

test('agents and codex together write each file once; build and check agree, and removal lists a file once', (t) => {
  const dir = project(t, { ...SOURCES, [CONFIG]: 'targets: [agents, codex, claude]\n' });
  const { outputs } = compile(dir);
  assert.deepEqual([...outputs.keys()].filter((p) => p.startsWith('.agents/')), ['.agents/skills/tidy/SKILL.md']);
  const built = build(dir);
  assert.deepEqual(built.written.filter((p) => p.startsWith('.agents/')), ['.agents/skills/tidy/SKILL.md']);
  assert.equal(check(dir).ok, true);
  assert.match(read(dir, '.agents/skills/tidy/SKILL.md'), /^---\nname: tidy\n/u);
  assert.equal(exists(dir, '.agents/agents'), false);
});

test('stale outputs of agents are removed, once even when codex is named too', async (t) => {
  const { rmSync } = await import('node:fs');
  const { join } = await import('node:path');
  const dir = project(t, { ...SOURCES, [CONFIG]: 'targets: [agents, codex]\n' });
  build(dir);
  rmSync(join(dir, 'skills/tidy.skill.yaml'));
  const result = build(dir);
  assert.deepEqual(result.removed, ['.agents/skills/tidy/SKILL.md']);
  assert.equal(exists(dir, '.agents/skills/tidy/SKILL.md'), false);
});

test('an unknown target says the targets, agents with its alias codex', (t) => {
  assert.throws(
    () => readConfig(project(t, { [CONFIG]: 'targets: [cursor]\n' })),
    { message: 'templatify.yaml: unknown target "cursor"; targets are claude, agents (codex) and plugin:<folder>' },
  );
});
