// .agents/skills is canonical; Claude Code gets a symlink to it, or a copy when a skill carries Claude-only keys.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { CONFIG, build, check, compile, readConfig } from '../src/project.js';
import { exists, project, read, write } from './helpers.js';

const PLAIN = 'skills/plain.skill.yaml';
const SOURCES = {
  [PLAIN]: 'name: plain\ndescription: Says hi.\nbody: Hi.\n',
  'skills/tiered.skill.yaml': 'name: tiered\ndescription: Thinks.\ntier: strong\nbody: Think.\n',
  'skills/caps.skill.yaml': 'name: caps\ndescription: Reads.\ncapabilities: [read]\nbody: Read.\n',
  'skills/ctx.skill.yaml': 'name: ctx\ndescription: Forks.\nfrontmatter:\n  context: fork\n  license: MIT\nbody: Fork.\n',
};
const link = (dir, rel) => fs.readlinkSync(path.join(dir, rel));
const isLink = (dir, rel) => fs.lstatSync(path.join(dir, rel)).isSymbolicLink();

test('a skill with no Claude-only key is a symlink for Claude; one with a tier, capabilities or a Claude key is a copy', (t) => {
  const dir = project(t, SOURCES);
  assert.equal(build(dir).ok, true);
  assert.equal(link(dir, '.claude/skills/plain'), '../../.agents/skills/plain');
  assert.match(read(dir, '.claude/skills/plain/SKILL.md'), /^---\nname: plain\n/u, 'Claude Code finds the skill through the link');
  for (const name of ['tiered', 'caps', 'ctx']) assert.equal(isLink(dir, `.claude/skills/${name}`), false, name);
  assert.match(read(dir, '.claude/skills/tiered/SKILL.md'), /\nmodel: opus\n/u);
  assert.match(read(dir, '.claude/skills/caps/SKILL.md'), /\nallowed-tools: Read, Grep, Glob\n/u);
  assert.match(read(dir, '.claude/skills/ctx/SKILL.md'), /\ncontext: fork\n/u);
  assert.equal(check(dir).ok, true);
});

test('the neutral skill carries no Claude-only key, whatever the source says', (t) => {
  const dir = project(t, SOURCES);
  build(dir);
  const neutral = read(dir, '.agents/skills/ctx/SKILL.md');
  assert.match(neutral, /^---\nname: ctx\ndescription: Forks\.\nlicense: MIT\n---/u);
  assert.doesNotMatch(read(dir, '.agents/skills/tiered/SKILL.md'), /model:/u);
  assert.doesNotMatch(read(dir, '.agents/skills/caps/SKILL.md'), /allowed-tools:/u);
});

test('symlinks: false makes a copy of every skill for Claude', (t) => {
  const dir = project(t, { ...SOURCES, [CONFIG]: 'symlinks: false\n' });
  assert.equal(readConfig(dir).symlinks, false);
  build(dir);
  assert.equal(isLink(dir, '.claude/skills/plain'), false);
  assert.equal(read(dir, '.claude/skills/plain/SKILL.md'), read(dir, '.agents/skills/plain/SKILL.md'));
  assert.equal(check(dir).ok, true);
});

test('check finds a link pointing wrong, and a link gone', (t) => {
  const dir = project(t, SOURCES);
  build(dir);
  fs.rmSync(path.join(dir, '.claude/skills/plain'));
  fs.symlinkSync('../../nowhere', path.join(dir, '.claude/skills/plain'));
  assert.deepEqual(check(dir).outdated.map((o) => o.path), ['.claude/skills/plain']);
  assert.equal(build(dir).ok, true);
  assert.equal(link(dir, '.claude/skills/plain'), '../../.agents/skills/plain');
  fs.rmSync(path.join(dir, '.claude/skills/plain'));
  assert.deepEqual(check(dir).outdated, [{ path: '.claude/skills/plain', why: 'missing' }]);
});

test('check finds a stale copy, and build rewrites it', (t) => {
  const dir = project(t, SOURCES);
  build(dir);
  write(dir, { '.claude/skills/tiered/SKILL.md': `${read(dir, '.claude/skills/tiered/SKILL.md')}edited\n` });
  assert.deepEqual(check(dir).outdated.map((o) => o.path), ['.claude/skills/tiered/SKILL.md']);
  assert.deepEqual(build(dir).written, ['.claude/skills/tiered/SKILL.md']);
  assert.equal(check(dir).ok, true);
});

