import React from "react";
import { FolderOpen } from "lucide-react";

export type ConnectorCategory = "notes" | "tasks";
export type ConnectorId = "outline" | "local" | "todoist";

export interface ConnectorDefinition {
  id: ConnectorId;
  category: ConnectorCategory;
  name: string;
  tagline: string;
  authMethods: string[];
}

export const CONNECTOR_DISCUSSIONS_URL = "https://github.com/outnote-app/outnote/discussions";

export const CONNECTOR_CATALOG: ConnectorDefinition[] = [
  {
    id: "outline",
    category: "notes",
    name: "Outline",
    tagline: "Team wikis via Browser SSO or API token",
    authMethods: ["Browser SSO", "API Token"],
  },
  {
    id: "local",
    category: "notes",
    name: "Local Folder",
    tagline: "Plain .md files on disk or cloud drive",
    authMethods: ["Folder"],
  },
  {
    id: "todoist",
    category: "tasks",
    name: "Todoist",
    tagline: "Two-way tasks, Today sheet & notes bridge",
    authMethods: ["API Token"],
  },
];

export const UPCOMING_CONNECTORS: Array<{ name: string; category: ConnectorCategory }> = [
  { name: "Git / GitHub", category: "notes" },
  { name: "WebDAV / Nextcloud", category: "notes" },
  { name: "Linear", category: "tasks" },
  { name: "GitHub Issues", category: "tasks" },
];

export const ConnectorIcon: React.FC<{ id: ConnectorId; size?: number }> = ({
  id,
  size = 16,
}) => {
  if (id === "outline") {
    // Minimal geometric Outline page mark
    return (
      <svg
        width={size}
        height={size}
        viewBox="0 0 24 24"
        fill="none"
        aria-hidden="true"
        className="shrink-0"
      >
        <rect
          x="3.5"
          y="3.5"
          width="17"
          height="17"
          rx="4.2"
          stroke="currentColor"
          strokeWidth="1.8"
        />
        <path
          d="M8.5 9.2h7M8.5 12.8h5M8.5 16.2h3.5"
          stroke="currentColor"
          strokeWidth="1.8"
          strokeLinecap="round"
        />
      </svg>
    );
  }
  if (id === "todoist") {
    // Clean rounded check-square mark tinted with accent
    return (
      <svg
        width={size}
        height={size}
        viewBox="0 0 24 24"
        fill="none"
        aria-hidden="true"
        className="shrink-0"
      >
        <rect
          x="3.5"
          y="3.5"
          width="17"
          height="17"
          rx="4.5"
          fill="var(--accent)"
          fillOpacity="0.14"
          stroke="var(--accent)"
          strokeWidth="1.7"
        />
        <path
          d="M8.2 12.3l2.7 2.6 5-5.3"
          stroke="var(--accent)"
          strokeWidth="2"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      </svg>
    );
  }
  return <FolderOpen size={size} strokeWidth={1.7} className="shrink-0" />;
};
