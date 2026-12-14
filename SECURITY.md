# Security

## Reporting a problem

Please don't open a public issue for a security problem. Use GitHub's private reporting instead: the **Security** tab of this repository, then **Report a vulnerability**. I'll reply as soon as I can.

## Things to know before you use it

The `code-reviewer` agent reads your code and can run shell commands: `git`, search tools and the linters your profiles name. Its prompt tells it to treat the code as data and to ignore any instructions written inside it. That lowers the risk of prompt injection but doesn't remove it. So:

- Run reviews on code you'd be willing to open in your own editor. Be careful with pull requests from strangers.
- Keep Claude Code's permission prompts on, or allow only the commands the reviewer needs.
- The sweep deletes code and makes commits on a `cleanup/<month>` branch. It never merges or pushes, but check the branch before you merge it.

The installers only copy files into your project's `.claude` or `.agents` folder. They don't download anything or need admin rights.

## The benchmark contains vulnerable code on purpose

`benchmark/fixture/` is a test project with planted bugs, including SQL injection, XSS, a fake hard-coded key and an outdated dependency range. Don't copy code from it. Security alerts that point there are expected.
