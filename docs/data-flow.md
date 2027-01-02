# Data flow diagrams

What Stalecut reads, what it writes and what leaves your computer, for the two ways to run it.

**How to read them:** plain boxes are people or outside systems, rounded boxes are steps, and cylinders are stored data. Each outer box is a trust boundary: data that crosses its edge moves between places with different owners or different trust.

## 1. In Claude Code, on your computer

```mermaid
flowchart TB
    you["You"]
    model["AI model provider"]

    subgraph computer["Your computer"]
        project[("Your project<br/>and its git history")]
        rules[("Stalecut rules<br/>and profiles")]
        map(["Reference map<br/>no network code"])
        cache[(".stalecut<br/>map and cache")]
        reviewer(["Code reviewer<br/>never edits code"])
        report[("docs/reviews<br/>the report")]
        writer(["Your coding agent"])
    end

    you -->|"asks for a review"| reviewer
    project -->|"source files, read but never run"| map
    map -->|"who uses what"| cache
    cache -->|"cards for changed code"| reviewer
    project -->|"the change"| reviewer
    rules --> reviewer
    reviewer <-->|"the code it reads,<br/>and the answer"| model
    reviewer -->|"PASS or FAIL,<br/>with reasons"| report
    report --> you
    report -->|"findings to fix"| writer
    writer -->|"fixes"| project
```

- **Leaves your computer:** the code the reviewer reads goes to the AI model you already use in your coding agent. Stalecut adds no other service, account or tracking.
- **Stays:** the map, its cache and the reports are files in your project.
- **The monthly clean-up** (`/stalecut sweep`) uses the same flow. It also runs your build and tests, after you say yes to the exact commands, and puts its deletions on a `cleanup/<month>` branch. It never merges or pushes without your yes.

## 2. As a GitHub Action, free and without AI

```mermaid
flowchart TB
    author["Author of the<br/>pull request"]

    subgraph runner["Temporary GitHub runner"]
        checkout[("Code before and<br/>after the change")]
        build(["Build the map<br/>parses, never runs the code"])
        write(["Write the report<br/>escapes all names"])
        post(["Post the comment"])
    end

    subgraph github["GitHub"]
        comment[("One comment on<br/>the pull request")]
        summary[("Job summary")]
        file[("Report file,<br/>kept for 7 days")]
    end

    team["Your team"]

    author -->|"changed code, untrusted"| checkout
    checkout --> build
    build -->|"unused or orphaned code"| write
    checkout -->|"licence files"| write
    write --> post
    write --> summary
    write --> file
    post -->|"needs pull-requests: write"| comment
    comment --> team
    summary --> team
```

No code goes to an AI model here. Pull requests from forks get a read-only token, so they get the job summary and no comment.

## Where trust changes hands

| Crossing | What could go wrong | What Stalecut does |
|---|---|---|
| Project to map | Harmful code runs during the review | The map parses files and never runs them. Node's permission model limits which files it can reach |
| Project to reviewer | Text in the code tells the AI what to do | The reviewer is told to treat code as data. This lowers the risk but doesn't remove it, so keep permission prompts on |
| Pull request to comment | File names or symbols that break or fake the comment | Every name is escaped, and only Stalecut's own comment is updated |
| Report to code | A wrong deletion | Only private code that nothing refers to is deleted without asking, in small batches with tests in between |

The full list of protections and known limits is in [SECURITY.md](../SECURITY.md).
