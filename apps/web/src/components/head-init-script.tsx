import { HEAD_INIT_SCRIPTS, type HeadInitVariant } from "@/lib/head-scripts";

export function HeadInitScript({ variant }: { variant: HeadInitVariant }) {
  return <script dangerouslySetInnerHTML={{ __html: HEAD_INIT_SCRIPTS[variant] }} />;
}
