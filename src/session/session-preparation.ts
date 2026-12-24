import { requireProjectQuality, type ProjectDefinition, type SessionContext, type WorkflowCommand } from "../project-config.js";
import { ensureProjectClone, type ProjectClone } from "./project-clone.js";
import { createProjectWorktree, type WorktreeProject, type WorktreeResult } from "./worktree.js";
import { recordSetupEvent, runProjectCommands, runProjectSetupSession, verifyProjectReady, verifyPreparedProject, type ProjectSetupOptions, type SetupCommandRunner, type SetupSessionResult, type SetupStep, type SetupFailure, type VerificationOptions } from "./project-setup.js";
import { refreshProjectClone, type ProjectRefreshResult } from "./project-refresh.js";
import { copyProjectEnvFiles, type EnvFileCopyOptions, type EnvFileOutcome } from "./env-files.js";

export type { ProjectClone } from "./project-clone.js";

export interface PreparationProjectState {
  status: string;
  path?: string;
  branch?: string;
  optionalFailures?: string[];
  stage?: string;
  error?: string;
  refresh?: ProjectRefreshResult;
  envFiles?: EnvFileOutcome[];
}

export interface PreparationFailure {
  project: string;
  stage: string;
  error: unknown;
}

export interface WorktreePreparationOptions {
  harnessRoot: string;
  worktreesDirectory: string;
  issueKey: string;
  ticketTitle: string;
  base?: string;
  parallel?: string;
  refresh?: boolean;
  onRefresh?: () => Promise<void>;
  run: (command: string, args: string[]) => Promise<{ code: number; stdout: string; stderr: string }>;
}

export interface SessionPreparationOptions {
  selected: ProjectDefinition[];
  projectsDirectory: string;
  worktreesDirectory: string;
  issueKey: string;
  purpose: string;
  harnessRoot: string;
  session: SessionContext;
  logDirectory: string;
  overwriteEnvFiles?: boolean;
  base?: string;
  parallel?: string;
  onProjectRefresh?: (project: string, result: ProjectRefreshResult) => void;
  run: SetupCommandRunner;
  writeManifest: (status: string, states: Record<string, PreparationProjectState>, failure?: PreparationFailure) => Promise<void>;
}

export interface SessionPreparationAdapters {
  ensureClone: (project: ProjectDefinition, projectsDirectory: string) => Promise<ProjectClone>;
  refreshClone: (project: WorktreeProject) => Promise<ProjectRefreshResult>;
  runSetupSession: (steps: SetupStep[]) => Promise<SetupSessionResult>;
  createWorktree: (project: WorktreeProject, options: WorktreePreparationOptions) => Promise<WorktreeResult>;
  copyEnvFiles: (project: ProjectDefinition, options: EnvFileCopyOptions) => Promise<EnvFileOutcome[]>;
  verifyProject: (path: string, run: SetupCommandRunner) => Promise<void>;
  runCommands: (commands: WorkflowCommand[], options: VerificationOptions) => Promise<SetupFailure[]>;
  recordEvent: (options: { logDirectory: string; sessionId: string }, event: Record<string, unknown>) => Promise<void>;
  writeManifest: (status: string, states: Record<string, PreparationProjectState>, failure?: PreparationFailure) => Promise<void>;
}

export type SessionPreparationDependencies = SessionPreparationAdapters;

export interface SessionPreparationResult {
  states: Record<string, PreparationProjectState>;
  worktrees: WorktreeResult[];
}

interface ProjectPreparation {
  project: ProjectDefinition;
  state: PreparationProjectState;
  clone?: ProjectClone;
  setupOptions?: ProjectSetupOptions;
  worktree?: WorktreeResult;
}

function projectStates(projects: ProjectPreparation[]): Record<string, PreparationProjectState> {
  return Object.fromEntries(projects.map(({ project, state }) => [project.name, state]));
}

function defaultAdapters(options: SessionPreparationOptions): SessionPreparationAdapters {
  return {
    ensureClone: (project, projectsDirectory) => ensureProjectClone(project, { projectsDirectory, run: (command, args) => options.run(command, args, { cwd: options.harnessRoot, env: process.env }) }),
    refreshClone: (project) => refreshProjectClone(project, (command, args) => options.run(command, args, { cwd: project.path, env: process.env })),
    runSetupSession: runProjectSetupSession,
    createWorktree: createProjectWorktree,
    copyEnvFiles: copyProjectEnvFiles,
    verifyProject: verifyProjectReady,
    runCommands: runProjectCommands,
    recordEvent: recordSetupEvent,
    writeManifest: options.writeManifest,
  };
}

