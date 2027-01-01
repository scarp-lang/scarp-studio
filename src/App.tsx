import { useEffect, useMemo, useRef, useState } from 'react';
import { version as studioVersion } from '../package.json';
import Editor from '@monaco-editor/react';
import { AppearanceSettings } from './components/AppearanceSettings';
import { loadAppearance, persistAppearance, readSystemAppearance, reducedMotionEditorOptions,
  resolveAppearance, subscribeSystemAppearance } from './model/studioAppearance';
import type * as Monaco from 'monaco-editor';
import { ask, open } from '@tauri-apps/plugin-dialog';
import { isTauri } from '@tauri-apps/api/core';
import { getCurrentWindow } from '@tauri-apps/api/window';
import {
  decodeDiskSourceText, fileName, isDirty, sameFilePath, sourceTextForDisk,
  type StudioDocument,
} from './model/documents';
import { canApplyReplacementSnapshots, currentActiveDocument, editorReducer, initialEditorState, isUnchangedSnapshot, sameOpenDocumentSnapshots, hasUnchangedEditorSession, type EditorAction } from './model/editorState';
import { pickSourcePath, saveAllModifiedSources, writeSourceFile } from './services/files';
import { decidePickedSourceOpen } from './model/pickedSourceOpen';
import { readScarpSource } from './services/sourceRead';
import { chooseSourceFolder, readFolderSource, scanSourceFolder, type ScarpProjectRoot } from './services/folders';
import { disambiguateDocumentNames } from './model/documentLabels';
import { saveChangesWorkspaceListing } from './model/workspaceSaveRefresh';
import { preferredProjectDirectory, retainedProjectDirectory, projectPathForTarget, projectTargetForListedSource, listedSourcesForProjectSearch } from './model/projectTargets';
import { buildQuickOpenEntries, type QuickOpenEntry } from './model/projectQuickOpen';
import { isCurrentListedSourceRead, resolveListedProjectOpen } from './model/listedProjectOpen';
import {
  DEFAULT_EDITOR_PREFERENCES, FONT_SIZES, TAB_SIZES,
  parseEditorPreferences, type EditorPreferences,
} from './model/editorPreferences';
import {
  boundedNavigationQuery, clampLineLocation, cycleTabId, filterNavigationEntries,
  keyboardTabTarget, MAX_NAVIGATION_QUERY_UNITS, parseLineLocation,
  clampPaletteIndex, stepPaletteIndex,
  type NavigationEntry,
} from './model/navigation';
import { scanScarpOutlineSymbols, type ScarpOutlineSymbol } from './language/assist';
import { buildDeclarationEntries, isCurrentDeclarationEntry, type DeclarationEntry } from './model/declarationNavigation';
import { NativeDialogGate } from './model/dialogGate';
import { getScarpStarterTemplate, scarpStarterTemplates } from './model/starterTemplates';
import { runnableSource, compilerActionBlock, compilerActionHint } from './model/compilerReadiness';
import {
  MAX_INPUT_BYTES, MAX_INPUT_LINES, inspectProgramInput, validateProgramInput,
} from './model/programInput';
import { exitBlockReason, sameExitEditorState } from './model/exitGuards';
import {
  closeInteractiveScarpInput, detectScarp, executeInteractiveScarp, executeScarp, openCompilerDownloads,
  probeScarp, sendInteractiveScarpLine, stopInteractiveScarp, stopScarp, type ScarpMode,
  type InteractiveScarpResult,
} from './services/compiler';
import {
  appendLiveOutput, canCloseLiveInput, canSendLiveReply, INITIAL_LIVE_TRANSCRIPT, liveReplyLines,
  queueLiveReply, remainingLiveReply, supportsLiveScarpProbe, type LiveTranscript,
} from './model/liveProgramInput';
import { parseScarpDiagnostic } from './model/diagnostics';
import { verifiedProblemMarker } from './model/problemMarkers';
import { collectProblems, currentDiagnosticTarget, sameDiagnosticTarget, type StudioProblem, type ProblemTarget } from './model/problems';
import { ProblemsPanel } from './components/ProblemsPanel';
import { ProjectExplorer } from './components/ProjectExplorer';
import { OpenEditorManager } from './components/OpenEditorManager';
import { resolveBulkClose, type TabSelection } from './model/openEditorManagement';
import { WorkspaceCreatePanel } from './components/WorkspaceCreatePanel';
import { workspaceCreationTargets, type WorkspaceCreateRequest } from './model/workspaceCreate';
import { createWorkspaceItem } from './services/workspaceCreate';
import { SourceInsightsPanel, type InsightNavigation } from './components/SourceInsightsPanel';
import { SourceBreadcrumbs } from './components/SourceBreadcrumbs';
import { WorkingChangesPanel } from './components/WorkingChangesPanel';
import { SourceImportsPanel } from './components/SourceImportsPanel';
import { SourceBookmarksPanel } from './components/SourceBookmarksPanel';
import { WorkspaceInsightsPanel } from './components/WorkspaceInsightsPanel';
import { CodeReferencesPanel } from './components/CodeReferencesPanel';
import { WorkspaceTaskBoard } from './components/WorkspaceTaskBoard';
import { DraftRecoveryPanel } from './components/DraftRecoveryPanel';
import { DraftRecoveryJournal, type RecoveryView } from './model/draftRecoveryJournal';
import type { RecoveryCheckpoint } from './model/draftRecovery';
import {
  createSourceBookmark, resolveSourceBookmarks, bookmarkTargetForCurrentSource,
  removeSourceBookmark, type SourceBookmark,
} from './model/sourceBookmarks';
import {
  captureVerifiedSource, isCurrentVerifiedSource, retainVerifiedSourceSnapshot,
  type VerifiedSourceSnapshot,
} from './model/verifiedSource';
import { scarpProjectAction, type ScarpProjectAction } from './services/project';
import { parseScarpTestReportForAction, type ScarpTestReport } from './model/projectTestReport';
import { resolveListedTestSource, isSelectedProjectTestReport } from './model/projectTestNavigation';
import {
  dirtyProjectSourceNames, projectActionRequiresSavedSources,
  projectSourceBuffersChanged,
} from './model/projectSourceState';
import {
  completedProjectOutputWarning, completedRunInputWarning,
  completedSourceOutputWarning, isCurrentRunInputGeneration,
  projectResultFreshness, sourceResultIsStale, type CompletedProjectOutput,
} from './model/resultFreshness';
import { isCurrentSingleSaveRequest } from './model/saveSnapshotGuard';
import { AutoSaveScheduler } from './model/autoSaveScheduler';
import { AutoSaveReviewGate } from './model/autoSaveReviewGate';
import {
  inspectDiskSnapshot, isCurrentDiskReview, isCurrentDiskReviewOperation,
  type DiskReview,
} from './model/diskReview';
import { restoreStudioDefaults } from './model/studioDefaults';
import { CompilerDiscoveryRequests } from './model/compilerDiscoveryRequests';
import {
  loadAutoSavePreferences, persistAutoSavePreferences,
  type AutoSaveDelay,
} from './model/autoSaveSettings';

import {
  isCurrentSearchHit, searchOpenFiles, type OpenFileSearchHit,
} from './model/openFileSearch';
import { planOpenFileReplacement, type OpenFileReplacePlan } from './model/openFileReplace';
import {
  editorChangeInvalidatesProjectSearch, searchListedProjectSources,
  type ProjectSearchHit, type ProjectSearchResult,
} from './model/projectSearch';
import { canUndoOpenFileReplace, createOpenFileReplaceUndo, type OpenFileReplaceUndo } from './model/openFileReplaceUndo';

import { nextOutputPanelMode, revealOutputPanel, type OutputPanelMode } from './model/outputPanelLayout';
import { DEFAULT_WORKSPACE_LAYOUT, parseWorkspaceLayout, clampLayoutSize, EXPLORER_MIN, EXPLORER_MAX, OUTPUT_MIN, OUTPUT_MAX, type LayoutDimension } from './model/workspaceLayout';
import { WorkspaceSplitter } from './components/WorkspaceSplitter';
import { effectiveWorkspaceVisibility } from './model/workspaceFocus';
import { isToggleScarpLineCommentShortcut, runToggleScarpLineComment } from './model/editorCommands';

type FolderEntry = { name: string; path: string };
type PaletteMode = 'files' | 'commands' | 'line' | 'symbols';

/** Actions are deliberately limited to the Scarp-only editor. */
const studioCommands: readonly NavigationEntry[] = [
  { id: 'new', label: 'New Scarp File', detail: 'Ctrl+N' },
  { id: 'open', label: 'Open Scarp File', detail: 'Ctrl+O' },
  { id: 'folder', label: 'Choose Scarp Folder', detail: 'Explorer' },
  { id: 'refresh-folder', label: 'Refresh Scarp Project Explorer', detail: 'Re-scan selected folder' },
  { id: 'save', label: 'Save Current File', detail: 'Ctrl+S' },
  { id: 'save-all', label: 'Save All Modified Scarp Files', detail: 'Ctrl+Alt+S' },
  { id: 'save-as', label: 'Save Current File As', detail: 'Ctrl+Shift+S' },
  { id: 'reload', label: 'Reload Current Scarp File from Disk', detail: 'Confirms before discarding unsaved edits' },
  { id: 'compare-disk', label: 'Compare Current Scarp File with Disk', detail: 'Read-only preview before Reload or Save As' },
  { id: 'close', label: 'Close Current Tab', detail: 'Ctrl+W' },
  { id: 'find-open-files', label: 'Find in Open Scarp Files', detail: 'Ctrl+Shift+F' },
  { id: 'find-project', label: 'Find in Scarp Workspace or Selected Project', detail: 'Read-only and bounded' },
  { id: 'replace-open-files', label: 'Find and Replace in Open Scarp Files', detail: 'Preview and confirm; editor buffers only' },
  { id: 'undo-replace-open-files', label: 'Undo Last Replace All in Open Scarp Files', detail: 'Only if every buffer is unchanged' },
  { id: 'quick-open', label: 'Quick Open Tabs and Project Sources', detail: 'Ctrl+P' },
  { id: 'go-to-line', label: 'Go to Line and Column', detail: 'Ctrl+G' },
  { id: 'go-to-symbol', label: 'Go to Scarp Declaration in Current File', detail: 'Ctrl+Shift+O' },
  { id: 'toggle-line-comment', label: 'Toggle Scarp Line Comment', detail: 'Ctrl+/' },
  { id: 'next-tab', label: 'Next Open Tab', detail: 'Ctrl+Tab' },
  { id: 'previous-tab', label: 'Previous Open Tab', detail: 'Ctrl+Shift+Tab' },
  { id: 'theme', label: 'Toggle Dark / Light Theme', detail: 'Appearance' },
  { id: 'settings', label: 'Open Editor and Auto Save Settings', detail: 'Ctrl+,' },
  { id: 'explorer', label: 'Show / Hide Scarp Explorer', detail: 'Ctrl+B' },
  { id: 'select-compiler', label: 'Select Trusted Scarp Compiler', detail: 'Run / Verify' },
  { id: 'scan-compiler', label: 'Scan for Installed Scarp Compiler', detail: 'Non-executing discovery' },
  { id: 'download-compiler', label: 'Download Official Scarp Compiler', detail: 'Official alpha.20 Windows ZIP' },
  { id: 'run-scarp', label: 'Run Current Scarp Source', detail: 'F5 · saved .srp only' },
  { id: 'verify-scarp', label: 'Verify Current Scarp Source', detail: 'Ctrl+F5 · static analysis' },
  { id: 'stop-scarp', label: 'Stop Running Scarp Program', detail: 'Shift+F5' },
  { id: 'toggle-output', label: 'Toggle Scarp Output Panel', detail: 'Ctrl+J' },
  { id: 'expand-output', label: 'Expand Scarp Output Panel', detail: 'More room for diagnostics' },
  { id: 'toggle-focus', label: 'Toggle Focus Mode', detail: 'Ctrl+Alt+Z' },
  { id: 'show-problems', label: 'Show Current Problems', detail: 'Ctrl+Shift+M' },
  { id: 'compiler-controls', label: 'Show Compiler Setup and Program Input', detail: 'Output panel controls' },
  ...scarpStarterTemplates.map((starter) => ({
    id: 'template:' + starter.id,
    label: 'Template: ' + starter.title,
    detail: starter.description,
  })),
];

function getInitialEditorPreferences(): EditorPreferences {
  try {
    return parseEditorPreferences(localStorage.getItem('studio.editorPreferences'));
  } catch {
    return { ...DEFAULT_EDITOR_PREFERENCES };
  }
}

function toMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function createDraftRecoveryJournal(): DraftRecoveryJournal {
  try {
    // Browser previews must never persist source contents.
    return new DraftRecoveryJournal(isTauri() ? localStorage : null);
  } catch {
    return new DraftRecoveryJournal(null);
  }
}

function sameRecoveryView(left: RecoveryView, right: RecoveryView): boolean {
  return left.available === right.available && left.enabled === right.enabled &&
    left.blocked === right.blocked && left.paused === right.paused &&
    left.previous === right.previous && left.checkpointTime === right.checkpointTime &&
    left.checkpointCount === right.checkpointCount && left.error === right.error;
}

