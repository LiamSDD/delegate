import { SettingsLoading } from "@/components/settings/settings-frame";
import { USAGE_SUMMARY, USAGE_TITLE } from "@/components/settings/usage-view";

export default function UsageLoading() {
  return (
    <SettingsLoading
      current="/settings/usage"
      title={USAGE_TITLE}
      summary={USAGE_SUMMARY}
      reading="Adding up this workspace's runs"
      sections={["By project", "By model"]}
    />
  );
}
