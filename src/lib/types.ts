export type WorkspaceKind = "local_folder" | "outline";
export type AuthMode = "none" | "api_token" | "session_cookies";
export type ConflictResolution = "keep_mine" | "use_remote" | "save_copy";
export type ThemeId = "paper-light" | "warm-sepia" | "dark-graphite";
export type FontFamilyId = "sans" | "serif" | "mono";
export type EditorWidthId = "narrow" | "comfortable" | "wide" | "full";
export type TaskDensityId = "compact" | "cozy" | "relaxed";
export type NoteSortBy = "updated" | "title" | "created";
export type TagSortBy = "name" | "count";

export interface Workspace {
  id: string;
  name: string;
  kind: WorkspaceKind;
  baseUrl: string | null;
  localPath: string | null;
  authMode: AuthMode;
  lastSyncedAt: string | null;
  remoteUserId?: string | null;
  remoteUserName?: string | null;
  createdAt: string;
}

export interface WorkspaceUser {
  id: string;
  workspaceId: string;
  remoteId: string;
  name: string;
  email: string | null;
  avatarUrl: string | null;
  color: string | null;
}

export interface WorkspaceGroup {
  id: string;
  workspaceId: string;
  remoteId: string;
  name: string;
  memberCount: number;
}

export type MentionType = "user" | "group" | "date" | "document" | "collection";

export interface CommentReaction {
  emoji: string;
  userIds: string[];
}

export interface OutlineComment {
  id: string;
  documentId: string;
  parentCommentId: string | null;
  text: string;
  anchorText: string | null;
  createdById: string;
  createdByName: string;
  createdByColor: string | null;
  resolvedAt: string | null;
  resolvedByName: string | null;
  reactions: CommentReaction[];
  createdAt: string;
  updatedAt: string;
}

export interface OutlineNotification {
  id: string;
  event: string;
  viewedAt: string | null;
  createdAt: string;
  actorName: string | null;
  actorColor: string | null;
  documentId: string | null;
  documentTitle: string | null;
  commentText: string | null;
  groupName: string | null;
}

export interface OutlineNotificationsPage {
  notifications: OutlineNotification[];
  unseen: number;
}

export interface OutlineTemplate {
  id: string;
  title: string;
  collectionId: string | null;
  text: string;
  updatedAt: string | null;
}

export interface OutlineRevision {
  id: string;
  documentId: string;
  title: string;
  text: string | null;
  createdByName: string;
  createdByColor: string | null;
  createdAt: string;
}

export interface OutlineShare {
  id: string;
  documentId: string | null;
  published: boolean;
  url: string;
  includeChildDocuments: boolean;
  views: number;
}

export interface OutlineCollaborator {
  membershipId: string;
  targetId: string;
  kind: "user" | "group";
  name: string;
  email: string | null;
  color: string | null;
  permission: "read" | "read_write";
}

export interface ArchivedRemoteDoc {
  remoteId: string;
  title: string;
  collectionRemoteId: string | null;
  archivedAt: string | null;
  deletedAt: string | null;
  updatedAt: string | null;
}

export interface ArchivedAndDeletedDocs {
  archived: ArchivedRemoteDoc[];
  deleted: ArchivedRemoteDoc[];
}

export interface Collection {
  id: string;
  workspaceId: string;
  remoteId: string | null;
  name: string;
  description: string | null;
  icon: string | null;
  color: string | null;
  sortOrder: number;
}

export interface Note {
  id: string;
  workspaceId: string;
  collectionId: string | null;
  parentNoteId: string | null;
  remoteId: string | null;
  remoteUrlId: string | null;
  title: string;
  icon?: string | null;
  contentMd: string;
  excerpt: string;
  pinned: boolean;
  isDraft: boolean;
  remoteRevision: number;
  remoteUpdatedAt: string | null;
  localDirty: boolean;
  conflictRemoteMd: string | null;
  conflictRemoteTitle: string | null;
  tags: string[];
  tasksTotal?: number;
  tasksCompleted?: number;
  createdAt: string;
  updatedAt: string;
}

export interface NoteSummary {
  id: string;
  workspaceId: string;
  collectionId: string | null;
  parentNoteId: string | null;
  remoteId: string | null;
  remoteUrlId: string | null;
  title: string;
  icon?: string | null;
  excerpt: string;
  pinned: boolean;
  isDraft: boolean;
  remoteRevision: number;
  localDirty: boolean;
  hasConflict: boolean;
  tags: string[];
  tasksTotal?: number;
  tasksCompleted?: number;
  createdAt: string;
  updatedAt: string;
}

export interface NoteFilter {
  workspaceId?: string | null;
  collectionId?: string | null;
  tag?: string | null;
  pinnedOnly?: boolean;
  draftsOnly?: boolean;
  conflictsOnly?: boolean;
  query?: string | null;
  sortBy?: "updated" | "title" | "created";
}

export interface SearchHit {
  noteId: string;
  workspaceId: string;
  collectionId: string | null;
  title: string;
  icon?: string | null;
  snippet: string;
  updatedAt: string;
  rank: number;
}

export interface TagCount {
  tag: string;
  count: number;
  workspaceIds?: string[];
}

export interface ConflictInfo {
  noteId: string;
  localTitle: string;
  localMd: string;
  remoteTitle: string;
  remoteMd: string;
  baseRevision: number;
}

export interface SyncResult {
  workspaceId: string;
  collectionsSynced: number;
  notesPulled: number;
  notesPushed: number;
  conflicts: number;
  authExpired: boolean;
  message: string | null;
  syncedAt: string;
}

