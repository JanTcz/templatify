// Sources that name no agent's own fields: a tier of model and capabilities, which each target says in its own words; instructions, one
// source for AGENTS.md (and CLAUDE.md, which imports it); a compile for another target and models than the config's (a tool that renders
// at run time); and the files cli-transcriber wrote, still known as generated.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { CONFIG, LEGACY_CONFIG, LEGACY_HEADER, build, compile, readConfig } from '../src/project.js';
import { brief, exists, project, read, write } from './helpers.js';

const AGENT = `name: finder
description: Finds code.
tier: cheap
capabilities: [read, shell]
body: Find it.
`;
const SKILL = `name: tidy
description: Tidies a file.
tier: mid
capabilities: [read, edit]
body: Tidy it.
`;
const NEUTRAL = { 'agents/finder.agent.yaml': AGENT, 'skills/tidy.skill.yaml': SKILL };
const frontmatterOf = (text) => /^---\n([\s\S]*?)\n---\n/.exec(text)[1];

test('a tier and capabilities are said in each target’s words: claude’s model and tools, nothing for codex', (t) => {
  const dir = project(t, { ...NEUTRAL, [CONFIG]: 'targets: [claude, codex, "plugin:dist"]\n' });
  const { outputs, problems } = compile(dir);
  assert.deepEqual(problems.map((p) => p.level), ['warning']);
  assert.equal(frontmatterOf(outputs.get('.claude/agents/finder.md')), 'name: finder\ndescription: Finds code.\nmodel: haiku\ntools:\n  - Read\n  - Grep\n  - Glob\n  - Bash');
  assert.equal(frontmatterOf(outputs.get('dist/agents/finder.md')), frontmatterOf(outputs.get('.claude/agents/finder.md')), 'a plugin as claude');
  assert.equal(frontmatterOf(outputs.get('.claude/skills/tidy/SKILL.md')), 'name: tidy\ndescription: Tidies a file.\nmodel: sonnet\nallowed-tools: Read, Grep, Glob, Edit, Write');
  assert.equal(frontmatterOf(outputs.get('.agents/skills/tidy/SKILL.md')), 'name: tidy\ndescription: Tidies a file.', 'the Agent Skills standard: neither');
  const web = compile(project(t, { 'agents/w.agent.yaml': 'name: w\ndescription: Reads the web.\ncapabilities: [web]\nbody: b\n' }));
  assert.match(web.outputs.get('.claude/agents/w.md'), /tools:\n {2}- WebFetch\n {2}- WebSearch\n/u, 'no tier, no model');
});

test('the config’s models name each tier’s model; a compile may give its own targets and models', (t) => {
  const dir = project(t, { ...NEUTRAL, [CONFIG]: 'models:\n  cheap: claude-haiku-5-5\n  strong: claude-opus-5-5\n' });
  assert.deepEqual(readConfig(dir).models, { cheap: 'claude-haiku-5-5', mid: 'sonnet', strong: 'claude-opus-5-5' });
  assert.match(compile(dir).outputs.get('.claude/agents/finder.md'), /\nmodel: claude-haiku-5-5\n/u);
  const given = compile(dir, { targets: ['codex', 'claude'], models: { mid: 'm-1' } });
  assert.deepEqual([...given.outputs.keys()].sort(), ['.agents/skills/tidy/SKILL.md', '.claude/agents/finder.md', '.claude/skills/tidy/SKILL.md']);
  assert.match(given.outputs.get('.claude/skills/tidy/SKILL.md'), /\nmodel: m-1\n/u, 'the given model, over the config’s');
  assert.match(given.outputs.get('.claude/agents/finder.md'), /\nmodel: claude-haiku-5-5\n/u, 'the config’s, where none is given');
  const bad = (content, message) => assert.throws(() => readConfig(project(t, { [CONFIG]: content })), message);
  bad('models: [x]\n', /models must be a map of tiers: cheap, mid, strong/u);
  bad('models:\n  huge: x\n', /models must be a map of tiers: cheap, mid, strong/u);
  bad('models:\n  cheap: 1\n', /models must be a map of tiers: cheap, mid, strong/u);
  assert.throws(() => compile(dir, { targets: ['cursor'] }), /unknown target "cursor"/u);
});