test('switching between link and copy, in either direction, never writes through a link', (t) => {
  const dir = project(t, SOURCES);
  build(dir);
  const neutral = read(dir, '.agents/skills/plain/SKILL.md');
  write(dir, { [CONFIG]: 'symlinks: false\n' });
  assert.deepEqual(check(dir).outdated.map((o) => o.path), ['.claude/skills/plain/SKILL.md'], 'the copy is missing where a link stands');
  build(dir);
  assert.equal(isLink(dir, '.claude/skills/plain'), false);
  assert.equal(read(dir, '.agents/skills/plain/SKILL.md'), neutral, 'the neutral skill is untouched');
  write(dir, { [CONFIG]: 'symlinks: true\n' });
  assert.deepEqual(check(dir).outdated.map((o) => o.path), ['.claude/skills/plain']);
  const r = build(dir);
  assert.deepEqual(r.written, ['.claude/skills/plain']);
  assert.equal(isLink(dir, '.claude/skills/plain'), true);
  // A link to a skill that became a copy (it gained a tier): the copy replaces it, the neutral file is not edited.
  write(dir, { [PLAIN]: 'name: plain\ndescription: Says hi.\ntier: cheap\nbody: Hi.\n' });
  build(dir);
  assert.equal(isLink(dir, '.claude/skills/plain'), false);
  assert.match(read(dir, '.claude/skills/plain/SKILL.md'), /\nmodel: haiku\n/u);
  assert.doesNotMatch(read(dir, '.agents/skills/plain/SKILL.md'), /model:/u);
});

test('a link whose skill is gone is removed, and what it pointed at goes by its own source', (t) => {
  const dir = project(t, SOURCES);
  build(dir);
  fs.rmSync(path.join(dir, PLAIN));
  assert.deepEqual(check(dir).outdated.map((o) => o.path), ['.agents/skills/plain/SKILL.md', '.claude/skills/plain']);
  assert.deepEqual(build(dir).removed, ['.agents/skills/plain/SKILL.md', '.claude/skills/plain']);
  assert.equal(exists(dir, '.claude/skills/plain'), false);
  assert.equal(exists(dir, '.agents/skills/plain'), false);
});

test('a link that is not ours is left alone; a folder with hand-written files is a conflict, not replaced', (t) => {
  const dir = project(t, SOURCES);
  fs.mkdirSync(path.join(dir, '.claude/skills'), { recursive: true });
  fs.mkdirSync(path.join(dir, 'elsewhere'));
  fs.symlinkSync('../../elsewhere', path.join(dir, '.claude/skills/mine'));
  write(dir, { '.claude/skills/plain/SKILL.md': '# by hand' });
  const r = build(dir);
  assert.equal(r.ok, false);
  assert.match(r.problems[0].message, /was not generated by templatify/);
  assert.equal(link(dir, '.claude/skills/mine'), '../../elsewhere');
  assert.equal(build(dir, { force: true }).ok, true);
  assert.equal(isLink(dir, '.claude/skills/plain'), true);
  assert.equal(link(dir, '.claude/skills/mine'), '../../elsewhere');
  assert.equal(check(dir).ok, true);
});

test('a skill folder of generated copy plus a hand-written file is a conflict', (t) => {
  const dir = project(t, { [PLAIN]: SOURCES[PLAIN], [CONFIG]: 'symlinks: false\n' });
  build(dir);
  write(dir, { '.claude/skills/plain/extra.md': 'mine', [CONFIG]: 'symlinks: true\n' });
  assert.deepEqual(check(dir).outdated, [{ path: '.claude/skills/plain', why: 'not generated by templatify' }]);
});

test('symlinks must be true or false', (t) => {
  assert.throws(() => readConfig(project(t, { [CONFIG]: 'symlinks: maybe\n' })), { message: 'templatify.yaml: symlinks must be true or false' });
});

test('a compile lists the links it wants', (t) => {
  const { links, outputs } = compile(project(t, SOURCES));
  assert.deepEqual([...links], [['.claude/skills/plain', '../../.agents/skills/plain']]);
  assert.equal(outputs.has('.claude/skills/plain/SKILL.md'), false);
});