export default function App() {
  const [editorState, setEditorState] = useState(initialEditorState);
  // Apply actions synchronously to the live state so native close requests and
  // file operations observe new edits before React renders the next frame.
  const liveEditor = useRef(editorState);
  const [draftRecovery] = useState(createDraftRecoveryJournal);
  const [recoveryView, setRecoveryView] = useState(() => draftRecovery.view());
  const lastRecoveryAttempt = useRef<readonly StudioDocument[] | null>(null);
  // Advances whenever a selected-project source changes or its Explorer is
  // successfully replaced. In-flight test reports must match this generation.
  const projectResultEpoch = useRef(0);
  const { documents, activeId } = editorState;
  // Completed searches survive safe navigation but never selected-project
  // source mutations, listing replacement or changed search options.
  const projectSearchEpoch = useRef(0);
  const [projectSearchResult, setProjectSearchResult] = useState<{
    selection: { path: string; files: FolderEntry[] };
    query: string;
    label: string;
    incompleteListing: boolean;
    result: ProjectSearchResult;
  } | null>(null);
  function invalidateProjectSearch(): void {
    projectSearchEpoch.current++;
    setProjectSearchResult(null);
  }
  function dispatch(action: EditorAction): void {
    const before = liveEditor.current;
    const next = editorReducer(before, action);
    if (next === before) return;
    const listing = selectedFolderRef.current;
    const workspace = listing?.path ?? null;
    // Clicking a project-search hit opens/activates a source. Preserve the
    // result list through navigation, but immediately retire it after a
    // selected-project source edit/save/close (including ABA generations).
    // An in-flight search separately checks sessionRevision after each read.
    if (editorChangeInvalidatesProjectSearch(before.documents, next.documents, workspace)) {
      invalidateProjectSearch();
    }
    setDiskReview(null);
    // Explorer search covers the whole workspace, but compiler results belong
    // to the chosen manifest directory. Read the live target, not the render
    // in which an async Save/Reload/Replace operation happened to start.
    const project = listing && projectPathForTarget(
      listing.path, listing.projectRoots, projectDirectoryRef.current,
    );
    if (project && projectSourceBuffersChanged(before.documents, next.documents, project)) {
      projectResultEpoch.current++;
      setProjectTestResult(null);
    }
    // Keep a valid previous Verify result through tab switches and unrelated
    // edits, but invalidate it on any change to the actual verified source.
    // Monotonic revisions prevent stale markers returning after A→B→A edits.
    setCompilerOutputSource((previous) =>
      retainVerifiedSourceSnapshot(previous, next.documents));
    liveEditor.current = next;
    setEditorState(next);
    // A successful Save or an explicitly confirmed discard must retire its
    // checkpoint immediately, rather than waiting for the next typing delay.
    if (action.type === 'saved' || action.type === 'reload' || action.type === 'close') {
      flushDraftRecovery(true);
    }
  }
  const [appearance, setAppearance] = useState(loadAppearance);
  const [systemAppearance, setSystemAppearance] = useState(() => readSystemAppearance());
  const resolvedAppearance = resolveAppearance(appearance, systemAppearance);
  const theme = resolvedAppearance.theme;
  const toggleTheme = () => setAppearance(current => ({
    ...current, theme: theme === 'dark' ? 'light' : 'dark',
  }));
  const [editorPreferences, setEditorPreferences] = useState(getInitialEditorPreferences);
  const [autoSavePreferences, setAutoSavePreferences] = useState(loadAutoSavePreferences);
  const autoSaveEnabledRef = useRef(autoSavePreferences.enabled);
  autoSaveEnabledRef.current = autoSavePreferences.enabled;
  const autoSaveReview = useRef(new AutoSaveReviewGate());
  const autoSaveScheduler = useRef<AutoSaveScheduler | null>(null);
  const autoSaveAction = useRef<(document: StudioDocument) => boolean | void>(() => true);
  const [editorSettingsOpen, setEditorSettingsOpen] = useState(() =>
    recoveryView.previous !== null || recoveryView.blocked);
  const [folderPath, setFolderPath] = useState<string | null>(null);
  const [folderEntries, setFolderEntries] = useState<FolderEntry[]>([]);
  const [folderDirectories, setFolderDirectories] = useState<string[]>([]);
  const [projectRoots, setProjectRoots] = useState<ScarpProjectRoot[]>([]);
  const [projectDirectory, setProjectDirectoryState] = useState('');
  const projectDirectoryRef = useRef(projectDirectory);
  function setProjectDirectory(directory: string): void {
    projectDirectoryRef.current = directory;
    setProjectDirectoryState(directory);
  }
  // Preserve exact folder-listing identity across asynchronous source reads.
  const selectedFolderRef = useRef<{ path: string; files: FolderEntry[]; projectRoots: ScarpProjectRoot[] } | null>(null);
  const [folderListingLimited, setFolderListingLimited] = useState(false);
  const [manifestDiscoveryComplete, setManifestDiscoveryComplete] = useState(true);
  const [unavailableProjectFolders, setUnavailableProjectFolders] = useState<string[]>([]);
  const [preferredExplorerVisible, setExplorerVisible] = useState(true);
  const [focusMode, setFocusMode] = useState(false);
  const [workspaceLayout, setWorkspaceLayout] = useState(() => {
    try { return parseWorkspaceLayout(localStorage.getItem('studio.workspaceLayout')); }
    catch { return { ...DEFAULT_WORKSPACE_LAYOUT }; }
  });
  const studioMainElement = useRef<HTMLDivElement | null>(null);
  const editorOutputRegion = useRef<HTMLDivElement | null>(null);
  const [workspaceDimensions, setWorkspaceDimensions] = useState({ width: 1200, height: 700 });
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState('Scarp Studio • editor foundation');
  const [busy, setBusy] = useState(false);
  const [cursor, setCursor] = useState({ line: 1, column: 1 });
  const [searchOpen, setSearchOpen] = useState(false);
  const [diskReview, setDiskReview] = useState<{
    snapshot: StudioDocument;
    report: DiskReview;
  } | null>(null);
  const [searchQuery, setSearchQuery] = useState('');
  const [replaceText, setReplaceText] = useState('');
  const [replacePreview, setReplacePreview] = useState<OpenFileReplacePlan | null>(null);
  const [replaceUndo, setReplaceUndo] = useState<OpenFileReplaceUndo | null>(null);
  const [searchCaseSensitive, setSearchCaseSensitive] = useState(false);
  const [searchWholeWord, setSearchWholeWord] = useState(false);
  const searchInput = useRef<HTMLInputElement | null>(null);
  const mountedEditor = useRef<Monaco.editor.IStandaloneCodeEditor | null>(null);
  const mountedMonaco = useRef<typeof import('monaco-editor') | null>(null);
  const mountedEditorDocumentId = useRef<string | null>(null);
  const pendingSearchLocation = useRef<OpenFileSearchHit | null>(null);
  const saveInProgress = useRef(false);
  // Shared guard for native Open File / Choose Folder dialogs. Save As has
  // its own saveInProgress gate; confirmations use NativeDialogGate.
  const filePickerInProgress = useRef(false);
  // Prevent overlapping native discard prompts on repeated close attempts.
  const nativeDialogGate = useRef(new NativeDialogGate());
  const commandInProgress = useRef(false);
  const selectionInProgress = useRef(false);
  const [compilerSelecting, setCompilerSelecting] = useState(false);
  const [compilerScanning, setCompilerScanning] = useState(false);
  const [detectedCompilers, setDetectedCompilers] = useState<string[]>([]);
  const [preferredDetectedCompiler, setPreferredDetectedCompiler] = useState<string | null>(null);
  const compilerDiscoveryRequests = useRef(new CompilerDiscoveryRequests());
  const automaticCompiler = preferredDetectedCompiler && detectedCompilers.includes(preferredDetectedCompiler)
    ? preferredDetectedCompiler : detectedCompilers[0] ?? null;
  // Never silently trust a stored compiler path across sessions: an executable
  // may be replaced after the user previously approved it.
  const [compilerPath, setCompilerPath] = useState<string | null>(null);
  const [compilerInfo, setCompilerInfo] = useState<string | null>(null);
  const compilerProbeSnapshot = useRef<{ path: string; info: string } | null>(null);
  const [compilerOutput, setCompilerOutput] = useState(
    'Select a trusted official Scarp executable to enable Run and Verify.\n' +
    'Source files are never executed automatically.',
  );
  // Keep successful CLI output tied to its original source/listing generation.
  // Later edits or project switches must display an explicit stale warning.
  const [completedProjectOutput, setCompletedProjectOutput] =
    useState<CompletedProjectOutput | null>(null);
  // Keep raw Run/Verify output associated with its source even after error
  // navigation is invalidated by edits to that source.
  const [completedSourceOutput, setCompletedSourceOutput] =
    useState<VerifiedSourceSnapshot | null>(null);
  // No input text is retained after Run: only the session-local change
  // generation is needed to label old results if inputs are edited later.
  const [completedRunInputGeneration, setCompletedRunInputGeneration] =
    useState<number | null>(null);
  const [compilerBusy, setCompilerBusy] = useState(false);
  const [preferredOutputMode, setOutputPanelMode] = useState<OutputPanelMode>('normal');
  const { explorerVisible, outputPanelMode } = effectiveWorkspaceVisibility({ explorerVisible: preferredExplorerVisible, outputPanelMode: preferredOutputMode }, focusMode);
  const [compilerControlsOpen, setCompilerControlsOpen] = useState(true);
  const [resultsView, setResultsView] = useState<'output' | 'problems'>('output');
  const pendingProblem = useRef<Extract<ProblemTarget, { kind: 'source' }> | null>(null);
  const problemsTab = useRef<HTMLButtonElement | null>(null);
  const focusProblemsTab = useRef(false);
  const outputToggle = useRef<HTMLButtonElement | null>(null);
  const [projectTestResult, setProjectTestResult] = useState<{folder: string; report: ScarpTestReport} | null>(null);
  const [compilerDiagnosticStderr, setCompilerDiagnosticStderr] = useState<string | null>(null);
  const [compilerOutputSource, setCompilerOutputSource] = useState<VerifiedSourceSnapshot | null>(null);
  // This input is session-local, not persisted or stored in source files.
  const [stdinText, setStdinText] = useState('');
  const [promptInputMode, setPromptInputMode] = useState(false);
  const [preferPreloadedInput, setPreferPreloadedInput] = useState(false);
  const [liveReply, setLiveReply] = useState('');
  const [liveInputError, setLiveInputError] = useState<string | null>(null);
  const [liveView, setLiveView] = useState<{ ready: boolean; inputClosed: boolean; sending: boolean; stopping: boolean } | null>(null);
  const activeLiveRun = useRef<{
    id: string; ready: boolean; inputClosed: boolean; sending: boolean; stopping: boolean;
    output: LiveTranscript; final: InteractiveScarpResult | null;
  } | null>(null);
  const liveRunSequence = useRef(0);
  // Increment synchronously in input handlers; an async first-Run trust
  // dialog must never launch a CLI with an older preloaded input snapshot.
  const inputRevision = useRef(0);
  const [paletteMode, setPaletteMode] = useState<PaletteMode | null>(null);
  const [paletteQuery, setPaletteQuery] = useState('');
  const [paletteIndex, setPaletteIndex] = useState(0);
  const paletteInput = useRef<HTMLInputElement | null>(null);
  const paletteDismiss = useRef<HTMLButtonElement | null>(null);
  const paletteSelectedResult = useRef<HTMLButtonElement | null>(null);
  const activeTabElement = useRef<HTMLDivElement | null>(null);
  const paletteReturnFocus = useRef<HTMLElement | null>(null);
  const paletteRestoreOnClose = useRef(false);
  const editorHandle = useRef<Monaco.editor.IStandaloneCodeEditor | null>(null);

  const active = documents.find((document) => document.id === activeId) || null;
  // Session-scoped only. Bookmarks never persist arbitrary source excerpts to
  // localStorage or leave the native Scarp editor.
  const [bookmarks, setBookmarks] = useState<SourceBookmark[]>([]);
  const bookmarkSequence = useRef(0);
  const pendingInsightJump = useRef<InsightNavigation | null>(null);
  const documentLabels = useMemo(() => disambiguateDocumentNames(documents), [documents]);
  const stdinInspection = useMemo(() => inspectProgramInput(stdinText), [stdinText]);
  const stdinValidationError = stdinInspection.error;
  const actionState = {
    native: isTauri(), busy: busy || compilerBusy || compilerSelecting || compilerScanning,
    source: active, inputError: stdinValidationError,
  };
  const runBlock = compilerActionBlock(actionState, 'exec');
  const verifyBlock = compilerActionBlock(actionState, 'verify');
  const runHint = compilerActionHint(runBlock, stdinValidationError);
  const verifyHint = compilerActionHint(verifyBlock, stdinValidationError);
  function updateWorkspaceDimension(dimension: LayoutDimension, size: number): void {
    setWorkspaceLayout(current => current[dimension] === size ? current : { ...current, [dimension]: size });
    if (dimension === 'outputHeight') setOutputPanelMode('normal');
  }
  useEffect(() => {
    // Coalesce pointer moves; write only the latest display preferences.
    const persist = () => {
      try { localStorage.setItem('studio.workspaceLayout', JSON.stringify(workspaceLayout)); } catch { /* unavailable */ }
    };
    const timer = window.setTimeout(persist, 200);
    window.addEventListener('pagehide', persist);
    return () => { window.clearTimeout(timer); window.removeEventListener('pagehide', persist); };
  }, [workspaceLayout]);
  useEffect(() => {
    const main = studioMainElement.current;
    const workspace = editorOutputRegion.current;
    if (!main || !workspace) return;
    const measure = () => setWorkspaceDimensions(current => {
      const width = main.clientWidth;
      const height = workspace.clientHeight;
      return current.width === width && current.height === height ? current : { width, height };
    });
    const observer = new ResizeObserver(measure);
    observer.observe(main);
    observer.observe(workspace);
    measure();
    return () => observer.disconnect();
  }, []);
  function toggleFocusMode(): void {
    setFocusMode(current => !current);
  }
  function toggleExplorer(): void {
    if (focusMode) { setFocusMode(false); setExplorerVisible(true); }
    else setExplorerVisible(current => !current);
  }
  function toggleOutputPanel(): void {
    if (focusMode) { setFocusMode(false); setOutputPanelMode(revealOutputPanel); }
    else setOutputPanelMode(current => nextOutputPanelMode(current, 'toggle'));
  }
  function resetWorkspaceLayout(): void {
    setFocusMode(false);
    setWorkspaceLayout({ ...DEFAULT_WORKSPACE_LAYOUT });
    setOutputPanelMode('normal');
    setExplorerVisible(true);
    setCompilerControlsOpen(true);
  }
  function showCompilerSetup(): void {
    setFocusMode(false);
    setOutputPanelMode(revealOutputPanel);
    setCompilerControlsOpen(true);
  }

  // The workspace is a browsing root. Project operations deliberately use
  // a chosen manifest directory, which may be nested several levels down.
  // The empty target preserves the old workspace-root behavior.
  const selectedProjectPath = projectPathForTarget(folderPath, projectRoots, projectDirectory);
  const selectedProjectHasManifest = projectRoots.some(root =>
    root.directory === projectDirectory &&
    selectedProjectPath !== null && sameFilePath(root.path, selectedProjectPath));
  // A file is never allowed to redirect project execution automatically.
  // Offer an explicit switch to its closest discovered manifest root instead.
  const activeSourceProjectDirectory = projectTargetForListedSource(
    active?.path ?? null, folderEntries, projectRoots,
  );
  const activeSourceHasOtherProject = activeSourceProjectDirectory !== null &&
    activeSourceProjectDirectory !== projectDirectory;
  const dirtySelectedProjectSources = useMemo(
    () => selectedProjectPath ? dirtyProjectSourceNames(documents, selectedProjectPath) : [],
    [documents, selectedProjectPath],
  );
  const laterProjectOutputWarning = completedProjectOutputWarning(completedProjectOutput, {
    epoch: projectResultEpoch.current,
    listing: selectedFolderRef.current,
  });
  const laterSourceOutputWarning = completedSourceOutputWarning(completedSourceOutput, documents);
  const laterRunInputWarning = completedRunInputWarning(
    completedRunInputGeneration, inputRevision.current,
  );
  // Source/project changes and altered Run inputs are independent reasons
  // for retaining output as historical. Display both if both are stale.
  const outputFreshnessWarning = [
    laterSourceOutputWarning, laterProjectOutputWarning, laterRunInputWarning,
  ].filter((warning) => warning !== null).join('\n\n');
  const diagnostic = useMemo(() => parseScarpDiagnostic(compilerDiagnosticStderr), [compilerDiagnosticStderr]);
  const problems = useMemo(() => collectProblems({ diagnostic, snapshot: compilerOutputSource,
    documents, testResult: projectTestResult, selection: selectedFolderRef.current,
    stale: Boolean(outputFreshnessWarning),
  }), [diagnostic, compilerOutputSource, documents, projectTestResult, folderEntries, outputFreshnessWarning]);
  const navigableDiagnostic = problems.find(problem => problem.kind === 'compiler' && problem.target?.kind === 'source');
  const problemMarker = useMemo(() => outputFreshnessWarning ? null : verifiedProblemMarker(diagnostic, compilerOutputSource, active),
    [diagnostic, compilerOutputSource, active, outputFreshnessWarning]);
  useEffect(() => {
    if (resultsView === 'problems' && outputPanelMode !== 'collapsed' && focusProblemsTab.current) {
      focusProblemsTab.current = false;
      problemsTab.current?.focus();
    }
  }, [resultsView, outputPanelMode]);
  const declarationOutline = useMemo(
    () => active ? scanScarpOutlineSymbols(active.content) : [],
    [active?.content],
  );

  const canUndoReplacement = replaceUndo !== null && canUndoOpenFileReplace(replaceUndo, editorState);

  const openFileMatches = useMemo(() => searchOpenFiles(
    documents, searchQuery, {
      caseSensitive: searchCaseSensitive, wholeWord: searchWholeWord,
    },
  ), [documents, searchQuery, searchCaseSensitive, searchWholeWord]);

  useEffect(() => {
    if (searchOpen) searchInput.current?.focus();
  }, [searchOpen]);

  // Exact-source previews cannot survive edits, tab changes or search changes.
  useEffect(() => {
    setReplacePreview(null);
  }, [documents, searchQuery, replaceText, searchCaseSensitive, searchWholeWord]);

  // Do not retain a stale undo plan (and its old source strings) after a tab
  // is modified, saved, opened or closed. Switching focus alone is harmless.
  useEffect(() => {
    setReplaceUndo((previous) => previous && !canUndoOpenFileReplace(previous, liveEditor.current)
      ? null : previous);
  }, [documents]);

  useEffect(() => {
    const editor = mountedEditor.current;
    const monaco = mountedMonaco.current;
    const model = editor?.getModel();
    if (!model || !monaco) return;
    const markers = problemMarker && active?.content === model.getValue()
      ? [{ ...problemMarker, severity: monaco.MarkerSeverity.Error, source: 'Scarp Verify' }]
      : [];
    monaco.editor.setModelMarkers(model, 'scarp-verify', markers);
    // A tab switch, edit, save, or new Verify must not leave old diagnostics
    // attached to a reused Monaco document or a disposed editor model.
    return () => {
      if (!model.isDisposed()) monaco.editor.setModelMarkers(model, 'scarp-verify', []);
    };
  }, [activeId, active?.content, problemMarker]);

  function jumpToSourceInsight(target: InsightNavigation): void {
    const current = liveEditor.current.documents.find(
      document => document.id === target.documentId,
    );
    if (!current ||
        current.revision !== target.revision || current.content !== target.source) return;
    if (!Number.isSafeInteger(target.line) || !Number.isSafeInteger(target.column) ||
        target.line < 1 || target.column < 1) return;
    const editor = editorHandle.current;
    if (current.id !== liveEditor.current.activeId) {
      pendingInsightJump.current = target;
      dispatch({ type: 'activate', id: current.id });
      return;
    }
    if (!editor || mountedEditorDocumentId.current !== current.id ||
        editor.getModel()?.getValue() !== current.content) {
      pendingInsightJump.current = target;
      return;
    }
    const position = { lineNumber: target.line, column: target.column };
    editor.setPosition(position);
    editor.revealPositionInCenter(position);
    editor.focus();
  }

  function addCurrentBookmark(): void {
    const state = liveEditor.current;
    if (!state.activeId) return;
    try {
      const newBookmark = createSourceBookmark(
        state.documents, bookmarks, state.activeId,
        cursor.line, cursor.column, bookmarkSequence.current++,
      );
      setBookmarks(previous => [...previous, newBookmark]);
      setNotice('Bookmarked source line ' + cursor.line + '.');
    } catch (caught) {
      setError('Could not add bookmark: ' + toMessage(caught));
    }
  }

  function jumpToBookmark(id: string): void {
    const state = liveEditor.current;
    const bookmarked = bookmarks.find(item => item.id === id);
    if (!bookmarked) return;
    const resolved = resolveSourceBookmarks([bookmarked], state.documents)[0];
    const target = bookmarkTargetForCurrentSource(resolved, state.documents);
    if (!target) {
      setError('Bookmark is stale or its source tab is closed. Select a current source line.');
      return;
    }
    jumpToSourceInsight(target);
  }

  function jumpToDeclaration(symbol: ScarpOutlineSymbol): void {
    const editor = editorHandle.current;
    if (!editor) return;
    const position = { lineNumber: symbol.line, column: symbol.startColumn };
    editor.setPosition(position);
    editor.revealPositionInCenter(position);
    editor.focus();
    setNotice('Scarp ' + symbol.kind + ': ' + symbol.name);
  }

  const paletteEntries: readonly NavigationEntry[] = paletteMode === 'files'
    ? buildQuickOpenEntries(documents, folderEntries)
    : paletteMode === 'symbols' ? buildDeclarationEntries(active, declarationOutline) : studioCommands;
  const paletteResults = paletteMode === 'line'
    ? []
    : filterNavigationEntries(paletteEntries, paletteQuery);
  const selectedPaletteIndex = clampPaletteIndex(paletteIndex, paletteResults.length);
  const selectedPaletteId = paletteResults[selectedPaletteIndex]?.id;

  function showPalette(mode: PaletteMode): void {
    if (paletteMode === null) {
      paletteReturnFocus.current = document.activeElement instanceof HTMLElement
        ? document.activeElement : null;
    }
    paletteRestoreOnClose.current = false;
    setPaletteMode(mode);
    setPaletteQuery('');
    setPaletteIndex(0);
  }

  function hidePalette(restoreFocus = true): void {
    paletteRestoreOnClose.current = restoreFocus;
    setPaletteMode(null);
    setPaletteQuery('');
    setPaletteIndex(0);
  }

  useEffect(() => {
    if (paletteMode !== null) {
      paletteInput.current?.focus();
      return;
    }
    const previous = paletteReturnFocus.current;
    paletteReturnFocus.current = null;
    const restore = paletteRestoreOnClose.current;
    paletteRestoreOnClose.current = false;
    if (restore && previous?.isConnected && !previous.closest('[hidden]') &&
        !(previous instanceof HTMLButtonElement && previous.disabled)) {
      previous.focus();
    } else if (!searchOpen) editorHandle.current?.focus();
  }, [paletteMode, activeId, searchOpen]);

  useEffect(() => {
    if (paletteMode !== null && selectedPaletteId !== undefined) {
      paletteSelectedResult.current?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    }
  }, [paletteMode, selectedPaletteIndex, selectedPaletteId]);

  useEffect(() => {
    activeTabElement.current?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  }, [activeId]);

  function cycleTab(direction: 1 | -1): void {
    const state = liveEditor.current;
    const id = cycleTabId(state.documents.map((item) => item.id), state.activeId, direction);
    if (id !== null) dispatch({ type: 'activate', id });
  }

  function goToLine(): void {
    const location = parseLineLocation(paletteQuery);
    const editor = editorHandle.current;
    const model = editor?.getModel();
    if (!location || !editor || !model) return;
    const position = clampLineLocation(location, model.getLineCount(), (line) => model.getLineMaxColumn(line));
    const monacoPosition = { lineNumber: position.line, column: position.column };
    editor.setPosition(monacoPosition);
    editor.revealPositionInCenter(monacoPosition);
    hidePalette(false);
    editor.focus();
    setNotice('Jumped to line ' + position.line + ', column ' + position.column);
  }

  async function toggleLineComment(): Promise<void> {
    const current = currentActiveDocument(liveEditor.current);
    const editor = mountedEditor.current;
    if (!current || !editor || mountedEditorDocumentId.current !== current.id) {
      setError('Open an active Scarp source before toggling line comments.');
      return;
    }
    try {
      const result = await runToggleScarpLineComment(editor, current.content);
      if (result === 'stale-source') {
        setError('The Scarp editor is still synchronizing this source. Try Comment again.');
        return;
      }
      if (result === 'unavailable') {
        setError('The Scarp line-comment editor action is unavailable.');
        return;
      }
      setError(null);
      setNotice('Toggled Scarp line comment.');
    } catch (caught) {
      setError('Could not toggle Scarp line comment: ' + toMessage(caught));
    }
  }

  function executePaletteEntry(entry: NavigationEntry): void {
    const mode = paletteMode;
    hidePalette(false);
    if (mode === 'files') {
      const target = entry as QuickOpenEntry;
      if (target.kind === 'tab') {
        if (liveEditor.current.documents.some((document) => document.id === target.documentId)) {
          dispatch({ type: 'activate', id: target.documentId });
        } else {
          setError('That Scarp tab is no longer open.');
        }
      } else if (target.kind === 'project') {
        const selected = selectedFolderRef.current;
        if (selected?.files.some((file) => sameFilePath(file.path, target.sourcePath))) {
          void openFolderFile(target.sourcePath);
        } else {
          setError('The selected project changed. Reopen Quick Open and choose the file again.');
        }
      }
      return;
    }
    if (mode === 'symbols') {
      const target = entry as DeclarationEntry;
      const current = currentActiveDocument(liveEditor.current);
      if (!isCurrentDeclarationEntry(current, target) || mountedEditorDocumentId.current !== target.documentId ||
          mountedEditor.current?.getModel()?.getValue() !== current?.content) {
        setError('The Scarp source changed. Reopen Go to Declaration and choose again.');
        return;
      }
      jumpToDeclaration(target.symbol);
      return;
    }
    if (mode !== 'commands') return;
    if (entry.id.startsWith('template:')) {
      createFromTemplate(entry.id.slice('template:'.length));
      return;
    }
    switch (entry.id) {
      case 'new': newFile(); break;
      case 'open': void openFile(); break;
      case 'folder': void openFolder(); break;
      case 'refresh-folder': void refreshFolder(); break;
      case 'save': void saveFile(); break;
      case 'save-all': void saveAllFiles(); break;
      case 'save-as': void saveFile(true); break;
      case 'reload': void reloadFile(); break;
      case 'compare-disk': void compareActiveSourceWithDisk(); break;
      case 'close':
        if (liveEditor.current.activeId) void closeFile(liveEditor.current.activeId);
        break;
      case 'find-open-files': setSearchOpen(true); break;
      case 'find-project': setSearchOpen(true); break;
      case 'replace-open-files': setSearchOpen(true); break;
      case 'undo-replace-open-files': undoLastOpenFileReplace(); break;
      case 'quick-open': showPalette('files'); break;
      case 'go-to-line': showPalette('line'); break;
      case 'go-to-symbol': showPalette('symbols'); break;
      case 'toggle-line-comment': void toggleLineComment(); break;
      case 'next-tab': cycleTab(1); break;
      case 'previous-tab': cycleTab(-1); break;
      case 'theme': toggleTheme(); break;
      case 'settings': setEditorSettingsOpen(true); break;
      case 'explorer': toggleExplorer(); break;
      case 'select-compiler': void selectCompiler(); break;
      case 'scan-compiler': void rescanCompilers(); break;
      case 'download-compiler': void downloadCompiler(); break;
      case 'run-scarp': void runCompiler('exec'); break;
      case 'verify-scarp': void runCompiler('verify'); break;
      case 'stop-scarp': void stopCompiler(); break;
      case 'toggle-output': toggleOutputPanel(); break;
      case 'toggle-focus': toggleFocusMode(); break;
      case 'expand-output': setFocusMode(false); setOutputPanelMode('expanded'); break;
      case 'show-problems': showProblems(); break;
      case 'compiler-controls': showCompilerSetup(); break;
    }
  }

  useEffect(() => subscribeSystemAppearance(setSystemAppearance), []);
  useEffect(() => persistAppearance(appearance), [appearance]);
  useEffect(() => {
    const root = document.documentElement;
    root.dataset.theme = theme;
    root.dataset.contrast = resolvedAppearance.highContrast ? 'high' : 'normal';
    root.dataset.motion = resolvedAppearance.reducedMotion ? 'reduced' : 'normal';
    return () => {
      delete root.dataset.theme;
      delete root.dataset.contrast;
      delete root.dataset.motion;
    };
  }, [theme, resolvedAppearance.highContrast, resolvedAppearance.reducedMotion]);

  useEffect(() => {
    // Editor preferences remain local and never modify a source file.
    try {
      localStorage.setItem('studio.editorPreferences', JSON.stringify(editorPreferences));
    } catch { /* Continue with in-memory settings when storage is unavailable. */ }
  }, [editorPreferences]);

  // This operation only inspects bounded local directories. It never runs
  // candidate executables and does not grant trust, even after a prior session.
  useEffect(() => {
    if (!isTauri()) return;
    let mounted = true;
    const requests = compilerDiscoveryRequests.current;
    const request = requests.begin();
    void detectScarp().then((found) => {
      // React Strict Mode and manual Scan can both supersede startup.
      if (mounted && requests.isCurrent(request)) setDetectedCompilers(found);
    }).catch(() => { /* Manual scan exposes any discovery error explicitly. */ });
    return () => {
      mounted = false;
      // Also invalidate a manual or first-Run scan still outstanding at
      // unmount. It must not later show UI or continue into execution.
      requests.invalidate();
    };
  }, []);

  useEffect(() => {
    persistAutoSavePreferences(autoSavePreferences);
  }, [autoSavePreferences]);

  // Own the scheduler for each React effect lifetime, including Strict Mode
  // cleanup/replay. A disposed scheduler must never be reused.
  useEffect(() => {
    const scheduler = new AutoSaveScheduler((document) => autoSaveAction.current(document));
    autoSaveScheduler.current = scheduler;
    scheduler.reconcile(liveEditor.current.documents, autoSavePreferences.enabled && isTauri(),
      autoSavePreferences.delay, compilerBusy || compilerSelecting || compilerScanning || busy);
    return () => {
      scheduler.dispose();
      if (autoSaveScheduler.current === scheduler) autoSaveScheduler.current = null;
    };
    // The next effect reconciles all live source and preference changes.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    autoSaveReview.current.reconcile(documents);
    autoSaveScheduler.current?.reconcile(documents, autoSavePreferences.enabled && isTauri(),
      autoSavePreferences.delay, compilerBusy || compilerSelecting || compilerScanning || busy);
  }, [documents, autoSavePreferences, compilerBusy, compilerSelecting, compilerScanning, busy]);

  function syncRecoveryView(): void {
    const next = draftRecovery.view();
    setRecoveryView(previous => sameRecoveryView(previous, next) ? previous : next);
  }

  function flushDraftRecovery(force = false): void {
    const view = draftRecovery.view();
    if (!view.enabled || view.previous || view.blocked || view.paused) return;
    const current = liveEditor.current.documents;
    if (!force && lastRecoveryAttempt.current === current) return;
    lastRecoveryAttempt.current = current;
    draftRecovery.flush(current, Date.now());
    syncRecoveryView();
  }

  function recoveryOperationsBlocked(): boolean {
    return saveInProgress.current || commandInProgress.current ||
      selectionInProgress.current || filePickerInProgress.current ||
      nativeDialogGate.current.isActive;
  }

  function enableDraftRecovery(): void {
    if (recoveryOperationsBlocked()) return;
    if (draftRecovery.enable(liveEditor.current.documents, Date.now())) {
      setNotice('Local draft recovery enabled. Continue to save your Scarp files normally.');
    }
    syncRecoveryView();
  }

  function disableDraftRecovery(): void {
    if (recoveryOperationsBlocked()) return;
    if (draftRecovery.disable()) setNotice('Local draft recovery disabled and local copies removed.');
    syncRecoveryView();
  }

  function restorePreviousDrafts(checkpoint: RecoveryCheckpoint): void {
    if (recoveryOperationsBlocked()) return;
    const action: EditorAction = { type: 'restore-drafts', drafts: checkpoint.drafts };
    const next = editorReducer(liveEditor.current, action);
    if (next === liveEditor.current) {
      setError('Recovery drafts could not be restored safely.');
      return;
    }
    // Persist the complete new checkpoint first. A failed/quota-limited write
    // must neither retire the prior checkpoint nor append only some drafts.
    if (draftRecovery.resolvePrevious(checkpoint, next.documents, Date.now())) {
      dispatch(action);
      setNotice('Restored ' + checkpoint.drafts.length + ' draft(s) as new unsaved copies.');
    }
    syncRecoveryView();
  }

  function discardPreviousDrafts(checkpoint: RecoveryCheckpoint): void {
    if (recoveryOperationsBlocked()) return;
    if (draftRecovery.resolvePrevious(checkpoint, liveEditor.current.documents, Date.now())) {
      setNotice('Previous recovery drafts removed. Current editor tabs are unchanged.');
    }
    syncRecoveryView();
  }

  // Checkpoint after a short pause, but also during sustained typing. The
  // periodic tick reads the live editor, never a captured stale React render.
  // React Strict Mode cleanup removes both timers without changing storage.
  useEffect(() => {
    if (!recoveryView.enabled || recoveryView.previous || recoveryView.blocked || recoveryView.paused) return;
    const timer = window.setTimeout(() => flushDraftRecovery(), 750);
    return () => window.clearTimeout(timer);
  }, [documents, recoveryView.enabled, recoveryView.previous, recoveryView.blocked, recoveryView.paused]);

  useEffect(() => {
    if (!recoveryView.enabled || recoveryView.previous || recoveryView.blocked || recoveryView.paused) return;
    const interval = window.setInterval(() => flushDraftRecovery(), 4000);
    const flush = () => flushDraftRecovery(true);
    const onVisibility = () => { if (document.visibilityState === 'hidden') flush(); };
    window.addEventListener('pagehide', flush);
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      window.clearInterval(interval);
      window.removeEventListener('pagehide', flush);
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, [recoveryView.enabled, recoveryView.previous, recoveryView.blocked, recoveryView.paused]);

  // The close event must be cancelled synchronously before any native dialog.
  useEffect(() => {
    if (!isTauri()) return;
    let removed = false;
    let unlisten: (() => void) | undefined;
    void getCurrentWindow().onCloseRequested(async (event) => {
      const exitSnapshot = liveEditor.current;
      const pending = exitSnapshot.documents.filter(isDirty);
      const blocked = exitBlockReason(
        saveInProgress.current, commandInProgress.current, selectionInProgress.current,
        filePickerInProgress.current,
      );
      if (!pending.length && !blocked && !nativeDialogGate.current.isActive &&
          !draftRecovery.view().enabled) return;
      event.preventDefault();
      if (blocked) {
        setError(blocked);
        return;
      }
      if (!nativeDialogGate.current.begin('window-exit')) return;
      let prepared = false;
      let destroyed = false;
      const exitStillValid = () => {
        const newBlocker = exitBlockReason(
          saveInProgress.current, commandInProgress.current, selectionInProgress.current,
          filePickerInProgress.current,
        );
        if (newBlocker || !sameExitEditorState(exitSnapshot, liveEditor.current)) {
          setError(newBlocker || 'Files changed while confirming exit. Review your edits and try again.');
          return false;
        }
        return true;
      };
      try {
        if (pending.length && !await ask('Discard unsaved Scarp changes and exit?', {
          title: 'Unsaved changes',
          kind: 'warning',
        })) return;
        if (!exitStillValid()) return;
        prepared = true;
        const cleared = draftRecovery.prepareExit();
        syncRecoveryView();
        if (!cleared) {
          if (!await ask('The local draft recovery copy could not be removed. Exit anyway? The copy may remain in this desktop profile.', {
            title: 'Local recovery storage',
            kind: 'warning',
          })) return;
          if (!exitStillValid()) return;
        }
        await getCurrentWindow().destroy();
        destroyed = true;
      } catch (caught) {
        setError(toMessage(caught));
      } finally {
        if (prepared && !destroyed) {
          draftRecovery.resumeAfterExitFailure(liveEditor.current.documents, Date.now());
          syncRecoveryView();
        }
        nativeDialogGate.current.finish('window-exit');
      }
    }).then((cleanup) => {
      if (removed) cleanup();
      else unlisten = cleanup;
    }).catch((caught: unknown) => setError(toMessage(caught)));
    return () => { removed = true; unlisten?.(); };
  }, []);

  function createFromTemplate(id: string): void {
    const template = getScarpStarterTemplate(id);
    if (!template) {
      setError('Unknown Scarp starter template.');
      return;
    }
    // The new tab is intentionally unsaved and its content is not executed.
    dispatch({ type: 'new' });
    const idOfNewTab = liveEditor.current.activeId;
    if (idOfNewTab) dispatch({ type: 'edit', id: idOfNewTab, content: template.source });
    setNotice('Created ' + template.title + ' starter · save as .srp before running');
    setError(null);
  }

  function showStarterTemplates(): void {
    showPalette('commands');
    setPaletteQuery('template');
  }

  function newFile(): void {
    dispatch({ type: 'new' });
    setNotice('Created a new Scarp source file');
    setError(null);
  }

  function activateOpenedFile(path: string, content: string): void {
    dispatch({ type: 'open', path, content });
    setNotice('Opened ' + fileName(path));
  }

  async function openFile(): Promise<void> {
    if (filePickerInProgress.current || saveInProgress.current ||
        selectionInProgress.current || nativeDialogGate.current.isActive) return;
    const editorAtStart = liveEditor.current;
    const activeAtStart = editorAtStart.activeId;
    const activeSnapshot = currentActiveDocument(editorAtStart);
    filePickerInProgress.current = true;
    setBusy(true);
    setError(null);
    try {
      // The native picker returns a path, not file bytes. Resolve existing
      // live tabs *first*: reading disk may fail after an external rename.
      const path = await pickSourcePath();
      if (path === null) return;
      const decide = () => hasUnchangedEditorSession(editorAtStart, liveEditor.current)
        ? decidePickedSourceOpen(
          path, liveEditor.current.documents, activeAtStart, liveEditor.current.activeId,
          activeSnapshot,
        )
        : { kind: 'stale' as const };
      const initial = decide();
      if (initial.kind === 'stale') {
        setError('The active tab changed while choosing a source. Open the file again.');
        return;
      }
      if (initial.kind === 'invalid') {
        setError('Only .srp files can be opened.');
        return;
      }
      if (initial.kind === 'activate') {
        dispatch({ type: 'activate', id: initial.documentId });
        setNotice('Returned to open ' + fileName(path) + ' tab without reading disk');
        return;
      }
      const content = await readScarpSource(initial.path);
      const latest = decide();
      if (latest.kind === 'stale') {
        setError('The active tab changed while the source was loading. Open it again.');
        return;
      }
      if (latest.kind === 'activate') {
        dispatch({ type: 'activate', id: latest.documentId });
        setNotice('Returned to already-open Scarp source');
        return;
      }
      if (latest.kind !== 'read') {
        setError('The source selection became invalid. Open the file again.');
        return;
      }
      activateOpenedFile(path, content);
    } catch (caught) {
      setError('Could not open source: ' + toMessage(caught));
    } finally {
      filePickerInProgress.current = false;
      setBusy(false);
    }
  }

  async function openFolder(): Promise<void> {
    if (filePickerInProgress.current || saveInProgress.current ||
        selectionInProgress.current || commandInProgress.current ||
        nativeDialogGate.current.isActive) return;
    filePickerInProgress.current = true;
    setError(null);
    setBusy(true);
    try {
      const result = await chooseSourceFolder();
      if (!result) return;
      // Even reselecting the same path creates a new project listing; old
      // test passes must not reappear after folder A→B→A selection cycles.
      projectResultEpoch.current++;
      setProjectTestResult(null);
      invalidateProjectSearch();
      selectedFolderRef.current = { path: result.path, files: result.files, projectRoots: result.projectRoots };
      setProjectRoots(result.projectRoots);
      setProjectDirectory(preferredProjectDirectory(result.projectRoots, result.manifestDiscoveryComplete));
      setFolderPath(result.path);
      setFolderEntries(result.files);
      setFolderDirectories(result.directories);
      setFolderListingLimited(result.truncated);
      setManifestDiscoveryComplete(result.manifestDiscoveryComplete);
      setUnavailableProjectFolders(result.unavailableFolders);
      setNotice(result.files.length + ' Scarp sources shown' +
        (result.truncated ? ' (listing limited)' : '') +
        (result.unavailableFolders.length ? ' (some project folders were inaccessible)' : ''));
    } catch (caught) {
      setError('Could not open folder: ' + toMessage(caught));
    } finally {
      filePickerInProgress.current = false;
      setBusy(false);
    }
  }

  async function refreshFolder(): Promise<void> {
    const previous = selectedFolderRef.current;
    if (!previous) {
      setError('Choose a Scarp project folder before refreshing the Explorer.');
      return;
    }
    if (filePickerInProgress.current || saveInProgress.current ||
        selectionInProgress.current || commandInProgress.current ||
        nativeDialogGate.current.isActive) return;
    // Share the picker lock: no Save As / compiler selection / native close
    // may overtake a refresh while filesystem permissions are being checked.
    filePickerInProgress.current = true;
    setBusy(true);
    setError(null);
    try {
      const result = await scanSourceFolder(previous.path);
      // Never publish results from an obsolete selection after an async read.
      if (selectedFolderRef.current !== previous) {
        setError('The selected folder changed during refresh. Choose Refresh again.');
        return;
      }
      // A refresh can observe on-disk changes the editor did not make.
      projectResultEpoch.current++;
      setProjectTestResult(null);
      invalidateProjectSearch();
      selectedFolderRef.current = { path: result.path, files: result.files, projectRoots: result.projectRoots };
      setProjectRoots(result.projectRoots);
      setProjectDirectory(retainedProjectDirectory(projectDirectoryRef.current, result.projectRoots));
      setFolderEntries(result.files);
      setFolderDirectories(result.directories);
      setFolderListingLimited(result.truncated);
      setManifestDiscoveryComplete(result.manifestDiscoveryComplete);
      setUnavailableProjectFolders(result.unavailableFolders);
      setNotice('Refreshed ' + result.files.length + ' Scarp project sources' +
        (result.truncated ? ' (listing limited)' : '') +
        (result.unavailableFolders.length ? ' (some folders were inaccessible)' : ''));
    } catch (caught) {
      // Keep previously listed files and open dirty buffers intact if scan
      // fails; only a successful scan may replace Explorer membership.
      setError('Could not refresh Scarp folder: ' + toMessage(caught));
    } finally {
      filePickerInProgress.current = false;
      setBusy(false);
    }
  }

  async function createExplorerItem(request: WorkspaceCreateRequest): Promise<boolean> {
    const selection = selectedFolderRef.current;
    if (!isTauri() || !selection || filePickerInProgress.current ||
        saveInProgress.current || selectionInProgress.current ||
        commandInProgress.current || nativeDialogGate.current.isActive ||
        compilerScanning) return false;
    const targets = workspaceCreationTargets(folderDirectories, unavailableProjectFolders);
    filePickerInProgress.current = true;
    setBusy(true);
    setError(null);
    try {
      const item = await createWorkspaceItem({
        root: selection.path, targets, request,
        isCurrent: () => selectedFolderRef.current === selection,
        openPaths: () => liveEditor.current.documents.flatMap(document =>
          document.path === null ? [] : [document.path]),
      });
      const refreshed = await updateExplorerAfterSave();
      setNotice('Created ' + item.relativePath +
        (refreshed ? '. Explorer refreshed.' : '. Refresh Explorer to update the listing.'));
      return true;
    } catch (caught) {
      setError('Could not create workspace item: ' + toMessage(caught));
      return false;
    } finally {
      filePickerInProgress.current = false;
      setBusy(false);
    }
  }

  async function openFolderFile(path: string): Promise<void> {
    const selection = selectedFolderRef.current;
    if (!selection) {
      setError('Choose a Scarp project folder before opening a project source.');
      return;
    }
    // A project source read must share the same operation lock as native
    // pickers and Refresh. Otherwise a concurrent Save As, folder switch or
    // close request could race a delayed filesystem response.
    if (filePickerInProgress.current || saveInProgress.current ||
        selectionInProgress.current || nativeDialogGate.current.isActive) return;
    // Resolve against the current listing first. If the path is already
    // open, focus the live tab rather than reading a potentially stale disk
    // copy that could be missing or modified by another editor.
    const decision = resolveListedProjectOpen(path, selection.files, liveEditor.current.documents);
    if (decision.kind === 'not-listed') {
      setError('That source is no longer in the selected Scarp project listing.');
      return;
    }
    if (decision.kind === 'activate') {
      dispatch({ type: 'activate', id: decision.documentId });
      setError(null);
      return;
    }
    const editorAtStart = liveEditor.current;
    const activeAtStart = editorAtStart.activeId;
    const activeSnapshot = currentActiveDocument(editorAtStart);
    filePickerInProgress.current = true;
    setBusy(true);
    setError(null);
    try {
      const content = await readFolderSource(decision.path, selection.files);
      if (!hasUnchangedEditorSession(editorAtStart, liveEditor.current) ||
          !isCurrentListedSourceRead(
            selection, selectedFolderRef.current, activeAtStart,
            activeSnapshot, liveEditor.current,
          )) {
        setError('The project folder, active tab or source text changed during the read. Select the file again.');
        return;
      }
      activateOpenedFile(decision.path, content);
    } catch (caught) {
      setError('Could not read folder file: ' + toMessage(caught));
    } finally {
      filePickerInProgress.current = false;
      setBusy(false);
    }
  }

  async function compareActiveSourceWithDisk(): Promise<void> {
    const snapshot = liveEditor.current;
    const selected = currentActiveDocument(snapshot);
    if (!selected?.path) {
      setError('Save this .srp source before comparing it with disk.');
      return;
    }
    if (!isTauri()) {
      setError('Checking disk sources requires the Scarp Studio desktop application.');
      return;
    }
    if (saveInProgress.current || filePickerInProgress.current ||
        selectionInProgress.current || commandInProgress.current ||
        nativeDialogGate.current.isActive) {
      setError('Finish the current file, compiler or dialog operation before checking disk.');
      return;
    }
    // Native read shares the picker/file operation gate: Auto Save cannot
    // concurrently rewrite the comparison target. This never writes disk.
    filePickerInProgress.current = true;
    setBusy(true);
    setDiskReview(null);
    setError(null);
    try {
      const diskContent = await readScarpSource(selected.path);
      if (!isCurrentDiskReviewOperation(snapshot, liveEditor.current, selected)) {
        setError('The editor changed during the disk comparison. Check the file again.');
        return;
      }
      const report = inspectDiskSnapshot(selected, diskContent);
      setDiskReview({ snapshot: selected, report });
      setNotice(report.status === 'unchanged'
        ? 'The saved disk source is unchanged since its last read/save.'
        : report.status === 'disk-matches-editor'
          ? 'Disk matches current editor text, but differs from its saved baseline.'
          : 'External source changes detected. Review before Reload or Save As.');
    } catch (caught) {
      setError('Could not compare source with disk: ' + toMessage(caught));
    } finally {
      filePickerInProgress.current = false;
      setBusy(false);
    }
  }

  /** A successful Save As may have introduced a new source in a nested
   * practice folder. Scan the authorized workspace once after the verified
   * write, without reopening the saved document or losing later editor edits.
   * A scan failure is NOT a save failure: leave the old listing and show an
   * explicit refresh hint instead.
   */
  async function updateExplorerAfterSave(): Promise<boolean> {
    const previous = selectedFolderRef.current;
    if (!previous) return true;
    try {
      const result = await scanSourceFolder(previous.path);
      if (selectedFolderRef.current !== previous) return false;
      projectResultEpoch.current++;
      setProjectTestResult(null);
      invalidateProjectSearch();
      selectedFolderRef.current = {
        path: result.path, files: result.files, projectRoots: result.projectRoots,
      };
      setFolderEntries(result.files);
      setFolderDirectories(result.directories);
      setProjectRoots(result.projectRoots);
      setProjectDirectory(retainedProjectDirectory(projectDirectoryRef.current, result.projectRoots));
      setFolderListingLimited(result.truncated);
      setManifestDiscoveryComplete(result.manifestDiscoveryComplete);
      setUnavailableProjectFolders(result.unavailableFolders);
      return true;
    } catch {
      return false;
    }
  }

  async function saveFile(forceSaveAs = false): Promise<void> {
    const editorAtStart = liveEditor.current;
    const document = currentActiveDocument(editorAtStart);
    if (!document || saveInProgress.current || filePickerInProgress.current ||
        selectionInProgress.current || nativeDialogGate.current.isActive) return;
    // Project actions execute disk-backed sources. Do not rewrite their files
    // midway through a compiler Run, Verify or Test.
    if (commandInProgress.current) {
      setError('Finish or stop the Scarp operation before saving source files.');
      return;
    }
    saveInProgress.current = true;
    setError(null);
    setBusy(true);
    try {
      const path = await writeSourceFile(
        document,
        forceSaveAs,
        // Re-evaluate open tabs after any native Save As dialog resolves.
        () => liveEditor.current.documents
          .filter((item) => item.id !== document.id && item.path !== null)
          .map((item) => item.path as string),
        // A stale native Save As result cannot write an older buffer after an
        // edit, tab switch A→B→A or close/reopen—even if bytes look identical.
        () => isCurrentSingleSaveRequest(editorAtStart, liveEditor.current, document),
      );
      if (!path) return;
      // A new edit may arrive WHILE the file write/read-back is pending.
      // Record only the snapshot actually verified on disk, preserving later
      // changes as dirty rather than claiming that they were saved.
      dispatch({ type: 'saved', id: document.id, path, savedContent: document.content });
      const workspaceNeedsRefresh = saveChangesWorkspaceListing(document.path, path);
      const explorerRefreshed = !workspaceNeedsRefresh || await updateExplorerAfterSave();
      const current = liveEditor.current.documents.find((item) => item.id === document.id);
      const savedMessage = current && isDirty(current)
        ? 'Saved ' + fileName(path) + ' snapshot; newer edits remain unsaved'
        : 'Saved ' + fileName(path);
      setNotice(savedMessage + (!explorerRefreshed
        ? '; Explorer could not refresh. Use Refresh Explorer to update the file list.'
        : ''));
    } catch (caught) {
      setError('Could not save source: ' + toMessage(caught));
    } finally {
      saveInProgress.current = false;
      setBusy(false);
    }
  }

  async function saveAllFiles(): Promise<void> {
    if (saveInProgress.current || filePickerInProgress.current ||
        selectionInProgress.current || nativeDialogGate.current.isActive) return;
    if (commandInProgress.current) {
      setError('Finish or stop the Scarp operation before saving source files.');
      return;
    }
    // Capture only tab identities: each source is looked up again after earlier
    // native Save As dialogs, so later edits are saved at their current snapshot.
    const ids = liveEditor.current.documents.filter(isDirty).map((document) => document.id);
    if (!ids.length) {
      setNotice('All Scarp sources are already saved');
      return;
    }
    saveInProgress.current = true;
    setBusy(true);
    setError(null);
    let needsExplorerRefresh = false;
    try {
      const result = await saveAllModifiedSources(
        ids,
        (id) => liveEditor.current.documents.find((document) => document.id === id),
        (id) => liveEditor.current.documents
          .filter((document) => document.id !== id && document.path !== null)
          .map((document) => document.path as string),
        (document, path) => {
          needsExplorerRefresh ||= saveChangesWorkspaceListing(document.path, path);
          dispatch({ type: 'saved', id: document.id, path, savedContent: document.content });
        },
      );
      const explorerRefreshed = !needsExplorerRefresh || await updateExplorerAfterSave();
      const message = result.cancelled
        ? 'Save All cancelled; ' + result.saved + ' source(s) saved'
        : 'Saved ' + result.saved + ' Scarp source(s)';
      setNotice(message + (!explorerRefreshed
        ? '; Explorer could not refresh. Use Refresh Explorer to update the file list.'
        : ''));
    } catch (caught) {
      // Save All may stop after writing earlier new files successfully.
      // Preserve the original error and refresh the Explorer for the subset
      // already committed; a failed refresh must never obscure a save error.
      const refreshed = !needsExplorerRefresh || await updateExplorerAfterSave();
      setError(toMessage(caught) + (refreshed ? ''
        : ' Some earlier saves succeeded; refresh Explorer to see new files.'));
    } finally {
      saveInProgress.current = false;
      setBusy(false);
    }
  }

  async function saveDocumentAutomatically(document: StudioDocument): Promise<void> {
    const live = liveEditor.current.documents.find((item) => item.id === document.id);
    if (!autoSaveReview.current.canWrite(document, live, autoSaveEnabledRef.current) ||
        saveInProgress.current ||
        commandInProgress.current || selectionInProgress.current ||
        filePickerInProgress.current || nativeDialogGate.current.isActive) return;
    // A native lock covers the entire preflight, write and verified read-back.
    // No file-picker is permitted here: unnamed source files are ineligible.
    saveInProgress.current = true;
    try {
      const path = await writeSourceFile(
        document,
        false,
        () => liveEditor.current.documents
          .filter((item) => item.id !== document.id && item.path !== null)
          .map((item) => item.path as string),
        // Reject changed or closed source *before writing*, including source
        // revisions that return to identical bytes (A→B→A).
        () => {
          const current = liveEditor.current.documents.find((item) => item.id === document.id);
          return autoSaveReview.current.canWrite(document, current, autoSaveEnabledRef.current) &&
            isUnchangedSnapshot(current!, document) &&
            !commandInProgress.current && !selectionInProgress.current &&
            !filePickerInProgress.current && !nativeDialogGate.current.isActive;
        },
      );
      if (!path) return;
      dispatch({ type: 'saved', id: document.id, path, savedContent: document.content });
      const current = liveEditor.current.documents.find((item) => item.id === document.id);
      setNotice(current && isDirty(current)
        ? 'Auto saved older ' + fileName(path) + ' snapshot; newer edits remain unsaved'
        : 'Auto saved ' + fileName(path));
      setError((previous) =>
        previous?.startsWith('Auto Save failed for ') ? null : previous);
    } catch (caught) {
      setError('Auto Save failed for ' + document.name + ': ' + toMessage(caught));
    } finally {
      saveInProgress.current = false;
    }
  }

  autoSaveAction.current = (document) => {
    const current = liveEditor.current.documents.find((item) => item.id === document.id);
    if (!autoSaveReview.current.canWrite(document, current, autoSaveEnabledRef.current)) {
      return true;
    }
    if (saveInProgress.current || commandInProgress.current || selectionInProgress.current ||
        filePickerInProgress.current || nativeDialogGate.current.isActive) return false;
    void saveDocumentAutomatically(document);
    return true;
  };

  async function reloadFile(): Promise<void> {
    if (!isTauri()) {
      setError('Reload from Disk is available only in the desktop app.');
      return;
    }
    if (saveInProgress.current || filePickerInProgress.current ||
        selectionInProgress.current || commandInProgress.current) {
      setError('Finish the current file or compiler operation before reloading.');
      return;
    }
    const editorAtStart = liveEditor.current;
    const snapshot = editorAtStart.documents.find(
      (doc) => doc.id === editorAtStart.activeId,
    );
    if (!snapshot?.path) {
      setError('Save the Scarp source before reloading it from disk.');
      return;
    }
    const gate = nativeDialogGate.current;
    if (!gate.begin('reload-source')) return;
    setError(null);
    setBusy(true);
    try {
      if (isDirty(snapshot)) {
        const confirmed = await ask(
          'Discard unsaved edits to ' + snapshot.name + ' and reload its current contents from disk?',
          { title: 'Reload Scarp source?', kind: 'warning' },
        );
        if (!confirmed) return;
      }
      const stillCurrent = () => {
        const current = liveEditor.current.documents.find((doc) => doc.id === snapshot.id);
        return hasUnchangedEditorSession(editorAtStart, liveEditor.current) &&
          current !== undefined && liveEditor.current.activeId === snapshot.id &&
          isUnchangedSnapshot(current, snapshot) &&
          !saveInProgress.current && !filePickerInProgress.current &&
          !selectionInProgress.current && !commandInProgress.current;
      };
      if (!stillCurrent()) {
        setError('Source or tab changed while preparing reload. Review edits and try again.');
        return;
      }
      const content = await readScarpSource(snapshot.path);
      if (!stillCurrent()) {
        setError('Source or tab changed while reading disk. Reload was cancelled.');
        return;
      }
      dispatch({ type: 'reload', id: snapshot.id, snapshot, content });
      setNotice('Reloaded ' + snapshot.name + ' from disk');
    } catch (caught) {
      setError('Could not reload Scarp source: ' + toMessage(caught));
    } finally {
      setBusy(false);
      gate.finish('reload-source');
    }
  }

  async function approveCompilerLocation(chosen: string): Promise<boolean> {
    // Approval is per session and includes the exact resolved candidate path.
    // Scanning never grants permission to execute an arbitrary binary.
    const approved = await ask(
      'Is your trusted official Scarp compiler located at:\n' + chosen +
      '\n\nStudio will launch this executable to check its version and supported commands. Continue?',
      { title: 'Confirm Scarp compiler location', kind: 'warning' },
    );
    if (!approved) return false;
    const info = await probeScarp(chosen);
    compilerProbeSnapshot.current = { path: chosen, info };
    setCompilerPath(chosen);
    setCompilerInfo(info);
    setCompilerOutputSource(null);
    pendingProblem.current = null;
    setResultsView('output');
    setCompilerDiagnosticStderr(null);
    setProjectTestResult(null);
    setCompletedProjectOutput(null);
    setCompletedSourceOutput(null);
    setCompletedRunInputGeneration(null);
    setCompilerOutput(info + '\nCompiler is ready. Run operates on the saved file on disk.');
    setNotice('Scarp compiler approved for this session');
    return true;
  }

  async function rescanCompilers(): Promise<void> {
    if (!isTauri() || commandInProgress.current || selectionInProgress.current ||
        filePickerInProgress.current || saveInProgress.current ||
        nativeDialogGate.current.isActive) return;
    selectionInProgress.current = true;
    setCompilerScanning(true);
    const requests = compilerDiscoveryRequests.current;
    const revision = requests.begin();
    try {
      const found = await detectScarp();
      if (!requests.isCurrent(revision)) return;
      setDetectedCompilers(found);
      setPreferredDetectedCompiler(null);
      setNotice(found.length
        ? 'Found ' + found.length + ' Scarp compiler candidate(s); approval required before use.'
        : 'No Scarp executable found. Download the official ZIP, extract it, then scan again.');
    } catch (caught) {
      if (requests.isCurrent(revision)) {
        setError('Compiler search failed: ' + toMessage(caught));
      }
    } finally {
      selectionInProgress.current = false;
      setCompilerScanning(false);
    }
  }

  async function downloadCompiler(): Promise<void> {
    if (!isTauri() || commandInProgress.current || selectionInProgress.current ||
        filePickerInProgress.current || saveInProgress.current ||
        nativeDialogGate.current.isActive) return;
    try {
      await openCompilerDownloads();
      setNotice('Opened the official Scarp alpha.20 download; extract it and scan for the compiler.');
    } catch (caught) {
      setError('Could not open official compiler download: ' + toMessage(caught));
    }
  }

  async function confirmDetectedCompiler(): Promise<void> {
    const chosen = automaticCompiler;
    if (!chosen || !isTauri() || selectionInProgress.current ||
        commandInProgress.current || filePickerInProgress.current ||
        saveInProgress.current || nativeDialogGate.current.isActive) return;
    selectionInProgress.current = true;
    setCompilerSelecting(true);
    setError(null);
    try {
      await approveCompilerLocation(chosen);
    } catch (caught) {
      setError('Compiler approval failed: ' + toMessage(caught));
    } finally {
      selectionInProgress.current = false;
      setCompilerSelecting(false);
    }
  }

  async function selectCompiler(): Promise<void> {
    if (!isTauri() || commandInProgress.current || selectionInProgress.current ||
        filePickerInProgress.current || saveInProgress.current ||
        nativeDialogGate.current.isActive) return;
    selectionInProgress.current = true;
    setCompilerSelecting(true);
    setError(null);
    try {
      const chosen = await open({
        title: 'Select the trusted official Scarp executable (scarp.exe on Windows)',
        multiple: false,
      });
      if (typeof chosen !== 'string') return;
      await approveCompilerLocation(chosen);
    } catch (caught) {
      setError('Compiler selection failed: ' + toMessage(caught));
    } finally {
      selectionInProgress.current = false;
      setCompilerSelecting(false);
    }
  }

  async function runCompiler(mode: ScarpMode): Promise<void> {
    if (!isTauri() || commandInProgress.current || selectionInProgress.current ||
        filePickerInProgress.current || nativeDialogGate.current.isActive) return;
    if (saveInProgress.current) {
      setError('Finish saving before running the compiler.');
      return;
    }
    // Captured before any optional compiler scan/trust/probe awaits.
    const inputGenerationAtStart = inputRevision.current;
    const wantsLiveInput = mode === 'exec' && !preferPreloadedInput && !promptInputMode && stdinText === '';
    let source: string;
    let expectedContent: string;
    let verifiedSnapshot: VerifiedSourceSnapshot;
    try {
      const selected = liveEditor.current.documents.find(
        (item) => item.id === liveEditor.current.activeId,
      ) ?? null;
      source = runnableSource(selected);
      // Native Run/Verify compares the exact saved disk snapshot before and
      // after execution. Editor text excludes BOM metadata, so serialize it
      // back here rather than falsely reporting a BOM-bearing source stale.
      expectedContent = sourceTextForDisk(selected!, selected!.savedContent);
      const captured = captureVerifiedSource(selected);
      if (!captured) throw new Error('Save the Scarp source before Run or Verify.');
      verifiedSnapshot = captured;
      // First Run can locate an installed compiler; the user must approve its
      // exact path before we launch even a version probe.
      if (mode === 'exec') {
        if (stdinValidationError !== null) showCompilerSetup();
        validateProgramInput(stdinText);
      }
    } catch (caught) {
      setError(toMessage(caught));
      return;
    }
    setFocusMode(false);
    setOutputPanelMode(revealOutputPanel);
    let binary = compilerPath;
    if (!binary) {
      showCompilerSetup();
      // A first Run is one explicit user action, but it never implicitly
      // grants trust to discovered executables. The OS approval prompt names
      // the exact candidate and no source code runs before acceptance.
      selectionInProgress.current = true;
      setCompilerSelecting(true);
      try {
        // First Run may overlap the effect-owned startup scan. Its newer
        // results must win regardless of completion order.
        const requests = compilerDiscoveryRequests.current;
        const request = detectedCompilers.length ? null : requests.begin();
        const available = detectedCompilers.length ? detectedCompilers : await detectScarp();
        if (request !== null && !requests.isCurrent(request)) {
          // A superseded or unmounted first-Run scan cannot cause a trust
          // prompt, let alone launch a compiler.
          return;
        }
        setDetectedCompilers(available);
        const chosen = automaticCompiler && available.includes(automaticCompiler)
          ? automaticCompiler : available[0];
        if (!chosen) {
          setError('Scarp was not found. Download the official compiler ZIP, extract it and scan again.');
          return;
        }
        if (!await approveCompilerLocation(chosen)) return;
        binary = chosen;
      } catch (caught) {
        setError('Automatic compiler setup failed: ' + toMessage(caught));
        return;
      } finally {
        selectionInProgress.current = false;
        setCompilerSelecting(false);
      }
    }
    // Compiler scanning, trust confirmation and native probing are async.
    // Never run the older snapshot if a user typed, saved, switched the active
    // tab, or closed and reopened the source while answering the prompt.
    const current = liveEditor.current.documents.find(
      (item) => item.id === liveEditor.current.activeId,
    ) ?? null;
    if (liveEditor.current.activeId !== verifiedSnapshot.documentId ||
        !isCurrentVerifiedSource(verifiedSnapshot, current) ||
        saveInProgress.current) {
      setError('The Scarp source changed during compiler setup. Review and click Run or Verify again.');
      return;
    }
    if (mode === 'exec' &&
        !isCurrentRunInputGeneration(inputGenerationAtStart, inputRevision.current)) {
      setError('Program Input or prompt mode changed during compiler setup. ' +
        'Review the latest replies and click Run again; no source was executed.');
      return;
    }
    const capability = compilerProbeSnapshot.current;
    const useLiveInput = wantsLiveInput && capability?.path === binary && supportsLiveScarpProbe(capability.info);
    commandInProgress.current = true;
    setCompilerBusy(true);
    setError(null);
    setCompilerOutputSource(verifiedSnapshot);
    setCompilerDiagnosticStderr(null);
    setProjectTestResult(null);
    setCompletedProjectOutput(null);
    setCompletedSourceOutput(null);
    setCompletedRunInputGeneration(null);
    setCompilerOutput((mode === 'exec' ? 'Running ' : 'Verifying ') + fileName(source) + '…');
    try {
      const result = useLiveInput
        ? await runLiveSource(binary, source, expectedContent)
        : await executeScarp(
          binary, source, mode, expectedContent,
          mode === 'exec' ? stdinText : '',
          mode === 'exec' && promptInputMode,
        );
      // The compiler operated on the saved disk snapshot captured BEFORE the
      // async probe/launch. An edit, same-content Save, Save As or close/reopen
      // while it runs makes the old output informational, not a live result.
      const staleSource = ('sourceStale' in result && result.sourceStale === true) ||
        sourceResultIsStale(verifiedSnapshot, liveEditor.current.documents);
      setCompilerOutput(staleSource
        ? '[Scarp source changed while this command ran. Output below is from an earlier saved snapshot; save edits and rerun.]\n\n' + result.output
        : result.output);
      setCompilerDiagnosticStderr(staleSource ? null : result.diagnosticStderr);
      if (staleSource) setCompilerOutputSource(null);
      // If fresh on completion, edits AFTER this return still need a visible
      // warning without offering stale diagnostic navigation.
      setCompletedSourceOutput(staleSource ? null : verifiedSnapshot);
      setCompletedRunInputGeneration(mode === 'exec' ? inputGenerationAtStart : null);
      setNotice(staleSource
        ? 'Scarp result is stale; save the changed source and rerun'
        : 'Scarp ' + mode + ' finished; see output');
    } catch (caught) {
      const message = toMessage(caught);
      setCompilerOutputSource(null);
      setCompilerDiagnosticStderr(null);
      setCompletedSourceOutput(null);
      setCompletedRunInputGeneration(null);
      const failure = 'Scarp ' + mode + ' could not complete:\n' + message;
      setCompilerOutput(previous => useLiveInput ? previous + '\n\n' + failure : failure);
      setError(message);
    } finally {
      commandInProgress.current = false;
      setCompilerBusy(false);
    }
  }

  function showProblems(): void {
    setFocusMode(false);
    if (resultsView === 'problems' && outputPanelMode !== 'collapsed') problemsTab.current?.focus();
    else focusProblemsTab.current = true;
    setOutputPanelMode(revealOutputPanel);
    setResultsView('problems');
  }

  function navigateProblem(problem: StudioProblem): void {
    if (busy || compilerBusy || compilerSelecting || outputFreshnessWarning) return;
    const target = problem.target;
    if (!target) return;
    if (target.kind === 'test') {
      if (!projectTestResult || projectTestResult.folder !== target.folder ||
          !projectTestResult.report.tests.some(test => test.path === target.path && test.status === 'failed')) return;
      openProjectTestSource(target.path, target.folder);
      return;
    }
    const current = currentDiagnosticTarget(diagnostic, compilerOutputSource, liveEditor.current.documents);
    if (!current || !sameDiagnosticTarget(current, target)) return;
    pendingSearchLocation.current = null;
    const editor = mountedEditor.current;
    if (liveEditor.current.activeId === current.snapshot.documentId && mountedEditorDocumentId.current === current.snapshot.documentId && editor && editor.getModel()?.getValue() === current.snapshot.content) {
      pendingProblem.current = null;
      editor.setPosition(current);
      editor.revealPositionInCenter(current);
      editor.focus();
    } else {
      pendingProblem.current = current;
      dispatch({ type: 'activate', id: current.snapshot.documentId });
    }
  }

  function revealDiagnostic(): void {
    if (navigableDiagnostic) navigateProblem(navigableDiagnostic);
  }

  function openProjectTestSource(testPath: string, reportFolder: string): void {
    // Re-resolve on click: the report may outlive an Explorer refresh or
    // project change. The shared openFolderFile path also rejects stale
    // async reads and preserves existing dirty editor buffers.
    const path = resolveListedTestSource(
      testPath, reportFolder, selectedFolderRef.current,
    );
    if (!path || !selectedProjectPath || !sameFilePath(selectedProjectPath, reportFolder)) {
      setError('This test source is not in the current Scarp Explorer listing. Refresh Explorer and try again.');
      return;
    }
    void openFolderFile(path);
  }

  function chooseProjectTarget(directory: string): void {
    if (commandInProgress.current || saveInProgress.current ||
        filePickerInProgress.current || selectionInProgress.current ||
        nativeDialogGate.current.isActive) return;
    if (directory && !projectRoots.some(root => root.directory === directory)) return;
    if (directory === projectDirectoryRef.current) return;
    invalidateProjectSearch();
    setProjectDirectory(directory);
    projectResultEpoch.current++;
    setProjectTestResult(null);
    setNotice(directory ? 'Selected Scarp project: ' + directory
      : 'Selected workspace root for project commands');
  }

  async function runProjectAction(action: ScarpProjectAction): Promise<void> {
    if (!isTauri() || commandInProgress.current || selectionInProgress.current ||
        saveInProgress.current || filePickerInProgress.current ||
        nativeDialogGate.current.isActive) return;
    if (!compilerPath || !selectedProjectPath) {
      if (!compilerPath) showCompilerSetup();
      setError('Select the official compiler and a Scarp project folder first.');
      return;
    }
    if (!selectedProjectHasManifest) {
      setError('The chosen project folder has no discovered scarp.project manifest. ' +
        'Select a manifest-bearing project target or refresh the Explorer.');
      return;
    }
    if (projectActionRequiresSavedSources(action)) {
      try {
        if (action === 'run') validateProgramInput(stdinText);
        // Disk-backed project actions cannot reflect unsaved source edits.
        // Only tabs belonging to this project matter; unrelated and untitled
        // documents should not prevent working with the selected project.
        const dirtySources = dirtyProjectSourceNames(liveEditor.current.documents, selectedProjectPath);
        if (dirtySources.length) {
          const names = dirtySources.slice(0, 3).join(', ');
          const remaining = dirtySources.length > 3 ? ' and ' + (dirtySources.length - 3) + ' more' : '';
          throw new Error(
            'Save modified project source files before ' + action + ': ' +
            names + remaining + '. Project commands read files saved on disk.',
          );
        }
      } catch (caught) {
        setError(toMessage(caught));
        return;
      }
    }
    setFocusMode(false);
    setOutputPanelMode(revealOutputPanel);
    // Capture the current listing instance AND the selected-project source
    // generation before the async compiler begins. Edits during Run Tests can
    // leave its disk-backed JSON report stale by the time the process exits.
    const reportEpoch = projectResultEpoch.current;
    const reportSelection = selectedFolderRef.current;
    const inputGenerationAtStart = inputRevision.current;
    commandInProgress.current = true;
    setCompilerBusy(true);
    setError(null);
    // Project operations may inspect other files. They never assign an editor
    // diagnostic position to the current open tab.
    pendingProblem.current = null;
    setResultsView('output');
    setCompilerDiagnosticStderr(null);
    setCompilerOutputSource(null);
    setProjectTestResult(null);
    setCompletedProjectOutput(null);
    setCompletedSourceOutput(null);
    setCompletedRunInputGeneration(null);
    setCompilerOutput('Scarp project ' + action + '…');
    try {
      const output = await scarpProjectAction(
        compilerPath, selectedProjectPath, action,
        action === 'run' ? stdinText : '',
        action === 'run' && promptInputMode,
      );
      const freshness = projectResultFreshness(
        action,
        { epoch: reportEpoch, listing: reportSelection },
        { epoch: projectResultEpoch.current, listing: selectedFolderRef.current },
      );
      setCompilerOutput(freshness.warning
        ? freshness.warning + '\n\n' + output.output
        : output.output);
      // A fresh result can still become obsolete after completion: retain
      // source generation and listing identity for a live output warning.
      setCompletedProjectOutput(freshness.stale ? null : {
        action, epoch: reportEpoch, listing: reportSelection,
      });
      setCompletedRunInputGeneration(action === 'run' ? inputGenerationAtStart : null);
      // Trust the schema, requested command AND exact native process exit.
      // An incongruent test report cannot present a fabricated pass/fail.
      const structured = freshness.allowStructuredTests
        ? parseScarpTestReportForAction(output.testReportJson, action, output.exitCode)
        : null;
      if (structured) {
        setProjectTestResult({ folder: selectedProjectPath, report: structured });
      }
      setNotice(freshness.stale
        ? 'Scarp project ' + action + ' result is stale; save changed sources and rerun'
        : 'Scarp project ' + action + ' finished');
    } catch (caught) {
      const message = toMessage(caught);
      setCompilerOutput('Scarp project ' + action + ' could not complete:\n' + message);
      setError(message);
    } finally {
      commandInProgress.current = false;
      setCompilerBusy(false);
    }
  }

  function updateLiveView(run: NonNullable<typeof activeLiveRun.current>): void {
    if (activeLiveRun.current !== run) return;
    setLiveView({ ready: run.ready, inputClosed: run.inputClosed, sending: run.sending, stopping: run.stopping });
  }

  async function runLiveSource(binary: string, source: string, expectedContent: string) {
    const run: NonNullable<typeof activeLiveRun.current> = {
      id: 'studio-' + Date.now().toString(36) + '-' + (++liveRunSequence.current).toString(36),
      ready: false, inputClosed: false, sending: false, stopping: false,
      output: INITIAL_LIVE_TRANSCRIPT, final: null,
    };
    activeLiveRun.current = run;
    setLiveReply('');
    setLiveInputError(null);
    setResultsView('output');
    updateLiveView(run);
    try {
      const completion = await executeInteractiveScarp(binary, source, expectedContent, run.id, event => {
        if (activeLiveRun.current !== run || event.runId !== run.id || run.final) return;
        if (event.kind === 'ready') {
          run.ready = true;
          updateLiveView(run);
        } else if (event.kind === 'finished' && event.result.runId === run.id) {
          run.final = event.result;
          run.ready = false;
          run.inputClosed = true;
          updateLiveView(run);
        } else if (event.kind === 'output' && (event.stream === 'stdout' || event.stream === 'stderr')) {
          run.output = appendLiveOutput(run.output, event.stream, event.text);
          setCompilerOutput(run.output.text);
        }
      });
      if (completion.runId !== run.id) throw new Error('The live Run completion did not match the active run.');
      if (!run.final) throw new Error('The live Run ended without its ordered completion event.');
      const final = run.final as InteractiveScarpResult;
      const label = final.status === 'timed_out' ? 'timed out' : final.status;
      const exit = final.exitCode === null ? '' : ' (exit ' + final.exitCode + ')';
      const truncated = final.truncated || run.output.truncated ? '\n[Some streamed output was truncated.]' : '';
      return {
        output: run.output.text + (run.output.text ? '\n\n' : '') + '[Live Run ' + label + exit + ']' + truncated,
        diagnosticStderr: null,
        sourceStale: final.sourceStale,
      };
    } finally {
      if (activeLiveRun.current === run) {
        activeLiveRun.current = null;
        setLiveView(null);
        setLiveInputError(null);
        setLiveReply('');
      }
    }
  }

  async function sendLiveReply(): Promise<void> {
    const run = activeLiveRun.current;
    if (!run || !canSendLiveReply(run)) return;
    let lines: string[];
    try { lines = liveReplyLines(liveReply); }
    catch (caught) { setLiveInputError(toMessage(caught)); return; }
    setLiveInputError(null);
    const result = await queueLiveReply(
      run, lines, () => activeLiveRun.current === run,
      line => sendInteractiveScarpLine(run.id, line), () => updateLiveView(run),
    );
    if (!result || activeLiveRun.current !== run) return;
    setLiveReply(remainingLiveReply(lines, result.accepted));
    if (result.error !== undefined) {
      const queued = result.accepted ? result.accepted + ' line(s) queued; remaining text was kept. ' : '';
      setLiveInputError(queued + toMessage(result.error));
    }
  }

  async function closeLiveInput(): Promise<void> {
    const run = activeLiveRun.current;
    if (!run || !canCloseLiveInput(run, liveReply)) return;
    run.sending = true;
    setLiveInputError(null);
    updateLiveView(run);
    try {
      await closeInteractiveScarpInput(run.id);
      if (activeLiveRun.current === run) {
        run.inputClosed = true;
        setLiveReply('');
      }
    } catch (caught) {
      if (activeLiveRun.current === run) setLiveInputError(toMessage(caught));
    } finally {
      run.sending = false;
      updateLiveView(run);
    }
  }

  async function stopCompiler(): Promise<void> {
    if (!isTauri()) return;
    const run = activeLiveRun.current;
    if (run?.stopping || run?.final) return;
    if (run) {
      run.stopping = true;
      updateLiveView(run);
    }
    try {
      const stopping = run ? await stopInteractiveScarp(run.id) : await stopScarp();
      if (run && activeLiveRun.current !== run) return;
      if (run && !stopping) {
        run.stopping = false;
        updateLiveView(run);
      }
      setNotice(stopping ? 'Scarp stop signal sent' : 'No active Scarp process to stop');
    } catch (caught) {
      if (run && activeLiveRun.current !== run) return;
      if (run) {
        run.stopping = false;
        updateLiveView(run);
      }
      setError('Could not stop Scarp: ' + toMessage(caught));
    }
  }

  function revealSearchLocation(
    editorInstance: Monaco.editor.IStandaloneCodeEditor, match: OpenFileSearchHit,
  ): void {
    const selection = {
      startLineNumber: match.line,
      startColumn: match.column,
      endLineNumber: match.line,
      endColumn: match.column + match.matchText.length,
    };
    editorInstance.setSelection(selection);
    editorInstance.revealRangeInCenter(selection);
    editorInstance.focus();
  }

  async function searchWorkspaceOrProject(scope: 'workspace' | 'project'): Promise<void> {
    const selection = selectedFolderRef.current;
    if (!isTauri() || !selection) {
      setError('Choose a Scarp project folder in the desktop app before searching.');
      return;
    }
    if (!searchQuery || searchQuery.length > 120) {
      setError('Enter a search term of at most 120 characters first.');
      return;
    }
    if (filePickerInProgress.current || saveInProgress.current ||
        selectionInProgress.current || commandInProgress.current ||
        nativeDialogGate.current.isActive) {
      setError('Finish the current file or compiler operation before project search.');
      return;
    }
    const sources = scope === 'project'
      ? listedSourcesForProjectSearch(selection.files, selection.projectRoots, projectDirectory)
      : selection.files;
    if (!sources) {
      setError('Select a project with a discovered Scarp manifest before searching it.');
      return;
    }
    const label = scope === 'workspace' ? 'Workspace' : projectDirectory || 'Root project';
    const incompleteListing = folderListingLimited || unavailableProjectFolders.length > 0;
    const snapshot = liveEditor.current;
    const ticket = ++projectSearchEpoch.current;
    const current = () => ticket === projectSearchEpoch.current &&
      selection === selectedFolderRef.current &&
      snapshot.sessionRevision === liveEditor.current.sessionRevision;
    const options = { caseSensitive: searchCaseSensitive, wholeWord: searchWholeWord };
    filePickerInProgress.current = true;
    setBusy(true);
    setProjectSearchResult(null);
    setError(null);
    try {
      const result = await searchListedProjectSources(
        sources, snapshot.documents, searchQuery, options,
        (path, maxBytes) => readScarpSource(path, maxBytes), current,
      );
      if (!result || !current()) return;
      if (result.error) {
        setError('Could not search the project: ' + result.error);
        return;
      }
      setProjectSearchResult({ selection, query: searchQuery, label, incompleteListing, result });
      setNotice(label + ' search: ' + result.hits.length + ' match(es) in ' +
        result.searchedFiles + ' fully scanned source(s)' +
        (result.truncated || incompleteListing ? ' (incomplete)' : ''));
    } catch (caught) {
      if (current()) setError('Project search failed: ' + toMessage(caught));
    } finally {
      filePickerInProgress.current = false;
      setBusy(false);
    }
  }

  async function goToProjectSearchHit(
    hit: ProjectSearchHit, selection: { path: string; files: FolderEntry[] },
  ): Promise<void> {
    if (selectedFolderRef.current !== selection) {
      setError('The selected project listing changed. Search the project again.');
      return;
    }
    const decision = resolveListedProjectOpen(
      hit.path, selection.files, liveEditor.current.documents,
    );
    if (decision.kind === 'not-listed') {
      setError('This source is no longer listed. Refresh Explorer and search again.');
      return;
    }
    if (decision.kind === 'activate') {
      const live = liveEditor.current.documents.find((item) => item.id === decision.documentId);
      if (!live || (hit.fromOpenTab
        ? !isCurrentSearchHit(live, hit.match)
        : live.content !== hit.match.sourceContent ||
          live.savedContent !== hit.match.sourceContent ||
          Boolean(live.utf8Bom) !== hit.utf8Bom)) {
        setError('This project search result is stale. Search again before navigating.');
        return;
      }
      goToSearchMatch({ ...hit.match, documentId: live.id, sourceRevision: live.revision });
      return;
    }
    // A saved source may have been edited externally since search. Reopen
    // through the SAME scoped listing and require exact content before jumping.
    if (hit.fromOpenTab || filePickerInProgress.current ||
        saveInProgress.current || selectionInProgress.current ||
        commandInProgress.current || nativeDialogGate.current.isActive) {
      setError('The source or editor state changed. Search again to navigate safely.');
      return;
    }
    const snapshot = liveEditor.current;
    const activeAtStart = snapshot.activeId;
    const activeSnapshot = currentActiveDocument(snapshot);
    const ticket = projectSearchEpoch.current;
    filePickerInProgress.current = true;
    setBusy(true);
    setError(null);
    try {
      const content = await readFolderSource(decision.path, selection.files);
      if (ticket !== projectSearchEpoch.current ||
          !hasUnchangedEditorSession(snapshot, liveEditor.current) ||
          !isCurrentListedSourceRead(
            selection, selectedFolderRef.current, activeAtStart,
            activeSnapshot, liveEditor.current,
          )) {
        setError('The project or editor changed while opening this search hit. Search again.');
        return;
      }
      const decoded = decodeDiskSourceText(content);
      if (decoded.text !== hit.match.sourceContent || decoded.utf8Bom !== hit.utf8Bom) {
        setError('This Scarp source changed on disk after the search. Search again.');
        return;
      }
      activateOpenedFile(decision.path, content);
      const opened = currentActiveDocument(liveEditor.current);
      if (opened?.path && sameFilePath(opened.path, decision.path)) {
        // Use the new editor ID/revision, never the temporary search snapshot.
        pendingSearchLocation.current = {
          ...hit.match, documentId: opened.id, sourceRevision: opened.revision,
        };
      }
    } catch (caught) {
      setError('Could not open project search result: ' + toMessage(caught));
    } finally {
      filePickerInProgress.current = false;
      setBusy(false);
    }
  }

  function previewOpenFileReplacement(): void {
    setError(null);
    try {
      const plan = planOpenFileReplacement(
        liveEditor.current.documents, searchQuery, replaceText,
        { caseSensitive: searchCaseSensitive, wholeWord: searchWholeWord },
      );
      setReplacePreview(plan);
      setNotice('Previewing ' + plan.totalReplacements + ' replacement(s) in ' +
        plan.changes.length + ' open Scarp source(s). No files changed.');
    } catch (caught) {
      setReplacePreview(null);
      setError('Could not preview replacements: ' + toMessage(caught));
    }
  }

  async function confirmOpenFileReplacement(): Promise<void> {
    const plan = replacePreview;
    if (!plan) return;
    if (!isTauri()) {
      setError('Confirming replacements requires the Scarp Studio desktop app.');
      return;
    }
    if (saveInProgress.current || filePickerInProgress.current ||
        selectionInProgress.current || commandInProgress.current) {
      setError('Finish the active file or compiler operation before replacing text.');
      return;
    }
    const previewIsCurrent = () => plan.query === searchQuery &&
      plan.replacement === replaceText &&
      plan.options.caseSensitive === searchCaseSensitive &&
      plan.options.wholeWord === searchWholeWord &&
      sameOpenDocumentSnapshots(plan.sourceSnapshots, liveEditor.current.documents) &&
      canApplyReplacementSnapshots(liveEditor.current, plan.changes);
    if (!previewIsCurrent()) {
      setReplacePreview(null);
      setError('Source text or search options changed. Preview replacements again.');
      return;
    }
    const gate = nativeDialogGate.current;
    if (!gate.begin('replace-open-files')) return;
    setBusy(true);
    setError(null);
    try {
      const approved = await ask(
        'Replace ' + plan.totalReplacements + ' occurrence(s) in ' + plan.changes.length +
          ' open Scarp source(s)? The replacements stay in editor buffers until you explicitly Save or Save All. ' +
          'Auto Save will NOT write these replacement snapshots, even if enabled. ' +
          'Save or Undo now; further typing resumes Auto Save for that edited file.',
        { title: 'Confirm open-buffer replacements', kind: 'warning' },
      );
      if (!approved) return;
      // The final preflight is all-or-nothing after native confirmation:
      // no replacement may partly apply if the user edited another tab.
      if (!previewIsCurrent()) {
        setReplacePreview(null);
        setError('At least one source changed during confirmation. Nothing was replaced.');
        return;
      }
      dispatch({ type: 'replace-open-files', changes: plan.changes, allSnapshots: plan.sourceSnapshots });
      autoSaveReview.current.holdReplacements(
        liveEditor.current.documents, plan.changes.map((change) => change.id),
      );
      setReplaceUndo(createOpenFileReplaceUndo(plan.sourceSnapshots, liveEditor.current.documents));
      setReplacePreview(null);
      setNotice('Replaced ' + plan.totalReplacements + ' occurrence(s) in ' +
        plan.changes.length + ' editor buffer(s). Review or Undo, then Save manually; further editing resumes Auto Save.');
    } catch (caught) {
      setError('Could not confirm replacements: ' + toMessage(caught));
    } finally {
      setBusy(false);
      gate.finish('replace-open-files');
    }
  }

  function undoLastOpenFileReplace(): void {
    const undo = replaceUndo;
    if (!undo || !canUndoOpenFileReplace(undo, liveEditor.current)) {
      setReplaceUndo(null);
      setError('Undo is unavailable because an open Scarp source changed. No edits were discarded.');
      return;
    }
    if (saveInProgress.current || filePickerInProgress.current ||
        selectionInProgress.current || commandInProgress.current ||
        nativeDialogGate.current.isActive) {
      setError('Finish the current file or compiler operation before undoing Replace All.');
      return;
    }
    dispatch({
      type: 'replace-open-files',
      changes: undo.changes,
      allSnapshots: undo.after,
    });
    setReplaceUndo(null);
    setReplacePreview(null);
    setError(null);
    setNotice('Undid last Replace All in ' + undo.changes.length +
      ' open buffer(s); no files on disk were changed.');
  }

  function goToSearchMatch(match: OpenFileSearchHit): void {
    // A click must not navigate to a position computed for earlier buffer contents.
    const current = liveEditor.current;
    const document = current.documents.find((item) => item.id === match.documentId);
    if (!document || !isCurrentSearchHit(document, match)) {
      setError('Search results changed. Review the updated matches and try again.');
      return;
    }
    pendingSearchLocation.current = match;
    if (current.activeId === document.id && mountedEditor.current &&
        mountedEditorDocumentId.current === document.id) {
      revealSearchLocation(mountedEditor.current, match);
      pendingSearchLocation.current = null;
    } else {
      dispatch({ type: 'activate', id: document.id });
    }
  }

  function closeSelectedCleanTabs(selections: readonly TabSelection[]): boolean {
    // Share the live native-operation guards; never interfere with pending
    // writes, compiler reads, picker operations or discard confirmations.
    if (saveInProgress.current || filePickerInProgress.current ||
        commandInProgress.current || selectionInProgress.current ||
        nativeDialogGate.current.isActive) {
      setError('Finish the current operation before closing selected tabs.');
      return false;
    }
    const before = liveEditor.current;
    const snapshots = resolveBulkClose(selections, before.documents);
    if (!snapshots) {
      setError('The selected tabs changed. Review your selection and try again.');
      return false;
    }
    dispatch({ type: 'close-clean-tabs', snapshots });
    if (liveEditor.current === before) {
      setError('The selected tabs could not be closed safely.');
      return false;
    }
    setError(null);
    setNotice('Closed ' + snapshots.length + ' saved tab(s). No source files changed.');
    return true;
  }

  function activateManagedTab(snapshot: StudioDocument): void {
    const current = liveEditor.current.documents.find(document => document.id === snapshot.id);
    if (!current || !isUnchangedSnapshot(current, snapshot)) {
      setError('This editor tab changed. Choose its current entry again.');
      return;
    }
    dispatch({ type: 'activate', id: current.id });
  }

  async function closeFile(id: string): Promise<void> {
    if (saveInProgress.current || filePickerInProgress.current ||
        selectionInProgress.current) {
      setError('Finish the current file operation before closing a tab.');
      return;
    }
    // Ctrl+W and close buttons can be pressed repeatedly while ask() is pending.
    // Also block tab closes during the window-exit confirmation.
    const gate = nativeDialogGate.current;
    if (!gate.begin('tab-close')) return;
    try {
      const document = liveEditor.current.documents.find((item) => item.id === id);
      if (!document) return;
      if (isDirty(document)) {
        try {
          const discard = await ask('Discard unsaved changes to ' + document.name + '?', {
            title: 'Close file',
            kind: 'warning',
          });
          if (!discard) return;
        } catch (caught) {
          setError('Could not confirm close: ' + toMessage(caught));
          return;
        }
      }
      const current = liveEditor.current.documents.find((item) => item.id === id);
      if (saveInProgress.current || !current || !isUnchangedSnapshot(current, document)) {
        setError('The file changed while confirming close. Review the changes and try again.');
        return;
      }
      dispatch({ type: 'close', id, snapshot: document });
      setNotice('Closed ' + document.name);
    } finally {
      gate.finish('tab-close');
    }
  }

  useEffect(() => {
    const handleKey = (event: KeyboardEvent) => {
      if (paletteMode !== null && event.key === 'Escape') {
        event.preventDefault();
        hidePalette();
        return;
      }
      if (paletteMode === null && event.key === 'Escape' && editorSettingsOpen) {
        event.preventDefault();
        setEditorSettingsOpen(false);
        return;
      }
      if (paletteMode === null && event.key === 'Escape' && searchOpen) {
        event.preventDefault();
        // A closed Find pane must not publish delayed native search results.
        invalidateProjectSearch();
        setSearchOpen(false);
        return;
      }
      if (paletteMode === null && event.key === 'F8' &&
          !event.altKey && !event.ctrlKey && !event.metaKey && !event.shiftKey &&
          navigableDiagnostic && !busy && !compilerBusy && !compilerSelecting) {
        event.preventDefault();
        revealDiagnostic();
        return;
      }
      if (paletteMode === null && event.key === 'F5' && !event.altKey) {
        event.preventDefault();
        if (event.shiftKey) void stopCompiler();
        else void runCompiler(event.ctrlKey ? 'verify' : 'exec');
        return;
      }
      const modifier = event.ctrlKey || event.metaKey;
      if (modifier && event.altKey && !event.shiftKey && event.key.toLowerCase() === 'z' && paletteMode === null) {
        event.preventDefault();
        toggleFocusMode();
        return;
      }
      if (modifier && event.altKey && !event.shiftKey && event.key.toLowerCase() === 's') {
        event.preventDefault();
        if (paletteMode === null) void saveAllFiles();
        return;
      }
      if (!modifier || event.altKey) return;
      const key = event.key.toLowerCase();
      if (key === ',') {
        event.preventDefault();
        setEditorSettingsOpen((open) => !open);
        return;
      }
      if (key === 'p') {
        event.preventDefault();
        showPalette(event.shiftKey ? 'commands' : 'files');
        return;
      }
      if (key === 'g' && !event.shiftKey) {
        event.preventDefault();
        showPalette('line');
        return;
      }
      if (key === 'o' && event.shiftKey) {
        event.preventDefault();
        showPalette('symbols');
        return;
      }
      if (paletteMode !== null) return;
      if (isToggleScarpLineCommentShortcut(event) &&
          mountedEditor.current?.hasTextFocus()) {
        event.preventDefault();
        void toggleLineComment();
        return;
      }
      if (key === 'm' && event.shiftKey) {
        event.preventDefault();
        showProblems();
      } else if (key === 'j' && !event.shiftKey) {
        event.preventDefault();
        toggleOutputPanel();
        outputToggle.current?.focus();
      } else if (key === 'tab' && event.ctrlKey) {
        event.preventDefault();
        cycleTab(event.shiftKey ? -1 : 1);
      } else if (key === 'b' && !event.shiftKey) {
        event.preventDefault();
        toggleExplorer();
      } else if (key === 's') {
        event.preventDefault();
        void saveFile(event.shiftKey);
      } else if (key === 'n') {
        event.preventDefault();
        newFile();
      } else if (key === 'o' && !event.shiftKey) {
        event.preventDefault();
        void openFile();
      } else if (key === 'f' && event.shiftKey) {
        event.preventDefault();
        setSearchOpen(true);
        searchInput.current?.focus();
      } else if (key === 'w') {
        event.preventDefault();
        const currentId = liveEditor.current.activeId;
        if (currentId) void closeFile(currentId);
      }
    };
    window.addEventListener('keydown', handleKey, true);
    return () => window.removeEventListener('keydown', handleKey, true);
  });

  return (
    <div className={'studio-shell' + (focusMode ? ' focus-mode' : '')}>
      <header className="toolbar">
        <div className="identity" aria-label="Scarp Studio">
          <span className="identity-mark" aria-hidden="true">S</span>
          <span>Scarp <strong>Studio</strong></span>
          <span className="alpha-tag">ALPHA</span>
        </div>
        <button type="button" className="toolbar-quick-open" onClick={() => showPalette('files')}
          title="Quick Open tabs and project sources (Ctrl+P)">
          <span aria-hidden="true">⌕</span><span>Quick Open</span><kbd>Ctrl+P</kbd>
        </button>
        <nav className="toolbar-actions" aria-label="Editor actions">
          <div className="toolbar-group" role="group" aria-label="File actions">
          <button onClick={newFile} title="New (Ctrl+N)">New</button>
          <button onClick={() => void openFile()} title="Open (Ctrl+O)">Open</button>
          <button onClick={() => void openFolder()} title="Choose a folder">Folder</button>
          </div>
          <div className="toolbar-group" role="group" aria-label="Navigation">
          <button onClick={() => showPalette('commands')} title="Commands (Ctrl+Shift+P)">Commands</button>
          <button onClick={showStarterTemplates} title="New Scarp starter source templates">Examples</button>
          <button onClick={toggleExplorer}
            aria-expanded={explorerVisible} aria-controls="scarp-explorer"
            title="Toggle Explorer (Ctrl+B)">Explorer</button>
          <button
            type="button"
            onClick={() => { invalidateProjectSearch(); setSearchOpen((open) => !open); }}
            aria-expanded={searchOpen}
            aria-controls="open-file-search"
            title="Search all currently open Scarp buffers (Ctrl+Shift+F)"
          >Find in Open Files</button>
          </div>
          <div className="toolbar-group" role="group" aria-label="Editing">
          <button type="button" onClick={() => void toggleLineComment()} disabled={!active}
            aria-keyshortcuts="Control+/" title="Toggle Scarp line comment (Ctrl+/)">Comment</button>
          </div>
          <div className="toolbar-group" role="group" aria-label="Save and review">
          <button onClick={() => void saveFile()} disabled={!active || busy || compilerBusy || compilerSelecting} title="Save (Ctrl+S)">Save</button>
          <button onClick={() => void saveAllFiles()} disabled={busy || compilerBusy || compilerSelecting || !documents.some(isDirty)}
            title="Save All modified Scarp files (Ctrl+Alt+S)">Save All</button>
          <button onClick={() => void saveFile(true)} disabled={!active || busy || compilerBusy || compilerSelecting} title="Save As (Ctrl+Shift+S)">Save As</button>
          <button onClick={() => void compareActiveSourceWithDisk()}
            disabled={!isTauri() || !active?.path || busy || compilerBusy || compilerSelecting || compilerScanning}
            title="Read-only snapshot comparison with the current saved file; never overwrites source">Compare with Disk</button>
          <button onClick={() => void reloadFile()} disabled={!active?.path || busy || compilerBusy || compilerSelecting}
            title="Reload the saved Scarp source from disk, confirming before discarding edits">Reload</button>
          </div>
        </nav>
        <button type="button" className="focus-mode-toggle" aria-pressed={focusMode}
          onClick={toggleFocusMode} title="Toggle Focus Mode (Ctrl+Alt+Z)">{focusMode ? 'Exit focus' : 'Focus'}</button>
        <button
          className="settings-toggle"
          type="button"
          onClick={() => setEditorSettingsOpen((isOpen) => !isOpen)}
          aria-expanded={editorSettingsOpen}
          aria-controls="editor-settings"
        >⚙ Settings</button>
        <button
          className="theme-button"
          onClick={toggleTheme}
          aria-label={theme === 'dark' ? 'Switch to light theme' : 'Switch to dark theme'}
        >
          {theme === 'dark' ? '☀ Light' : '☾ Dark'}
        </button>
      </header>

      {editorSettingsOpen && (
        <section id="editor-settings" className="editor-settings" aria-label="Scarp editor settings">
          <AppearanceSettings preferences={appearance} resolved={resolvedAppearance}
            onChange={patch => setAppearance(current => ({ ...current, ...patch }))} />
          <DraftRecoveryPanel view={recoveryView}
            blocked={busy || compilerBusy || compilerSelecting || compilerScanning}
            onEnable={enableDraftRecovery} onDisable={disableDraftRecovery}
            onRestore={restorePreviousDrafts} onDiscard={discardPreviousDrafts}
            onCheckpoint={() => flushDraftRecovery(true)} />
          <label className="editor-setting-checkbox" htmlFor="studio-auto-save">
            <input id="studio-auto-save" type="checkbox"
              checked={autoSavePreferences.enabled}
              onChange={(event) => {
                // Synchronously revoke queued writes before React commits the
                // settings update. Async pre-write guards read this ref.
                autoSaveEnabledRef.current = event.target.checked;
                setAutoSavePreferences((current) => ({
                  ...current, enabled: event.target.checked,
                }));
              }} />
            Auto Save (named .srp files only; off by default)
          </label>
          <label htmlFor="studio-auto-save-delay">Save after inactivity</label>
          <select id="studio-auto-save-delay" aria-label="Auto Save delay"
            value={autoSavePreferences.delay} disabled={!autoSavePreferences.enabled}
            onChange={(event) => setAutoSavePreferences((current) => ({
              ...current, delay: Number(event.target.value) as AutoSaveDelay,
            }))}>
            <option value={1000}>1 second</option>
            <option value={3000}>3 seconds (recommended)</option>
            <option value={5000}>5 seconds</option>
          </select>
          <span className="editor-settings-hint">Auto Save never opens Save As, pauses during compiler commands and rejects external disk changes.</span>
          <label htmlFor="editor-font-size">Font size</label>
          <select
            id="editor-font-size"
            value={editorPreferences.fontSize}
            onChange={(event) => setEditorPreferences((current) => ({
              ...current, fontSize: Number(event.target.value) as EditorPreferences['fontSize'],
            }))}
          >
            {FONT_SIZES.map((size) => <option key={size} value={size}>{size} px</option>)}
          </select>
          <label htmlFor="editor-tab-size">Tab width</label>
          <select
            id="editor-tab-size"
            value={editorPreferences.tabSize}
            onChange={(event) => setEditorPreferences((current) => ({
              ...current, tabSize: Number(event.target.value) as EditorPreferences['tabSize'],
            }))}
          >
            {TAB_SIZES.map((size) => <option key={size} value={size}>{size} spaces</option>)}
          </select>
          <label className="editor-setting-checkbox" htmlFor="editor-word-wrap">
            <input
              id="editor-word-wrap"
              type="checkbox"
              checked={editorPreferences.wordWrap}
              onChange={(event) => setEditorPreferences((current) => ({
                ...current, wordWrap: event.target.checked,
              }))}
            />
            Wrap long lines
          </label>
          <label className="editor-setting-checkbox" htmlFor="editor-minimap">
            <input
              id="editor-minimap"
              type="checkbox"
              checked={editorPreferences.minimap}
              onChange={(event) => setEditorPreferences((current) => ({
                ...current, minimap: event.target.checked,
              }))}
            />
            Show code minimap
          </label>
          <label className="editor-setting-checkbox" htmlFor="editor-whitespace">
            <input
              id="editor-whitespace"
              type="checkbox"
              checked={editorPreferences.showWhitespace}
              onChange={(event) => setEditorPreferences((current) => ({
                ...current, showWhitespace: event.target.checked,
              }))}
            />
            Show spaces and tabs
          </label>
          <fieldset className="workspace-settings">
            <legend>Workspace layout</legend>
            <label htmlFor="studio-explorer-width">Explorer width <output>{workspaceLayout.explorerWidth}px</output></label>
            <input id="studio-explorer-width" type="range" min={EXPLORER_MIN} max={EXPLORER_MAX} step={1}
              value={workspaceLayout.explorerWidth}
              onChange={event => setWorkspaceLayout(current => ({ ...current, explorerWidth: Number(event.target.value) }))} />
            <label htmlFor="studio-output-height">Output height <output>{workspaceLayout.outputHeight}px</output></label>
            <input id="studio-output-height" type="range" min={OUTPUT_MIN} max={OUTPUT_MAX} step={1}
              value={workspaceLayout.outputHeight}
              onChange={event => updateWorkspaceDimension('outputHeight', Number(event.target.value))} />
            <button type="button" className="settings-reset" onClick={resetWorkspaceLayout}>Reset layout only</button>
            <span className="workspace-settings-hint">Preferred sizes are limited by available editor space.</span>
          </fieldset>
          <button
            className="settings-reset"
            type="button"
            onClick={() => {
              // Revocation is synchronous: an in-flight Auto Save preflight
              // cannot write old content while the UI state is still batching.
              const restored = restoreStudioDefaults();
              autoSaveEnabledRef.current = false;
              setAutoSavePreferences(restored.autoSave);
              setEditorPreferences(restored.editor);
              resetWorkspaceLayout();
              setNotice('Restored appearance and Auto Save defaults. Local draft recovery is unchanged.');
            }}
            title="Reset editor appearance and disable Auto Save; does not erase recovery copies"
          >Restore appearance and Auto Save defaults</button>
        </section>
      )}
      <div className="studio-main" ref={studioMainElement}>
        <aside id="scarp-explorer" className={'sidebar' + (explorerVisible ? '' : ' sidebar-hidden')}
          style={{ width: clampLayoutSize(workspaceLayout.explorerWidth, 'explorerWidth', workspaceDimensions.width),
            flexBasis: clampLayoutSize(workspaceLayout.explorerWidth, 'explorerWidth', workspaceDimensions.width) }} aria-label="Scarp file explorer">
          <div className="sidebar-heading">EXPLORER</div>
          {folderPath ? (
            <section className="sidebar-section">
              <div className="folder-label" title={folderPath}>▾ {fileName(folderPath)}</div>
              <button type="button" className="folder-refresh" disabled={busy || compilerBusy || compilerSelecting}
                onClick={() => void refreshFolder()} title="Re-scan selected Scarp project sources without opening a folder dialog">
                Refresh Explorer
              </button>
              <div className="sidebar-note">Scarp workspace: nested folders (up to 5 levels, 64 folders and 200 sources).</div>
              {folderListingLimited && (
                <p className="sidebar-note" role="status">
                  Workspace listing limited to 64 folders, 5 levels, 200 sources and at most 4096
                  inspected entries per folder. Some sources may not appear.
                </p>
              )}
              {unavailableProjectFolders.length > 0 && (
                <p className="sidebar-note" role="status">
                  Could not browse: {unavailableProjectFolders.join(', ')}.
                  Check folder access permissions.
                </p>
              )}
              <WorkspaceCreatePanel key={'create:' + folderPath}
                directories={folderDirectories} unavailable={unavailableProjectFolders}
                busy={!isTauri() || busy || compilerBusy || compilerSelecting || compilerScanning}
                onCreate={createExplorerItem} />
              <ProjectExplorer key={folderPath} files={folderEntries} directories={folderDirectories}
                projectRoots={projectRoots} selectedProjectDirectory={projectDirectory}
                onSelectProject={chooseProjectTarget} documents={documents} activeId={activeId}
                busy={busy || compilerBusy || compilerSelecting}
                onOpen={path => void openFolderFile(path)} />
            </section>
          ) : (
            <div className="sidebar-note">Choose a folder to browse its .srp files.</div>
          )}
          <section className="sidebar-section open-editors">
            <div className="sidebar-heading">OPEN EDITORS</div>
            {documents.map((document) => (
              <button
                className={'file-row' + (document.id === activeId ? ' selected' : '')}
                key={document.id}
                aria-current={document.id === activeId ? 'true' : undefined}
                onClick={() => dispatch({ type: 'activate', id: document.id })}
                title={document.path || document.name}
              >
                <span aria-hidden="true" className="file-glyph">S</span>
                <span className="file-name">{documentLabels.get(document.id) ?? document.name}</span>
                {autoSaveReview.current.isHeld(document) && (
                  <span className="review-indicator" title="Review or Save these replacements; further editing resumes Auto Save">
                    Review
                  </span>
                )}
                {isDirty(document) && <span aria-label="unsaved changes">●</span>}
              </button>
            ))}
            {!documents.length && <p className="sidebar-note">No files open.</p>}
          </section>
          <OpenEditorManager documents={documents} activeId={activeId}
            busy={busy || compilerBusy || compilerSelecting || compilerScanning}
            onActivate={activateManagedTab} onClose={closeSelectedCleanTabs} />
          <section className="sidebar-section" aria-label="Scarp declaration outline">
            <div className="sidebar-heading">DECLARATION OUTLINE</div>
            <button type="button" className="file-row" disabled={!active}
              onClick={() => showPalette('symbols')} title="Go to Declaration (Ctrl+Shift+O)">
              <span className="file-name">Find declaration…</span>
            </button>
            {declarationOutline.map((symbol) => (
              <button type="button" className="file-row outline-row"
                key={symbol.line + ':' + symbol.kind + ':' + symbol.name}
                onClick={() => jumpToDeclaration(symbol)}
                title={'Go to ' + symbol.kind + ' ' + symbol.name + ' at line ' + symbol.line}>
                <span className="file-glyph" aria-hidden="true">
                  {symbol.kind === 'function' ? 'ƒ' : symbol.kind === 'record' ? '▣' : '◇'}
                </span>
                <span className="file-name">{symbol.name}</span>
                <span className="outline-line">:{symbol.line}</span>
              </button>
            ))}
            {!declarationOutline.length &&
              <p className="sidebar-note">No function, record or variant declarations in this file.</p>}
            {declarationOutline.length >= 500 &&
              <p className="sidebar-note" role="status">Declaration outline limited to 500 entries.</p>}
          </section>
          <SourceInsightsPanel document={active} onNavigate={jumpToSourceInsight} />
          <WorkingChangesPanel document={active} onNavigate={jumpToSourceInsight} />
          <SourceImportsPanel documents={documents} listed={folderEntries}
            activeId={activeId} busy={busy || compilerBusy || compilerSelecting}
            onOpen={path => void openFolderFile(path)} />
          <SourceBookmarksPanel documents={documents} bookmarks={bookmarks}
            activeId={activeId} cursor={cursor}
            busy={busy || compilerBusy || compilerSelecting}
            onAdd={addCurrentBookmark}
            onRemove={id => setBookmarks(previous => removeSourceBookmark(previous, id))}
            onNavigate={jumpToBookmark} />
          <WorkspaceInsightsPanel documents={documents} listed={folderEntries}
            roots={projectRoots} activeId={activeId}
            busy={busy || compilerBusy || compilerSelecting}
            onActivate={id => dispatch({ type: 'activate', id })} />
          <CodeReferencesPanel documents={documents} activeId={activeId}
            cursor={cursor} busy={busy || compilerBusy || compilerSelecting}
            onNavigate={jumpToSourceInsight} />
          <WorkspaceTaskBoard documents={documents} activeId={activeId}
            busy={busy || compilerBusy || compilerSelecting}
            onNavigate={jumpToSourceInsight} />
        </aside>

        {explorerVisible && <WorkspaceSplitter dimension="explorerWidth" value={workspaceLayout.explorerWidth}
          available={workspaceDimensions.width} controls="scarp-explorer"
          onChange={size => updateWorkspaceDimension('explorerWidth', size)}
          onReset={() => updateWorkspaceDimension('explorerWidth', DEFAULT_WORKSPACE_LAYOUT.explorerWidth)} />}
        <main className="workspace">
          <div className="tabs" role="tablist" aria-label="Open source files">
            {documents.map((document) => (
              <div
                role="tab"
                ref={document.id === activeId ? activeTabElement : undefined}
                id={'studio-tab-' + document.id}
                aria-selected={document.id === activeId}
                className={'tab' + (document.id === activeId ? ' active' : '')}
                key={document.id}
                onClick={() => dispatch({ type: 'activate', id: document.id })}
                onKeyDown={(event) => {
                  // Close buttons own their keyboard events; never interpret
                  // those as tab selection or arrow-navigation requests.
                  if (event.target !== event.currentTarget) return;
                  const ids = documents.map((item) => item.id);
                  const next = keyboardTabTarget(ids, document.id, event.key);
                  if (next !== null) {
                    event.preventDefault();
                    dispatch({ type: 'activate', id: next });
                    const position = ids.indexOf(next);
                    event.currentTarget.parentElement
                      ?.querySelectorAll<HTMLElement>('[role="tab"]')
                      .item(position)?.focus();
                  } else if (event.key === 'Enter' || event.key === ' ') {
                    event.preventDefault();
                    dispatch({ type: 'activate', id: document.id });
                  }
                }}
                tabIndex={document.id === activeId ? 0 : -1}
                aria-controls="scarp-editor-panel"
                title={document.path || document.name}
              >
                <span>{documentLabels.get(document.id) ?? document.name}</span>
                {autoSaveReview.current.isHeld(document) && (
                  <span className="review-indicator" aria-label="Manual Save required after Replace All"
                    title="Replace All changes are held from Auto Save until manual Save, Undo or further editing">
                    Review
                  </span>
                )}
                {isDirty(document) && <span className="dirty-indicator" aria-label="unsaved changes">●</span>}
                <button
                  className="tab-close"
                  onClick={(event) => { event.stopPropagation(); void closeFile(document.id); }}
                  onKeyDown={(event) => { event.stopPropagation(); }}
                  aria-label={'Close ' + (documentLabels.get(document.id) ?? document.name)}
                  title={'Close ' + (documentLabels.get(document.id) ?? document.name)}
                >×</button>
              </div>
            ))}
          </div>
          {searchOpen && (
            <section id="open-file-search" className="open-file-search" aria-label="Find in open Scarp files">
              <div className="open-file-search-toolbar">
                <label htmlFor="open-file-query">Find in open files</label>
                <input
                  id="open-file-query"
                  ref={searchInput}
                  type="search"
                  maxLength={121}
                  value={searchQuery}
                  placeholder="Search open .srp documents"
                  onChange={(event) => { invalidateProjectSearch(); setSearchQuery(event.target.value); }}
                />
                <label className="search-option">
                  <input
                    type="checkbox"
                    checked={searchCaseSensitive}
                    onChange={(event) => { invalidateProjectSearch(); setSearchCaseSensitive(event.target.checked); }}
                  />
                  Match case
                </label>
                <label className="search-option">
                  <input
                    type="checkbox"
                    checked={searchWholeWord}
                    onChange={(event) => { invalidateProjectSearch(); setSearchWholeWord(event.target.checked); }}
                  />
                  Whole word
                </label>
                <button type="button" onClick={() => void searchWorkspaceOrProject('workspace')}
                  disabled={!isTauri() || !folderPath || !searchQuery || busy ||
                    compilerBusy || compilerSelecting || compilerScanning}
                  title="Read-only search of up to 24 already-listed workspace sources">
                  Search Workspace
                </button>
                <button type="button" onClick={() => void searchWorkspaceOrProject('project')}
                  disabled={!isTauri() || !selectedProjectHasManifest || !searchQuery || busy ||
                    compilerBusy || compilerSelecting || compilerScanning}
                  title="Search sources owned by the selected manifest, excluding discovered nested projects">
                  Search Selected Project
                </button>
                <button type="button" onClick={() => {
                  invalidateProjectSearch();
                  setSearchOpen(false);
                }} aria-label="Close open-file search">Close</button>
              </div>
              <div className="open-file-search-toolbar" aria-label="Literal replacement in open files">
                <label htmlFor="open-file-replacement">Replace with</label>
                <input id="open-file-replacement" type="text" maxLength={256}
                  value={replaceText} placeholder="Literal text; empty deletes matches"
                  onChange={(event) => setReplaceText(event.target.value)} />
                <button type="button" onClick={previewOpenFileReplacement}
                  disabled={!searchQuery || Boolean(openFileMatches.error) ||
                    openFileMatches.truncated || !openFileMatches.hits.length || busy}
                  title="Preview replacements in open buffers only; no disk writes">
                  Preview Replace
                </button>
              </div>
              <div className="search-status" role="status" aria-live="polite">
                {openFileMatches.error ||
                  (searchQuery
                    ? `${openFileMatches.hits.length} matches in open files`
                    : 'Search only already-open Scarp files. No files are read from disk.')}
                {openFileMatches.truncated &&
                  ` · Search budget reached; results may be incomplete. ${openFileMatches.skippedDocuments} buffers not fully searched.`}
              </div>
              {canUndoReplacement && (
                <div className="replace-preview-actions" aria-label="Undo last confirmed replacement">
                  <button type="button" onClick={undoLastOpenFileReplace}
                    disabled={busy || compilerBusy || compilerSelecting}
                    title="Revert the last batch in memory, only if no open source changed since replacement">
                    Undo Last Replace All
                  </button>
                  <span className="search-status">Undo is available until any open buffer changes or is saved.</span>
                </div>
              )}
              {replacePreview && (
                <section className="replace-preview" aria-label="Preview open-buffer replacements">
                  <strong>{replacePreview.totalReplacements} change(s) in {replacePreview.changes.length} open file(s)</strong>
                  <p>Review before confirming. Only editor buffers change; files on disk are not saved automatically.</p>
                  <div className="replace-preview-list" role="list">
                    {replacePreview.changes.map((change) => (
                      <div className="replace-preview-item" role="listitem" key={change.id}>
                        <strong>{change.documentName} · {change.matchCount} match(es)</strong>
                        <div className="replace-preview-diff"><del>{change.previewBefore}</del></div>
                        <div className="replace-preview-diff"><ins>{change.previewAfter}</ins></div>
                      </div>
                    ))}
                  </div>
                  <div className="replace-preview-actions">
                    <button type="button" onClick={() => void confirmOpenFileReplacement()}
                      disabled={!isTauri() || busy || compilerBusy || compilerSelecting}
                      title="Ask for confirmation, then modify only unchanged open buffers">
                      Confirm Replace in Open Files
                    </button>
                    <button type="button" onClick={() => setReplacePreview(null)}>Cancel Preview</button>
                  </div>
                </section>
              )}
              {searchQuery && !openFileMatches.error && (
                <div className="search-results" role="list" aria-label="Matches in open Scarp files">
                  {openFileMatches.hits.map((match) => (
                    <div role="listitem" key={match.documentId + ':' + match.offset}>
                      <button
                        className="search-result-row"
                        type="button"
                        onClick={() => goToSearchMatch(match)}
                        title={match.documentName + ' at line ' + match.line}
                      >
                        <span className="search-result-location">
                          {match.documentName} · {match.line}:{match.column}
                        </span>
                        <span className="search-result-preview">{match.preview}</span>
                      </button>
                    </div>
                  ))}
                  {!openFileMatches.hits.length && (
                    <p className="sidebar-note">No matches in open files.</p>
                  )}
                </div>
              )}
              {projectSearchResult && projectSearchResult.query === searchQuery &&
                projectSearchResult.selection === selectedFolderRef.current && (
                <section className="project-search-results" aria-label="Read-only Scarp search results">
                  <div className="search-status" role="status">
                    {projectSearchResult.label} (read-only): {projectSearchResult.result.hits.length} match(es) ·
                    {' '}{projectSearchResult.result.searchedFiles} / {projectSearchResult.result.totalListedFiles} listed .srp files fully searched
                    {projectSearchResult.result.truncated && (
                      <strong> · Incomplete ({projectSearchResult.result.skippedFiles} not fully searched).</strong>
                    )}
                    {projectSearchResult.incompleteListing && (
                      <strong> · Explorer coverage is incomplete; unlisted sources were not searched.</strong>
                    )}
                    {' '}No files changed.
                  </div>
                  <div className="search-results" role="list" aria-label="Matches in the searched Scarp sources">
                    {projectSearchResult.result.hits.map((hit) => (
                      <div role="listitem"
                        key={hit.path + ':' + hit.match.offset + ':' + hit.match.sourceRevision}>
                        <button className="search-result-row" type="button"
                          onClick={() => void goToProjectSearchHit(hit, projectSearchResult.selection)}
                          title={hit.name + ' at ' + hit.match.line + ':' + hit.match.column}>
                          <span className="search-result-location">
                            {hit.name} · {hit.match.line}:{hit.match.column}
                            {hit.fromOpenTab && ' · open buffer'}
                          </span>
                          <span className="search-result-preview">{hit.match.preview}</span>
                        </button>
                      </div>
                    ))}
                    {!projectSearchResult.result.hits.length && (
                      <p className="sidebar-note">No matches among the searched sources.</p>
                    )}
                  </div>
                </section>
              )}
            </section>
          )}
          {diskReview && isCurrentDiskReview(diskReview.snapshot, active) && (
            <section className="disk-review" aria-label="Read-only disk comparison">
              <div className="disk-review-heading">
                <strong>COMPARE WITH DISK · READ-ONLY</strong>
                <button type="button" onClick={() => setDiskReview(null)}
                  aria-label="Dismiss disk comparison">Dismiss</button>
              </div>
              <p role="status" className="disk-review-summary">
                {diskReview.report.status === 'unchanged'
                  ? 'The disk file still matches its last loaded/saved source snapshot.'
                  : diskReview.report.status === 'disk-matches-editor'
                    ? 'The disk matches your current buffer, but differs from the last loaded/saved snapshot. Studio still treats that as an external change.'
                    : diskReview.report.status === 'external-change'
                      ? 'This file changed outside Studio. Reload to inspect the new disk version.'
                      : 'Conflict: both your unsaved editor content and the disk file differ from the last saved snapshot. Use Save As with a different filename to preserve your edits before Reload.'}
                {' '}Disk size: {diskReview.report.diskBytes} UTF-8 bytes.
                {' '}This is a limited excerpt, not an automatic merge or overwrite approval.
              </p>
              {diskReview.report.externalLine !== null && (
                <p className="disk-review-location">External difference near saved source line {diskReview.report.externalLine}.</p>
              )}
              {diskReview.report.editorLine !== null && (
                <p className="disk-review-location">Editor/disk difference near editor line {diskReview.report.editorLine}.</p>
              )}
              <div className="disk-review-excerpts">
                {diskReview.report.savedExcerpt !== null && (
                  <div><strong>Last saved snapshot</strong><pre>{diskReview.report.savedExcerpt}</pre></div>
                )}
                {diskReview.report.editorExcerpt !== null && (
                  <div><strong>Current editor buffer</strong><pre>{diskReview.report.editorExcerpt}</pre></div>
                )}
                {diskReview.report.diskExcerpt !== null && (
                  <div><strong>Current disk snapshot</strong><pre>{diskReview.report.diskExcerpt}</pre></div>
                )}
              </div>
              <p className="disk-review-hint">No file was written. Reload rereads disk independently and asks before discarding dirty edits; Save As uses the normal guarded destination picker. Disk files may change again after this comparison.</p>
            </section>
          )}
          {error && (
            <div className="error-banner" role="alert">
              <span>{error}</span>
              <button onClick={() => setError(null)} aria-label="Dismiss error">×</button>
            </div>
          )}
          <div className="editor-output-region" ref={editorOutputRegion}>
          {active && !focusMode && <SourceBreadcrumbs key={active.id} document={active}
            line={cursor.line} column={cursor.column} busy={busy || compilerBusy || compilerSelecting || compilerScanning}
            onNavigate={jumpToSourceInsight} />}
          <div id="scarp-editor-panel" className="editor-panel" role="tabpanel"
            aria-labelledby={active ? 'studio-tab-' + active.id : undefined}
            aria-label={active ? undefined : 'Scarp source editor'}>
            {active ? (
              <Editor
                key={active.id}
                path={active.path || active.id + '.srp'}
                language="scarp"
                theme={resolvedAppearance.monacoTheme}
                value={active.content}
                onChange={(content) => {
                  const nextContent = content ?? '';
                  const pending = pendingSearchLocation.current;
                  // Monaco may initialize a newly selected tab before its onMount.
                  // Keep the pending jump unless the destination text really changed.
                  if (pending?.documentId === active.id &&
                      pending.sourceContent !== nextContent) {
                    pendingSearchLocation.current = null;
                  }
                  dispatch({ type: 'edit', id: active.id, content: nextContent });
                }}
                onMount={(editor, monaco) => {
                  mountedMonaco.current = monaco;
                  editorHandle.current = editor;
                  mountedEditor.current = editor;
                  mountedEditorDocumentId.current = active.id;
                  editor.onDidChangeCursorPosition((event) => {
                    setCursor({ line: event.position.lineNumber, column: event.position.column });
                  });
                  const pendingDiagnostic = pendingProblem.current;
                  if (pendingDiagnostic) {
                    pendingProblem.current = null;
                    const target = currentDiagnosticTarget(diagnostic, compilerOutputSource, liveEditor.current.documents);
                    if (target && !outputFreshnessWarning && sameDiagnosticTarget(target, pendingDiagnostic) &&
                        target.snapshot.documentId === active.id && liveEditor.current.activeId === active.id &&
                        editor.getModel()?.getValue() === target.snapshot.content) {
                      editor.setPosition(target);
                      editor.revealPositionInCenter(target);
                      editor.focus();
                    }
                  }
                  const insightJump = pendingInsightJump.current;
                  if (insightJump && insightJump.documentId === active.id) {
                    pendingInsightJump.current = null;
                    const fresh = liveEditor.current.documents.find(doc => doc.id === active.id);
                    if (fresh && fresh.revision === insightJump.revision &&
                        fresh.content === insightJump.source &&
                        editor.getModel()?.getValue() === fresh.content) {
                      const position = {
                        lineNumber: insightJump.line,
                        column: insightJump.column,
                      };
                      editor.setPosition(position);
                      editor.revealPositionInCenter(position);
                      editor.focus();
                    }
                  }
                  const pending = pendingSearchLocation.current;
                  if (pending && pending.documentId === active.id) {
                    const current = liveEditor.current.documents.find(
                      (item) => item.id === pending.documentId,
                    );
                    if (isCurrentSearchHit(current, pending)) {
                      revealSearchLocation(editor, pending);
                    }
                    pendingSearchLocation.current = null;
                  }
                }}
                loading={<div className="empty-state">Loading Scarp editor…</div>}
                options={{
                  ...reducedMotionEditorOptions(resolvedAppearance),
                  automaticLayout: true, fontSize: editorPreferences.fontSize, fontFamily: 'Consolas, monospace',
                  minimap: { enabled: editorPreferences.minimap }, scrollBeyondLastLine: false,
                  renderWhitespace: editorPreferences.showWhitespace ? 'all' : 'none',
                  tabSize: editorPreferences.tabSize, wordWrap: editorPreferences.wordWrap ? 'on' : 'off', detectIndentation: false,
                }}
              />
            ) : (
              <section className="empty-state welcome-screen" aria-label="Start working in Scarp Studio">
                <div className="welcome-content">
                  <div className="empty-mark" aria-hidden="true">S</div>
                  <h1>Welcome to Scarp Studio</h1>
                  <p>A local-first workspace for Scarp source code.</p>
                  <div className="welcome-actions" role="group" aria-label="Start editing">
                    <button type="button" onClick={newFile}><strong>New Scarp file</strong><kbd>Ctrl+N</kbd></button>
                    <button type="button" onClick={() => void openFile()}><strong>Open source</strong><kbd>Ctrl+O</kbd></button>
                    <button type="button" onClick={() => void openFolder()}><strong>Open project folder</strong><span>Explorer</span></button>
                    <button type="button" onClick={showStarterTemplates}><strong>Browse starter examples</strong><span>Scarp templates</span></button>
                  </div>
                  <div className="welcome-compiler">
                    <strong>Compiler setup</strong>
                    <span>{compilerPath ? 'Compiler approved for this session.' : automaticCompiler
                      ? 'A compiler was detected. Approve its exact path before running.'
                      : 'Install the separate official Scarp compiler to run saved .srp files.'}</span>
                    <button type="button" onClick={showCompilerSetup}>Open compiler setup</button>
                  </div>
                  <p className="welcome-footnote">Source is never executed automatically. Save your work before Run or Verify.</p>
                </div>
              </section>
            )}
          </div>
          {outputPanelMode === 'normal' && <WorkspaceSplitter dimension="outputHeight" value={workspaceLayout.outputHeight}
            available={workspaceDimensions.height} controls="scarp-output-panel"
            onChange={size => updateWorkspaceDimension('outputHeight', size)}
            onReset={() => updateWorkspaceDimension('outputHeight', DEFAULT_WORKSPACE_LAYOUT.outputHeight)} />}
          <section id="scarp-output-panel" className={'compiler-panel output-' + outputPanelMode}
            style={outputPanelMode === 'normal' ? { flexBasis: clampLayoutSize(workspaceLayout.outputHeight, 'outputHeight', workspaceDimensions.height) } : undefined}
            aria-label="Scarp compiler output">
            <div className="compiler-heading">
              <div className="compiler-title">
                <strong>SCARP OUTPUT</strong>
                <span className="compiler-state" role="status">{compilerBusy ? 'Running…' : compilerSelecting ? 'Checking compiler…' : compilerPath ? 'Ready' : 'Setup needed'}</span>
              </div>
              <div className="compiler-actions">
                <button onClick={() => void runCompiler('exec')}
                  disabled={runBlock !== null}
                  className="compiler-run-primary"
                  aria-describedby={runHint ? 'compiler-action-guidance' : undefined}
                  title={runHint ?? 'Execute the saved Scarp source using the official compiler (F5)'}>▶ Run</button>
                <button onClick={() => void runCompiler('verify')}
                  disabled={verifyBlock !== null}
                  aria-describedby={verifyHint ? 'compiler-action-guidance' : undefined}
                  title={verifyHint ?? 'Statically verify saved Scarp source without runtime execution'}>Verify</button>
                <button onClick={() => void stopCompiler()} disabled={!compilerBusy && !compilerSelecting}
                  title="Stop a running Scarp process or compiler capability probe">Stop</button>
                <button type="button"
                  aria-expanded={compilerControlsOpen && outputPanelMode !== 'collapsed'} aria-controls="compiler-controls"
                  onClick={() => {
                    if (outputPanelMode === 'collapsed') {
                      showCompilerSetup();
                    } else setCompilerControlsOpen(open => !open);
                  }}>Setup &amp; Input</button>
                <button type="button" disabled={outputPanelMode === 'collapsed'}
                  aria-pressed={outputPanelMode === 'expanded'}
                  onClick={() => setOutputPanelMode(current => nextOutputPanelMode(current, 'expand'))}
                  title="Toggle expanded output panel">{outputPanelMode === 'expanded' ? 'Restore size' : 'Expand'}</button>
                <button type="button" ref={outputToggle} aria-expanded={outputPanelMode !== 'collapsed'}
                  aria-controls="compiler-panel-body" onClick={toggleOutputPanel}
                  title="Toggle output panel (Ctrl+J)">{outputPanelMode === 'collapsed' ? 'Show output' : 'Hide output'}</button>
              </div>
            </div>
            <div id="compiler-action-guidance" className="compiler-action-guidance">
              {runHint ? <span>{runHint}{runBlock === 'invalid-input' && verifyBlock === null ? ' Verify remains available.' : ''}</span>
                : <span>{compilerPath ? 'Saved source ready. Run executes; Verify checks without execution.'
                  : 'Saved source ready. First Run or Verify requires explicit compiler approval.'}</span>}
              {runBlock === 'invalid-input' && <button type="button" onClick={showCompilerSetup}>Review input</button>}
            </div>
            <div id="compiler-panel-body" className="compiler-panel-body" hidden={outputPanelMode === 'collapsed'}>
            <div id="compiler-controls" className="compiler-controls" hidden={!compilerControlsOpen}>
            <div className="compiler-setup-actions compiler-actions">
                <button type="button" onClick={() => void rescanCompilers()}
                  disabled={!isTauri() || compilerBusy || compilerSelecting || compilerScanning || busy}
                  title="Scan PATH, standard installed locations and extracted Scarp Downloads folders without executing software">
                  {compilerScanning ? 'Scanning…' : 'Scan Compiler'}
                </button>
                <button type="button" onClick={() => void downloadCompiler()}
                  disabled={!isTauri() || compilerBusy || compilerSelecting || compilerScanning || busy}
                  title="Open the official Scarp alpha.20 ZIP. Verify its published SHA-256 before trusting the extracted executable.">Download Compiler</button>
                <button onClick={() => void selectCompiler()} disabled={!isTauri() || compilerBusy || compilerSelecting || compilerScanning}
                  title="Optional: manually choose a trusted Scarp executable if automatic discovery missed it">
                  {compilerSelecting ? 'Checking Compiler…' : compilerPath ? 'Change Compiler' : 'Choose Manually'}
                </button>
            </div>
            <div className="compiler-meta">
              {compilerInfo || (compilerPath
                ? 'Compiler configured; version checked on the next Run/Verify.'
                : automaticCompiler
                  ? 'Detected (not yet trusted): ' + automaticCompiler
                  : 'No compiler detected. Download the official ZIP, extract it, then click Scan Compiler.')}
              {automaticCompiler && !compilerPath && (
                <div className="compiler-location-approval">
                  <span>Is your Scarp compiler at <code>{automaticCompiler}</code>?</span>
                  <button type="button" onClick={() => void confirmDetectedCompiler()}
                    disabled={compilerSelecting || compilerScanning || compilerBusy}>
                    Yes, confirm this location
                  </button>
                </div>
              )}
              {detectedCompilers.length > 1 && !compilerPath && (
                <label className="compiler-candidate-select">Detected candidate:
                  <select aria-label="Detected compiler to trust and use on Run"
                    value={automaticCompiler ?? ''}
                    onChange={(event) => setPreferredDetectedCompiler(event.target.value)}>
                    {detectedCompilers.map((candidate) =>
                      <option key={candidate} value={candidate}>{candidate}</option>)}
                  </select>
                </label>
              )}
            </div>
            <div className="project-actions" aria-label="Selected Scarp project commands">
              <span>PROJECT</span>
              {folderPath && <label htmlFor="studio-project-root" className="project-target-label">Project target</label>}
              {folderPath && <select id="studio-project-root" className="project-target-select" aria-label="Choose Scarp project root"
                value={projectDirectory}
                disabled={busy || compilerBusy || compilerSelecting || !isTauri()}
                title="Choose a manifest-bearing nested project for Info, Verify, Run and Tests"
                onChange={event => chooseProjectTarget(event.target.value)}>
                <option value="">Workspace root{projectRoots.some(root => root.directory === '') ? ' (manifest)' : ' (no manifest detected)'}</option>
                {projectRoots.filter(root => root.directory !== '').map(root =>
                  <option key={root.directory} value={root.directory}>{root.directory}/</option>)}
              </select>}
              {activeSourceHasOtherProject && <button type="button"
                className="project-target-from-source"
                disabled={!isTauri() || busy || compilerBusy || compilerSelecting}
                title={'Target the discovered project containing the active ' +
                  (active?.name ?? 'Scarp source') + ' file; does not execute code'}
                onClick={() => {
                  if (activeSourceProjectDirectory !== null) {
                    chooseProjectTarget(activeSourceProjectDirectory);
                  }
                }}>
                Use Active File's Project
              </button>}
              <button type="button" onClick={() => void runProjectAction('info')}
                disabled={!isTauri() || compilerBusy || compilerSelecting || busy || !compilerPath || !selectedProjectHasManifest || !selectedProjectPath}
                title="Inspect the chosen project's manifest and entrypoint">Info</button>
              <button type="button" onClick={() => void runProjectAction('verify')}
                disabled={!isTauri() || compilerBusy || compilerSelecting || busy || !compilerPath || !selectedProjectHasManifest || !selectedProjectPath ||
                  dirtySelectedProjectSources.length > 0}
                title="Verify the chosen Scarp project without executing code; save edited project sources first">Verify Project</button>
              <button type="button" onClick={() => void runProjectAction('run')}
                disabled={!isTauri() || compilerBusy || compilerSelecting || busy || !compilerPath || !selectedProjectHasManifest || !selectedProjectPath ||
                  dirtySelectedProjectSources.length > 0 || stdinValidationError !== null}
                title={stdinValidationError ?? 'Execute the project entrypoint with preloaded input; save modified files in this project first'}>Run Project</button>
              <button type="button" onClick={() => void runProjectAction('list-tests')}
                disabled={!isTauri() || compilerBusy || compilerSelecting || busy || !compilerPath || !selectedProjectHasManifest || !selectedProjectPath ||
                  dirtySelectedProjectSources.length > 0}
                title="List saved project tests without executing them; save edited project sources first">List Tests</button>
              <button type="button" onClick={() => void runProjectAction('run-tests')}
                disabled={!isTauri() || compilerBusy || compilerSelecting || busy || !compilerPath || !selectedProjectHasManifest || !selectedProjectPath ||
                  dirtySelectedProjectSources.length > 0}
                title="Explicitly execute saved project tests; save edited project sources first">Run Tests</button>
              <span>{selectedProjectPath ? fileName(selectedProjectPath) : 'Choose a Scarp project folder'}</span>
              {folderPath && !selectedProjectHasManifest && (
                <span className="project-dirty-warning" role="status">
                  {manifestDiscoveryComplete
                    ? 'No Scarp project manifest detected at this target. Choose a manifest-bearing folder or refresh after creating one.'
                    : 'Project discovery was incomplete. Choose a discovered Project target explicitly or open the intended project folder directly.'}
                </span>
              )}
              {dirtySelectedProjectSources.length > 0 && (
                <span className="project-dirty-warning" role="status">
                  Save {dirtySelectedProjectSources.length} modified project source(s) before
                  Verify, Run, List Tests or Run Tests. Project Info stays available.
                </span>
              )}
            </div>
            <div className="compiler-stdin">
              <label htmlFor="scarp-stdin">Program input (Run / Run Project; preloaded UTF-8 lines)</label>
              <label className="compiler-input-mode">
                <input type="checkbox" checked={preferPreloadedInput} disabled={compilerBusy}
                  onChange={(event) => {
                    inputRevision.current++;
                    setPreferPreloadedInput(event.target.checked);
                  }} />
                Use preloaded input for single-file Run
              </label>
              <label className="compiler-input-mode">
                <input type="checkbox" checked={promptInputMode} disabled={compilerBusy}
                  onChange={(event) => {
                    inputRevision.current++;
                    setPromptInputMode(event.target.checked);
                  }} />
                Enable alpha.10 prompt functions (input/ask)
              </label>
              <div className="compiler-meta">
                With a supported compiler, single-file Run defaults to live input when no replies are preloaded.
                Run Project uses preloaded input. For batch mode, enter all replies before Run; its output appears after completion.
              </div>
              <textarea
                id="scarp-stdin"
                value={stdinText}
                aria-invalid={stdinValidationError !== null}
                onChange={(event) => {
                  inputRevision.current++;
                  setStdinText(event.target.value);
                }}
                disabled={compilerBusy}
                maxLength={MAX_INPUT_BYTES}
                rows={2}
                spellCheck={false}
                aria-describedby="scarp-stdin-help"
                placeholder="Optional UTF-8 input for read_line()"
              />
              <div id="scarp-stdin-help" className="compiler-meta">
                {stdinInspection.bytes} / {MAX_INPUT_BYTES} UTF-8 bytes ·
                {' '}{stdinInspection.lines} / {MAX_INPUT_LINES} supplied lines ·
                Max 4096 bytes per line. Input is not saved;
                avoid entering passwords or secrets.
                {stdinValidationError && (
                  <div role="status"><strong>{stdinValidationError}</strong> — edit Program Input before Run.</div>
                )}
              </div>
            </div>
            </div>
            <div className="results-view-switch" role="group" aria-label="Compiler result view">
              <button type="button" aria-pressed={resultsView === 'output'} onClick={() => setResultsView('output')}>Output</button>
              <button type="button" ref={problemsTab} aria-pressed={resultsView === 'problems'} onClick={showProblems} title="Show Problems (Ctrl+Shift+M)">Problems ({problems.length})</button>
            </div>
            {liveView && <section className="compiler-stdin compiler-live-input" aria-label="Live program input">
              <div className="compiler-meta" role="status">{liveView.stopping ? 'Stopping Scarp…'
                : liveView.inputClosed ? 'Program input is closed.'
                : !liveView.ready ? 'Starting Scarp…' : 'Running. Program input is available.'}</div>
              {!liveView.inputClosed && <label htmlFor="scarp-live-reply">Reply to running program</label>}
              {!liveView.inputClosed && <textarea id="scarp-live-reply" rows={2}
                value={liveReply} maxLength={MAX_INPUT_BYTES} spellCheck={false}
                aria-describedby="scarp-live-reply-help"
                disabled={!liveView.ready} readOnly={liveView.sending || liveView.stopping}
                onChange={event => { setLiveReply(event.target.value); setLiveInputError(null); }}
                onKeyDown={event => {
                  if (event.key !== 'Enter' || event.shiftKey || event.ctrlKey || event.metaKey ||
                      event.altKey || event.nativeEvent.isComposing) return;
                  event.preventDefault();
                  void sendLiveReply();
                }} />}
              {!liveView.inputClosed && <div id="scarp-live-reply-help" className="compiler-meta">
                Enter sends. Shift+Enter adds a line. Empty Send supplies a blank reply.
                Lines queue separately. Do not enter secrets.
              </div>}
              <div className="compiler-live-controls">
                {!liveView.inputClosed && <>
                  <button type="button" onClick={() => void sendLiveReply()}
                    aria-disabled={!liveView.ready || liveView.sending || liveView.stopping}>Send</button>
                  <button type="button" onClick={() => void closeLiveInput()}
                    aria-disabled={!liveView.ready || liveView.sending || liveView.stopping || liveReply !== ''}
                    title="Send end-of-input after queued replies. Clear or send any draft first.">Close input</button>
                </>}
                <button type="button" onClick={() => void stopCompiler()} disabled={liveView.stopping}>Stop</button>
              </div>
              {liveInputError && <div role="status" className="compiler-meta"><strong>{liveInputError}</strong></div>}
            </section>}
            <div className="compiler-results" tabIndex={0} aria-label="Compiler results and diagnostics">
            {resultsView === 'problems' ? <ProblemsPanel problems={problems} stale={Boolean(outputFreshnessWarning)}
              busy={busy || compilerBusy || compilerSelecting} onNavigate={navigateProblem} onShowOutput={() => setResultsView('output')} /> : <>

            {projectTestResult && isSelectedProjectTestReport(projectTestResult.folder, selectedProjectPath) && (
              <section className="project-test-report" aria-label="Scarp project test results">
                <div className="project-test-heading">
                  <strong>{projectTestResult.report.mode === 'list' ? 'DISCOVERED TESTS' : 'PROJECT TEST RESULTS'}</strong>
                  <span>{projectTestResult.report.discovered} total ·
                    {projectTestResult.report.passed} passed ·
                    {projectTestResult.report.failed} failed</span>
                  <button type="button" onClick={() => setProjectTestResult(null)}
                    title="Hide the structured project test summary">Hide</button>
                </div>
                <ul className="project-test-list">
                  {projectTestResult.report.tests.map((test) => (
                    <li key={test.path} className={'project-test-' + test.status}>
                      <strong>{test.status === 'passed' ? 'PASS' :
                        test.status === 'failed' ? 'FAIL' : 'TEST'}</strong>
                      <span>{test.path}</span>
                      <button type="button" className="project-test-open"
                        disabled={busy || compilerBusy || compilerSelecting ||
                          !resolveListedTestSource(
                            test.path, projectTestResult.folder, selectedFolderRef.current,
                          )}
                        onClick={() => openProjectTestSource(test.path, projectTestResult.folder)}
                        title="Open only if this test is in the current Scarp Explorer listing">
                        Open Source
                      </button>
                      {test.message && (
                        <div className="project-test-error">
                          <strong>{test.code || test.phase || 'Scarp test failure'}</strong>
                          {' — ' + test.message}
                          {test.help && <div>{test.help}</div>}
                        </div>
                      )}
                    </li>
                  ))}
                  {!projectTestResult.report.tests.length &&
                    <li>No project tests were discovered.</li>}
                </ul>
              </section>
            )}
            {diagnostic && (
              <div className="compiler-diagnostic" role="status">
                <strong>{diagnostic.code || 'Scarp Verify error'}</strong>
                <span>{diagnostic.message}</span>
                {navigableDiagnostic && (
                  <button type="button" disabled={busy || compilerBusy || compilerSelecting} onClick={revealDiagnostic}
                    title="Navigate to this compiler error in the unchanged saved Scarp source (F8)">
                    Go to line {diagnostic.line}, column {diagnostic.column} (F8)
                  </button>
                )}
                {diagnostic.help && <span className="compiler-diagnostic-help">{diagnostic.help}</span>}
              </div>
            )}
            <pre className="compiler-output" role="log" aria-live="polite">{outputFreshnessWarning
                    ? outputFreshnessWarning + '\n\n' + compilerOutput : compilerOutput}</pre>
            </>}
            </div>
            </div>
          </section>
          </div>
        </main>
      </div>
      {paletteMode !== null && (
        <div
          className="nav-overlay"
          onMouseDown={(event) => { if (event.target === event.currentTarget) hidePalette(); }}
        >
          <section className="nav-dialog" role="dialog" aria-modal="true"
            onKeyDown={(event) => {
              if (event.key !== 'Tab' || event.ctrlKey || event.metaKey || event.altKey) return;
              // The input owns listbox selection; only input and Close are
              // in the modal tab order. Keep focus inside until dismissal.
              event.preventDefault();
              if (document.activeElement === paletteDismiss.current) paletteInput.current?.focus();
              else paletteDismiss.current?.focus();
            }}
            aria-label={paletteMode === 'files' ? 'Quick Open Scarp tabs and project sources' : paletteMode === 'commands' ? 'Scarp Studio commands' : paletteMode === 'symbols' ? 'Go to Scarp declaration' : 'Go to line'}>
            <div className="nav-query-row">
              <span aria-hidden="true">{paletteMode === 'files' ? '▤' : paletteMode === 'commands' ? '⌘' : paletteMode === 'symbols' ? 'ƒ' : ':'}</span>
              <input
                ref={paletteInput}
                role={paletteMode === 'line' ? undefined : 'combobox'}
                aria-autocomplete={paletteMode === 'line' ? undefined : 'list'}
                aria-expanded={paletteMode === 'line' ? undefined : true}
                aria-controls={paletteMode === 'line' ? undefined : 'studio-navigation-results'}
                aria-activedescendant={paletteMode !== 'line' && selectedPaletteId !== undefined
                  ? 'studio-navigation-option-' + selectedPaletteIndex : undefined}
                aria-label={paletteMode === 'files' ? 'Search open Scarp tabs and listed project files' : paletteMode === 'commands' ? 'Search editor commands' : paletteMode === 'symbols' ? 'Search declarations in the current Scarp file' : 'Line and optional column'}
                placeholder={paletteMode === 'files' ? 'Find an open or project .srp file…' : paletteMode === 'commands' ? 'Type a Studio command…' : paletteMode === 'symbols' ? 'Find a function, record or variant…' : 'Line or line:column (e.g. 12:4)'}
                value={paletteQuery}
                maxLength={MAX_NAVIGATION_QUERY_UNITS}
                onChange={(event) => {
                  setPaletteQuery(boundedNavigationQuery(event.target.value));
                  setPaletteIndex(0);
                }}
                onKeyDown={(event) => {
                  if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
                    event.preventDefault();
                    if (paletteMode !== 'line') {
                      setPaletteIndex(current => stepPaletteIndex(current, paletteResults.length,
                        event.key === 'ArrowDown' ? 1 : -1));
                    }
                  } else if (event.key === 'Enter') {
                    event.preventDefault();
                    if (paletteMode === 'line') goToLine();
                    else if (paletteResults[selectedPaletteIndex]) executePaletteEntry(paletteResults[selectedPaletteIndex]);
                  }
                }}
              />
              <button type="button" ref={paletteDismiss} className="nav-dismiss" onClick={() => hidePalette()} aria-label="Close navigation">×</button>
            </div>
            {paletteMode === 'line' ? (
              <div className="nav-hint">
                {parseLineLocation(paletteQuery)
                  ? 'Press Enter to move the cursor. Out-of-range locations are clamped to the document.'
                  : 'Enter a positive line number, optionally followed by :column.'}
              </div>
            ) : (
              <div id="studio-navigation-results" className="nav-results" role="listbox" aria-label="Navigation results">
                {paletteResults.map((item, index) => (
                  <button type="button" role="option" tabIndex={-1} aria-selected={index === selectedPaletteIndex}
                    id={'studio-navigation-option-' + index}
                    ref={index === selectedPaletteIndex ? paletteSelectedResult : undefined}
                    key={item.id} className={'nav-result' + (index === selectedPaletteIndex ? ' selected' : '')}
                    onMouseDown={event => event.preventDefault()}
                    onMouseEnter={() => setPaletteIndex(index)}
                    onClick={() => executePaletteEntry(item)}>
                    <span className="nav-result-name">{item.label}</span>
                    <span className="nav-result-detail">{item.detail}</span>
                  </button>
                ))}
                {!paletteResults.length && <p className="nav-hint">{paletteMode === 'symbols'
                  ? 'No matching declarations in the current Scarp file.' : 'No matching Scarp Studio items.'}</p>}
                {paletteMode === 'symbols' && <p className="nav-hint">Current file only · up to 500 declarations · up to 40 results. Refine the query to find more.</p>}
              </div>
            )}
            <div className="nav-footer">
              {paletteMode !== 'line' && <span role="status">{paletteResults.length} result(s) · </span>}
              ↑ ↓ Navigate · Enter Select · Esc Close
            </div>
          </section>
        </div>
      )}
      <footer className="status-bar">
        {focusMode && <button type="button" className="status-nav" onClick={toggleFocusMode} title="Exit Focus Mode (Ctrl+Alt+Z)">Focus mode · Exit</button>}
        <span className="status-notice" role="status" title={busy ? 'Working…' : notice}>{busy ? 'Working…' : notice}</span>
        <div className="status-items" aria-label="Editor status">
        <button type="button" className="status-nav status-problems" onClick={showProblems} title="Show current structured problems (Ctrl+Shift+M)">
          Problems: {problems.length}
        </button>
        <button className="status-nav" onClick={() => showPalette('line')} disabled={!active}
          title="Go to Line (Ctrl+G)">
          {active ? 'Ln ' + cursor.line + ', Col ' + cursor.column : ''}
        </button>
        <span title={compilerPath || automaticCompiler || 'No compiler detected'}>
          {compilerPath ? 'Scarp compiler ready' :
            automaticCompiler ? 'Compiler detected · approval required' : 'Compiler not detected'}
        </span>
        <button type="button" className="status-nav"
          onClick={() => setEditorSettingsOpen(true)} title="Configure Auto Save (Ctrl+,)">
          Auto Save: {autoSavePreferences.enabled ? 'On' : 'Off'}
          {autoSaveReview.current.reviewCount(documents) > 0 &&
            ' · Review ' + autoSaveReview.current.reviewCount(documents)}
        </button>
        <button type="button" className="status-nav recovery-status" onClick={() => setEditorSettingsOpen(true)}
          title={recoveryView.error || "Local draft recovery (Settings)"}>
          Recovery: {recoveryView.previous ? "Review" : recoveryView.error && recoveryView.enabled ? "Warning" :
            recoveryView.blocked ? "Review" : recoveryView.paused ? "Paused" : recoveryView.enabled ? "On" : "Off"}
        </button>
        <span>Scarp · .srp</span>
        <span className="status-version" title="Unreleased development candidate">{studioVersion} · development candidate</span>
        </div>
      </footer>
    </div>
  );
}
