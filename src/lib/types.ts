export type WorkspaceKind = "local_folder" | "outline";
export type AuthMode = "none" | "api_token" | "session_cookies";
export type ConflictResolution = "keep_mine" | "use_remote" | "save_copy";
export type ThemeId = "paper-light" | "warm-sepia" | "dark-graphite";
export type FontFamilyId = "sans" | "serif" | "mono";
export type EditorWidthId = "narrow" | "comfortable" | "wide" | "full";
export type NoteSortBy = "updated" | "title" | "created";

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
  excerpt: string;
  pinned: boolean;
  isDraft: boolean;
  remoteRevision: number;
  localDirty: boolean;
  hasConflict: boolean;
  tags: string[];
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
  snippet: string;
  updatedAt: string;
  rank: number;
}

export interface TagCount {
  tag: string;
  count: number;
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
  showNoteList: boolean;
  lastWorkspaceId: string | null;
  lastNoteId: string | null;
  lastScope: ActiveScope | null;
  sortBy: NoteSortBy;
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
