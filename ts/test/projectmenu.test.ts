import { expect, test } from "bun:test";
import { projectMenu } from "../packages/ui/src/logic/projectmenu.ts";

test("project_menu_matches_sidebar_rs_order", () => {
  const labels = (remote: string | null, main: boolean, customIcon: boolean, settled = false) => projectMenu({ remote, main, customIcon, settled }).map((i) => (i.sep ? `— ${i.label}` : i.label));
  expect(labels("https://github.com/sam/x", true, true)).toEqual(["Open terminal", "Pull requests", "Issues", "Open remote", "— Rename project…", "Rename main chat", "Settle main chat", "— Refresh icon", "Choose icon…", "Use website icon", "— Settle project", "Move to PC…", "Remove from Hub"]);
  expect(labels("https://gitlab.com/sam/x", false, false)).toEqual(["Open terminal", "Open remote", "— Rename project…", "— Refresh icon", "Choose icon…", "— Settle project", "Move to PC…", "Remove from Hub"]);
  expect(labels(null, false, false)).toEqual(["Open terminal", "— Rename project…", "— Refresh icon", "Choose icon…", "— Settle project", "Move to PC…", "Remove from Hub"]);
  expect(labels(null, false, false, true)).toEqual(["Open terminal", "— Rename project…", "— Refresh icon", "Choose icon…", "— Unsettle project", "Move to PC…", "Remove from Hub"]);
});

test("project_menu_offers_no_workspace_moves_or_shares", () => {
  // No workspaces in the UI (2026-12-03): Move to workspace… and Share with workspace… aren't offered, whatever the PC says.
  for (const why of [null, "Sign in first"]) {
    const items = projectMenu({ remote: null, main: false, customIcon: false, moveWhy: why, shareWhy: why, shareLine: "Owned by Team · not shared" });
    expect(items.map((i) => (i.sep ? `— ${i.label}` : i.label))).toEqual(["Open terminal", "— Rename project…", "— Refresh icon", "Choose icon…", "— Settle project", "Move to PC…", "Remove from Hub"]);
    expect(items.some((i) => /workspace/i.test(`${i.label} ${i.desc}`))).toBe(false);
  }
});

test("project_menu_offers_clean_up_merged_worktrees_for_git_projects", () => {
  const labels = (git: boolean) => projectMenu({ remote: "https://github.com/sam/x", main: false, customIcon: false, git }).map((i) => (i.sep ? `— ${i.label}` : i.label));
  expect(labels(true).slice(0, 6)).toEqual(["Open terminal", "Pull requests", "Issues", "Open remote", "— Clean up merged worktrees", "— Rename project…"]);
  expect(labels(false)).not.toContain("Clean up merged worktrees");
  expect(projectMenu({ remote: null, main: false, customIcon: false, git: true }).find((i) => i.act === "clean_worktrees")).toMatchObject({ label: "Clean up merged worktrees", sep: true });
});

test("project_menu_offers_keep_on_one_account_with_its_pin", () => {
  const items = (pin: string | null) => projectMenu({ remote: null, main: false, customIcon: false, pin });
  expect(items(null).map((i) => i.label)).toEqual(["Open terminal", "Rename project…", "Refresh icon", "Choose icon…", "Settle project", "Keep on one account…", "Move to PC…", "Remove from Hub"]);
  expect(items(null).find((i) => i.act === "pin_account")?.desc).toBe("Its chats and agents stay on the account you pick: Hub won't switch them");
  expect(items("Claude · IG").find((i) => i.act === "pin_account")?.desc).toBe("Pinned to Claude · IG: Hub won't switch its chats");
  // Not offered where pins aren't known (an older caller).
  expect(projectMenu({ remote: null, main: false, customIcon: false }).some((i) => i.act === "pin_account")).toBe(false);
});
