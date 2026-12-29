name: Bug report
description: Report a bug or crash in OutNote
labels: ["bug"]
body:
  - type: markdown
    attributes:
      value: Thanks for reporting a bug in OutNote! Please never include API tokens, cookies, or private document contents.
  - type: input
    id: version
    attributes:
      label: OutNote Version & OS
      placeholder: e.g., v0.1.0, Windows 11
    validations:
      required: true
  - type: dropdown
    id: workspace
    attributes:
      label: Workspace Type
      options:
        - Outline (Browser SSO)
        - Outline (API Token)
        - Local Markdown Folder
    validations:
      required: true
  - type: textarea
    id: steps
    attributes:
      label: Steps to Reproduce
      placeholder: |
        1. ...
        2. ...
    validations:
      required: true
  - type: textarea
    id: expected
    attributes:
      label: Expected vs Actual Behavior
    validations:
      required: true
