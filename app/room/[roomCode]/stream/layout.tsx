import type { ReactNode } from "react";

export default function TeamStreamLayout({ children }: { children: ReactNode }) {
  return <>
    <style>{'html, body { background: transparent !important; overflow: hidden; }'}</style>
    {children}
  </>;
}