export async function prepareSession(options: SessionPreparationOptions, adapters: SessionPreparationAdapters = defaultAdapters(options)): Promise<SessionPreparationResult> {
  if (!/^\d+$/.test(options.issueKey)) throw new Error("issue-bound session requires a tracker issue key");
  for (const project of options.selected) requireProjectQuality(project);
  const projects: ProjectPreparation[] = options.selected.map((project) => ({ project, state: { status: "pending" } }));
  const writeManifest = (status: string, failure?: PreparationFailure) => adapters.writeManifest(status, projectStates(projects), failure);
  const eventOptions = { logDirectory: options.logDirectory, sessionId: options.session.sessionId };
  const failSession = async (preparation: ProjectPreparation, stage: string, error: unknown): Promise<never> => {
    const project = preparation.project.name;
    preparation.state = { ...preparation.state, status: "failed", stage, error: String(error) };
    await adapters.recordEvent(eventOptions, { type: "session-failed", project, stage, error: String(error) });
    await writeManifest("failed", { project, stage, error });
    throw error;
  };

  for (const preparation of projects) {
    const { project } = preparation;
    try {
      const clone = await adapters.ensureClone(project, options.projectsDirectory);
      preparation.clone = clone;
      preparation.setupOptions = { projectRoot: clone.path, issueKey: options.issueKey, purpose: options.purpose, harnessRoot: options.harnessRoot, sessionId: options.session.sessionId, logDirectory: options.logDirectory, run: options.run };
      preparation.state = { status: "clone-ready", path: clone.path };
      await writeManifest("running");
      await adapters.recordEvent(eventOptions, { type: "clone-ready", project: project.name, path: clone.path });
    } catch (error) {
      await failSession(preparation, "clone", error);
    }
  }

  for (const preparation of projects) {
    const { project, clone } = preparation;
    const result = await adapters.refreshClone({ name: project.name, path: clone!.path, defaultBranch: project.defaultBranch });
    preparation.state = { ...preparation.state, refresh: result };
    options.onProjectRefresh?.(project.name, result);
    await adapters.recordEvent(eventOptions, { type: "project-refresh", project: project.name, ...result });
    await writeManifest("running");
  }
  const skipped = projects.find(({ state }) => state.refresh?.status === "skipped");
  if (skipped) await failSession(skipped, "refresh", new Error(`project ${skipped.project.name} skipped: ${skipped.state.refresh?.reason}`));

  for (const preparation of projects) {
    const { project, setupOptions } = preparation;
    try {
      await adapters.runSetupSession([{ project, phase: "bootstrap", options: setupOptions! }]);
    } catch (error) {
      await failSession(preparation, "bootstrap", error);
    }
  }

  for (const preparation of projects) {
    const { project, clone } = preparation;
    try {
      preparation.worktree = await adapters.createWorktree({ name: project.name, path: clone!.path, defaultBranch: project.defaultBranch }, {
        worktreesDirectory: options.worktreesDirectory,
        harnessRoot: options.harnessRoot,
        issueKey: options.issueKey,
        ticketTitle: options.purpose,
        ...(options.base ? { base: options.base } : {}),
        ...(options.parallel ? { parallel: options.parallel } : {}),
        refresh: false,
        run: async (command, args) => options.run(command, args, { cwd: clone!.path, env: process.env }),
      });
    } catch (error) {
      await failSession(preparation, "worktree", error);
    }
    const worktree = preparation.worktree!;
    await adapters.recordEvent(eventOptions, { type: "worktree-ready", project: project.name, path: worktree.path, branch: worktree.branch });
    preparation.state = { ...preparation.state, status: "worktree-ready", path: worktree.path, branch: worktree.branch };
    await writeManifest("running");
    if (!project.envFiles?.length) continue;
    try {
      const envFiles = await adapters.copyEnvFiles(project, {
        clonePath: clone!.path,
        worktreePath: worktree.path,
        overwrite: options.overwriteEnvFiles,
        run: async (command, args) => options.run(command, args, { cwd: worktree.path, env: process.env }),
      });
      preparation.state = { ...preparation.state, envFiles };
      await adapters.recordEvent(eventOptions, { type: "env-files", project: project.name, outcomes: envFiles });
      await writeManifest("running");
    } catch (error) {
      await failSession(preparation, "env-files", error);
    }
  }

  for (const preparation of projects) {
    const { project, setupOptions, worktree } = preparation;
    try {
      await adapters.runSetupSession([{ project, phase: "worktree", options: { ...setupOptions!, worktreePath: worktree!.path } }]);
    } catch (error) {
      await failSession(preparation, "worktree", error);
    }
    preparation.state = { ...preparation.state, status: "setup-complete", path: worktree!.path, branch: worktree!.branch };
    await writeManifest("running");
  }

  for (const preparation of projects) {
    const { project, setupOptions, worktree } = preparation;
    try {
      const optionalFailures = await verifyPreparedProject({
        project,
        worktreePath: worktree!.path,
        options: setupOptions!,
        run: options.run,
      }, [...project.verification, ...project.workflows], {
        verifyProject: (path) => adapters.verifyProject(path, options.run),
        runCommands: adapters.runCommands,
      });
      if (optionalFailures.length > 0) {
        preparation.state = { ...preparation.state, optionalFailures: optionalFailures.map(({ error }) => String(error)) };
        await writeManifest("running");
      }
    } catch (error) {
      await failSession(preparation, "verification", error);
    }
    await adapters.recordEvent(eventOptions, { type: "verification-complete", project: project.name, path: worktree!.path });
    preparation.state = {
      ...preparation.state,
      status: "verified",
      path: worktree!.path,
      branch: worktree!.branch,
      ...(preparation.state.optionalFailures ? { optionalFailures: preparation.state.optionalFailures } : {}),
    };
    await writeManifest("running");
  }

  const states = projectStates(projects);
  await adapters.writeManifest("complete", states);
  return { states, worktrees: projects.map(({ worktree }) => worktree!) };
}
