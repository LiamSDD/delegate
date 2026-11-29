import type { Metadata } from "next";

import { NotificationSettings } from "@/components/notifications/notification-settings";
import { SettingsFrame } from "@/components/settings/settings-frame";

export const metadata: Metadata = { title: "Notifications" };

export default function NotificationsSettingsPage() {
  return (
    <SettingsFrame
      current="/settings/notifications"
      title="Notifications"
      summary="Finished builds, approvals waiting for you and failed runs, from this workspace's run events over the last 7 days. Choose which ones the bell shows, and whether this browser may show a system notification."
    >
      <NotificationSettings />
    </SettingsFrame>
  );
}
