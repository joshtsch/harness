---
name: preview-setup
description: Set up automatic preview apps for a project, deployed when a branch is pushed. Use during project onboarding, or when asked for a preview app per branch or pull request.
---

# Set up preview apps

Give a project a preview app for each pushed branch. A push hook queues the
branch; a processor the owner starts deploys it.
[Preview deploys](../../docs/agents/project-configuration.md#preview-deploys)
holds the configuration, the command contract and how both parts work.

This skill writes configuration and installs the hook. The owner alone starts
the processor and handles the deploy key.

## 1. Check whether the project needs it

Read the project's hosting configuration, its docs and the checks on a recent
pull request. Stop, change nothing and say why when:

- **Nothing to deploy:** the project has no app or site, such as a wiki or a
  library.
- **The host already deploys previews:** Workers Builds, Vercel or similar posts
  a preview for each branch or pull request.

Done when you can cite the evidence for one of these, or for neither.

## 2. Answer three questions

Answer each from the code and configuration, citing where; ask the owner only
for what they don't show.

1. **Whose data does a preview use?** It needs seed data or its own empty store.
   If it would read or write live data, stop here: report the binding or
   variable that points at live data and what has to change first.
2. **Who can open it?** Name the access rule on the preview address. If anyone
   with the address can open it, get the owner's agreement before going on.
3. **Who holds the key?** Name the key the deploy command needs, without reading
   its value, and everything that key can reach. If it can also reach live data
   or the live app, tell the owner so plainly, and require the refusal in step 3.
   Then ask the owner to confirm the key is stored
   [where only they can approve its use](../../docs/agents/project-configuration.md#the-deploy-key).
   Stop if the project's documented run-time variables include it. Where the
   project has a `secret_sync` target, `pnpm secrets:sync <project> --to <target> --dry-run`
   lists their names without values.

Done when all three have an answer the owner has seen.

## 3. Confirm safe deploy and remove commands

Read the project's deploy and remove code against the
[command contract](../../docs/agents/project-configuration.md#command-contract).
Point to the line that meets each rule, including the refusal of any target that
isn't a preview. If a command is missing or breaks a rule, stop: say what is
missing, propose an issue in the project's tracker, and resume once the fix is on
the default branch. A project that can only build its branches on this machine
stops here too: it first needs a build that runs elsewhere without the key.

## 4. Configure and install

Show the owner the `preview` block and the answers from step 2. Once they agree:

1. Add the block to the project's entry, in `projects.local.yml` when the
   project is private.
2. Run `pnpm preview:install <project>` from the harness root.

If the install reports `core.hooksPath` or two different project hooks, leave
them as they are and ask the owner how to proceed.

## 5. Verify with a dry run

From the project's clone, queue a made-up branch without pushing anything, then
read the queue from the harness root:

```sh
git -C projects/<project> push --dry-run origin HEAD:refs/heads/preview-setup-check
pnpm preview:process <project> --dry-run
git -C projects/<project> update-ref -d \
  refs/harness-previews/queued/$(git -C projects/<project> rev-parse HEAD)/preview-setup-check
```

Done when the dry run prints `Waiting for the remote to have
preview-setup-check` with no hook warning, and the last command has cleared it.

## 6. Hand over

Give the owner the command to start the processor in their own terminal, through
their own secrets command, as
[the key](../../docs/agents/project-configuration.md#the-deploy-key) describes.
Report the three answers, what was installed, and that no real preview has been
deployed yet.
