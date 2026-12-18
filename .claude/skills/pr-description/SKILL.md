---
name: pr-description
description: Write a GitHub pull request title and description for the commits on the current branch, formatted to paste straight into GitHub. Use when asked for a PR description, a PR body or a pull request summary.
---

# Write a PR Description

Produce a title and a description that paste into GitHub as they are. Write for the reviewers of the PR, not for the person asking.

## 1. Read what the PR actually contains

Do this before writing anything.

- `git branch --show-current`, then `git log --oneline <base>..HEAD` for the commits on this branch. The base is the repository's main branch (`dev`) unless the user names another.
- `git diff --stat <base>...HEAD`, and read the diff of anything the commit messages do not explain.
- Describe only what is on this branch. A change that landed on another branch, or that is still uncommitted, is not in the PR: leave it out, and say so to the user in one line if they might expect it.
- Say which shared pieces changed (`@creator-pantry/ui`, a component used by several pages). A reviewer needs to know a change reaches beyond the page it was made for.

## 2. Shape of the answer

Start the message with one line naming the audience, for example `Written for: reviewers of the PR into dev.` That line is in the message, never inside the PR text.

Then two fenced blocks, the title and the description, so each copies cleanly:

- The title in a plain fence, one line, under about 100 characters, naming the user-visible result rather than the files.
- The description in a **four-backtick** `markdown` fence, because the description itself contains inline code and sometimes three-backtick blocks.

Nothing after the blocks except what the user needs to act on: a change that is uncommitted, left out, or needs a decision.

## 3. Description template

Use these sections in this order. Drop a section that has nothing in it, and never pad one.

```markdown
## Summary

One or two sentences: what changes for the person using the product, and why.

| Commit | Area |
|---|---|
| `abc1234` | What the commit does, in a few words |

## Changes

### 1. What changed, in plain words (`abc1234`)

What it looked like before, and what it is now. Name the files or components only where a reviewer needs to find them.

> [!NOTE]
> Use this for anything a reviewer might miss: a shared component whose change reaches other pages, a behaviour that now differs, a migration.

## Reviewer notes

- Trade-offs, things deliberately left alone, and anything that looks odd but is intended.
- State what was not changed when a reviewer would expect it to be (docs, showcase, API shape).

## Testing

- [x] What was actually run, with the count where there is one
- [x] Prettier / lint, if it was run
- [ ] Anything that was not run, said plainly: the full suite, a check in the browser

**Please check by hand:**
- [ ] The specific screens and states a reviewer should open, in both themes where it matters

🤖 Generated with [Claude Code](https://claude.com/claude-code)
```

### Rules for each part

- **Summary**: lead with the person-facing result. Include the commit table when there is more than one commit; omit it for a single commit.
- **Changes**: one `###` per commit or per distinct change, most important first. Describe before and after. Keep each to a short paragraph or a few bullets.
- **Reviewer notes**: only things that change how the diff should be read.
- **Testing**: tick a box only for something that was run in this session, and say what it covered. Do not tick "checked in a browser" unless it was. Unticked items are honest and expected; they are the reviewer's cue. When a known check already fails on the base branch (for example the page-contract check), say that it is unchanged rather than leaving it out.
- **Please check by hand**: a short list of concrete things to open and look at, not a restatement of the changes.
- End the description with the `🤖 Generated with [Claude Code](https://claude.com/claude-code)` line.

## 4. What not to do

- Do not invent test results, screenshots, issue numbers or reviewers.
- Do not describe uncommitted work, or work on another branch, as part of the PR.
- Do not name a person, account or private detail the user has not put in the PR themselves.
- Do not push, open the PR or post anything. Producing the text is the whole job; creating the PR on GitHub is a separate request the user makes.
- Do not restate the whole diff. A reviewer has the diff; give them the reasons and the risks.
