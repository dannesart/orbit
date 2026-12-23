/**
 * A workspace's initial: the first character of its name, upper-cased; empty while there's no name.
 * The badge shows it wherever a workspace appears (WorkspaceAvatar), and creating a workspace previews
 * it as the name is typed (WorkspaceArt), so the two always agree.
 */
export function workspaceInitial(name: string): string {
  return name.trim().charAt(0).toUpperCase()
}
