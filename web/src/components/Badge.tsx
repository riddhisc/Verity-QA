export function Badge({ tone, children }: { tone: string; children: string }) {
  return <span className={'badge ' + tone}>{children}</span>;
}