export interface AppSettings {
  theme: ThemeId;
  fontFamily: FontFamilyId;
  fontSize: number;
  lineHeight: number;
  zoomLevel: number;
  editorWidth: EditorWidthId;
  typewriterMode: boolean;
  showWordCount: boolean;
  showCalculator: boolean;
  autoSync: boolean;
  syncIntervalSecs: number;
  spellcheck: boolean;
  showSidebar: boolean;
  showTasksSidebar?: boolean;
  showNoteList: boolean;
  lastWorkspaceId: string | null;
  lastNoteId: string | null;
  lastScope: ActiveScope | null;
  sortBy: NoteSortBy;
  lastAppMode?: AppMode;
  lastTaskScope?: TaskScope | null;
  showTodayDrawer?: boolean;
  noteTaskProjects?: Record<string, string>;
  collectionTaskProjects?: Record<string, string>;
  paragraphSpotlight?: boolean;
  taskFontSize?: number | null;
  taskDensity?: TaskDensityId;
  taskWidth?: EditorWidthId;
  collapsedTaskFolders?: string[];
  collapsedWorkspaces?: string[];
  tagsCollapsed?: boolean;
  tagSortBy?: TagSortBy;
  tagMinCount?: number;
  pinnedTags?: string[];
  hiddenTags?: string[];
  collapsedTaskSections?: string[];
}

export interface PromoteTaskOptions {
  titleOverride?: string;
  dueString?: string;
  dueDate?: string;
  priority?: 1 | 2 | 3 | 4;
  assigneeRemoteId?: string;
  labels?: string[];
  badgeLabel?: string;
}

export type AppMode = "notes" | "tasks";

export type TaskScope =
  | { kind: "today" }
  | { kind: "upcoming" }
  | { kind: "inbox" }
  | { kind: "assigned" }
  | { kind: "from_notes" }
  | { kind: "project"; projectId: string }
  | { kind: "filter"; filterId: string };

export interface TaskAccount {
  id: string;
  provider: string;
  name: string;
  remoteUserId: string | null;
  remoteUserName: string | null;
  remoteUserEmail: string | null;
  lastSyncedAt: string | null;
  createdAt: string;
}

export interface TaskFolder {
  id: string;
  accountId: string;
  remoteId: string;
  workspaceId: string | null;
  workspaceName: string | null;
  name: string;
  sortOrder: number;
}

export interface TaskProject {
  id: string;
  accountId: string;
  remoteId: string;
  folderId: string | null;
  workspaceId: string | null;
  workspaceName: string | null;
  name: string;
  color: string | null;
  isInbox: boolean;
  isFavorite: boolean;
  isShared: boolean;
  sortOrder: number;
}

export interface TaskSection {
  id: string;
  accountId: string;
  remoteId: string;
  projectId: string;
  name: string;
  sortOrder: number;
}

export interface TaskCollaborator {
  id: string;
  accountId: string;
  remoteId: string;
  name: string;
  email: string | null;
  avatarUrl: string | null;
}

export interface TaskFilter {
  id: string;
  accountId: string;
  remoteId: string;
  name: string;
  query: string;
  color: string | null;
  isFavorite: boolean;
  sortOrder: number;
}

export interface TaskItem {
  id: string;
  accountId: string;
  remoteId: string;
  projectId: string | null;
  sectionId: string | null;
  parentTaskId: string | null;
  title: string;
  descriptionMd: string;
  dueDate: string | null;
  dueString: string | null;
  isRecurring: boolean;
  deadline: string | null;
  priority: 1 | 2 | 3 | 4;
  assigneeId: string | null;
  labels: string[];
  commentCount: number;
  completed: boolean;
  remoteUrl: string | null;
  linkedNoteId: string | null;
  sortOrder: number;
  createdAt: string | null;
  updatedAt: string;
}

export interface TaskComment {
  id: string;
  accountId: string;
  remoteId: string;
  taskId: string;
  authorRemoteId: string | null;
  authorName: string;
  contentMd: string;
  postedAt: string | null;
}

export interface NoteTaskItem {
  noteId: string;
  noteTitle: string;
  workspaceId: string;
  lineIndex: number;
  text: string;
  checked: boolean;
  mentionedUserIds: string[];
  mentionedNames: string[];
  linkedTodoistRemoteId: string | null;
}

export interface TaskWorkspaceData {
  accounts: TaskAccount[];
  folders: TaskFolder[];
  projects: TaskProject[];
  sections: TaskSection[];
  collaborators: TaskCollaborator[];
  filters: TaskFilter[];
  tasks: TaskItem[];
  noteTasks: NoteTaskItem[];
}

export interface TaskSyncResult {
  accountId: string;
  projectsSynced: number;
  tasksSynced: number;
  notesUpdated: number;
  authExpired: boolean;
  message: string | null;
  syncedAt: string;
}

export interface UpdateTaskPatch {
  title?: string;
  descriptionMd?: string;
  projectRemoteId?: string;
  sectionRemoteId?: string;
  dueDate?: string;
  dueString?: string;
  clearDue?: boolean;
  deadline?: string;
  priority?: 1 | 2 | 3 | 4;
  assigneeRemoteId?: string;
  clearAssignee?: boolean;
  labels?: string[];
}

export interface SsoReadyPayload {
  baseUrl: string;
  teamName: string;
  userName: string;
  workspaceId: string | null;
  cookiesCaptured: boolean;
}

export type ActiveScope =
  | { kind: "all" }
  | { kind: "pinned" }
  | { kind: "drafts" }
  | { kind: "conflicts" }
  | { kind: "collection"; workspaceId: string; collectionId: string }
  | { kind: "tag"; tag: string };
