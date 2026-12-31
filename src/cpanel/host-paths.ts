/** Whether a directory lies in cPanel's web root (public_html, or www, its link), which serves every file it holds. */
export function insideWebRoot(path: string): boolean {
  return /(^|\/)(public_html|www)(\/|$)/.test(path.replace(/\\/g, '/'));
}
