# Specifications

Larger changes are agreed in writing before the code. Anything that changes behavior, the database, permissions or dependencies counts as larger. Small fixes, texts and documentation do not.

1. **Spec**: `specs/NNN-name/spec.md` says what changes and for whom, not how: context, stories, scope, what is out of scope, and acceptance criteria (`AC-1`, `AC-2`…) that a command or a page can prove. Open questions are settled before going on. A person approves it.
2. **Plan**: `plan.md` says how: facts checked in the code, decisions and what was rejected, data, tests, risks. `tasks/T01-name.md` and so on split the work. Each task names the criteria it proves, the files it may touch, and how to check it. A person approves the plan and the tasks together ("go").
3. **Tasks**, one at a time. A task ends when its checks, `npm run check` and `npm test` pass.

A behavior-neutral refactor, or an obvious bug whose right behavior is already clear, can use a single `change.md` with context, requirement, approach and checks, approved once.

The folders stay after the work is done, as the record of why.

## With an agent

Agents write these files and stop for approval. They never approve their own work, and they do not edit `state.json`.

The files follow specflow, the maintainer's plugin for Claude Code. It keeps `state.json`, reads `.specflow/config.toml`, and blocks changes to the code until the approval. It is not published yet, and you do not need it: without it, ask for the approval in the issue or the pull request.
