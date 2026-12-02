#!/usr/bin/env bash
# PreToolUse hook: before Claude writes or edits a code file, make sure it has looked up
# up-to-date library docs with Context7 at least once in this session.
#
# How it decides: it searches this session's transcript for a call to a Context7 tool
# (mcp__context7__resolve-library-id, mcp__context7__query-docs, ...). If there is none,
# the edit is denied with a message telling Claude to check Context7 first.
# Non-code files (Markdown, JSON, env files, anything under .claude/) are never blocked.

input="$(cat)"
file_path="$(jq -r '.tool_input.file_path // .tool_input.notebook_path // empty' <<<"$input")"
transcript="$(jq -r '.transcript_path // empty' <<<"$input")"

# Only code files are gated.
case "$file_path" in
  */.claude/*) exit 0 ;;
  *.js|*.mjs|*.cjs|*.jsx|*.ts|*.tsx|*.html|*.css|*.sql|*.py|*.sh|*.vue|*.svelte) ;;
  *) exit 0 ;;
esac

# Context7 already consulted in this session? Then allow.
if [[ -n "$transcript" && -f "$transcript" ]] &&
   grep -Eq '"name": ?"mcp__[^"]*context7[^"]*__' "$transcript"; then
  exit 0
fi

jq -n --arg file "$(basename "$file_path")" '{
  hookSpecificOutput: {
    hookEventName: "PreToolUse",
    permissionDecision: "deny",
    permissionDecisionReason: ("Check the docs before writing code: no Context7 lookup has happened in this session yet, so editing \($file) is blocked. Use the Context7 tools (resolve-library-id, then query-docs) for the libraries this change relies on, then retry the edit.")
  }
}'
