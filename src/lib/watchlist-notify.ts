/**
 * Opt-in browser notifications for watchlist updates. Never prompts on its
 * own: permission is only requested from an explicit user click.
 */

export type NotifyPermission = "unsupported" | NotificationPermission;

export function getNotificationPermission(): NotifyPermission {
  if (typeof window === "undefined" || !("Notification" in window)) return "unsupported";
  try {
    return window.Notification.permission;
  } catch {
    return "unsupported";
  }
}

/** Call only from a user gesture (button click). */
export async function requestNotificationPermission(): Promise<NotifyPermission> {
  if (getNotificationPermission() === "unsupported") return "unsupported";
  try {
    return await window.Notification.requestPermission();
  } catch {
    return getNotificationPermission();
  }
}

export function notificationText(count: number): string {
  return count === 1
    ? "1 watched issue has new activity."
    : `${count} watched issues have new activity.`;
}

/** Shows a notification if permission is already granted. Returns whether one was shown. */
export function showWatchlistNotification(count: number): boolean {
  if (count <= 0 || getNotificationPermission() !== "granted") return false;
  try {
    const n = new window.Notification("IssueScout watchlist", {
      body: notificationText(count),
      tag: "issuescout-watchlist",
    });
    n.onclick = () => {
      window.focus();
      window.location.assign("/watchlist");
      n.close();
    };
    return true;
  } catch {
    // Some browsers (e.g. Android Chrome) only allow notifications from a service worker.
    return false;
  }
}