test('a tier or capability that is not one is an error, said where; so is a field both ways', (t) => {
  const problems = compile(
    project(t, {
      'agents/a.agent.yaml': 'name: a\ndescription: d\ntier: chaep\nbody: b\n',
      'agents/b.agent.yaml': 'name: b\ndescription: d\ncapabilities: [raed]\nbody: b\n',
      'agents/c.agent.yaml': 'name: c\ndescription: d\ntier: cheap\nfrontmatter:\n  model: haiku\nbody: b\n',
      'skills/d.skill.yaml': 'name: d\ndescription: d\ncapabilities: [read]\nfrontmatter:\n  allowed-tools: Read\nbody: b\n',
      'agents/e.agent.yaml': 'name: e\ndescription: d\ncapabilities: read\nbody: b\n',
      'agents/f.agent.yaml': 'name: f\ndescription: d\ncapabilities: [read]\nfrontmatter:\n  tools: [Read]\nbody: b\n',
    }),
  ).problems;
  assert.deepEqual(brief(problems), [
    'agents/a.agent.yaml:3 tier "chaep" is not one (did you mean "cheap"?); tiers are cheap, mid, strong',
    'agents/b.agent.yaml:3 capability "raed" is not one (did you mean "read"?); capabilities are read, edit, shell, web',
    'agents/c.agent.yaml:5 model is said by tier; drop one of them',
    'agents/e.agent.yaml:3 capabilities must be a list of read, edit, shell, web',
    'agents/f.agent.yaml:5 tools is said by capabilities; drop one of them',
    'skills/d.skill.yaml:5 allowed-tools is said by capabilities; drop one of them',
  ]);
});

test('instructions: one source for AGENTS.md, and CLAUDE.md importing it for claude; gone with their source; one only', (t) => {
  const dir = project(t, {
    'instructions.instructions.yaml': 'name: instructions\nimports:\n  skills: [tidy]\nbody: |\n  # How to work\n\n  Tidy with {{skill:tidy}}.\n',
    ...NEUTRAL,
    [CONFIG]: 'targets: [claude, codex]\n',
  });
  const built = build(dir);
  assert.equal(built.ok, true, JSON.stringify(built.problems));
  assert.match(read(dir, 'AGENTS.md'), /^<!-- Generated by templatify from instructions\.instructions\.yaml: edit the source, then run templatify build\. -->\n\n# How to work\n\nTidy with tidy\.\n$/u);
  assert.match(read(dir, 'CLAUDE.md'), /^<!-- Generated by templatify from instructions\.instructions\.yaml[^\n]*-->\n\n@AGENTS\.md\n$/u);
  const codexOnly = compile(project(t, { 'i.instructions.yaml': 'name: i\nbody: b\n', [CONFIG]: 'targets: [codex]\n' }));
  assert.deepEqual([...codexOnly.outputs.keys()], ['AGENTS.md'], 'CLAUDE.md for claude only');
  write(dir, { 'instructions.instructions.yaml': 'name: instructions\nbody: Work.\n', 'more.instructions.yaml': 'name: more\nbody: More.\n' });
  assert.deepEqual(brief(compile(dir).problems), ['more.instructions.yaml:1 instructions "more": a project has one source of instructions, and instructions is it']);
  const gone = project(t, { 'AGENTS.md': read(dir, 'AGENTS.md'), 'CLAUDE.md': read(dir, 'CLAUDE.md') });
  assert.deepEqual(build(gone).removed, ['AGENTS.md', 'CLAUDE.md'], 'their source gone, they go');
  assert.equal(exists(gone, 'AGENTS.md'), false);
  assert.deepEqual(brief(compile(project(t, { 'i.instructions.yaml': '- a list\n' })).problems), ['i.instructions.yaml:1 instructions is a map of fields']);
  const own = project(t, { 'AGENTS.md': '# Mine\n', 'i.instructions.yaml': 'name: i\nbody: b\n' });
  assert.match(brief(build(own).problems).join('\n'), /AGENTS\.md:1 exists and was not generated by templatify/u, 'a hand-written one is never overwritten');
});

test('what cli-transcriber generated is generated; its config is read, said to be renamed', (t) => {
  const old = `${LEGACY_HEADER} agents/finder.agent.yaml: edit the source, then run cli-transcriber build. -->\n`;
  const dir = project(t, { ...NEUTRAL, '.claude/agents/finder.md': old, [LEGACY_CONFIG]: 'targets: [codex, claude]\n' });
  assert.deepEqual(readConfig(dir).targets, ['codex', 'claude'], 'the old config read');
  const built = build(dir);
  assert.equal(built.ok, true);
  assert.ok(built.written.includes('.claude/agents/finder.md'), 'an old generated file is rewritten, no conflict');
  assert.equal(brief(built.problems)[0], `${LEGACY_CONFIG}:1 ${LEGACY_CONFIG} is read as ${CONFIG}: rename it`);
  assert.equal(built.problems[0].level, 'warning');
  const both = project(t, { [CONFIG]: 'targets: [codex]\n', [LEGACY_CONFIG]: 'targets: [claude]\n' });
  assert.deepEqual(readConfig(both).targets, ['codex'], 'templatify.yaml first');
});
