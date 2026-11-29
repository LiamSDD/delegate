"use client";

import { useState, useSyncExternalStore } from "react";

import {
  callout,
  checkboxClass,
  SettingsBody,
  settingsList,
  settingsRow,
} from "@/components/settings/section";
import { SettingsSection } from "@/components/settings/settings-frame";
import { NOTIFICATION_KIND_COPY, NOTIFICATION_KINDS } from "@/lib/notifications";

import { type BrowserPermission, browserPermission, useNotificationPrefs } from "./preferences";

function subscribeNever(): () => void {
  return () => undefined;
}

function serverPermission(): BrowserPermission {
  return "default";
}

export function browserNotificationNote(permission: BrowserPermission, on: boolean): string | null {
  if (permission === "unsupported") return "This browser cannot show notifications.";
  if (permission === "denied")
    return "This browser blocks notifications from Delegate. Allow them in the site settings of your browser, then switch this on again.";
  if (on && permission === "default")
    return "Your browser will ask for permission the next time you switch this on.";
  return null;
}

export function NotificationSettings() {
  const [prefs, save] = useNotificationPrefs();
  const permissionAtLoad = useSyncExternalStore(
    subscribeNever,
    browserPermission,
    serverPermission,
  );
  const [permission, setPermission] = useState<BrowserPermission | null>(null);
  const current = permission ?? permissionAtLoad;
  const browserOn = prefs.browser && current === "granted";
  const note = browserNotificationNote(current, prefs.browser);

  const toggleBrowser = (next: boolean) => {
    if (!next) {
      save({ ...prefs, browser: false });
      return;
    }
    if (current === "unsupported" || current === "denied") return;
    if (current === "granted") {
      save({ ...prefs, browser: true });
      return;
    }
    void Notification.requestPermission().then((answer) => {
      setPermission(answer);
      save({ ...prefs, browser: answer === "granted" });
    });
  };

  return (
    <>
      <SettingsSection
        id="kinds"
        title="What to show"
        lede="The bell in the sidebar, its count and the count in the tab title follow these choices. They are stored in this browser only."
      >
        <ul className={settingsList}>
          {NOTIFICATION_KINDS.map((kind) => (
            <li key={kind} className={settingsRow}>
              <label className="flex cursor-pointer items-start gap-3">
                <input
                  type="checkbox"
                  checked={prefs[kind]}
                  onChange={(event) => {
                    save({ ...prefs, [kind]: event.target.checked });
                  }}
                  className={`mt-0.5 ${checkboxClass}`}
                />
                <span className="flex min-w-0 flex-col gap-0.5">
                  <span className="text-sm text-text">{NOTIFICATION_KIND_COPY[kind].label}</span>
                  <span className="field-hint text-pretty">
                    {NOTIFICATION_KIND_COPY[kind].description}
                  </span>
                </span>
              </label>
            </li>
          ))}
        </ul>
      </SettingsSection>

      <SettingsSection
        id="browser"
        title="Browser notifications"
        lede="A system notification when something new arrives while Delegate is open in another tab. Delegate checks every 30 seconds while a tab is open; nothing is sent when every tab is closed."
      >
        <SettingsBody>
          <label className="flex cursor-pointer items-start gap-3">
            <input
              type="checkbox"
              checked={browserOn}
              disabled={current === "unsupported" || current === "denied"}
              onChange={(event) => {
                toggleBrowser(event.target.checked);
              }}
              className={`mt-0.5 ${checkboxClass}`}
            />
            <span className="flex min-w-0 flex-col gap-0.5">
              <span className="text-sm text-text">Show browser notifications</span>
              <span className="field-hint text-pretty">
                Only for the kinds switched on above. Your browser asks for permission first.
              </span>
            </span>
          </label>
          {note === null ? null : (
            <p role="status" className={callout.neutral}>
              {note}
            </p>
          )}
        </SettingsBody>
      </SettingsSection>
    </>
  );
}
