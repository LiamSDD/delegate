import { GoalHome } from "@/components/goal-home";
import { StudioHome } from "@/components/studio/studio-home";
import { studioPageMode } from "@/lib/studio/page-mode";
import { isStudioReady } from "@/server/studio/deps";

export default function HomePage() {
  if (studioPageMode(process.env, isStudioReady()) !== "live") return <GoalHome />;
  return <StudioHome />;
}
